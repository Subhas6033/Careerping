import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Worker } from "bullmq";
import {
  QUEUE_NAMES,
  collectionProducer,
  collectionWindowId,
  createCollectionQueue,
  createProcessingQueue,
  createQueueEvents,
  processingJobId,
  processingProducer,
  queueOptions,
  type ProcessingPayload,
} from "@careerping/queues";
import { createQueueClient } from "@careerping/redis";

const url = process.env.TEST_REDIS_URL;
const prefix = `careerping-test-${randomUUID()}`;
const policy = { attempts: 2, backoffMs: 100, retentionCount: 100, retentionSeconds: 3600 };
const sourceId = "aaaaaaaaaaaaaaaaaaaaaaaa";
const observedAt = "2026-01-01T00:00:00.000Z";
const collectionRunId = collectionWindowId(sourceId, new Date(observedAt));

describe.skipIf(!url)("isolated Redis queues (requires TEST_REDIS_URL)", () => {
  let producer: ReturnType<typeof createQueueClient> | undefined;
  let consumer: ReturnType<typeof createQueueClient> | undefined;
  let eventsClient: ReturnType<typeof createQueueClient> | undefined;
  let collection: ReturnType<typeof createCollectionQueue> | undefined;
  let processing: ReturnType<typeof createProcessingQueue> | undefined;
  let worker: Worker<unknown, void> | undefined;
  let events: ReturnType<typeof createQueueEvents> | undefined;

  beforeAll(async () => {
    if (!url) throw new Error("TEST_REDIS_URL is required");
    producer = createQueueClient(url, "producer");
    collection = createCollectionQueue(queueOptions(producer, prefix, policy));
    processing = createProcessingQueue(queueOptions(producer, prefix, policy));
    collection.on("error", () => {});
    processing.on("error", () => {});
    await Promise.all([collection.waitUntilReady(), processing.waitUntilReady()]);
  });

  afterAll(async () => {
    try {
      await worker?.close();
      await events?.close();
      for (const queue of [collection, processing]) {
        if (!queue) continue;
        try {
          await queue.obliterate({ force: true });
        } finally {
          await queue.close();
        }
      }
    } finally {
      producer?.disconnect();
      consumer?.disconnect();
      eventsClient?.disconnect();
    }
  });

  it("deduplicates concurrent producer requests in the same window", async () => {
    if (!collection) throw new Error("Queue did not initialize");
    const producer = collectionProducer(collection);
    const payload = {
      sourceId,
      collectionRunId,
      correlationId: collectionRunId,
      scheduledAt: observedAt,
      trigger: "scheduled",
      payloadVersion: 1,
    } as const;
    await Promise.all(Array.from({ length: 8 }, () => producer.enqueue(payload)));
    expect(await collection.getWaitingCount()).toBe(1);
    expect((await collection.getJob(collectionRunId))?.data).toEqual(payload);
  });

  it("retries a transient worker failure and reports the completion event", async () => {
    if (!processing || !url) throw new Error("Queue did not initialize");
    const eventsSeen: string[] = [];
    eventsClient = createQueueClient(url, "events");
    events = createQueueEvents(
      QUEUE_NAMES.PROCESSING,
      { connection: eventsClient, prefix },
      (event) => eventsSeen.push(event),
    );
    await events.waitUntilReady();

    consumer = createQueueClient(url, "worker");
    let calls = 0;
    worker = new Worker<unknown, void>(
      QUEUE_NAMES.PROCESSING,
      async () => {
        calls += 1;
        if (calls === 1) throw new Error("fixture_transient_failure");
      },
      { connection: consumer, prefix },
    );
    worker.on("error", () => {});
    await worker.waitUntilReady();
    const payload: ProcessingPayload = {
      sourceId,
      collectionRunId,
      correlationId: collectionRunId,
      payloadVersion: 1,
      index: 0,
      scheduledAt: observedAt,
      observedAt,
      job: {
        sourceId,
        companyId: "bbbbbbbbbbbbbbbbbbbbbbbb",
        externalId: "one",
        title: "Fixture",
        observedAt,
      },
    };
    await processingProducer(processing).enqueue(payload);
    const id = processingJobId(collectionRunId, 0);
    await expect.poll(() => processing?.getJobState(id), { timeout: 10_000 }).toBe("completed");
    await expect.poll(() => eventsSeen, { timeout: 10_000 }).toContain("completed");
    expect(calls).toBe(2);
    expect((await processing.getJob(id))?.attemptsMade).toBe(2);
  }, 15_000);
});
