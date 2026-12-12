import { createHash, randomUUID } from "node:crypto";
import {
  discoveredJobSchema,
  MAX_PROCESSING_PAYLOAD_BYTES,
  MAX_SNAPSHOT_BYTES,
  MAX_SNAPSHOT_CHUNK_BYTES,
  MAX_SNAPSHOT_CHUNK_JOBS,
  MAX_SNAPSHOT_JOBS,
  type ProcessingPayload,
} from "@careerping/shared";
import mongoose, { Types } from "mongoose";
import { InactiveCollectionWindowError, jobRepository } from "./job.repository.js";
import { sourceRepository } from "./source.repository.js";
import { Source, grantActive } from "../models/source.model.js";
import {
  SnapshotChunk,
  SourceLog,
  SourceLogStatus,
  type CollectionManifest,
  type SourceLogRecord,
  type SnapshotChunkDescriptor,
} from "../models/source-log.model.js";
import { decodeJobCursor, encodeJobCursor, parsePagination } from "../utils/pagination.js";
import { parseObjectId } from "../utils/object-id.js";
import { sanitizeError } from "../utils/safe-error.js";
import { isDuplicateKeyError } from "../utils/duplicate-key.js";

const majorityWrite = { writeConcern: { w: "majority" } } as const;
const transactionOptions = {
  ...majorityWrite,
  readConcern: { level: "snapshot" },
} as const;

const CHUNK_RETENTION_MS = 2 * 60 * 60 * 1000;
const DISPATCH_MAX_BYTES = 4 * 1024 * 1024;
type PreparedManifest = Pick<CollectionManifest, "observedAt" | "completeness"> & {
  jobs: string[];
};

function* splitSnapshot(manifest: PreparedManifest, sourceId: string) {
  const ids = new Set<string>();
  let sequence = 0;
  let start = 0;
  let bytes = 0;
  let totalBytes = 0;
  let jobs: string[] = [];
  const observedAt = manifest.observedAt.toISOString();
  for (const serialized of manifest.jobs) {
    const size = Buffer.byteLength(serialized);
    totalBytes += size;
    if (size > MAX_PROCESSING_PAYLOAD_BYTES || totalBytes > MAX_SNAPSHOT_BYTES) {
      throw new RangeError("Snapshot response exceeds manifest capacity");
    }
    const job = discoveredJobSchema.parse(JSON.parse(serialized));
    if (job.sourceId !== sourceId || job.observedAt !== observedAt || ids.has(job.externalId)) {
      throw new TypeError("Invalid or duplicate snapshot observation");
    }
    ids.add(job.externalId);
    if (jobs.length === MAX_SNAPSHOT_CHUNK_JOBS || bytes + size > MAX_SNAPSHOT_CHUNK_BYTES) {
      yield { sequence, start, jobs, encodedBytes: bytes };
      start += jobs.length;
      sequence += 1;
      jobs = [];
      bytes = 0;
    }
    jobs.push(serialized);
    bytes += size;
  }
  if (jobs.length) yield { sequence, start, jobs, encodedBytes: bytes };
}

function pendingExecution(identity: ReturnType<typeof executionIdentity>, token: string) {
  return {
    ...identity,
    status: SourceLogStatus.RUNNING,
    executionToken: token,
    manifest: { $exists: false },
    $expr: { $gt: ["$executionLeaseUntil", "$$NOW"] },
  };
}

export interface ObservationTimings {
  transactionAttempts: number;
  manifestLookupMs: number;
  jobUpsertMs: number;
  receiptAndCounterMs: number;
}

async function measure<T>(
  timings: ObservationTimings | undefined,
  phase: "manifestLookupMs" | "jobUpsertMs" | "receiptAndCounterMs",
  execute: () => Promise<T>,
): Promise<T> {
  if (!timings) return execute();
  const start = performance.now();
  try {
    return await execute();
  } finally {
    timings[phase] += performance.now() - start;
  }
}

export interface SourceLogDto {
  id: string;
  sourceId: string;
  runId: string;
  status: SourceLogRecord["status"];
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
  fetchedCount: number;
  insertedCount: number;
  updatedCount: number;
  unchangedCount: number;
  failedCount: number;
  expiredCount: number;
  staleCount?: number;
  snapshotComplete: boolean;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RunCounters {
  fetchedCount: number;
  insertedCount: number;
  updatedCount: number;
  unchangedCount: number;
  failedCount: number;
  expiredCount: number;
  snapshotComplete?: boolean;
}

export const sourceLogRepository = {
  async getProcessingProgress(sourceId: string, runId: string) {
    const run = await SourceLog.findOne(executionIdentity(sourceId, runId))
      .select(
        "status fetchedCount insertedCount updatedCount unchangedCount staleCount failedCount lastReceiptAt snapshotComplete manifest.receipts",
      )
      .lean();
    if (!run) return null;
    const {
      status,
      fetchedCount,
      insertedCount,
      updatedCount,
      unchangedCount,
      staleCount = 0,
      failedCount,
    } = run;
    const committed = run.manifest
      ? run.manifest.receipts.filter((receipt) => receipt !== "pending").length
      : insertedCount + updatedCount + unchangedCount + staleCount;
    return {
      status,
      expected: fetchedCount,
      sealedManifestCount:
        run.manifest?.receipts.length ??
        (fetchedCount || run.snapshotComplete || status === SourceLogStatus.PARTIALLY_SUCCEEDED
          ? fetchedCount
          : null),
      committed,
      remaining: Math.max(0, fetchedCount - committed),
      insertedCount,
      updatedCount,
      unchangedCount,
      staleCount,
      failedCount,
      lastReceiptAt: run.lastReceiptAt?.toISOString(),
    };
  },

  async getExecution(sourceId: string, runId: string, includeLegacyJobs = true) {
    const query = SourceLog.findOne(executionIdentity(sourceId, runId));
    if (!includeLegacyJobs) query.select("-manifest.jobs");
    return query.lean();
  },

  async claimExecution(
    sourceId: string,
    runId: string,
    now: Date,
    leaseUntil: Date,
    maxAttempts: number,
  ) {
    const token = randomUUID();
    const result = await SourceLog.updateOne(
      {
        ...executionIdentity(sourceId, runId),
        status: SourceLogStatus.RUNNING,
        manifest: { $exists: false },
        $nor: [{ executionAttempts: { $gte: maxAttempts } }],
        $or: [{ executionLeaseUntil: { $lte: now } }, { executionLeaseUntil: { $exists: false } }],
      },
      {
        $set: { executionToken: token, executionLeaseUntil: leaseUntil },
        $inc: { executionAttempts: 1 },
      },
      majorityWrite,
    );
    return result.modifiedCount === 1 ? token : null;
  },

  async releaseExecution(sourceId: string, runId: string, token: string) {
    await SourceLog.updateOne(
      { ...executionIdentity(sourceId, runId), executionToken: token },
      { $unset: { executionToken: 1, executionLeaseUntil: 1 } },
      majorityWrite,
    );
  },

  async publishManifest(
    sourceId: string,
    runId: string,
    token: string,
    manifest: PreparedManifest,
    signal?: AbortSignal,
  ) {
    if (
      manifest.jobs.length > MAX_SNAPSHOT_JOBS ||
      !["complete", "partial"].includes(manifest.completeness)
    ) {
      throw new RangeError("Invalid snapshot capacity or completeness");
    }
    const identity = executionIdentity(sourceId, runId);
    const ownership = pendingExecution(identity, token);
    const generation = { ...identity, generation: token };
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + CHUNK_RETENTION_MS);
    const chunks: SnapshotChunkDescriptor[] = [];
    let encodedBytes = 0;
    for (const { jobs, sequence, start, encodedBytes: size } of splitSnapshot(manifest, sourceId)) {
      signal?.throwIfAborted();
      if (!(await SourceLog.exists(ownership))) return false;
      const digest = createHash("sha256");
      for (const job of jobs) digest.update(job).update("\n");
      const descriptor = {
        sequence,
        start,
        count: jobs.length,
        encodedBytes: size,
        digest: digest.digest("hex"),
      };
      await SnapshotChunk.updateOne(
        { ...generation, sequence },
        { $setOnInsert: { ...generation, ...descriptor, jobs, createdAt, expiresAt } },
        { upsert: true, ...majorityWrite },
      );
      chunks.push(descriptor);
      encodedBytes += size;
    }

    signal?.throwIfAborted();
    const stored = await SnapshotChunk.find(generation)
      .select("sequence start count encodedBytes digest")
      .sort({ sequence: 1 })
      .limit(chunks.length + 1)
      .readConcern("majority")
      .lean();
    if (
      stored.length !== chunks.length ||
      chunks.some((expected, index) => {
        const actual = stored[index];
        return (
          !actual ||
          actual.sequence !== expected.sequence ||
          actual.start !== expected.start ||
          actual.count !== expected.count ||
          actual.encodedBytes !== expected.encodedBytes ||
          actual.digest !== expected.digest
        );
      })
    )
      throw new Error("Snapshot staging did not match the manifest");

    signal?.throwIfAborted();
    const result = await SourceLog.updateOne(
      ownership,
      {
        $set: {
          manifest: {
            observedAt: manifest.observedAt,
            completeness: manifest.completeness,
            generation: token,
            chunks,
            encodedBytes,
            receipts: manifest.jobs.map(() => "pending"),
          },
          fetchedCount: manifest.jobs.length,
        },
        $unset: { executionToken: 1, executionLeaseUntil: 1 },
      },
      majorityWrite,
    );
    return result.modifiedCount === 1;
  },

  async getPendingObservations(sourceId: string, runId: string, limit: number) {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SNAPSHOT_CHUNK_JOBS) {
      throw new RangeError("Invalid dispatch batch size");
    }
    const identity = executionIdentity(sourceId, runId);
    const run = await SourceLog.findOne(identity).select("-manifest.jobs").lean();
    if (!run?.manifest || run.status !== SourceLogStatus.RUNNING) return null;
    const manifest = run.manifest;
    const indexes: number[] = [];
    for (const [index, receipt] of manifest.receipts.entries()) {
      if (receipt === "pending") indexes.push(index);
      if (indexes.length === limit) break;
    }
    const entries: { index: number; job: string }[] = [];
    let bytes = 0;
    const append = (index: number, job: string | undefined) => {
      if (job === undefined) throw new Error("Missing observation in sealed manifest");
      bytes += Buffer.byteLength(job);
      if (bytes > DISPATCH_MAX_BYTES) return false;
      entries.push({ index, job });
      return true;
    };
    if (manifest.generation) {
      let cursor = 0;
      for (const chunk of manifest.chunks ?? []) {
        const index = indexes[cursor];
        if (index === undefined) break;
        if (index >= chunk.start + chunk.count) continue;
        const stored = await SnapshotChunk.findOne({
          ...identity,
          generation: manifest.generation,
          sequence: chunk.sequence,
          digest: chunk.digest,
        })
          .select("jobs")
          .lean();
        while (cursor < indexes.length) {
          const index = indexes[cursor];
          if (index === undefined || index >= chunk.start + chunk.count) break;
          if (!append(index, stored?.jobs[index - chunk.start])) {
            return { observedAt: manifest.observedAt, entries };
          }
          cursor++;
        }
      }
      if (cursor !== indexes.length) throw new Error("Missing chunk in sealed manifest");
    } else if (indexes.length) {
      const legacy = await SourceLog.findOne({ ...identity, status: SourceLogStatus.RUNNING })
        .select("manifest.jobs")
        .lean();
      if (!legacy?.manifest) return null;
      for (const index of indexes) {
        if (!append(index, legacy.manifest.jobs?.[index])) break;
      }
    }
    return { observedAt: manifest.observedAt, entries };
  },

  async persistObservation(payload: ProcessingPayload, scheduledAt: Date) {
    return (await this.persistObservationWithStatus(payload, scheduledAt)).outcome;
  },

  async persistObservationWithStatus(
    payload: ProcessingPayload,
    scheduledAt: Date,
    timings?: ObservationTimings,
  ) {
    return mongoose.connection.transaction(async (session) => {
      const identity = executionIdentity(payload.sourceId, payload.collectionRunId);
      if (timings) timings.transactionAttempts++;
      const run = await measure(timings, "manifestLookupMs", async () =>
        SourceLog.findOne(identity)
          .select({
            status: 1,
            fetchedCount: 1,
            insertedCount: 1,
            updatedCount: 1,
            unchangedCount: 1,
            staleCount: 1,
            "manifest.observedAt": 1,
            "manifest.generation": 1,
            "manifest.chunks": 1,
            "manifest.receipts": { $slice: [payload.index, 1] },
          })
          .session(session)
          .lean(),
      );
      if (!run?.manifest || run.status !== SourceLogStatus.RUNNING) {
        return { outcome: "inactive", ready: false } as const;
      }
      const manifest = run.manifest;
      const receipt = manifest.receipts[0];
      if (!receipt || manifest.observedAt.toISOString() !== payload.observedAt) {
        return { outcome: "invalid", ready: false } as const;
      }
      let storedJob: string | undefined;
      if (manifest.generation) {
        const descriptor = manifest.chunks?.find(
          ({ start, count }) => payload.index >= start && payload.index < start + count,
        );
        if (!descriptor) return { outcome: "invalid", ready: false } as const;
        const chunk = await measure(timings, "manifestLookupMs", async () =>
          SnapshotChunk.findOne({
            ...identity,
            generation: manifest.generation,
            sequence: descriptor.sequence,
            digest: descriptor.digest,
          })
            .select({ jobs: { $slice: [payload.index - descriptor.start, 1] } })
            .session(session)
            .lean(),
        );
        storedJob = chunk?.jobs[0];
      } else {
        const legacy = await measure(timings, "manifestLookupMs", async () =>
          SourceLog.findOne(identity)
            .select({ "manifest.observedAt": 1, "manifest.jobs": { $slice: [payload.index, 1] } })
            .session(session)
            .lean(),
        );
        storedJob = legacy?.manifest?.jobs?.[0];
      }
      if (!storedJob || JSON.stringify(payload.job) !== storedJob) {
        return { outcome: "invalid", ready: false } as const;
      }
      const processed =
        run.insertedCount + run.updatedCount + run.unchangedCount + (run.staleCount ?? 0);
      if (receipt !== "pending")
        return { outcome: "duplicate", ready: processed === run.fetchedCount } as const;

      const input = discoveredJobSchema.parse(JSON.parse(storedJob));
      const observation = await measure(timings, "jobUpsertMs", async () => {
        try {
          return await jobRepository.upsertDiscoveredJob(input, session, scheduledAt);
        } catch (error) {
          if (error instanceof InactiveCollectionWindowError) return null;
          throw error;
        }
      });
      if (!observation) return { outcome: "inactive", ready: false } as const;
      const { outcome } = observation;
      const result = await measure(timings, "receiptAndCounterMs", async () =>
        SourceLog.updateOne(
          {
            ...identity,
            status: SourceLogStatus.RUNNING,
            "manifest.generation": manifest.generation ?? { $exists: false },
            [`manifest.receipts.${payload.index}`]: "pending",
          },
          {
            $set: { [`manifest.receipts.${payload.index}`]: outcome },
            $inc: { [`${outcome}Count`]: 1 },
            $currentDate: { lastReceiptAt: true },
          },
          { session },
        ),
      );
      if (result.modifiedCount !== 1) throw new Error("Processing receipt write conflict");
      return { outcome, ready: processed + 1 === run.fetchedCount };
    }, transactionOptions);
  },

  async finalizeWindow(
    sourceId: string,
    runId: string,
    scheduledAt: Date,
    failure?: {
      status: "failed" | "interrupted";
      code: string;
      pendingIndex?: number;
      requiresMissingManifest?: boolean;
      retryNotBefore?: Date;
    },
  ): Promise<boolean> {
    const identity = executionIdentity(sourceId, runId);
    const finalized = await mongoose.connection.transaction(async (session) => {
      const source = await Source.findOne({
        _id: identity.sourceId,
        "collectionWindow.scheduledAt": scheduledAt,
      })
        .session(session)
        .lean();
      if (!source?.collectionWindow) return null;
      if (!grantActive(source)) source.isEnabled = false;
      const run = await SourceLog.findOne(identity)
        .select("-manifest.jobs")
        .session(session)
        .lean();
      if (!run) return null;
      if (run.status !== SourceLogStatus.RUNNING) {
        const released = await sourceRepository.releaseCollectionWindow(
          sourceId,
          scheduledAt,
          new Date(Date.now() + source.pollingIntervalSeconds * 1000),
          session,
        );
        return released ? { generation: undefined } : null;
      }
      const now = new Date(Math.max(Date.now(), run.startedAt.getTime()));
      if (run.executionLeaseUntil && run.executionLeaseUntil > now) return null;
      const finished =
        run.manifest &&
        run.manifest.receipts.length === run.fetchedCount &&
        run.insertedCount + run.updatedCount + run.unchangedCount + (run.staleCount ?? 0) ===
          run.fetchedCount &&
        run.manifest.receipts.every((value) => value !== "pending");
      if (failure?.requiresMissingManifest && run.manifest) return null;
      if (
        failure?.pendingIndex !== undefined &&
        run.manifest?.receipts[failure.pendingIndex] !== "pending"
      )
        return null;
      const deadline = source.collectionWindow.deadline;
      if (!finished && !failure && source.isEnabled && (!deadline || deadline > now)) return null;

      let status: SourceLogStatus;
      let code: string | undefined;
      if (!source.isEnabled) {
        status = SourceLogStatus.INTERRUPTED;
        code = "source_disabled";
      } else if (finished && run.manifest) {
        const checkedAt = source.lastCheckedAt;
        if (
          run.staleCount ||
          run.manifest.observedAt < run.startedAt ||
          (checkedAt && checkedAt >= run.startedAt)
        ) {
          status = SourceLogStatus.STALE;
        } else {
          status =
            run.manifest.completeness === "complete"
              ? SourceLogStatus.SUCCEEDED
              : SourceLogStatus.PARTIALLY_SUCCEEDED;
          if (status === SourceLogStatus.PARTIALLY_SUCCEEDED) code = "partial_snapshot";
        }
      } else {
        status = failure?.status ?? SourceLogStatus.INTERRUPTED;
        code = failure?.code ?? "run_deadline_exceeded";
      }

      const nextCollectionAt = new Date(
        Math.max(
          now.getTime() + source.pollingIntervalSeconds * 1000,
          failure?.retryNotBefore?.getTime() ?? 0,
        ),
      );
      const observation = { checkedAt: run.startedAt, nextCollectionAt };
      if (status === SourceLogStatus.SUCCEEDED) {
        await sourceRepository.recordSuccess(sourceId, observation, session);
      } else if (
        status === SourceLogStatus.FAILED ||
        status === SourceLogStatus.PARTIALLY_SUCCEEDED ||
        (status === SourceLogStatus.INTERRUPTED && source.isEnabled)
      ) {
        await sourceRepository.recordFailure(
          sourceId,
          observation,
          code ?? "partial_snapshot",
          session,
        );
      }
      if (
        !(await sourceRepository.releaseCollectionWindow(
          sourceId,
          scheduledAt,
          nextCollectionAt,
          session,
        ))
      ) {
        throw new Error("Collection window changed during finalization");
      }
      await SourceLog.updateOne(
        { ...identity, status: SourceLogStatus.RUNNING },
        {
          $set: {
            status,
            completedAt: now,
            durationMs: Math.max(0, now.getTime() - run.startedAt.getTime()),
            snapshotComplete: status === SourceLogStatus.SUCCEEDED,
            ...(status === SourceLogStatus.FAILED && failure?.pendingIndex !== undefined
              ? { failedCount: 1 }
              : {}),
            ...(code ? { error: sanitizeError(code) } : {}),
          },
          $unset: { manifest: 1, executionToken: 1, executionLeaseUntil: 1 },
        },
        { session },
      );
      return { generation: run.manifest?.generation };
    }, transactionOptions);
    if (finalized?.generation) {
      // Cleanup is outside the transaction. A failed delete or process crash falls back to TTL.
      await SnapshotChunk.deleteMany(
        { ...identity, generation: finalized.generation },
        majorityWrite,
      ).catch(() => undefined);
    }
    return finalized !== null;
  },

  async startRun(
    sourceIdValue: string,
    runId: string,
    startedAt = new Date(),
  ): Promise<SourceLogDto> {
    const sourceId = parseObjectId(sourceIdValue, "sourceId");
    const normalizedRunId = validateRunId(runId);
    validateDate(startedAt, "startedAt");
    if (!(await Source.exists({ _id: sourceId }))) throw new TypeError("Source does not exist");
    try {
      await SourceLog.updateOne(
        { sourceId, runId: normalizedRunId },
        {
          $setOnInsert: {
            sourceId,
            runId: normalizedRunId,
            status: SourceLogStatus.RUNNING,
            startedAt,
            fetchedCount: 0,
            insertedCount: 0,
            updatedCount: 0,
            unchangedCount: 0,
            failedCount: 0,
            expiredCount: 0,
            snapshotComplete: false,
          },
        },
        { upsert: true, runValidators: true, ...majorityWrite },
      );
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }
    const run = await SourceLog.findOne({ sourceId, runId: normalizedRunId });
    if (!run) throw new Error("Run start completed without a readable record");
    return toDto(run);
  },

  async completeRun(
    sourceIdValue: string,
    runId: string,
    counters: RunCounters,
    completedAt = new Date(),
  ): Promise<SourceLogDto> {
    const sourceId = parseObjectId(sourceIdValue, "sourceId");
    const normalizedRunId = validateRunId(runId);
    validateDate(completedAt, "completedAt");
    validateCounters(counters);
    const existing = await SourceLog.findOne({ sourceId, runId: normalizedRunId });
    if (!existing) throw new TypeError("Collection run does not exist");
    ensureCompletionAfterStart(completedAt, existing.startedAt);
    if (existing.status !== SourceLogStatus.RUNNING) return toDto(existing);
    const status =
      counters.failedCount > 0 ? SourceLogStatus.PARTIALLY_SUCCEEDED : SourceLogStatus.SUCCEEDED;
    await SourceLog.updateOne(
      { _id: existing._id, status: SourceLogStatus.RUNNING },
      {
        $set: {
          ...counters,
          snapshotComplete:
            status === SourceLogStatus.SUCCEEDED && counters.snapshotComplete === true,
          status,
          completedAt,
          durationMs: Math.max(0, completedAt.getTime() - existing.startedAt.getTime()),
        },
      },
      { runValidators: true },
    );
    const completed = await SourceLog.findById(existing._id);
    if (!completed) throw new Error("Collection run disappeared during completion");
    return toDto(completed);
  },

  async failRun(
    sourceIdValue: string,
    runId: string,
    error: unknown,
    completedAt = new Date(),
  ): Promise<SourceLogDto> {
    const sourceId = parseObjectId(sourceIdValue, "sourceId");
    const normalizedRunId = validateRunId(runId);
    validateDate(completedAt, "completedAt");
    const existing = await SourceLog.findOne({ sourceId, runId: normalizedRunId });
    if (!existing) throw new TypeError("Collection run does not exist");
    ensureCompletionAfterStart(completedAt, existing.startedAt);
    if (existing.status !== SourceLogStatus.RUNNING) return toDto(existing);
    await SourceLog.updateOne(
      { _id: existing._id, status: SourceLogStatus.RUNNING },
      {
        $set: {
          status: SourceLogStatus.FAILED,
          completedAt,
          durationMs: Math.max(0, completedAt.getTime() - existing.startedAt.getTime()),
          error: sanitizeError(error),
          snapshotComplete: false,
        },
      },
      { runValidators: true },
    );
    const failed = await SourceLog.findById(existing._id);
    if (!failed) throw new Error("Collection run disappeared during failure recording");
    return toDto(failed);
  },

  async findByRunId(sourceIdValue: string, runId: string): Promise<SourceLogDto | null> {
    const run = await SourceLog.findOne({
      sourceId: parseObjectId(sourceIdValue, "sourceId"),
      runId: validateRunId(runId),
    });
    return run ? toDto(run) : null;
  },

  async listBySource(
    sourceIdValue: string,
    options: { limit?: number; cursor?: string } = {},
  ): Promise<{ items: SourceLogDto[]; nextCursor?: string }> {
    const sourceId = parseObjectId(sourceIdValue, "sourceId");
    const page = parsePagination(options);
    const filter: Record<string, unknown> = { sourceId };
    if (page.cursor) {
      const cursor = decodeJobCursor(page.cursor);
      filter.$or = [
        { startedAt: { $lt: cursor.discoveredAt } },
        { startedAt: cursor.discoveredAt, _id: { $lt: cursor.id } },
      ];
    }
    const runs = await SourceLog.find(filter)
      .sort({ startedAt: -1, _id: -1 })
      .limit(page.limit + 1)
      .lean();
    const hasMore = runs.length > page.limit;
    const items = runs.slice(0, page.limit);
    const last = items.at(-1);
    return {
      items: items.map(toDto),
      ...(hasMore && last
        ? { nextCursor: encodeJobCursor({ discoveredAt: last.startedAt, id: last._id }) }
        : {}),
    };
  },
};

function executionIdentity(sourceId: string, runId: string) {
  return { sourceId: parseObjectId(sourceId, "sourceId"), runId: validateRunId(runId) };
}

function validateCounters(counters: RunCounters): void {
  const countFields = [
    ["fetchedCount", counters.fetchedCount],
    ["insertedCount", counters.insertedCount],
    ["updatedCount", counters.updatedCount],
    ["unchangedCount", counters.unchangedCount],
    ["failedCount", counters.failedCount],
    ["expiredCount", counters.expiredCount],
  ] as const;
  for (const [name, value] of countFields) {
    if (!Number.isInteger(value) || value < 0)
      throw new RangeError(`${name} must be a non-negative integer`);
  }
  const accounted =
    counters.insertedCount + counters.updatedCount + counters.unchangedCount + counters.failedCount;
  if (accounted > counters.fetchedCount)
    throw new RangeError("Per-job counters cannot exceed fetchedCount");
}

function validateRunId(value: string): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > 180)
    throw new TypeError("runId must be between 1 and 180 characters");
  return normalized;
}

function validateDate(value: Date, label: string): void {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime()))
    throw new TypeError(`${label} must be a valid date`);
}

function ensureCompletionAfterStart(completedAt: Date, startedAt: Date): void {
  if (completedAt < startedAt) throw new RangeError("completedAt cannot precede startedAt");
}

function toDto(record: SourceLogRecord & { _id: Types.ObjectId }): SourceLogDto {
  return {
    id: record._id.toString(),
    sourceId: record.sourceId.toString(),
    runId: record.runId,
    status: record.status,
    startedAt: record.startedAt.toISOString(),
    ...(record.completedAt ? { completedAt: record.completedAt.toISOString() } : {}),
    ...(record.durationMs !== undefined ? { durationMs: record.durationMs } : {}),
    fetchedCount: record.fetchedCount,
    insertedCount: record.insertedCount,
    updatedCount: record.updatedCount,
    unchangedCount: record.unchangedCount,
    failedCount: record.failedCount,
    expiredCount: record.expiredCount,
    ...(record.staleCount !== undefined ? { staleCount: record.staleCount } : {}),
    snapshotComplete: record.snapshotComplete,
    ...(record.error ? { error: record.error } : {}),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}
