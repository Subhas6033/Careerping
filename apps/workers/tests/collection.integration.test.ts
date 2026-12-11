import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { CollectorRegistry, type Collector } from "@careerping/collectors";
import {
  Company,
  Source,
  companyRepository,
  connectDB,
  disconnectDB,
  initializeCoreIndexes,
  jobRepository,
  mongoUriForDatabase,
  sourceLogRepository,
  sourceRepository,
} from "@careerping/database";
import {
  collectionWindowId,
  processingJobId,
  collectionProducer,
  createCollectionQueue,
  createProcessingQueue,
  processingProducer,
  queueOptions,
  type CollectionPayload,
  type ProcessingPayload,
} from "@careerping/queues";
import type { Job } from "bullmq";
import { createQueueClient } from "@careerping/redis";
import { collectionProcessor } from "../src/processors/collection.processor.js";
import { processingProcessor } from "../src/processors/processing.processor.js";
import { createCollectionWorker } from "../src/workers/collection.worker.js";
import { createProcessingWorker } from "../src/workers/processing.worker.js";
import { withinDeadline } from "../src/utils/shutdown.js";
import { scheduleDueCollections } from "../src/schedulers/collection.scheduler.js";

const uri = process.env.TEST_MONGODB_URI;
const redisUrl = process.env.TEST_REDIS_URL;
const dbName = `careerping_test_workers_${randomUUID().replaceAll("-", "")}`;

function collectionJob(data: CollectionPayload) {
  return { id: data.collectionRunId, data } as Job<unknown>;
}

function processingJob(data: ProcessingPayload) {
  return { id: processingJobId(data.collectionRunId, data.index), data } as Job<unknown>;
}

function fixture(completeness: "complete" | "partial" = "complete", observedAt?: Date): Collector {
  return {
    provider: "greenhouse",
    validateConfiguration() {},
    async collect({ source }) {
      return {
        completeness,
        observedAt: observedAt ?? new Date(),
        jobs: ["first", "second"].map((externalId) => ({
          sourceId: source.id,
          companyId: source.companyId,
          externalId,
          title: `Fixture ${externalId}`,
        })),
      };
    },
  };
}

function captureQueues() {
  const collection = new Map<string, CollectionPayload>();
  const processing = new Map<string, ProcessingPayload>();
  return {
    collection,
    processing,
    options: {
      intervalMs: 1000,
      batchSize: 10,
      collection: {
        enqueue: vi.fn(async (data: CollectionPayload) => {
          collection.set(data.collectionRunId, data);
        }),
      },
      processing: {
        enqueue: vi.fn(async (data: ProcessingPayload) => {
          processing.set(processingJobId(data.collectionRunId, data.index), data);
        }),
      },
      collectionState: async (id: string) => (collection.has(id) ? "waiting" : "unknown"),
      processingState: async (id: string) => (processing.has(id) ? "waiting" : "unknown"),
    },
  };
}

async function withSource(isEnabled = true, due = true) {
  const id = randomUUID();
  const company = await companyRepository.upsertBySlug({
    slug: `fixture-${id}`,
    name: "Fixture Company",
  });
  return sourceRepository.create({
    companyId: company.id,
    provider: "greenhouse",
    externalKey: "fixture",
    isEnabled,
    pollingIntervalSeconds: 60,
    nextCollectionAt: new Date(Date.now() + (due ? -60_000 : 3_600_000)).toISOString(),
  });
}

function first<T>(items: Iterable<T>): T {
  const value = items[Symbol.iterator]().next();
  if (value.done) throw new Error("Expected fixture item");
  return value.value;
}

describe.skipIf(!uri)("isolated collection transactions (requires TEST_MONGODB_URI)", () => {
  beforeAll(async () => {
    if (!uri) throw new Error("TEST_MONGODB_URI is required");
    const database = decodeURIComponent(new URL(uri).pathname.slice(1));
    if (!/^careerping_test(?:_[a-z0-9_-]+)?$/i.test(database)) {
      throw new Error("TEST_MONGODB_URI must name a dedicated careerping_test database");
    }
    await connectDB(mongoUriForDatabase(uri, dbName));
    if (mongoose.connection.name !== dbName) throw new Error("MongoDB test isolation failed");
    await initializeCoreIndexes();
  }, 30_000);

  afterAll(async () => {
    try {
      if (mongoose.connection.name === dbName && mongoose.connection.readyState === 1) {
        await mongoose.connection.dropDatabase();
      }
    } finally {
      await disconnectDB();
    }
  });

  it("includes only due enabled sources and reserves a window once across schedulers", async () => {
    const source = await withSource();
    await withSource(false);
    await withSource(true, false);
    const queues = captureQueues();
    await Promise.all([
      scheduleDueCollections(queues.options),
      scheduleDueCollections(queues.options),
    ]);
    expect(queues.options.collection.enqueue).toHaveBeenCalledTimes(1);
    const payload = first(queues.collection.values());
    expect(payload.sourceId).toBe(source.id);
    expect(payload.collectionRunId).toBe(
      collectionWindowId(source.id, new Date(payload.scheduledAt)),
    );

    await sourceRepository.disable(source.id);
    await Source.updateOne(
      { _id: source.id },
      { $set: { "collectionWindow.reviewAt": new Date(0) } },
    );
    await scheduleDueCollections(queues.options);
    expect(
      (await sourceLogRepository.findByRunId(source.id, payload.collectionRunId))?.status,
    ).toBe("interrupted");
    expect((await sourceRepository.findById(source.id))?.consecutiveFailures).toBe(0);
  });

  it("recovers the original reservation after an enqueue interruption and finalizes unsupported providers once", async () => {
    const source = await withSource();
    const queues = captureQueues();
    queues.options.collection.enqueue.mockRejectedValueOnce(
      new Error("fixture enqueue interruption"),
    );
    await scheduleDueCollections(queues.options);
    const origin = (await sourceRepository.getCollectionWindow(source.id))?.collectionWindow;
    expect(origin).toBeDefined();
    expect(origin?.deadline).toBeUndefined();
    await Source.updateOne(
      { _id: source.id },
      { $set: { "collectionWindow.reviewAt": new Date(0) } },
    );
    await scheduleDueCollections(queues.options);
    const payload = first(queues.collection.values());
    expect(payload.scheduledAt).toBe(origin?.scheduledAt.toISOString());

    const run = collectionProcessor(new CollectorRegistry(), queues.options.processing, 3);
    await expect(run(collectionJob(payload))).rejects.toThrow("unsupported_provider");
    await run(collectionJob(payload));
    const final = await sourceLogRepository.findByRunId(source.id, payload.collectionRunId);
    expect(final).toMatchObject({
      status: "failed",
      snapshotComplete: false,
      error: "unsupported_provider",
    });
    expect((await sourceRepository.findById(source.id))?.consecutiveFailures).toBe(1);
  });

  it.each(["complete", "partial", "stale"] as const)(
    "commits %s snapshot receipts once and gates source health on finalization",
    async (mode) => {
      const source = await withSource();
      const queues = captureQueues();
      await scheduleDueCollections(queues.options);
      const payload = first(queues.collection.values());
      const collector = fixture(
        mode === "partial" ? "partial" : "complete",
        mode === "stale" ? new Date("2020-01-01T00:00:00.000Z") : undefined,
      );
      const run = collectionProcessor(
        new CollectorRegistry([collector]),
        queues.options.processing,
        3,
      );
      await run(collectionJob(payload));
      const read = () => sourceLogRepository.findByRunId(source.id, payload.collectionRunId);
      expect(await read()).toMatchObject({
        status: "running",
        fetchedCount: 2,
        snapshotComplete: false,
      });
      expect((await sourceRepository.findById(source.id))?.lastSuccessfulAt).toBeUndefined();

      const [firstJob, secondJob] = [...queues.processing.values()];
      if (!firstJob || !secondJob) throw new Error("Expected two fixture jobs");
      await expect(
        processingProcessor(
          processingJob({
            ...firstJob,
            job: { ...firstJob.job, title: "Altered queued input" },
          }),
        ),
      ).rejects.toThrow("processing_manifest_mismatch");
      await Promise.all([
        processingProcessor(processingJob(firstJob)),
        processingProcessor(processingJob(firstJob)),
      ]);
      expect(await read()).toMatchObject({
        status: "running",
        insertedCount: 1,
        snapshotComplete: false,
      });
      await processingProcessor(processingJob(secondJob));
      const status = { complete: "succeeded", partial: "partially_succeeded", stale: "stale" }[
        mode
      ];
      expect(await read()).toMatchObject({
        status,
        insertedCount: 2,
        unchangedCount: 0,
        snapshotComplete: mode === "complete",
      });
      expect(await jobRepository.findByExternalId(source.id, "second")).not.toBeNull();
      expect((await sourceRepository.findById(source.id))?.consecutiveFailures).toBe(
        mode === "partial" ? 1 : 0,
      );
      expect((await sourceRepository.findById(source.id))?.lastSuccessfulAt !== undefined).toBe(
        mode === "complete",
      );
    },
  );

  it("reconciles a lost processing dispatch from its manifest without re-collecting", async () => {
    const source = await withSource();
    const queues = captureQueues();
    await scheduleDueCollections(queues.options);
    const payload = first(queues.collection.values());
    const collector = fixture();
    const collect = vi.spyOn(collector, "collect");
    const run = collectionProcessor(
      new CollectorRegistry([collector]),
      queues.options.processing,
      3,
    );
    queues.options.processing.enqueue.mockRejectedValueOnce(new Error("fixture Redis outage"));
    await expect(run(collectionJob(payload))).rejects.toThrow("collection_operation_failed");
    await Source.updateOne(
      { _id: source.id },
      { $set: { "collectionWindow.reviewAt": new Date(0) } },
    );
    await scheduleDueCollections(queues.options);
    expect(queues.processing.size).toBe(2);
    expect(collect).toHaveBeenCalledTimes(1);
    expect(
      (await sourceLogRepository.findByRunId(source.id, payload.collectionRunId))?.snapshotComplete,
    ).toBe(false);
    expect(await Company.exists({ _id: source.companyId })).not.toBeNull();
  });
  it("records a terminal processing failure and preserves newer health updates", async () => {
    const source = await withSource();
    const queues = captureQueues();
    await scheduleDueCollections(queues.options);
    const payload = first(queues.collection.values());
    const run = collectionProcessor(
      new CollectorRegistry([fixture()]),
      queues.options.processing,
      3,
    );
    await run(collectionJob(payload));

    // A newer health observation arrives while this window is still running.
    const newer = new Date(Date.now() + 1000);
    await sourceRepository.recordSuccess(source.id, { checkedAt: newer, nextCollectionAt: newer });
    await Source.updateOne(
      { _id: source.id },
      { $set: { "collectionWindow.reviewAt": new Date(0) } },
    );
    await scheduleDueCollections({ ...queues.options, processingState: async () => "failed" });

    expect(await sourceLogRepository.findByRunId(source.id, payload.collectionRunId)).toMatchObject(
      {
        status: "failed",
        failedCount: 1,
        snapshotComplete: false,
      },
    );
    expect(await sourceRepository.findById(source.id)).toMatchObject({
      consecutiveFailures: 0,
      lastSuccessfulAt: newer.toISOString(),
      status: "healthy",
    });
  });

  it.skipIf(!redisUrl)(
    "runs a deterministic fixture through real queues and both workers",
    async () => {
      if (!redisUrl) throw new Error("TEST_REDIS_URL is required");
      const source = await withSource();
      const prefix = `careerping-test-${randomUUID()}`;
      const producerConnection = createQueueClient(redisUrl, "producer");
      const workerConnection = createQueueClient(redisUrl, "worker");
      const policy = { attempts: 2, backoffMs: 100, retentionCount: 100, retentionSeconds: 3600 };
      const collection = createCollectionQueue(queueOptions(producerConnection, prefix, policy));
      const processing = createProcessingQueue(queueOptions(producerConnection, prefix, policy));
      collection.on("error", () => {});
      processing.on("error", () => {});
      const consumerOptions = { connection: workerConnection, prefix, concurrency: 2 };
      let attempts = 0;
      const collector = fixture();
      const registry = new CollectorRegistry([
        {
          ...collector,
          async collect(context) {
            attempts += 1;
            if (attempts === 1) throw new Error("fixture_transient_failure");
            return collector.collect(context);
          },
        },
      ]);
      const firstWorker = createCollectionWorker(
        registry,
        processingProducer(processing),
        consumerOptions,
        2,
      );
      const secondWorker = createProcessingWorker(consumerOptions);
      const scheduledAt = source.nextCollectionAt;
      if (!scheduledAt) throw new Error("Missing fixture scheduling timestamp");
      const runId = collectionWindowId(source.id, new Date(scheduledAt));
      try {
        await withinDeadline(
          Promise.all([
            collection.waitUntilReady(),
            processing.waitUntilReady(),
            firstWorker.waitUntilReady(),
            secondWorker.waitUntilReady(),
          ]),
          10_000,
        );
        await scheduleDueCollections({
          intervalMs: 1000,
          batchSize: 10,
          collection: collectionProducer(collection),
          processing: processingProducer(processing),
          collectionState: (id) => collection.getJobState(id),
          processingState: (id) => processing.getJobState(id),
        });
        await expect
          .poll(() => sourceLogRepository.findByRunId(source.id, runId), { timeout: 10_000 })
          .toMatchObject({ status: "succeeded", insertedCount: 2, snapshotComplete: true });
        expect(attempts).toBe(2);
      } finally {
        try {
          await Promise.all([firstWorker.close(), secondWorker.close()]);
          await Promise.all([
            collection.obliterate({ force: true }),
            processing.obliterate({ force: true }),
          ]);
          await Promise.all([collection.close(), processing.close()]);
        } finally {
          producerConnection.disconnect();
          workerConnection.disconnect();
        }
      }
    },
    20_000,
  );
});
