import { PassThrough } from "node:stream";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ClientRequest } from "node:http";
import type { RequestOptions } from "node:https";
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CollectionError,
  detectGreenhouse,
  jsonCatalog,
  CollectorRegistry,
  createGreenhouseCollector,
  createProductionCollectorRegistry,
  createSecureJsonTransport,
  greenhouseEndpoint,
  isPublicProviderAddress,
} from "@careerping/collectors";
import { workerSchema } from "@careerping/config";
import { hashJobContent, sourceLogRepository, sourceRepository } from "@careerping/database";
import {
  collectionPayloadSchema,
  collectionProducer,
  collectionWindowId,
  processingJobId,
  processingPayloadSchema,
  type CollectionPayload,
} from "@careerping/queues";
import { MAX_SNAPSHOT_BYTES, MAX_SNAPSHOT_JOBS, type SourceDto } from "@careerping/shared";
import type { Job } from "bullmq";
import { collectionProcessor } from "../../src/processors/collection.processor.js";
import { scheduleDueCollections } from "../../src/schedulers/collection.scheduler.js";
import { prepareManifest } from "../../src/services/collection/collection.service.js";
import { drainWorkerResources, withinDeadline } from "../../src/utils/shutdown.js";

import { parseGreenhouseJson } from "../../../../packages/collectors/src/schemas/greenhouse.schema.js";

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
    expect(processingPayloadSchema.safeParse({ ...processing, index: 500 }).success).toBe(true);
    expect(
      processingPayloadSchema.safeParse({ ...processing, index: MAX_SNAPSHOT_JOBS }).success,
    ).toBe(false);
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

  it("loads the compiled database and collector packages using native Node ESM", () => {
    expect(() =>
      execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          "await import('@careerping/database'); await import('@careerping/collectors')",
        ],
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

const greenhouseOptions = {
  timeoutMs: 1000,
  maxResponseBytes: 1024,
  concurrency: 1,
  requestsPerMinute: 60,
  maxJobs: 500,
};
const greenhouseContext = {
  source,
  collectionRunId: runId,
  correlationId: runId,
  signal: new AbortController().signal,
};
const greenhousePost = {
  id: 123,
  internal_job_id: 321,
  title: "Engineer",
  updated_at: "2026-01-01T10:00:00+05:30",
  absolute_url: "https://example.test/jobs?utm_source=tracking&gh_jid=123",
};
function greenhouseFixture(jobs: unknown[], total = jobs.length) {
  return createGreenhouseCollector(greenhouseOptions, {
    async read() {
      return { jobs, meta: { total } };
    },
  });
}

describe("Greenhouse configuration and normalization", () => {
  it("resolves Greenhouse in the production registry and builds a fixed endpoint", () => {
    expect(
      createProductionCollectorRegistry(greenhouseOptions).resolve("greenhouse").provider,
    ).toBe("greenhouse");
    expect(() => createProductionCollectorRegistry(greenhouseOptions).resolve("lever")).toThrow(
      "unsupported_provider",
    );
    expect(greenhouseEndpoint(source).href).toBe(
      "https://boards-api.greenhouse.io/v1/boards/board/jobs?content=true",
    );
    expect(() => greenhouseEndpoint({ ...source, endpointUrl: "https://example.test" })).toThrow(
      "invalid_configuration",
    );
    expect(() =>
      greenhouseEndpoint({ ...source, providerConfig: { boardIdentifier: "other" } }),
    ).toThrow("invalid_configuration");
  });
  it.each([
    "../board",
    "board%2fjobs",
    "board?x=y",
    "board.example",
    " board",
    "",
    "a".repeat(101),
  ])("rejects an invalid board token %#", (externalKey) => {
    expect(() => greenhouseEndpoint({ ...source, externalKey })).toThrow("invalid_configuration");
  });
  it("maps provider identity, offices, timestamps, and safe text", async () => {
    const board = await greenhouseFixture([
      {
        ...greenhousePost,
        content:
          "&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;&lt;script&gt;bad()&lt;/script&gt;&lt;img src=x onerror=bad()&gt;",
        departments: [
          { id: 9, name: "Other" },
          { id: 3, name: "Engineering" },
        ],
        offices: [{ id: 7, name: "London", location: "London, UK" }],
        requisition_id: "req-1",
        location: { name: "United Kingdom" },
        metadata: [{ name: "private_fields", value: "discarded" }],
      },
    ]).collect(greenhouseContext);
    expect(board.completeness).toBe("complete");
    expect(board.jobs[0]).toMatchObject({
      companyId,
      sourceId,
      externalId: "123",
      title: "Engineer",
      description: "Hello & welcome",
      department: "Engineering",
      location: "United Kingdom",
      observedAt: board.observedAt.toISOString(),
      providerUpdatedAt: "2026-01-01T04:30:00.000Z",
      canonicalUrl: "https://example.test/jobs?gh_jid=123",
      sourceMetadata: {
        departmentId: "3",
        requisitionId: "req-1",
        offices: [{ id: "7", name: "London", location: "London, UK" }],
      },
    });
    const job = board.jobs[0];
    if (!job) throw new Error("Expected normalized job");
    expect(job.publishedAt).toBeUndefined();
    expect(job.applyUrl).toBeUndefined();
    expect(job.country).toBeUndefined();
    expect(hashJobContent(job)).toBe(
      hashJobContent({
        ...job,
        observedAt: new Date().toISOString(),
        providerUpdatedAt: "2026-01-02T00:00:00Z",
      }),
    );
  });
  it("supports explicit publication dates, direct hosted applications and missing optional fields", async () => {
    const result = await greenhouseFixture([
      {
        ...greenhousePost,
        first_published: "2025-12-01T00:00:00Z",
        absolute_url: "https://job-boards.greenhouse.io/board/jobs/123?gh_jid=123",
      },
    ]).collect(greenhouseContext);
    expect(result.jobs[0]).toMatchObject({
      publishedAt: "2025-12-01T00:00:00.000Z",
      applyUrl: "https://job-boards.greenhouse.io/board/jobs/123?gh_jid=123",
    });
  });
  it("distinguishes empty and incomplete boards and excludes prospect posts", async () => {
    await expect(greenhouseFixture([]).collect(greenhouseContext)).resolves.toMatchObject({
      completeness: "complete",
      jobs: [],
    });
    await expect(greenhouseFixture([], 1).collect(greenhouseContext)).resolves.toMatchObject({
      completeness: "partial",
      jobs: [],
    });
    await expect(
      greenhouseFixture([{ ...greenhousePost, internal_job_id: null }]).collect(greenhouseContext),
    ).resolves.toMatchObject({ completeness: "complete", jobs: [] });
  });
  it.each([
    [[{ id: 1 }]],
    [[{ ...greenhousePost, id: Number.MAX_SAFE_INTEGER + 1 }]],
    [[greenhousePost, greenhousePost]],
    [[{ ...greenhousePost, absolute_url: "javascript:alert(1)" }]],
  ])("fails a malformed or ambiguous snapshot %#", async (jobs) => {
    await expect(greenhouseFixture(jobs).collect(greenhouseContext)).rejects.toThrow(
      "provider_response_invalid",
    );
  });
  it("rejects a source post ID whose fractional spelling would round to a safe integer", async () => {
    const rounded = parseGreenhouseJson(
      JSON.stringify(greenhousePost).replace('"id":123', '"id":9007199254740991.1'),
    );
    await expect(greenhouseFixture([rounded]).collect(greenhouseContext)).rejects.toThrow(
      "provider_response_invalid",
    );
  });
  it("fails boards above count or byte capacity", async () => {
    await expect(greenhouseFixture([], 501).collect(greenhouseContext)).rejects.toThrow(
      "snapshot_capacity_exceeded",
    );
    const posts = Array.from({ length: Math.ceil(MAX_SNAPSHOT_BYTES / 96_000) }, (_, index) => ({
      ...greenhousePost,
      id: index + 1,
      content: "x".repeat(96_000),
    }));
    await expect(greenhouseFixture(posts).collect(greenhouseContext)).rejects.toThrow(
      "snapshot_capacity_exceeded",
    );
  });
  it.each([0, 32, 500, 501, 727, 1000, 1500, MAX_SNAPSHOT_JOBS])(
    "validates and normalizes the entire %i-post fixture",
    async (count) => {
      const posts = Array.from({ length: count }, (_, index) => ({
        ...greenhousePost,
        id: index + 1,
      }));
      const collector = createGreenhouseCollector(
        { ...greenhouseOptions, maxJobs: MAX_SNAPSHOT_JOBS },
        {
          async read() {
            return { jobs: posts, meta: { total: count } };
          },
        },
      );
      const snapshot = await collector.collect(greenhouseContext);
      expect(snapshot.completeness).toBe("complete");
      expect(snapshot.jobs).toHaveLength(count);
      expect(new Set(snapshot.jobs.map(({ externalId }) => externalId)).size).toBe(count);
    },
  );

  it("rejects contradictory provider totals and duplicates separated by chunk boundaries", async () => {
    await expect(greenhouseFixture([greenhousePost], 0).collect(greenhouseContext)).rejects.toThrow(
      "provider_response_invalid",
    );
    const posts = Array.from({ length: 727 }, (_, index) => ({
      ...greenhousePost,
      id: index === 726 ? 1 : index + 1,
    }));
    const collector = createGreenhouseCollector(
      { ...greenhouseOptions, maxJobs: 1000 },
      {
        async read() {
          return { jobs: posts, meta: { total: posts.length } };
        },
      },
    );
    await expect(collector.collect(greenhouseContext)).rejects.toThrow("provider_response_invalid");
  });

  it("rejects an individual observation that cannot fit the processing envelope", async () => {
    await expect(
      greenhouseFixture([{ ...greenhousePost, content: "😀".repeat(50_000) }]).collect(
        greenhouseContext,
      ),
    ).rejects.toThrow("snapshot_capacity_exceeded");
  });

  it("cancels cooperatively and distinguishes a request deadline", async () => {
    const read = vi.fn(
      (_url: URL, signal: AbortSignal) =>
        new Promise<unknown>((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    );
    const controller = new AbortController();
    const collection = createGreenhouseCollector(greenhouseOptions, { read }).collect({
      ...greenhouseContext,
      signal: controller.signal,
    });
    controller.abort();
    await expect(collection).rejects.toThrow("collection_interrupted");
    await expect(
      createGreenhouseCollector({ ...greenhouseOptions, timeoutMs: 10 }, { read }).collect(
        greenhouseContext,
      ),
    ).rejects.toThrow("provider_timeout");
  });
});

function transportFixture({
  status = 200,
  body = "{}",
  headers = {},
  maxResponseBytes = 128,
  complete = true,
}: {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
  maxResponseBytes?: number;
  complete?: boolean;
} = {}) {
  const send = vi.fn((options: RequestOptions, receive: (response: IncomingMessage) => void) => {
    const response = Object.assign(new PassThrough(), {
      statusCode: status,
      headers: { "content-type": "application/json", ...headers },
      complete,
    });
    const fake = Object.assign(new EventEmitter(), {
      end() {
        receive(response as unknown as IncomingMessage);
        response.end(Buffer.from(body));
      },
    });
    void options;
    return fake as unknown as ClientRequest;
  });
  const resolve = vi.fn(async () => [{ address: "8.8.8.8", family: 4 }]);
  const transport = createSecureJsonTransport(
    { allowedHosts: ["boards-api.greenhouse.io"], maxResponseBytes },
    { resolve, send },
  );
  return { transport, send, resolve };
}

describe("HTTPS provider transport", () => {
  it.each([
    "0.0.0.0",
    "10.0.0.1",
    "100.100.100.200",
    "127.0.0.1",
    "169.254.169.254",
    "168.63.129.16",
    "172.16.0.1",
    "192.168.1.1",
    "198.18.0.1",
    "203.0.113.4",
    "224.0.0.1",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:8.8.8.8",
    "fc00::1",
    "fe80::1",
    "ff02::1",
    "2001:db8::1",
    "2002:7f00:1::1",
  ])("rejects non-eligible address %s", (address) => {
    expect(isPublicProviderAddress(address)).toBe(false);
  });
  it("pins the socket lookup and preserves TLS hostname verification", async () => {
    const { transport, send, resolve } = transportFixture();
    await expect(
      transport.read(greenhouseEndpoint(source), greenhouseContext.signal),
    ).resolves.toEqual({});
    expect(resolve).toHaveBeenCalledTimes(1);
    const options = send.mock.calls[0]?.[0];
    expect(options).toMatchObject({
      hostname: "boards-api.greenhouse.io",
      servername: "boards-api.greenhouse.io",
      rejectUnauthorized: true,
      agent: false,
      port: 443,
    });
    const callback = vi.fn();
    options?.lookup?.("boards-api.greenhouse.io", { all: true }, callback);
    expect(callback).toHaveBeenCalledWith(null, [{ address: "8.8.8.8", family: 4 }]);
    expect(isPublicProviderAddress("2606:4700::1111")).toBe(true);
  });
  it("accepts the configured response byte limit and rejects the next byte regardless of headers", async () => {
    const limit = 16 * 1024 * 1024;
    const body = '"' + "x".repeat(limit - 2) + '"';
    const exact = transportFixture({ body, maxResponseBytes: limit });
    const above = transportFixture({
      body: body + " ",
      maxResponseBytes: limit,
      headers: { "content-length": String(limit) },
    });
    const accepted = await exact.transport.read(
      greenhouseEndpoint(source),
      greenhouseContext.signal,
    );
    expect(accepted).toHaveLength(limit - 2);
    await expect(
      above.transport.read(greenhouseEndpoint(source), greenhouseContext.signal),
    ).rejects.toThrow("provider_response_too_large");
  });

  it("rejects excessive JSON nesting before parsing", async () => {
    const body = "[".repeat(65) + "0" + "]".repeat(65);
    await expect(
      transportFixture({ body, maxResponseBytes: 1024 }).transport.read(
        greenhouseEndpoint(source),
        greenhouseContext.signal,
      ),
    ).rejects.toThrow("provider_response_invalid");
  });

  it("rejects a mixed DNS answer before opening a connection", async () => {
    const { transport, send, resolve } = transportFixture();
    resolve.mockResolvedValueOnce([
      { address: "8.8.8.8", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]);
    await expect(
      transport.read(greenhouseEndpoint(source), greenhouseContext.signal),
    ).rejects.toThrow("provider_address_rejected");
    expect(send).not.toHaveBeenCalled();
  });
  it.each([
    "https://boards-api.greenhouse.io.example.test",
    "https://user:password@boards-api.greenhouse.io",
    "http://boards-api.greenhouse.io",
    "https://boards-api.greenhouse.io:8443",
  ])("rejects unsafe URL %# before DNS", async (url) => {
    const { transport, resolve } = transportFixture();
    await expect(transport.read(new URL(url), greenhouseContext.signal)).rejects.toThrow(
      "invalid_configuration",
    );
    expect(resolve).not.toHaveBeenCalled();
  });
  it.each([
    [302, "provider_redirect_rejected", false],
    [404, "provider_board_not_found", false],
    [429, "provider_rate_limited", true],
    [503, "provider_unavailable", true],
    [500, "provider_unavailable", true],
  ] as const)(
    "classifies HTTP %i without retrying in the transport",
    async (status, code, retryable) => {
      const { transport, send } = transportFixture({
        status,
        headers: { location: "https://example.test", "retry-after": "60" },
      });
      const result = transport.read(greenhouseEndpoint(source), greenhouseContext.signal);
      await expect(result).rejects.toMatchObject({ code, retryable });
      if (status === 429 || status === 503) {
        await expect(result).rejects.toBeInstanceOf(CollectionError);
        await expect(result).rejects.toMatchObject({ retryAt: expect.any(Number) });
      }
      expect(send).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    [{ body: "{broken" }, "provider_response_invalid"],
    [{ body: "oversized", maxResponseBytes: 8 }, "provider_response_too_large"],
    [{ headers: { "content-encoding": "gzip" } }, "provider_response_invalid"],
    [{ complete: false }, "provider_unavailable"],
    [{ headers: { "content-type": "text/html" } }, "provider_response_invalid"],
  ] as const)("rejects unsafe, oversized, or truncated bodies %#", async (options, code) => {
    await expect(
      transportFixture(options).transport.read(
        greenhouseEndpoint(source),
        greenhouseContext.signal,
      ),
    ).rejects.toThrow(code);
  });
});

describe("authorized catalog detection", () => {
  const input = { name: "Synthetic Example", slug: "Synthetic_Example" };
  it.each(["boards.greenhouse.io", "job-boards.greenhouse.io"])("recognizes %s", (host) => {
    expect(
      detectGreenhouse({ ...input, careerUrl: "https://" + host + "/board-1/" }),
    ).toMatchObject({ slug: "synthetic-example", board: "board-1", provider: "greenhouse" });
  });
  it.each([
    "http://boards.greenhouse.io/example",
    "https://boards.greenhouse.io.evil.test/example",
    "https://evil@boards.greenhouse.io/example",
    "https://boards.greenhouse.io:443/example",
    "https://127.0.0.1/example",
    "https://[::1]/example",
    "https://boards.greenhouse.io/../example",
    "https://boards.greenhouse.io/%2e%2e/example",
    "https://boards.greenhouse.io/example?key=token",
    "https://boards.greenhouse.io/example/jobs/12",
    "https://boards.greenhouse.io/-bad",
    "https://boards.greenhouse.io/development-fixture-board",
    "https://example.org/board",
    "bad",
  ])("rejects %s without probing", (careerUrl) => {
    expect(detectGreenhouse({ ...input, careerUrl })).toBeNull();
  });
  it("rejects unsafe catalog locations and embedded approval fields", () => {
    for (const location of [
      "http://example.org/feed",
      "https://127.1/feed",
      "https://localhost/feed",
      "https://user@host.test/feed",
      "https://host.test/feed?secret=1",
      "relative.json",
    ])
      expect(() => jsonCatalog(location)).toThrow();
    expect(
      detectGreenhouse({
        ...input,
        careerUrl: "https://boards.greenhouse.io/example",
        collection: true,
      }),
    ).toBeNull();
  });
  it("requires an operator policy for either discovery role", () => {
    const input = { MONGODB_URI: "mongodb://localhost/test", REDIS_URL: "redis://localhost:6380" };
    expect(workerSchema.parse(input).SOURCE_DISCOVERY_WORKER_ENABLED).toBe(false);
    expect(
      workerSchema.safeParse({ ...input, SOURCE_DISCOVERY_SCHEDULER_ENABLED: "true" }).success,
    ).toBe(false);
    expect(
      workerSchema.safeParse({ ...input, SOURCE_DISCOVERY_WORKER_ENABLED: "true" }).success,
    ).toBe(false);
  });
});
