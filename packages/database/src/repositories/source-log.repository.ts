import { randomUUID } from "node:crypto";
import { discoveredJobSchema, type ProcessingPayload } from "@careerping/shared";
import mongoose, { Types } from "mongoose";
import { jobRepository } from "./job.repository.js";
import { sourceRepository } from "./source.repository.js";
import { Source } from "../models/source.model.js";
import {
  SourceLog,
  SourceLogStatus,
  type CollectionManifest,
  type SourceLogRecord,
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
  async getExecution(sourceId: string, runId: string) {
    return SourceLog.findOne(executionIdentity(sourceId, runId)).lean();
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
    manifest: CollectionManifest,
  ) {
    const result = await SourceLog.updateOne(
      {
        ...executionIdentity(sourceId, runId),
        executionToken: token,
        executionLeaseUntil: { $gt: new Date() },
        status: SourceLogStatus.RUNNING,
        manifest: { $exists: false },
      },
      {
        $set: { manifest, fetchedCount: manifest.jobs.length },
        $unset: { executionToken: 1, executionLeaseUntil: 1 },
      },
      majorityWrite,
    );
    return result.modifiedCount === 1;
  },

  async persistObservation(payload: ProcessingPayload, scheduledAt: Date) {
    return mongoose.connection.transaction(async (session) => {
      const identity = executionIdentity(payload.sourceId, payload.collectionRunId);
      const run = await SourceLog.findOne(identity)
        .select({
          status: 1,
          "manifest.observedAt": 1,
          "manifest.jobs": { $slice: [payload.index, 1] },
          "manifest.receipts": { $slice: [payload.index, 1] },
        })
        .session(session)
        .lean();
      if (!run || run.status !== SourceLogStatus.RUNNING || !run.manifest) return "inactive";
      const source = await Source.findById(identity.sourceId)
        .session(session)
        .select("isEnabled collectionWindow")
        .lean();
      if (
        !source?.isEnabled ||
        source.collectionWindow?.scheduledAt.getTime() !== scheduledAt.getTime() ||
        !source.collectionWindow.deadline ||
        source.collectionWindow.deadline <= new Date()
      )
        return "inactive";
      const receipt = run.manifest.receipts[0];
      const storedJob = run.manifest.jobs[0];
      if (
        !storedJob ||
        !receipt ||
        run.manifest.observedAt.toISOString() !== payload.observedAt ||
        JSON.stringify(payload.job) !== storedJob
      )
        return "invalid";
      if (receipt !== "pending") return "duplicate";

      const input = discoveredJobSchema.parse(JSON.parse(storedJob));
      const { outcome } = await jobRepository.upsertDiscoveredJob(input, session);
      const result = await SourceLog.updateOne(
        {
          ...identity,
          status: SourceLogStatus.RUNNING,
          [`manifest.receipts.${payload.index}`]: "pending",
        },
        {
          $set: { [`manifest.receipts.${payload.index}`]: outcome },
          $inc: { [`${outcome}Count`]: 1 },
        },
        { session },
      );
      if (result.modifiedCount !== 1) throw new Error("Processing receipt write conflict");
      return outcome;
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
    },
  ): Promise<boolean> {
    return mongoose.connection.transaction(async (session) => {
      const identity = executionIdentity(sourceId, runId);
      const source = await Source.findOne({
        _id: identity.sourceId,
        "collectionWindow.scheduledAt": scheduledAt,
      })
        .session(session)
        .lean();
      if (!source?.collectionWindow) return false;
      const run = await SourceLog.findOne(identity)
        .select("-manifest.jobs")
        .session(session)
        .lean();
      if (!run) return false;
      if (run.status !== SourceLogStatus.RUNNING) {
        return sourceRepository.releaseCollectionWindow(
          sourceId,
          scheduledAt,
          new Date(Date.now() + source.pollingIntervalSeconds * 1000),
          session,
        );
      }
      const now = new Date(Math.max(Date.now(), run.startedAt.getTime()));
      if (run.executionLeaseUntil && run.executionLeaseUntil > now) return false;
      const finished = run.manifest && run.manifest.receipts.every((value) => value !== "pending");
      if (failure?.requiresMissingManifest && run.manifest) return false;
      if (
        failure?.pendingIndex !== undefined &&
        run.manifest?.receipts[failure.pendingIndex] !== "pending"
      )
        return false;
      const deadline = source.collectionWindow.deadline;
      if (!finished && !failure && source.isEnabled && (!deadline || deadline > now)) return false;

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

      const nextCollectionAt = new Date(now.getTime() + source.pollingIntervalSeconds * 1000);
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
      return true;
    }, transactionOptions);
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
