import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CollectorRegistry } from "@careerping/collectors";
import { workerSchema } from "@careerping/config";
import { sourceLogRepository, sourceRepository } from "@careerping/database";
import {
  collectionPayloadSchema,
  collectionProducer,
  collectionWindowId,
  processingJobId,
  processingPayloadSchema,
  type CollectionPayload,
} from "@careerping/queues";
import type { SourceDto } from "@careerping/shared";
import type { Job } from "bullmq";
import { collectionProcessor } from "../../src/processors/collection.processor.js";
import { scheduleDueCollections } from "../../src/schedulers/collection.scheduler.js";
import { prepareManifest } from "../../src/services/collection/collection.service.js";
import { drainWorkerResources, withinDeadline } from "../../src/utils/shutdown.js";

const sourceId = "aaaaaaaaaaaaaaaaaaaaaaaa";
const companyId = "bbbbbbbbbbbbbbbbbbbbbbbb";
const date = new Date("2026-01-01T00:00:00.000Z");
const source: SourceDto = {
  id: sourceId,
  companyId,
  provider: "greenhouse",
  externalKey: "board",
  isEnabled: true,
  pollingIntervalSeconds: 60,
  consecutiveFailures: 0,
  status: "unknown",
  createdAt: date.toISOString(),
  updatedAt: date.toISOString(),
};
const runId = collectionWindowId(sourceId, date);
const payload: CollectionPayload = {
  sourceId,
  collectionRunId: runId,
  trigger: "scheduled",
  scheduledAt: date.toISOString(),
  correlationId: runId,
  payloadVersion: 1,
};
const item = { sourceId, companyId, externalId: "1", title: "Fixture job" };
const enqueue = () => vi.fn(async () => undefined);
const options = () => ({
  intervalMs: 1000,
  batchSize: 10,
  collection: { enqueue: enqueue() },
  processing: { enqueue: enqueue() },
  collectionState: vi.fn(async () => "unknown"),
  processingState: vi.fn(async () => "unknown"),
});

afterEach(() => vi.restoreAllMocks());

describe("versioned queue contracts", () => {
  it("rejects unknown fields, unsupported versions and mismatched observations", async () => {
    expect(collectionPayloadSchema.safeParse(payload).success).toBe(true);
    expect(collectionPayloadSchema.safeParse({ ...payload, payloadVersion: 2 }).success).toBe(
      false,
    );
    expect(collectionPayloadSchema.safeParse({ ...payload, secret: "ignored" }).success).toBe(
      false,
    );
    const processing = {
      sourceId,
      collectionRunId: runId,
      correlationId: runId,
      payloadVersion: 1,
      scheduledAt: date.toISOString(),
      index: 0,
      observedAt: date.toISOString(),
      job: { ...item, observedAt: date.toISOString() },
    };
    expect(processingPayloadSchema.safeParse(processing).success).toBe(true);
    expect(processingPayloadSchema.safeParse({ ...processing, index: 500 }).success).toBe(false);
    expect(
      processingPayloadSchema.safeParse({
        ...processing,
        job: { ...processing.job, sourceId: companyId },
      }).success,
    ).toBe(false);
    expect(
      processingPayloadSchema.safeParse({
        ...processing,
        job: { ...processing.job, description: "😀".repeat(50_000) },
      }).success,
    ).toBe(false);
  });

  it("uses distinct deterministic run and processing identities", async () => {
    expect(collectionWindowId(sourceId, new Date(payload.scheduledAt))).toBe(runId);
    expect(collectionWindowId(sourceId, new Date(date.getTime() + 1))).not.toBe(runId);
    expect(collectionWindowId(companyId, date)).not.toBe(runId);
    expect(processingJobId(runId, 1)).not.toBe(processingJobId(runId, 2));
    const add = vi.fn(async () => undefined);
    const queue = { add } as unknown as Parameters<typeof collectionProducer>[0];
    await collectionProducer(queue).enqueue(payload);
    expect(add).toHaveBeenCalledWith("collect", payload, { jobId: runId });
    await expect(
      collectionProducer(queue).enqueue({ ...payload, collectionRunId: "bad" }),
    ).rejects.toThrow();
  });

  it("loads the compiled database package using native Node ESM", () => {
    expect(() =>
      execFileSync(
        process.execPath,
        ["--input-type=module", "-e", "await import('@careerping/database')"],
        { stdio: "pipe" },
      ),
    ).not.toThrow();
  });

  it("defaults all roles to disabled and rejects ambiguous flags", () => {
    const input = { MONGODB_URI: "mongodb://localhost/local", REDIS_URL: "redis://localhost:6380" };
    const env = workerSchema.parse(input);
    expect([
      env.COLLECTION_SCHEDULER_ENABLED,
      env.COLLECTION_WORKER_ENABLED,
      env.PROCESSING_WORKER_ENABLED,
    ]).toEqual([false, false, false]);
    expect(workerSchema.safeParse({ ...input, COLLECTION_WORKER_ENABLED: "1" }).success).toBe(
      false,
    );
  });
});

describe("collection orchestration", () => {
  it("preserves partial completeness and rejects duplicated external IDs", () => {
    const snapshot = { observedAt: date, completeness: "partial" as const, jobs: [item] };
    expect(prepareManifest(payload, source, snapshot)).toMatchObject({
      completeness: "partial",
      receipts: ["pending"],
    });
    expect(() => prepareManifest(payload, source, { ...snapshot, jobs: [item, item] })).toThrow(
      "invalid_snapshot",
    );
  });

  it("does not resolve a collector for a disabled source", async () => {
    const registry = new CollectorRegistry();
    const resolve = vi.spyOn(registry, "resolve");
    vi.spyOn(sourceRepository, "getCollectionWindow").mockResolvedValue({
      isEnabled: false,
      collectionWindow: {
        scheduledAt: date,
        reservedAt: date,
        reviewAt: date,
        deadline: new Date(Date.now() + 10000),
      },
    } as Awaited<ReturnType<typeof sourceRepository.getCollectionWindow>>);
    vi.spyOn(sourceLogRepository, "startRun").mockResolvedValue({ status: "running" } as Awaited<
      ReturnType<typeof sourceLogRepository.startRun>
    >);
    const finalize = vi.spyOn(sourceLogRepository, "finalizeWindow").mockResolvedValue(true);
    await collectionProcessor(
      registry,
      { enqueue: enqueue() },
      3,
    )({ id: runId, data: payload } as Job<unknown>);
    expect(finalize).toHaveBeenCalledWith(sourceId, runId, date);
    expect(resolve).not.toHaveBeenCalled();
  });

  it("reports unsupported providers as permanent operational errors", () => {
    expect(() => new CollectorRegistry().resolve("greenhouse")).toThrow(
      expect.objectContaining({ code: "unsupported_provider", retryable: false }),
    );
  });

  it("recovers the same window after queue enqueue fails", async () => {
    const candidate = { id: sourceId, dueAt: date, window: undefined };
    vi.spyOn(sourceRepository, "listCollectionCandidates").mockResolvedValue([
      candidate,
    ] as unknown as Awaited<ReturnType<typeof sourceRepository.listCollectionCandidates>>);
    const window = {
      scheduledAt: date,
      reservedAt: date,
      reviewAt: date,
      deadline: new Date(Date.now() + 10_000),
    };
    vi.spyOn(sourceRepository, "reserveCollectionWindow").mockResolvedValue(window);
    vi.spyOn(sourceRepository, "getCollectionWindow").mockResolvedValue({
      isEnabled: true,
      collectionWindow: window,
    } as Awaited<ReturnType<typeof sourceRepository.getCollectionWindow>>);
    vi.spyOn(sourceLogRepository, "getExecution").mockResolvedValue(null);
    vi.spyOn(sourceLogRepository, "startRun").mockResolvedValue({ status: "running" } as Awaited<
      ReturnType<typeof sourceLogRepository.startRun>
    >);
    const config = options();
    config.collection.enqueue.mockRejectedValueOnce(new Error("redis unavailable"));
    await scheduleDueCollections(config);
    await scheduleDueCollections(config);
    expect(config.collection.enqueue.mock.calls).toEqual([[payload], [payload]]);
  });
});

describe("worker shutdown", () => {
  it("waits for the scheduler and active jobs before closing dependencies", async () => {
    const calls: string[] = [];
    let finish = () => {};
    const active = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const draining = drainWorkerResources(
      async () => {
        calls.push("scheduler");
      },
      [
        {
          async close() {
            calls.push("worker");
            await active;
          },
        },
      ],
      [
        {
          async close() {
            calls.push("queue");
          },
        },
      ],
      async () => {
        calls.push("database");
      },
    );
    await vi.waitFor(() => expect(calls).toEqual(["scheduler", "worker"]));
    finish();
    await draining;
    expect(calls).toEqual(["scheduler", "worker", "queue", "database"]);
  });

  it("bounds the wait and preserves dependencies after a worker drain failure", async () => {
    const disconnect = vi.fn(async () => undefined);
    const queues = [{ close: disconnect }];
    await expect(
      drainWorkerResources(
        async () => {},
        [
          {
            async close() {
              throw new Error("active");
            },
          },
        ],
        queues,
        disconnect,
      ),
    ).rejects.toThrow("worker_drain_failed");
    expect(disconnect).not.toHaveBeenCalled();
    await expect(withinDeadline(new Promise(() => {}), 5)).rejects.toThrow("deadline_exceeded");
  });
});
