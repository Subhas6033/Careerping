import { Types } from "mongoose";
import { Source } from "../models/source.model.js";
import { SourceLog, SourceLogStatus, type SourceLogRecord } from "../models/source-log.model.js";
import { decodeJobCursor, encodeJobCursor, parsePagination } from "../utils/pagination.js";
import { parseObjectId } from "../utils/object-id.js";
import { sanitizeError } from "../utils/safe-error.js";
import { isDuplicateKeyError } from "../utils/duplicate-key.js";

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
        { upsert: true, runValidators: true },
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
    snapshotComplete: record.snapshotComplete,
    ...(record.error ? { error: record.error } : {}),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}
