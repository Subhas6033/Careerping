import {
  JobStatus,
  discoveredJobSchema,
  type DiscoveredJobInput,
  type JobDto,
  type JobObservationResult,
} from "@careerping/shared";
import mongoose from "mongoose";
import { Types, type ClientSession } from "mongoose";
import { Company } from "../models/company.model.js";
import { Job, type JobRecord } from "../models/job.model.js";
import { Source } from "../models/source.model.js";
import { SourceLog, SourceLogStatus } from "../models/source-log.model.js";
import { canonicalizeUrl } from "../utils/canonical-url.js";
import { hashJobContent } from "../utils/content-hash.js";
import { isDuplicateKeyError } from "../utils/duplicate-key.js";
import { decodeJobCursor, encodeJobCursor, parsePagination } from "../utils/pagination.js";
import { parseObjectId } from "../utils/object-id.js";

const MAX_SNAPSHOT_EXTERNAL_IDS = 10_000;

export interface JobListOptions {
  limit?: number;
  cursor?: string;
  companyId?: string;
  sourceId?: string;
  status?: JobRecord["status"];
}

export interface JobObservation {
  outcome: JobObservationResult;
  job: JobDto;
}

export interface ExpirationResult {
  expiredCount: number;
  reason?: "snapshot_not_complete" | "snapshot_not_latest" | "snapshot_too_large";
}

const CONTENT_FIELDS = [
  "title",
  "description",
  "department",
  "category",
  "location",
  "country",
  "workMode",
  "employmentType",
  "experience",
  "skills",
  "education",
  "graduationEligibility",
  "salary",
  "currency",
  "jobUrl",
  "canonicalUrl",
  "applyUrl",
  "sourceMetadata",
] as const;

export class InactiveCollectionWindowError extends Error {
  constructor() {
    super("inactive_collection_window");
  }
}

export const jobRepository = {
  async upsertDiscoveredJob(
    input: DiscoveredJobInput,
    session?: ClientSession,
    collectionScheduledAt?: Date,
  ): Promise<JobObservation> {
    const value = discoveredJobSchema.parse(input);
    const companyId = parseObjectId(value.companyId, "companyId");
    const sourceId = parseObjectId(value.sourceId, "sourceId");
    const externalId = value.externalId;
    const observedAt = value.observedAt ? new Date(value.observedAt) : new Date();
    if (!Number.isFinite(observedAt.getTime()))
      throw new TypeError("observedAt must be a valid date");
    if (collectionScheduledAt) {
      if (!session?.inTransaction()) throw new TypeError("A collection job requires a transaction");
      await validateCollectionJobSource(sourceId, companyId, collectionScheduledAt, session);
    } else {
      const companyQuery = Company.exists({ _id: companyId }).session(session ?? null);
      const sourceQuery = Source.findById(sourceId)
        .select("companyId")
        .session(session ?? null)
        .lean();
      // Parallel MongoDB commands are supported only outside a transaction.
      const [companyExists, source] = session
        ? [await companyQuery, await sourceQuery]
        : await Promise.all([companyQuery, sourceQuery]);
      if (!companyExists) throw new TypeError("Job company does not exist");
      if (!source || !source.companyId.equals(companyId))
        throw new TypeError("Job source does not belong to the supplied company");
    }

    const latestDates = {
      lastSeenAt: observedAt,
      ...(value.providerUpdatedAt ? { providerUpdatedAt: new Date(value.providerUpdatedAt) } : {}),
    };
    const identity = { sourceId, externalId };
    const mutable = toMutableFields(value);
    const canonicalUrl = value.canonicalUrl ? canonicalizeUrl(value.canonicalUrl) : undefined;
    if (canonicalUrl) mutable.canonicalUrl = canonicalUrl;
    const insertHash =
      value.contentHash ?? hashJobContent({ ...value, ...(canonicalUrl ? { canonicalUrl } : {}) });

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const existing = await Job.findOne(identity)
        .session(session ?? null)
        .lean();
      if (existing) {
        const current = toJobDto(existing);
        if (observedAt.getTime() < existing.lastSeenAt.getTime())
          return { outcome: "stale", job: current };
        const incomingHash =
          value.contentHash ?? hashJobContent(mergeForHash(existing, value, canonicalUrl));
        const sameContent =
          fieldsEqual(existing, mutable) &&
          (value.contentHash === undefined || value.contentHash === existing.contentHash);
        if (observedAt.getTime() === existing.lastSeenAt.getTime()) {
          return { outcome: sameContent ? "unchanged" : "stale", job: current };
        }
        if (existing.status === JobStatus.CLOSED) return { outcome: "stale", job: current };
        const reopening = existing.status === JobStatus.EXPIRED;
        const updated = await Job.findOneAndUpdate(
          {
            _id: existing._id,
            lastSeenAt: { $lt: observedAt },
            status: { $ne: JobStatus.CLOSED },
          },
          {
            $set: {
              ...(!sameContent ? mutable : {}),
              ...(reopening ? { status: JobStatus.ACTIVE } : {}),
              ...(!sameContent && incomingHash ? { contentHash: incomingHash } : {}),
            },
            $max: latestDates,
            ...(reopening ? { $unset: { expiredAt: 1 } } : {}),
          },
          { runValidators: true, session, returnDocument: "after", lean: true },
        );
        if (updated)
          return {
            outcome: sameContent && !reopening ? "unchanged" : "updated",
            job: toJobDto(updated),
          };
        continue;
      }

      try {
        const update = await Job.findOneAndUpdate(
          {
            ...identity,
            $or: [{ lastSeenAt: { $lt: observedAt } }, { lastSeenAt: { $exists: false } }],
            status: { $ne: JobStatus.CLOSED },
          },
          {
            $set: {
              ...mutable,
              status: JobStatus.ACTIVE,
              ...(insertHash ? { contentHash: insertHash } : {}),
            },
            $setOnInsert: {
              companyId,
              sourceId,
              externalId,
              discoveredAt: observedAt,
              firstSeenAt: observedAt,
            },
            $max: latestDates,
            $unset: { expiredAt: 1 },
          },
          {
            upsert: true,
            runValidators: true,
            session,
            returnDocument: "after",
            lean: true,
            includeResultMetadata: true,
          },
        );
        if (!update.value) throw new Error("Job upsert completed without a readable document");
        return {
          outcome: update.lastErrorObject?.upserted ? "inserted" : "updated",
          job: toJobDto(update.value),
        };
      } catch (error) {
        if (session || !isDuplicateKeyError(error)) throw error;
      }
    }

    const winner = await Job.findOne(identity)
      .session(session ?? null)
      .lean();
    if (!winner) throw new Error("Concurrent job upsert did not produce a readable winner");
    return { outcome: "stale", job: toJobDto(winner) };
  },

  async findById(id: string): Promise<JobDto | null> {
    const job = await Job.findById(parseObjectId(id)).lean();
    return job ? toJobDto(job) : null;
  },

  async findByExternalId(sourceId: string, externalId: string): Promise<JobDto | null> {
    const job = await Job.findOne({
      sourceId: parseObjectId(sourceId, "sourceId"),
      externalId: validateExternalId(externalId),
    }).lean();
    return job ? toJobDto(job) : null;
  },

  async findDuplicateCandidates(
    companyId: string,
    canonicalUrl: string,
    excludeJobId?: string,
    limit = 20,
  ): Promise<JobDto[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      throw new RangeError("limit must be between 1 and 100");
    const normalizedUrl = canonicalizeUrl(canonicalUrl);
    const filter = {
      companyId: parseObjectId(companyId, "companyId"),
      canonicalUrl: normalizedUrl,
      ...(excludeJobId ? { _id: { $ne: parseObjectId(excludeJobId, "excludeJobId") } } : {}),
    };
    const jobs = await Job.find(filter)
      .select(PUBLIC_JOB_PROJECTION)
      .sort({ discoveredAt: -1, _id: -1 })
      .limit(limit)
      .lean();
    return jobs.map(toJobDto);
  },

  async list(options: JobListOptions = {}): Promise<{ items: JobDto[]; nextCursor?: string }> {
    const page = parsePagination({ limit: options.limit, cursor: options.cursor });
    const filter: Record<string, unknown> = {
      ...(options.companyId ? { companyId: parseObjectId(options.companyId, "companyId") } : {}),
      ...(options.sourceId ? { sourceId: parseObjectId(options.sourceId, "sourceId") } : {}),
      ...(options.status ? { status: options.status } : {}),
    };
    if (options.status && !Object.values(JobStatus).includes(options.status))
      throw new TypeError("status is invalid");
    if (page.cursor) {
      const cursor = decodeJobCursor(page.cursor);
      filter.$or = [
        { discoveredAt: { $lt: cursor.discoveredAt } },
        { discoveredAt: cursor.discoveredAt, _id: { $lt: cursor.id } },
      ];
    }
    const jobs = await Job.find(filter)
      .select(PUBLIC_JOB_PROJECTION)
      .sort({ discoveredAt: -1, _id: -1 })
      .limit(page.limit + 1)
      .lean();
    const hasMore = jobs.length > page.limit;
    const items = jobs.slice(0, page.limit);
    const last = items.at(-1);
    return {
      items: items.map(toJobDto),
      ...(hasMore && last
        ? { nextCursor: encodeJobCursor({ discoveredAt: last.discoveredAt, id: last._id }) }
        : {}),
    };
  },

  async findRecent(limit = 20): Promise<JobDto[]> {
    return (await this.list({ limit, status: JobStatus.ACTIVE })).items;
  },

  async findByCompany(
    companyId: string,
    options: Omit<JobListOptions, "companyId"> = {},
  ): Promise<{ items: JobDto[]; nextCursor?: string }> {
    return this.list({ ...options, companyId });
  },

  async expireMissingFromSnapshot(
    sourceIdValue: string,
    runId: string,
    observedExternalIds: readonly string[],
  ): Promise<ExpirationResult> {
    if (observedExternalIds.length > MAX_SNAPSHOT_EXTERNAL_IDS)
      return { expiredCount: 0, reason: "snapshot_too_large" };
    const sourceId = parseObjectId(sourceIdValue, "sourceId");
    const run = await SourceLog.findOne({ sourceId, runId }).lean();
    if (
      !run ||
      run.status !== SourceLogStatus.SUCCEEDED ||
      !run.snapshotComplete ||
      run.failedCount !== 0 ||
      !run.completedAt
    ) {
      return { expiredCount: 0, reason: "snapshot_not_complete" };
    }
    const latest = await SourceLog.findOne({ sourceId })
      .sort({ startedAt: -1, _id: -1 })
      .select({ _id: 1 })
      .lean();
    if (!latest?._id.equals(run._id)) return { expiredCount: 0, reason: "snapshot_not_latest" };
    const externalIds = [...new Set(observedExternalIds.map(validateExternalId))];
    const session = await mongoose.startSession();
    let expiredCount = 0;
    try {
      await session.withTransaction(async () => {
        const result = await Job.updateMany(
          {
            sourceId,
            status: JobStatus.ACTIVE,
            lastSeenAt: { $lte: run.startedAt },
            ...(externalIds.length ? { externalId: { $nin: externalIds } } : {}),
          },
          { $set: { status: JobStatus.EXPIRED, expiredAt: run.completedAt } },
          { runValidators: true, session },
        );
        expiredCount = result.modifiedCount;
        await SourceLog.updateOne(
          { _id: run._id, status: SourceLogStatus.SUCCEEDED, snapshotComplete: true },
          { $max: { expiredCount } },
          { session, runValidators: true },
        );
      });
      return { expiredCount };
    } finally {
      await session.endSession();
    }
  },
};

async function validateCollectionJobSource(
  sourceId: Types.ObjectId,
  companyId: Types.ObjectId,
  scheduledAt: Date,
  session: ClientSession,
) {
  // Read the window and its indexed company identity in the same server round trip.
  const [source] = await Source.aggregate<{
    companyId: Types.ObjectId;
    isEnabled: boolean;
    collectionWindow?: { scheduledAt: Date; deadline?: Date };
    companyExists: boolean;
  }>([
    { $match: { _id: sourceId } },
    {
      $lookup: {
        from: Company.collection.name,
        localField: "companyId",
        foreignField: "_id",
        as: "owner",
      },
    },
    {
      $project: {
        companyId: 1,
        isEnabled: 1,
        collectionWindow: 1,
        companyExists: { $gt: [{ $size: "$owner" }, 0] },
      },
    },
  ]).session(session);

  if (
    !source?.isEnabled ||
    source.collectionWindow?.scheduledAt.getTime() !== scheduledAt.getTime() ||
    !source.collectionWindow.deadline ||
    source.collectionWindow.deadline <= new Date()
  ) {
    throw new InactiveCollectionWindowError();
  }
  if (!source.companyId.equals(companyId))
    throw new TypeError("Job source does not belong to the supplied company");
  if (!source.companyExists) throw new TypeError("Job company does not exist");
}

const PUBLIC_JOB_PROJECTION =
  "companyId sourceId externalId title description department category location country workMode employmentType experience skills education graduationEligibility salary currency jobUrl canonicalUrl applyUrl contentHash publishedAt providerUpdatedAt discoveredAt firstSeenAt lastSeenAt expiredAt status sourceMetadata createdAt updatedAt";

function toMutableFields(
  value: ReturnType<typeof discoveredJobSchema.parse>,
): Record<string, unknown> {
  const fields: Record<string, unknown> = { title: value.title };
  for (const key of CONTENT_FIELDS) {
    const candidate = value[key as keyof typeof value];
    if (candidate !== undefined) fields[key] = candidate;
  }
  if (value.publishedAt !== undefined) fields.publishedAt = new Date(value.publishedAt);
  return fields;
}

function mergeForHash(
  existing: JobRecord & { _id: Types.ObjectId },
  incoming: ReturnType<typeof discoveredJobSchema.parse>,
  canonicalUrl: string | undefined,
): DiscoveredJobInput {
  return {
    companyId: incoming.companyId,
    sourceId: incoming.sourceId,
    externalId: incoming.externalId,
    title: incoming.title,
    description: incoming.description ?? existing.description,
    department: incoming.department ?? existing.department,
    category: incoming.category ?? existing.category,
    location: incoming.location ?? existing.location,
    country: incoming.country ?? existing.country,
    workMode: incoming.workMode ?? existing.workMode,
    employmentType: incoming.employmentType ?? existing.employmentType,
    experience: incoming.experience ?? existing.experience,
    skills: incoming.skills ?? existing.skills,
    education: incoming.education ?? existing.education,
    graduationEligibility: incoming.graduationEligibility ?? existing.graduationEligibility,
    salary: incoming.salary ?? existing.salary,
    currency: incoming.currency ?? existing.currency,
    jobUrl: incoming.jobUrl ?? existing.jobUrl,
    canonicalUrl: canonicalUrl ?? existing.canonicalUrl,
    applyUrl: incoming.applyUrl ?? existing.applyUrl,
    sourceMetadata: incoming.sourceMetadata ?? existing.sourceMetadata,
    ...(incoming.publishedAt ? { publishedAt: incoming.publishedAt } : {}),
  };
}

function fieldsEqual(existing: object, candidate: Record<string, unknown>): boolean {
  return (
    Object.entries(candidate).every(
      ([key, value]) => stableJson(Reflect.get(existing, key)) === stableJson(value),
    ) &&
    (candidate.publishedAt === undefined ||
      stableJson(Reflect.get(existing, "publishedAt")) === stableJson(candidate.publishedAt))
  );
}

function stableJson(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (
    value &&
    typeof value === "object" &&
    "toObject" in value &&
    typeof value.toObject === "function"
  ) {
    return stableJson(value.toObject());
  }
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}

function validateExternalId(value: string): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > 240)
    throw new TypeError("externalId must be between 1 and 240 characters");
  return normalized;
}

function toJobDto(record: JobRecord & { _id: Types.ObjectId }): JobDto {
  return {
    id: record._id.toString(),
    companyId: record.companyId.toString(),
    sourceId: record.sourceId.toString(),
    externalId: record.externalId,
    title: record.title,
    ...(record.description !== undefined ? { description: record.description } : {}),
    ...(record.department ? { department: record.department } : {}),
    ...(record.category ? { category: record.category } : {}),
    ...(record.location ? { location: record.location } : {}),
    ...(record.country ? { country: record.country } : {}),
    workMode: record.workMode,
    ...(record.employmentType ? { employmentType: record.employmentType } : {}),
    ...(record.experience ? { experience: record.experience } : {}),
    skills: record.skills ?? [],
    ...(record.education ? { education: record.education } : {}),
    ...(record.graduationEligibility
      ? { graduationEligibility: record.graduationEligibility }
      : {}),
    ...(record.salary ? { salary: record.salary } : {}),
    ...(record.currency ? { currency: record.currency } : {}),
    ...(record.jobUrl ? { jobUrl: record.jobUrl } : {}),
    ...(record.canonicalUrl ? { canonicalUrl: record.canonicalUrl } : {}),
    ...(record.applyUrl ? { applyUrl: record.applyUrl } : {}),
    ...(record.contentHash ? { contentHash: record.contentHash } : {}),
    ...(record.providerUpdatedAt
      ? { providerUpdatedAt: record.providerUpdatedAt.toISOString() }
      : {}),
    ...(record.publishedAt ? { publishedAt: record.publishedAt.toISOString() } : {}),
    discoveredAt: record.discoveredAt.toISOString(),
    firstSeenAt: record.firstSeenAt.toISOString(),
    lastSeenAt: record.lastSeenAt.toISOString(),
    ...(record.expiredAt ? { expiredAt: record.expiredAt.toISOString() } : {}),
    status: record.status,
    ...(record.sourceMetadata ? { sourceMetadata: record.sourceMetadata } : {}),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}
