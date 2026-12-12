import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDiscoveryQueue,
  createDiscoveryWorker,
  discoveryTick,
} from "../src/workers/discovery.worker.js";
import { discover } from "../src/services/collection/source-resolver.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import {
  CollectionError,
  CollectorRegistry,
  createGreenhouseCollector,
  type Collector,
} from "@careerping/collectors";
import {
  AuditLog,
  SourceCandidate,
  Job as StoredJob,
  Company,
  SnapshotChunk,
  Source,
  SourceLog,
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
import {
  DEFAULT_GREENHOUSE_MAX_JOBS,
  DEFAULT_GREENHOUSE_RESPONSE_BYTES,
  MAX_GREENHOUSE_RESPONSE_BYTES,
  MAX_SNAPSHOT_CHUNK_BYTES,
  MAX_SNAPSHOT_CHUNK_JOBS,
  MAX_SNAPSHOT_JOBS,
  greenhouseBoardTokenSchema,
} from "@careerping/shared";
import { createQueueClient } from "@careerping/redis";
import { collectionProcessor } from "../src/processors/collection.processor.js";
import { processingProcessor } from "../src/processors/processing.processor.js";
import { createCollectionWorker } from "../src/workers/collection.worker.js";
import type { ProcessingTimings } from "../src/processors/processing.processor.js";
import { createProcessingWorker } from "../src/workers/processing.worker.js";
import { withinDeadline } from "../src/utils/shutdown.js";
import { z } from "zod";
import { prepareManifest } from "../src/services/collection/collection.service.js";
import { scheduleDueCollections } from "../src/schedulers/collection.scheduler.js";

const uri = process.env.TEST_MONGODB_URI;
const redisUrl = process.env.TEST_REDIS_URL;
const queueReadyTimeout = 10_000;
const dispatchRecoveryTimeout = 20_000;
const fixtureOverhead = queueReadyTimeout + dispatchRecoveryTimeout + 60_000;
const fixtureTimeoutSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().min(30_000).max(900_000))
  .default(90_000);

function collectionFixtureTimeout(value?: string) {
  const timeout = fixtureTimeoutSchema.parse(value);
  return { perRun: timeout, overall: 2 * timeout + fixtureOverhead };
}

const fixtureTimeout = collectionFixtureTimeout(
  process.env.TEST_COLLECTION_TIMEOUT_MS ?? process.env.TEST_GREENHOUSE_FIXTURE_TIMEOUT_MS,
);
const fixtureConcurrency = z.coerce
  .number()
  .int()
  .min(1)
  .max(4)
  .default(4)
  .parse(process.env.TEST_GREENHOUSE_FIXTURE_CONCURRENCY);

const dbName = `careerping_test_w_${randomUUID().replaceAll("-", "").slice(0, 16)}`;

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
    externalKey: "fixture-" + id,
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

describe("large-board integration timeout configuration", () => {
  it.each([
    [undefined, 90_000, 270_000],
    ["600000", 600_000, 1_290_000],
    ["900000", 900_000, 1_890_000],
  ])("budgets two runs and fixture overhead for %s", (value, perRun, overall) => {
    expect(collectionFixtureTimeout(value)).toEqual({ perRun, overall });
  });

  it.each(["", "invalid", "-1", "30000.5", "29999", "900001"])(
    "rejects invalid integration timeout %j",
    (value) => expect(() => collectionFixtureTimeout(value)).toThrow(),
  );
});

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

  afterEach(async () => {
    // Scheduler ticks scan the entire database. Retire fixtures before later tests
    // can enqueue their next polling windows into a fresh Redis namespace.
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName) {
      await Source.deleteMany({});
    }
  }, 30_000);

  afterAll(async () => {
    try {
      if (mongoose.connection.name === dbName && mongoose.connection.readyState === 1) {
        await mongoose.connection.dropDatabase();
      }
    } finally {
      await disconnectDB();
    }
  }, 30_000);

  it.skipIf(!redisUrl)(
    "discovers authorized catalogs and collects three private boards through BullMQ",
    async () => {
      if (!redisUrl) throw new Error("Dedicated Redis required");
      const dir = await mkdtemp(join(tmpdir(), "careerping-discovery-"));
      const path = join(dir, "policy.json");
      const catalog = join(dir, "catalog.json");
      const rows = ["one", "two", "three", "pending", "denied", "expired"].map((key) => ({
        slug: "discovery-" + key,
        name: "Synthetic " + key,
        careerUrl: "https://job-boards.greenhouse.io/discovery-" + key,
      }));
      const future = new Date(Date.now() + 3600000).toISOString();
      const policy = {
        accessRef: "fixture-catalog",
        accessUntil: future,
        catalog,
        grants: rows
          .filter((r) => r.slug !== "discovery-pending")
          .map(({ slug, name }) => ({
            slug,
            name,
            board: slug,
            ref: "fixture-" + slug,
            collection: true,
            storage: slug !== "discovery-denied",
            revoked: false,
            expiresAt: slug === "discovery-expired" ? "2000-01-01T00:00:00Z" : future,
          })),
      };
      const prefix = "careerping-discovery-" + randomUUID();
      const producer = createQueueClient(redisUrl, "producer");
      const consumer = createQueueClient(redisUrl, "worker");
      const queue = createDiscoveryQueue(
        queueOptions(producer, prefix, {
          attempts: 3,
          backoffMs: 1500,
          retentionCount: 100,
          retentionSeconds: 3600,
        }),
      );
      const worker = createDiscoveryWorker({ connection: consumer, prefix }, path, 20);
      try {
        await writeFile(path, JSON.stringify(policy));
        await queue.setGlobalConcurrency(1);
        const now = Date.now();
        const [a, b] = await Promise.all([
          discoveryTick(queue, 60000, now),
          discoveryTick(queue, 60000, now),
        ]);
        expect(a.id).toBe(b.id);
        // The catalog is missing on the first attempt. Supply it while the retry is delayed.
        await expect
          .poll(async () => (await queue.getJob(a.id!))?.attemptsMade, { timeout: 15000 })
          .toBeGreaterThan(0);
        await writeFile(catalog, JSON.stringify([...rows, rows[0]]));
        await expect.poll(() => a.getState(), { timeout: 45000 }).toBe("completed");
        expect(await SourceCandidate.countDocuments()).toBe(6);
        expect(await SourceCandidate.countDocuments({ state: "pending" })).toBe(1);
        expect(await SourceCandidate.countDocuments({ state: "rejected" })).toBe(2);
        const sources = await Source.find({ discoveryGrant: { $exists: true } }).sort({
          externalKey: 1,
        });
        expect(sources).toHaveLength(3);
        expect(sources.every((s) => s.isEnabled)).toBe(true);
        expect(await Company.countDocuments({ slug: /^discovery-/, isPublic: false })).toBe(3);
        const first = await SourceCandidate.findOne({ board: "discovery-one" }).lean();
        const repeat = await discover(path, 20);
        expect(repeat).toMatchObject({ duplicates: 7, companies: 0, sources: 0, enabled: 0 });
        expect((await SourceCandidate.findById(first?._id))?.firstDiscoveredAt).toEqual(
          first?.firstDiscoveredAt,
        );

        let count = 1;
        const collector = createGreenhouseCollector(
          {
            timeoutMs: 5000,
            maxResponseBytes: DEFAULT_GREENHOUSE_RESPONSE_BYTES,
            concurrency: 1,
            requestsPerMinute: 120,
            maxJobs: 5,
          },
          {
            async read() {
              return {
                jobs: Array.from({ length: count }, (_, i) => ({
                  id: i + 1,
                  internal_job_id: i + 1,
                  title: "Synthetic Engineer " + i,
                  updated_at: "2026-01-01T00:00:00Z",
                  absolute_url: "https://example.invalid/jobs/" + i,
                })),
                meta: { total: count },
              };
            },
          },
        );
        const source = sources[0]!;
        const ids = sources.map((s) => s._id);
        await withGreenhousePipeline(redisUrl, collector, async (runNext) => {
          expect(await runNext(source.id, 30000)).toMatchObject({ insertedCount: 1 });
          await expect
            .poll(() => StoredJob.countDocuments({ sourceId: { $in: ids } }), { timeout: 20000 })
            .toBe(3);
          const again = async () => {
            await Source.updateOne(
              { _id: source._id },
              { $set: { nextCollectionAt: new Date(Date.now() - 50) } },
            );
            return runNext(source.id, 30000);
          };
          expect(await again()).toMatchObject({ insertedCount: 0, unchangedCount: 1 });
          count = 2;
          expect(await again()).toMatchObject({ insertedCount: 1, unchangedCount: 1 });
        });
        expect(await StoredJob.countDocuments({ sourceId: { $in: ids }, isPublic: false })).toBe(4);
        const job = await jobRepository.findByExternalId(source.id, "1");
        expect(job?.publishedAt).toBeUndefined();
        expect(await jobRepository.findPublicById(job!.id)).toBeNull();

        // Two simultaneous runs compete to register the formerly pending company.
        const pending = rows[3]!;
        policy.grants.push({
          ...policy.grants[0]!,
          slug: pending.slug,
          name: pending.name,
          board: pending.slug,
        });
        await writeFile(path, JSON.stringify(policy));
        await Promise.all([discover(path, 20), discover(path, 20)]);
        expect(await Source.countDocuments({ externalKey: pending.slug })).toBe(1);
        expect(await SourceCandidate.countDocuments()).toBe(6);
        const collision = { ...rows[0]!, slug: "discovery-conflict" };
        policy.grants.push({ ...policy.grants[0]!, slug: collision.slug });
        await writeFile(path, JSON.stringify(policy));
        await writeFile(catalog, JSON.stringify([collision]));
        expect((await discover(path, 20)).rejected).toBe(1);
        expect(await Company.exists({ slug: collision.slug })).toBeNull();

        policy.grants[0]!.revoked = true;
        await writeFile(path, JSON.stringify(policy));
        await writeFile(catalog, "[]");
        expect((await discover(path, 20)).withdrawn).toBe(1);
        expect(await Source.findById(source.id)).toMatchObject({
          isEnabled: false,
          publicationRevision: 1,
        });
        expect(await sourceRepository.enable(source.id)).toBeNull();
        await Source.updateOne({ _id: ids[1] }, { $set: { discoveryExpiresAt: new Date(0) } });
        expect((await sourceRepository.findById(String(ids[1])))?.isEnabled).toBe(false);
        await expect(
          sourceRepository.upsert({
            companyId: String(source.companyId),
            provider: "greenhouse",
            externalKey: source.externalKey,
            isEnabled: true,
          }),
        ).rejects.toThrow("ownership conflict");
        await expect(
          sourceRepository.create({
            companyId: String(sources[1]!.companyId),
            provider: "greenhouse",
            externalKey: source.externalKey,
          }),
        ).rejects.toThrow("ownership conflict");

        // A separately licensed full catalog needs no per-board operator inputs.
        const bulk = {
          ...policy,
          grants: [],
          catalogGrant: {
            scope: "all-listed-greenhouse-boards",
            ref: "fixture-license",
            storage: true,
            collection: true,
            expiresAt: future,
          },
        };
        const partner = {
          slug: "licensed-example",
          name: "Synthetic Licensed",
          careerUrl: "https://boards.greenhouse.io/licensed-example",
        };
        await writeFile(path, JSON.stringify(bulk));
        await writeFile(catalog, JSON.stringify([partner]));
        expect(await discover(path, 20)).toMatchObject({ companies: 1, sources: 1, enabled: 1 });
        const managed = await Source.findOne({ externalKey: partner.slug });
        expect(managed?.isEnabled).toBe(true);
        await writeFile(catalog, "[]");
        expect((await discover(path, 20)).withdrawn).toBe(1);
        await writeFile(catalog, JSON.stringify([partner]));
        expect((await discover(path, 20)).enabled).toBe(1);
        await sourceRepository.disable(managed!.id);
        expect((await discover(path, 20)).enabled).toBe(0);
        expect(await Source.findById(managed!.id)).toMatchObject({
          isEnabled: false,
          publicationRevision: 2,
        });
        await writeFile(path, JSON.stringify({ ...bulk, accessUntil: "2000-01-01T00:00:00Z" }));
        await expect(discover(path, 20)).rejects.toThrow("discovery_access_expired");
      } finally {
        try {
          await worker.close();
          await queue.obliterate({ force: true });
        } finally {
          await queue.close();
          producer.disconnect();
          consumer.disconnect();
          await rm(dir, { recursive: true, force: true });
        }
      }
    },
    180000,
  );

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
      expect(await AuditLog.countDocuments({ sourceId: source.id })).toBe(0);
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
  it("keeps interrupted chunks invisible and fences abandoned generations", async () => {
    const source = await withSource();
    const queues = captureQueues();
    await scheduleDueCollections(queues.options);
    const payload = first(queues.collection.values());
    const sourceObjectId = new mongoose.Types.ObjectId(source.id);
    const identity = { sourceId: sourceObjectId, runId: payload.collectionRunId };
    const reserved = await sourceRepository.getCollectionWindow(source.id);
    if (!reserved?.collectionWindow) throw new Error("Expected reserved source");
    const scheduledAt = reserved.collectionWindow.scheduledAt;
    await sourceRepository.beginCollectionWindow(
      source.id,
      scheduledAt,
      new Date(Date.now() + 60_000),
    );
    const claim = () =>
      sourceLogRepository.claimExecution(
        source.id,
        payload.collectionRunId,
        new Date(),
        new Date(Date.now() + 10_000),
        3,
      );
    const oldToken = await claim();
    if (!oldToken) throw new Error("Expected collection lease");

    const snapshot = prepareManifest(payload, source, {
      observedAt: new Date(),
      completeness: "complete",
      jobs: Array.from({ length: 300 }, (_, index) => ({
        externalId: String(index),
        title: "Fixture",
        description: String(index).padStart(8500, "x"),
        sourceId: source.id,
        companyId: source.companyId,
      })),
    });
    const abort = new AbortController();
    const original = SnapshotChunk.updateOne.bind(SnapshotChunk);
    const write = vi.spyOn(SnapshotChunk, "updateOne").mockImplementationOnce((...args) => {
      const pending = original(...args);
      abort.abort(new Error("fixture staging interruption"));
      return pending;
    });
    try {
      await expect(
        sourceLogRepository.publishManifest(
          source.id,
          payload.collectionRunId,
          oldToken,
          snapshot,
          abort.signal,
        ),
      ).rejects.toThrow("fixture staging interruption");
    } finally {
      write.mockRestore();
    }
    expect(await SnapshotChunk.countDocuments({ ...identity, generation: oldToken })).toBe(1);
    expect(
      await sourceLogRepository.getPendingObservations(source.id, payload.collectionRunId, 32),
    ).toBeNull();

    await SourceLog.updateOne(identity, { $set: { executionLeaseUntil: new Date(0) } });
    const token = await claim();
    if (!token) throw new Error("Expected replacement collection lease");
    expect(token).not.toBe(oldToken);
    await expect(
      sourceLogRepository.publishManifest(source.id, payload.collectionRunId, oldToken, snapshot),
    ).resolves.toBe(false);
    await expect(
      sourceLogRepository.publishManifest(source.id, payload.collectionRunId, token, snapshot),
    ).resolves.toBe(true);
    const execution = await sourceLogRepository.getExecution(source.id, payload.collectionRunId);
    expect(execution?.manifest).toMatchObject({ generation: token });
    expect(execution?.manifest?.jobs).toBeUndefined();
    const chunks = await SnapshotChunk.find({ ...identity, generation: token })
      .select("-jobs")
      .sort({ sequence: 1 })
      .lean();
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]?.count).toBeLessThan(MAX_SNAPSHOT_CHUNK_JOBS);
    expect(chunks.reduce((count, chunk) => count + chunk.count, 0)).toBe(300);
    expect(
      chunks.every(
        (chunk) =>
          chunk.encodedBytes <= MAX_SNAPSHOT_CHUNK_BYTES &&
          chunk.digest.length === 64 &&
          chunk.expiresAt > new Date(),
      ),
    ).toBe(true);
    expect(
      (await SnapshotChunk.collection.indexes()).some(
        ({ expireAfterSeconds }) => expireAfterSeconds === 0,
      ),
    ).toBe(true);
    expect(
      await sourceLogRepository.finalizeWindow(source.id, payload.collectionRunId, scheduledAt),
    ).toBe(false);
    await sourceRepository.disable(source.id);
    expect(
      await sourceLogRepository.finalizeWindow(source.id, payload.collectionRunId, scheduledAt),
    ).toBe(true);
    expect(await SnapshotChunk.countDocuments({ ...identity, generation: token })).toBe(0);
    expect(await SnapshotChunk.countDocuments({ ...identity, generation: oldToken })).toBe(1);
  });

  it("completes legacy inline manifests without rewriting their queued identities", async () => {
    const source = await withSource();
    const queues = captureQueues();
    await scheduleDueCollections(queues.options);
    const payload = first(queues.collection.values());
    const scheduledAt = new Date(payload.scheduledAt);
    await sourceRepository.beginCollectionWindow(
      source.id,
      scheduledAt,
      new Date(Date.now() + 60_000),
    );
    const legacy = prepareManifest(payload, source, {
      observedAt: new Date(),
      completeness: "complete",
      jobs: [
        { sourceId: source.id, companyId: source.companyId, externalId: "legacy", title: "Legacy" },
      ],
    });
    await SourceLog.updateOne(
      { sourceId: source.id, runId: payload.collectionRunId },
      { $set: { manifest: legacy, fetchedCount: 1 } },
    );
    await Source.updateOne(
      { _id: source.id },
      { $set: { "collectionWindow.reviewAt": new Date(0) } },
    );
    await scheduleDueCollections(queues.options);
    await processingProcessor(processingJob(first(queues.processing.values())));
    expect(await sourceLogRepository.findByRunId(source.id, payload.collectionRunId)).toMatchObject(
      { insertedCount: 1, status: "succeeded", snapshotComplete: true },
    );
  });

  it.skipIf(!redisUrl)(
    "collects, repeats, updates and protects jobs through the Greenhouse fixture pipeline",
    async () => {
      if (!redisUrl) throw new Error("TEST_REDIS_URL is required");
      const source = await withSource();
      let title = "Fixture engineer";
      let providerUpdate = "2026-01-01T12:00:00Z";
      let mode: "complete" | "partial" | "failed" = "complete";
      let retryAt: number | undefined;
      const requests: number[] = [];
      const collector = createGreenhouseCollector(
        {
          timeoutMs: 5000,
          maxResponseBytes: 1024,
          concurrency: 1,
          requestsPerMinute: 60,
          maxJobs: 32,
        },
        {
          async read() {
            requests.push(Date.now());
            if (requests.length === 1) {
              retryAt = Date.now() + 1_400;
              throw new CollectionError("provider_rate_limited", true, retryAt);
            }
            const job = {
              id: 100,
              internal_job_id: 400,
              title,
              updated_at: providerUpdate,
              absolute_url: "https://example.test/careers?gh_jid=100&utm_source=fixture",
              offices: [{ id: 5, name: "Fixture office" }],
            };
            if (mode === "partial") return { jobs: [], meta: { total: 1 } };
            if (mode === "failed") return { jobs: [job, job], meta: { total: 2 } };
            return { jobs: [job], meta: { total: 1 } };
          },
        },
      );
      await withGreenhousePipeline(redisUrl, collector, async (runNext) => {
        const first = await runNext(source.id);
        expect(first).toMatchObject({
          status: "succeeded",
          insertedCount: 1,
          snapshotComplete: true,
        });
        expect(requests).toHaveLength(2);
        expect(requests[1]).toBeGreaterThanOrEqual(retryAt ?? Number.MAX_SAFE_INTEGER);
        const original = await jobRepository.findByExternalId(source.id, "100");
        expect(original).toMatchObject({
          title,
          canonicalUrl: "https://example.test/careers?gh_jid=100",
        });
        const runAgain = async () => {
          await Source.updateOne(
            { _id: source.id },
            { $set: { nextCollectionAt: new Date(Date.now() - 1) } },
          );
          return runNext(source.id);
        };
        providerUpdate = "2026-01-02T12:00:00Z";
        expect(await runAgain()).toMatchObject({
          status: "succeeded",
          unchangedCount: 1,
          insertedCount: 0,
        });
        expect(await jobRepository.findByExternalId(source.id, "100")).toMatchObject({
          providerUpdatedAt: "2026-01-02T12:00:00.000Z",
          contentHash: original?.contentHash,
        });
        title = "Fixture senior engineer";
        expect(await runAgain()).toMatchObject({ status: "succeeded", updatedCount: 1 });
        expect(await jobRepository.findByExternalId(source.id, "100")).toMatchObject({
          title,
          firstSeenAt: original?.firstSeenAt,
          discoveredAt: original?.discoveredAt,
        });
        mode = "partial";
        expect(await runAgain()).toMatchObject({
          status: "partially_succeeded",
          snapshotComplete: false,
        });
        mode = "failed";
        expect(await runAgain()).toMatchObject({
          status: "failed",
          error: "provider_response_invalid",
          snapshotComplete: false,
        });
        const { items } = await jobRepository.list({ sourceId: source.id });
        expect(items).toHaveLength(1);
        expect(items[0]?.status).toBe("active");
      });
    },
    30_000,
  );
  it.skipIf(!redisUrl)(
    "includes queue and receipt progress when a sealed run misses its deadline",
    async () => {
      if (!redisUrl) throw new Error("TEST_REDIS_URL is required");
      const source = await withSource();
      const collector: Collector = {
        ...fixture(),
        async collect(context) {
          await sleep(900);
          return fixture().collect(context);
        },
      };
      await Source.updateOne(
        { _id: source.id },
        { $set: { nextCollectionAt: new Date(Date.now() + 500) } },
      );
      await withGreenhousePipeline(redisUrl, collector, async (runNext) => {
        const failure = await runNext(source.id, 300, 1000).catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(Error);
        if (!(failure instanceof Error)) throw new Error("Expected fixture timeout");
        const separator = failure.message.indexOf("Progress ");
        expect(separator).toBeGreaterThan(0);
        expect(JSON.parse(failure.message.slice(separator + "Progress ".length))).toMatchObject({
          event: "timeout",
          runId: expect.any(String),
          committed: 0,
          dispatched: 0,
          queue: { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 },
          runQueue: {
            counts: { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 },
            truncated: false,
          },
        });
      });
      await sourceRepository.disable(source.id);
    },
  );

  it.skipIf(!redisUrl)(
    "recovers lost Redis dispatch and repeats a sealed 727-post Greenhouse run",
    async () => {
      if (!redisUrl) throw new Error("TEST_REDIS_URL is required");
      expect(await Source.countDocuments()).toBe(0);
      const source = await withSource();
      const posts = Array.from({ length: 727 }, (_, index) => ({
        id: index + 1,
        internal_job_id: index + 1,
        title: `Fixture ${index}`,
        updated_at: "2026-01-01T00:00:00Z",
        absolute_url: `https://example.test/jobs?gh_jid=${index + 1}`,
        content: "x".repeat(6000),
      }));
      expect(
        Buffer.byteLength(JSON.stringify({ jobs: posts, meta: { total: 727 } })),
      ).toBeGreaterThan(4 * 1024 * 1024);
      let fetches = 0;
      const collector = createGreenhouseCollector(
        {
          timeoutMs: 20_000,
          maxResponseBytes: DEFAULT_GREENHOUSE_RESPONSE_BYTES,
          concurrency: 1,
          requestsPerMinute: 60,
          maxJobs: 1000,
        },
        {
          async read() {
            fetches++;
            return { jobs: posts, meta: { total: posts.length } };
          },
        },
      );
      let activeTransactions = 0;
      let maximumActiveTransactions = 0;
      const persist = sourceLogRepository.persistObservationWithStatus.bind(sourceLogRepository);
      const persistence = vi
        .spyOn(sourceLogRepository, "persistObservationWithStatus")
        .mockImplementation(async (...args) => {
          activeTransactions++;
          maximumActiveTransactions = Math.max(maximumActiveTransactions, activeTransactions);
          try {
            return await persist(...args);
          } finally {
            activeTransactions--;
          }
        });
      try {
        await withGreenhousePipeline(
          redisUrl,
          collector,
          async (runNext) => {
            const first = await runNext(source.id, fixtureTimeout.perRun);
            expect(first).toMatchObject({
              status: "succeeded",
              fetchedCount: 727,
              insertedCount: 727,
              snapshotComplete: true,
            });
            const originals = await listSourceIdentities(source.id, 727);
            expect(originals.size).toBe(727);
            await expect
              .poll(() =>
                SnapshotChunk.countDocuments({
                  sourceId: source.id,
                  runId: first.runId,
                }),
              )
              .toBe(0);
            await Source.updateOne(
              { _id: source.id },
              { $set: { nextCollectionAt: new Date(Date.now() - 1) } },
            );
            const repeat = await runNext(source.id, fixtureTimeout.perRun);
            expect(repeat).toMatchObject({
              status: "succeeded",
              fetchedCount: 727,
              insertedCount: 0,
              unchangedCount: 727,
            });
            expect(await listSourceIdentities(source.id, 727)).toEqual(originals);
            expect(fetches).toBe(2);
            expect(await sourceRepository.findById(source.id)).toMatchObject({
              status: "healthy",
              consecutiveFailures: 0,
            });
          },
          {
            loseFirstDispatch: true,
            processingConcurrency: fixtureConcurrency,
            reportProgress: true,
          },
        );
        expect(maximumActiveTransactions).toBe(1);
      } finally {
        persistence.mockRestore();
      }
    },
    fixtureTimeout.overall,
  );
});

type RunLog = NonNullable<Awaited<ReturnType<typeof sourceLogRepository.findByRunId>>>;

const timingKeys = [
  "manifestLookupMs",
  "jobUpsertMs",
  "receiptAndCounterMs",
  "transactionMs",
] as const;

function newTimingSummary() {
  return {
    samples: 0,
    attempts: 0,
    finalizationSamples: 0,
    finalizationMs: 0,
    totals: { manifestLookupMs: 0, jobUpsertMs: 0, receiptAndCounterMs: 0, transactionMs: 0 },
  };
}
type TimingSummary = ReturnType<typeof newTimingSummary>;

function accumulateTimings(summary: TimingSummary, sample: ProcessingTimings) {
  summary.samples++;
  summary.attempts += sample.transactionAttempts;
  if (sample.finalizationMs !== undefined) {
    summary.finalizationSamples++;
    summary.finalizationMs += sample.finalizationMs;
  }
  for (const key of timingKeys) summary.totals[key] += sample[key];
}

function timingSummary(summary: TimingSummary) {
  return {
    samples: summary.samples,
    transactionAttempts: summary.attempts,
    transactionRetries: Math.max(0, summary.attempts - summary.samples),
    averageMs: Object.fromEntries(
      timingKeys.map((key) => [
        key,
        summary.samples ? Math.round(summary.totals[key] / summary.samples) : null,
      ]),
    ),
    averageFinalizationMs: summary.finalizationSamples
      ? Math.round(summary.finalizationMs / summary.finalizationSamples)
      : null,
  };
}

const processingQueueStates = ["waiting", "active", "delayed", "failed", "completed"] as const;

async function getRunQueueCounts(queue: ReturnType<typeof createProcessingQueue>, runId: string) {
  const prefix = processingJobId(runId, 0).slice(0, -1);
  const states = await Promise.all(
    processingQueueStates.map(async (state) => {
      // Read bounded job IDs only. An extra ID signals that a state was truncated.
      const ids = await queue.getRanges([state], 0, MAX_SNAPSHOT_JOBS);
      return [
        state,
        ids.filter((id) => id.startsWith(prefix)).length,
        ids.length > MAX_SNAPSHOT_JOBS,
      ] as const;
    }),
  );
  return {
    counts: Object.fromEntries(states.map(([state, count]) => [state, count])),
    truncated: states.some(([, , truncated]) => truncated),
  };
}

async function withGreenhousePipeline(
  url: string,
  collector: Collector,
  exercise: (
    runNext: (sourceId: string, timeout?: number, pollingBudgetMs?: number) => Promise<RunLog>,
  ) => Promise<void>,
  { loseFirstDispatch = false, processingConcurrency = 2, reportProgress = false } = {},
) {
  const prefix = `careerping-test-greenhouse-${randomUUID()}`;
  const producer = createQueueClient(url, "producer");
  const consumer = createQueueClient(url, "worker");
  const policy = { attempts: 2, backoffMs: 1000, retentionCount: 100, retentionSeconds: 3600 };
  const collection = createCollectionQueue(queueOptions(producer, prefix, policy));
  const processing = createProcessingQueue(queueOptions(producer, prefix, policy));
  for (const queue of [collection, processing]) queue.on("error", () => {});
  const workerOptions = { connection: consumer, prefix, concurrency: 1 };
  let activeRun: { id: string; dispatched: Set<number>; samples: TimingSummary } | undefined;
  const processingQueueProducer = processingProducer(processing);
  const trackedProducer = {
    async enqueue(payload: ProcessingPayload) {
      await processingQueueProducer.enqueue(payload);
      if (activeRun?.id === payload.collectionRunId) activeRun.dispatched.add(payload.index);
    },
  };
  const collectionWorker = createCollectionWorker(
    new CollectorRegistry([collector]),
    trackedProducer,
    workerOptions,
    policy.attempts,
  );
  const processingWorker = createProcessingWorker(
    { ...workerOptions, concurrency: processingConcurrency },
    (sample, runId) => {
      if (activeRun?.id === runId) accumulateTimings(activeRun.samples, sample);
    },
  );
  let lastFailure: { jobId?: string; attemptsMade?: number; code: string } | undefined;
  processingWorker.on("failed", (job, error) => {
    const code = [
      "processing_operation_failed",
      "invalid_processing_payload",
      "invalid_processing_identity",
      "processing_manifest_mismatch",
    ].includes(error.message)
      ? error.message
      : "processing_worker_error";
    lastFailure = { jobId: job?.id, attemptsMade: job?.attemptsMade, code };
  });
  let failed = false;
  try {
    await withinDeadline(
      Promise.all([
        collection.waitUntilReady(),
        processing.waitUntilReady(),
        collectionWorker.waitUntilReady(),
        processingWorker.waitUntilReady(),
      ]),
      queueReadyTimeout,
    );
    if (loseFirstDispatch) await processingWorker.pause();
    const scheduler = {
      intervalMs: 1000,
      batchSize: 5,
      collection: collectionProducer(collection),
      processing: trackedProducer,
      collectionState: (id: string) => collection.getJobState(id),
      processingState: (id: string) => processing.getJobState(id),
    };
    await exercise(async (sourceId, timeout = 12_000, pollingBudgetMs = 0) => {
      const source = await sourceRepository.findById(sourceId);
      if (!source?.nextCollectionAt) throw new Error("Missing scheduled source");
      const dueAt = new Date(source.nextCollectionAt);
      const untilDue = Math.max(0, dueAt.getTime() - Date.now());
      if (untilDue > pollingBudgetMs)
        throw new Error("Source is due outside the configured polling budget");
      if (untilDue) await sleep(untilDue);
      const runId = collectionWindowId(sourceId, dueAt);
      const run = { id: runId, dispatched: new Set<number>(), samples: newTimingSummary() };
      activeRun = run;
      lastFailure = undefined;
      const started = performance.now();
      let lastProgress: Awaited<ReturnType<typeof sourceLogRepository.getProcessingProgress>> =
        null;
      let lastQueue: Awaited<ReturnType<typeof processing.getJobCounts>> | undefined;
      let lastRunQueue: Awaited<ReturnType<typeof getRunQueueCounts>> | undefined;
      let deadline: string | undefined;
      let sampleInFlight = false;
      const capture = async (
        event: "progress" | "terminal" | "timeout" | "dispatch_setup_failed",
      ) => {
        const [progress, queue, window, runQueue] = await Promise.allSettled([
          withinDeadline(sourceLogRepository.getProcessingProgress(sourceId, runId), 2500),
          withinDeadline(processing.getJobCounts(...processingQueueStates), 2500),
          withinDeadline(sourceRepository.getCollectionWindow(sourceId), 2500),
          withinDeadline(getRunQueueCounts(processing, runId), 2500),
        ]);
        if (progress.status === "fulfilled") lastProgress = progress.value;
        if (queue.status === "fulfilled") lastQueue = queue.value;
        if (runQueue.status === "fulfilled") lastRunQueue = runQueue.value;
        if (window.status === "fulfilled" && window.value?.collectionWindow?.deadline) {
          deadline = window.value.collectionWindow.deadline.toISOString();
        }
        const elapsedMs = Math.round(performance.now() - started);
        const snapshot = {
          event,
          runId,
          elapsedMs,
          executionDeadline: deadline,
          expected: null,
          sealedManifestCount: null,
          committed: 0,
          remaining: null,
          ...lastProgress,
          status: lastProgress?.status ?? "awaiting_run",
          dispatched: run.dispatched.size,
          queue: lastQueue,
          runQueue: lastRunQueue,
          lastFailure,
          receiptsPerSecond: elapsedMs
            ? Math.round(((lastProgress?.committed ?? 0) * 100_000) / elapsedMs) / 100
            : 0,
          timings: timingSummary(run.samples),
          unavailable: [progress, queue, window, runQueue].filter(
            (result) => result.status === "rejected",
          ).length,
        };
        if (reportProgress) process.stdout.write(JSON.stringify(snapshot) + "\n");
        return snapshot;
      };
      const timer = reportProgress
        ? setInterval(() => {
            if (sampleInFlight) return;
            sampleInFlight = true;
            void capture("progress").finally(() => {
              sampleInFlight = false;
            });
          }, 10_000)
        : undefined;
      let dispatchSetup = loseFirstDispatch;
      try {
        if (loseFirstDispatch) {
          await scheduleDueCollections(scheduler);
          await expect
            .poll(() => collection.getJobState(runId), { timeout: dispatchRecoveryTimeout })
            .toBe("completed");
          expect(await SnapshotChunk.countDocuments({ sourceId, runId })).toBeGreaterThan(1);
          const processingId = processingJobId(runId, 0);
          expect(await processing.getJobState(processingId)).toBe("waiting");
          expect(await processing.remove(processingId)).toBe(1);
          expect(await processing.getJobState(processingId)).toBe("unknown");
          expect(await sourceLogRepository.findByRunId(sourceId, runId)).toMatchObject({
            status: "running",
            insertedCount: 0,
            snapshotComplete: false,
          });
          processingWorker.resume();
          loseFirstDispatch = false;
          dispatchSetup = false;
        }
        let log: RunLog | null = null;
        await vi.waitFor(
          async () => {
            await scheduleDueCollections(scheduler);
            log = await sourceLogRepository.findByRunId(sourceId, runId);
            if (!log || log.status === "running") throw new Error("Collection did not finalize");
          },
          { timeout, interval: timeout > 20_000 ? 2000 : 200 },
        );
        if (!log) throw new Error("Collection run missing");
        clearInterval(timer);
        if (reportProgress) await capture("terminal");
        return log;
      } catch {
        clearInterval(timer);
        const progress = await capture(dispatchSetup ? "dispatch_setup_failed" : "timeout");
        const message = dispatchSetup
          ? "Fixture dispatch setup failed"
          : `Collection did not finalize within ${timeout} ms`;
        throw new Error(`${message}. Progress ${JSON.stringify(progress)}`);
      } finally {
        clearInterval(timer);
        activeRun = undefined;
      }
    });
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    try {
      await Promise.all([collectionWorker.close(), processingWorker.close()]);
      const cleanup = await Promise.allSettled([
        collection.obliterate({ force: true }),
        processing.obliterate({ force: true }),
      ]);
      await Promise.all([collection.close(), processing.close()]);
      if (cleanup.some((result) => result.status === "rejected"))
        throw new Error("Redis prefix cleanup failed");
    } catch {
      if (!failed) throw new Error("Isolated queue cleanup failed");
      console.warn("Isolated queue cleanup failed after a collection error");
    } finally {
      producer.disconnect();
      consumer.disconnect();
    }
  }
}

async function listSourceIdentities(sourceId: string, maxJobs: number) {
  const seen = new Map<string, { id: string; firstSeenAt: string; discoveredAt: string }>();
  let cursor: string | undefined;
  for (let page = 0; page <= Math.ceil(maxJobs / 100); page++) {
    const { items, nextCursor } = await jobRepository.list({ sourceId, limit: 100, cursor });
    for (const job of items) {
      expect(seen.has(job.externalId)).toBe(false);
      seen.set(job.externalId, {
        id: job.id,
        firstSeenAt: job.firstSeenAt,
        discoveredAt: job.discoveredAt,
      });
    }
    expect(seen.size).toBeLessThanOrEqual(maxJobs);
    if (!nextCursor) return seen;
    cursor = nextCursor;
  }
  throw new Error("Persisted jobs exceeded the expected isolation bound");
}

it.skipIf(!uri || !redisUrl)(
  "publishes only reviewed Greenhouse fixture versions through the real queue pipeline",
  async () => {
    if (!uri || !redisUrl || !/^\/careerping_test(?:_[a-z0-9_-]+)?$/i.test(new URL(uri).pathname))
      throw new Error("Dedicated test services required");
    const name = `careerping_dev_pub_${randomBytes(8).toString("hex")}`;
    if (Buffer.byteLength(name, "utf8") > 38)
      throw new Error("Generated publication test database name exceeds 38 bytes");
    const dev = mongoUriForDatabase(uri, name);
    const pinned = new URL(dev);
    if (pinned.pathname !== "/" + name || pinned.searchParams.get("dbName") !== name)
      throw new Error("Publication test URI isolation failed");
    const execute = promisify(execFile);
    const command = async (mode: string, extra: Record<string, string> = {}) => {
      const { stdout } = await execute(
        process.execPath,
        [
          fileURLToPath(new URL("../../../packages/database/dist/seeds/index.js", import.meta.url)),
          mode,
        ],
        {
          timeout: 30000,
          env: {
            ...process.env,
            ...extra,
            NODE_ENV: "development",
            DEV_MONGODB_URI: dev,
            GREENHOUSE_BOARD_TOKEN: "synthetic-queue",
            GREENHOUSE_COMPANY_NAME: "Synthetic Queue",
            GREENHOUSE_COMPANY_SLUG: "synthetic-queue",
            GREENHOUSE_BOARD_AUTHORIZED: "true",
            PUBLICATION_DRY_RUN: "false",
            PUBLICATION_OPERATOR: "fixture",
            PUBLICATION_REF: "fixture-license",
            PUBLICATION_REASON: "fixture-withdrawn",
          },
        },
      );
      return JSON.parse(stdout);
    };
    const inspect = async (target: string, id: string) => {
      const {
        results: [result],
      } = await command("inspect-publication", { PUBLICATION_TARGET: target, PUBLICATION_ID: id });
      return {
        PUBLICATION_ID: id,
        PUBLICATION_TOKEN: result.reviewToken,
        PUBLICATION_HASH: result.hash ?? "",
      };
    };
    const { app } = await import("../../server/src/app.js");
    const server = app.listen(0, "127.0.0.1");
    try {
      const { companyId, sourceId } = await command("register-greenhouse");
      await command("enable-greenhouse");
      await connectDB(dev);
      if (mongoose.connection.name !== name) throw new Error("Unexpected publication database");
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing local test port");
      const status = async (path: string) =>
        (await fetch("http://127.0.0.1:" + address.port + "/api/v1/" + path)).status;
      let title = "Synthetic Engineer";
      const collector = createGreenhouseCollector(
        {
          timeoutMs: 5000,
          maxResponseBytes: DEFAULT_GREENHOUSE_RESPONSE_BYTES,
          concurrency: 1,
          requestsPerMinute: 120,
          maxJobs: 5,
        },
        {
          async read() {
            return {
              jobs: [
                {
                  id: 11,
                  internal_job_id: 11,
                  title,
                  updated_at: "2026-01-01T00:00:00Z",
                  absolute_url: "https://example.invalid/jobs/11",
                },
              ],
              meta: { total: 1 },
            };
          },
        },
      );
      await withGreenhousePipeline(redisUrl, collector, async (runNext) => {
        const run = async (outcome: "inserted" | "unchanged" | "updated") => {
          await Source.updateOne(
            { _id: sourceId },
            { $set: { nextCollectionAt: new Date(Date.now() - 50) } },
          );
          const log = await runNext(sourceId);
          expect(log).toMatchObject({
            status: "succeeded",
            fetchedCount: 1,
            insertedCount: Number(outcome === "inserted"),
            unchangedCount: Number(outcome === "unchanged"),
            updatedCount: Number(outcome === "updated"),
            failedCount: 0,
          });
          expect(log.staleCount ?? 0).toBe(0);
        };
        await run("inserted");
        const job = await jobRepository.findByExternalId(sourceId, "11");
        if (!job) throw new Error("Missing fixture job");
        expect(job.publishedAt).toBeUndefined();
        const path = "jobs/" + job.id;
        const companyPath = "companies/" + companyId;
        expect(await status(companyPath)).toBe(404);
        expect(await status(path)).toBe(404);
        await command("approve-company", await inspect("company", companyId));
        expect(await status("companies/" + companyId)).toBe(200);
        expect(await status(path)).toBe(404);
        const first = await inspect("job", job.id);
        await command("approve-job", first);
        expect(await status(path)).toBe(200);
        await run("unchanged");
        expect(await status(path)).toBe(200);
        expect(await AuditLog.countDocuments({ targetId: job.id })).toBe(1);
        title = "Synthetic Engineer Revised";
        await run("updated");
        expect(await jobRepository.findByExternalId(sourceId, "11")).toMatchObject({
          id: job.id,
          firstSeenAt: job.firstSeenAt,
          discoveredAt: job.discoveredAt,
          title,
        });
        expect(await status(path)).toBe(404);
        await expect(command("approve-job", first)).rejects.toMatchObject({ code: 1 });
        const revised = await inspect("job", job.id);
        expect(revised.PUBLICATION_HASH).not.toBe(first.PUBLICATION_HASH);
        await command("approve-job", revised);
        expect(await status(path)).toBe(200);
        await command("revoke-job", revised);
        expect(await status(path)).toBe(404);

        await command("approve-job", await inspect("job", job.id));
        expect(await status(path)).toBe(200);
        await command("revoke-company", await inspect("company", companyId));
        expect(await status(companyPath)).toBe(404);
        expect(await status(path)).toBe(404);
        await command("approve-company", await inspect("company", companyId));
        expect(await status(path)).toBe(404);
        const last = await inspect("job", job.id);
        await command("approve-job", last);
        expect(await status(path)).toBe(200);
        await command("disable-greenhouse");
        expect(await status(path)).toBe(404);
        await command("enable-greenhouse");
        expect(await status(path)).toBe(404);
        await expect(command("approve-job", last)).rejects.toMatchObject({ code: 1 });

        const history = await AuditLog.find().sort({ occurredAt: 1 }).lean();
        expect(history.map(({ target, action }) => [target, action])).toEqual([
          ["company", "approve"],
          ["job", "approve"],
          ["job", "approve"],
          ["job", "revoke"],
          ["job", "approve"],
          ["company", "revoke"],
          ["company", "approve"],
          ["job", "approve"],
        ]);
      });
    } finally {
      server.close();
      try {
        if (mongoose.connection.name === name && mongoose.connection.readyState === 1)
          await mongoose.connection.dropDatabase();
      } finally {
        await disconnectDB();
      }
    }
  },
  120000,
);

it.skipIf(process.env.GREENHOUSE_LIVE_SMOKE_AUTHORIZED !== "true")(
  "authorized Greenhouse live smoke",
  async () => {
    const board = greenhouseBoardTokenSchema.safeParse(process.env.GREENHOUSE_BOARD_TOKEN);
    const companySlug = process.env.GREENHOUSE_COMPANY_SLUG;
    const companyName = process.env.GREENHOUSE_COMPANY_NAME;
    const devUri = process.env.DEV_MONGODB_URI;
    const redis = process.env.GREENHOUSE_SMOKE_REDIS_URL;
    if (
      !board.success ||
      board.data === "development-fixture-board" ||
      !companySlug ||
      !companyName ||
      !devUri ||
      !redis
    ) {
      throw new Error(
        "Live smoke requires board, company slug and name, DEV_MONGODB_URI, and GREENHOUSE_SMOKE_REDIS_URL",
      );
    }
    if (!/^careerping_dev(?:_[a-z0-9_-]+)?$/i.test(new URL(devUri).pathname.slice(1))) {
      throw new Error("Live smoke DEV_MONGODB_URI must name a dedicated careerping_dev database");
    }
    const limits = z
      .object({
        GREENHOUSE_SMOKE_MAX_JOBS: z.coerce
          .number()
          .int()
          .min(1)
          .max(MAX_SNAPSHOT_JOBS)
          .default(DEFAULT_GREENHOUSE_MAX_JOBS),
        GREENHOUSE_SMOKE_MAX_RESPONSE_BYTES: z.coerce
          .number()
          .int()
          .min(1024)
          .max(MAX_GREENHOUSE_RESPONSE_BYTES)
          .default(DEFAULT_GREENHOUSE_RESPONSE_BYTES),
        GREENHOUSE_SMOKE_POLL_SECONDS: z.coerce.number().int().min(60).max(300).default(120),
        GREENHOUSE_SMOKE_RUN_TIMEOUT_MS: z.coerce
          .number()
          .int()
          .min(120_000)
          .max(600_000)
          .default(600_000),
      })
      .safeParse(process.env);
    if (!limits.success) throw new Error("Invalid smoke limits");
    const options = limits.data;
    let failed = false;
    const isolation = `careerping_dev_pub_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
    try {
      await connectDB(mongoUriForDatabase(devUri, isolation));
      if (mongoose.connection.name !== isolation)
        throw new Error("Live smoke database isolation failed");
      await initializeCoreIndexes();
      const company = await companyRepository.create({ slug: companySlug, name: companyName });
      const source = await sourceRepository.create({
        companyId: company.id,
        provider: "greenhouse",
        externalKey: board.data,
        pollingIntervalSeconds: options.GREENHOUSE_SMOKE_POLL_SECONDS,
        isEnabled: false,
      });
      await sourceRepository.enable(source.id);
      const collector = createGreenhouseCollector({
        timeoutMs: 12_000,
        maxResponseBytes: options.GREENHOUSE_SMOKE_MAX_RESPONSE_BYTES,
        concurrency: 1,
        requestsPerMinute: 1,
        maxJobs: options.GREENHOUSE_SMOKE_MAX_JOBS,
      });
      await withGreenhousePipeline(
        redis,
        collector,
        async (runNext) => {
          let prior: Awaited<ReturnType<typeof listSourceIdentities>> = new Map();
          for (let poll = 1; poll <= 2; poll++) {
            const log = await runNext(
              source.id,
              options.GREENHOUSE_SMOKE_RUN_TIMEOUT_MS,
              options.GREENHOUSE_SMOKE_POLL_SECONDS * 1000,
            );
            const seen = await listSourceIdentities(
              source.id,
              options.GREENHOUSE_SMOKE_MAX_JOBS * 2,
            );
            console.info(
              JSON.stringify({
                poll,
                runId: log.runId,
                status: log.status,
                complete: log.snapshotComplete,
                collected: log.fetchedCount,
                persisted: seen.size,
                inserted: log.insertedCount,
                updated: log.updatedCount,
                unchanged: log.unchangedCount,
                stale: log.staleCount ?? 0,
                failed: log.failedCount,
                error: log.error,
              }),
            );
            expect(log).toMatchObject({ status: "succeeded", snapshotComplete: true });
            expect(seen.size).toBe(prior.size + log.insertedCount);
            for (const [id, identity] of prior) expect(seen.get(id)).toEqual(identity);
            prior = seen;
          }
        },
        { reportProgress: true },
      );
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      try {
        try {
          if (mongoose.connection.name === isolation && mongoose.connection.readyState === 1)
            await mongoose.connection.dropDatabase();
        } finally {
          await disconnectDB();
        }
      } catch {
        if (!failed) throw new Error("Isolated smoke database cleanup failed");
        console.warn("Isolated smoke database cleanup failed after a collection error");
      }
    }
  },
  1_560_000,
);
