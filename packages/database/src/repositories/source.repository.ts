import { createHash } from "node:crypto";
import {
  greenhouseBoardTokenSchema,
  SourceStatus,
  sourceSchema,
  type SourceDto,
  type SourceInput,
} from "@careerping/shared";
import { Types, type ClientSession } from "mongoose";
import { Company } from "../models/company.model.js";
import {
  Source,
  currentGrant,
  grantActive,
  type SourceRecord,
  type CollectionWindow,
} from "../models/source.model.js";
import { isDuplicateKeyError, RegistrationConflict } from "../utils/duplicate-key.js";
import { parseObjectId } from "../utils/object-id.js";
import { sanitizeError } from "../utils/safe-error.js";

const MAX_DUE_SOURCE_BATCH = 500;

export interface SourceHealthObservation {
  checkedAt: Date;
  nextCollectionAt: Date;
}

export interface DueSource {
  id: string;
  companyId: string;
  provider: SourceRecord["provider"];
  externalKey: string;
  endpointUrl?: string;
  pollingIntervalSeconds: number;
  providerConfig?: SourceRecord["providerConfig"];
}

function boardId(board: string) {
  return createHash("sha256")
    .update("greenhouse:" + board)
    .digest("hex")
    .slice(0, 24);
}

// Generic repository callers must contend on the same insert ID as the CLI.
// Preserve legacy IDs on updates and the explicitly disabled shared fixture.
async function insertIdentity(value: SourceInput, companyId: Types.ObjectId) {
  if (value.provider !== "greenhouse") return {};
  const board = greenhouseBoardTokenSchema.parse(value.externalKey);
  if (board.toLowerCase() === "development-fixture-board") {
    if (value.isEnabled) throw new RegistrationConflict("Reserved fixture identity");
    return {};
  }
  const keys = [board, value.providerConfig?.boardIdentifier ?? board];
  const conflict = await Source.exists({
    provider: "greenhouse",
    $and: [
      {
        $or: [{ externalKey: { $in: keys } }, { "providerConfig.boardIdentifier": { $in: keys } }],
      },
      {
        $or: [
          { companyId: { $ne: companyId } },
          { externalKey: { $ne: board } },
          { discoveryGrant: { $exists: true } },
        ],
      },
    ],
  });
  if (conflict) throw new RegistrationConflict("Greenhouse board ownership conflict");
  return { _id: boardId(board) };
}

export const sourceRepository = {
  async create(input: SourceInput): Promise<SourceDto> {
    const value = sourceSchema.parse(input);
    const companyId = parseObjectId(value.companyId, "companyId");
    if (!(await Company.exists({ _id: companyId })))
      throw new TypeError("Source company does not exist");
    const source = await Source.create({
      ...value,
      ...(await insertIdentity(value, companyId)),
      companyId,
      nextCollectionAt: parseDate(value.nextCollectionAt),
    });
    return toSourceDto(source);
  },

  async registerGreenhouse(companyId: string, board: string, session: ClientSession) {
    const identity = {
      companyId: parseObjectId(companyId, "companyId"),
      provider: "greenhouse",
      externalKey: greenhouseBoardTokenSchema.parse(board),
    } as const;
    if (!(await Company.exists({ _id: identity.companyId }).session(session)))
      throw new TypeError("Source company does not exist");
    const existing = await Source.find({
      provider: identity.provider,
      $or: [{ externalKey: board }, { "providerConfig.boardIdentifier": board }],
    })
      .session(session)
      .limit(2);

    if (
      existing.length > 1 ||
      existing.some((source) => !source.companyId.equals(identity.companyId))
    )
      throw new RegistrationConflict(
        "Development Greenhouse board is already associated with another company",
      );

    const source = existing[0];
    if (source && source.externalKey !== board)
      throw new RegistrationConflict(
        "Development Greenhouse board conflicts with an existing external key",
      );
    if (source) return { source: toSourceDto(source), created: false };

    // The existing compound index scopes identity to a company. A stable insert ID
    // makes competing registrations of the same board contend across company slugs.
    const id = boardId(board);
    const registered = new Source({
      ...identity,
      _id: id,
      isEnabled: false,
      providerConfig: { boardIdentifier: board },
    });
    await registered.save({ session });
    return { source: toSourceDto(registered), created: true };
  },

  async upsert(input: SourceInput): Promise<SourceDto> {
    const value = sourceSchema.parse(input);
    const companyId = parseObjectId(value.companyId, "companyId");
    if (!(await Company.exists({ _id: companyId })))
      throw new TypeError("Source company does not exist");
    const insert = await insertIdentity(value, companyId);
    const identity = {
      companyId,
      provider: value.provider,
      externalKey: value.externalKey,
      discoveryGrant: { $exists: false },
    };
    const revision = value.isEnabled ? {} : { $inc: { publicationRevision: 1 } };
    const set = {
      endpointUrl: value.endpointUrl,
      isEnabled: value.isEnabled,
      pollingIntervalSeconds: value.pollingIntervalSeconds,
      ...(value.nextCollectionAt ? { nextCollectionAt: parseDate(value.nextCollectionAt) } : {}),
      ...(value.providerConfig ? { providerConfig: value.providerConfig } : {}),
    };
    try {
      await Source.updateOne(
        identity,
        { ...revision, $set: set, $setOnInsert: { ...insert, status: SourceStatus.UNKNOWN } },
        { upsert: true, runValidators: true },
      );
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      await Source.updateOne(identity, { ...revision, $set: set }, { runValidators: true });
    }
    const source = await Source.findOne(identity);
    if (!source) throw new Error("Source upsert completed without a readable document");
    return toSourceDto(source);
  },

  async findByIdentity(
    companyId: string,
    provider: SourceRecord["provider"],
    externalKey: string,
  ): Promise<SourceDto | null> {
    const source = await Source.findOne({
      companyId: parseObjectId(companyId, "companyId"),
      provider,
      externalKey,
    });
    return source ? toSourceDto(source) : null;
  },

  async findById(id: string): Promise<SourceDto | null> {
    const source = await Source.findById(parseObjectId(id));
    return source ? toSourceDto(source) : null;
  },

  async listByCompany(companyId: string): Promise<SourceDto[]> {
    const sources = await Source.find({ companyId: parseObjectId(companyId, "companyId") })
      .select(
        "companyId provider externalKey endpointUrl isEnabled discoveryGrant discoveryExpiresAt status pollingIntervalSeconds nextCollectionAt lastCheckedAt lastSuccessfulAt consecutiveFailures lastError providerConfig createdAt updatedAt",
      )
      .sort({ provider: 1, externalKey: 1, _id: 1 })
      .lean();
    return sources.map(toSourceDto);
  },

  async findDueSources(now = new Date(), limit = 100): Promise<DueSource[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_DUE_SOURCE_BATCH)
      throw new RangeError(`limit must be between 1 and ${MAX_DUE_SOURCE_BATCH}`);
    if (!Number.isFinite(now.getTime())) throw new TypeError("now must be a valid date");
    const sources = await Source.find({
      ...currentGrant(now),
      isEnabled: true,
      nextCollectionAt: { $lte: now },
    })
      .select("companyId provider externalKey endpointUrl pollingIntervalSeconds providerConfig")
      .sort({ nextCollectionAt: 1, _id: 1 })
      .limit(limit)
      .lean();
    return sources.map((source) => ({
      id: source._id.toString(),
      companyId: source.companyId.toString(),
      provider: source.provider,
      externalKey: source.externalKey,
      ...(source.endpointUrl ? { endpointUrl: source.endpointUrl } : {}),
      pollingIntervalSeconds: source.pollingIntervalSeconds,
      ...(source.providerConfig ? { providerConfig: source.providerConfig } : {}),
    }));
  },

  async listCollectionCandidates(now: Date, limit: number) {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_DUE_SOURCE_BATCH) {
      throw new RangeError("Invalid collection scheduling batch size");
    }
    const [due, recovery] = await Promise.all([
      Source.find({
        ...currentGrant(now),
        isEnabled: true,
        nextCollectionAt: { $lte: now },
        "collectionWindow.scheduledAt": null,
      })
        .select("_id nextCollectionAt")
        .sort({ nextCollectionAt: 1, _id: 1 })
        .limit(limit)
        .lean(),
      Source.find({
        collectionWindow: { $exists: true },
        "collectionWindow.reviewAt": { $lte: now },
      })
        .select("_id collectionWindow")
        .sort({ "collectionWindow.reviewAt": 1, _id: 1 })
        .limit(limit)
        .lean(),
    ]);
    return [...due, ...recovery]
      .map((source) => ({
        id: source._id.toString(),
        dueAt: source.collectionWindow?.reviewAt ?? source.nextCollectionAt,
        window: source.collectionWindow,
      }))
      .sort(
        (left, right) =>
          left.dueAt.getTime() - right.dueAt.getTime() || left.id.localeCompare(right.id),
      )
      .slice(0, limit);
  },

  async reserveCollectionWindow(
    id: string,
    dueAt: Date,
    now: Date,
    reviewAt: Date,
    existing?: CollectionWindow,
  ): Promise<CollectionWindow | null> {
    const source = await Source.findOneAndUpdate(
      {
        _id: parseObjectId(id),
        ...(existing
          ? {
              "collectionWindow.scheduledAt": existing.scheduledAt,
              "collectionWindow.reviewAt": dueAt,
            }
          : {
              ...currentGrant(now),
              isEnabled: true,
              nextCollectionAt: dueAt,
              collectionWindow: { $exists: false },
            }),
      },
      {
        $set: existing
          ? { "collectionWindow.reviewAt": reviewAt }
          : { collectionWindow: { scheduledAt: dueAt, reservedAt: now, reviewAt } },
      },
      { returnDocument: "after", writeConcern: { w: "majority" } },
    )
      .select("collectionWindow")
      .lean();
    return source?.collectionWindow ?? null;
  },

  async getCollectionWindow(id: string) {
    const state = await Source.findById(parseObjectId(id))
      .select("collectionWindow isEnabled discoveryExpiresAt discoveryGrant")
      .lean();
    if (state && !grantActive(state)) state.isEnabled = false;
    return state;
  },

  async beginCollectionWindow(id: string, scheduledAt: Date, deadline: Date) {
    await Source.updateOne(
      {
        _id: parseObjectId(id),
        ...currentGrant(),
        isEnabled: true,
        "collectionWindow.scheduledAt": scheduledAt,
        "collectionWindow.deadline": { $exists: false },
      },
      { $set: { "collectionWindow.deadline": deadline } },
      { writeConcern: { w: "majority" } },
    );
    return this.getCollectionWindow(id);
  },

  async releaseCollectionWindow(
    id: string,
    scheduledAt: Date,
    nextCollectionAt: Date,
    session: ClientSession,
  ): Promise<boolean> {
    const result = await Source.updateOne(
      { _id: parseObjectId(id), "collectionWindow.scheduledAt": scheduledAt },
      { $unset: { collectionWindow: 1 }, $set: { nextCollectionAt } },
      { session },
    );
    return result.modifiedCount === 1;
  },

  async recordSuccess(
    id: string,
    observation: SourceHealthObservation,
    session?: ClientSession,
  ): Promise<boolean> {
    validateHealthObservation(observation);
    const result = await Source.updateOne(
      healthFilter(id, observation.checkedAt, session !== undefined),
      {
        $set: {
          lastCheckedAt: observation.checkedAt,
          lastSuccessfulAt: observation.checkedAt,
          nextCollectionAt: observation.nextCollectionAt,
          consecutiveFailures: 0,
          status: SourceStatus.HEALTHY,
        },
        $unset: { lastError: 1 },
      },
      { runValidators: true, session },
    );
    return result.modifiedCount === 1;
  },

  async recordFailure(
    id: string,
    observation: SourceHealthObservation,
    error: unknown,
    session?: ClientSession,
  ): Promise<boolean> {
    validateHealthObservation(observation);
    const safeError = sanitizeError(error);
    const failureCount = { $add: [{ $ifNull: ["$consecutiveFailures", 0] }, 1] };
    const result = await Source.updateOne(
      healthFilter(id, observation.checkedAt, session !== undefined),
      [
        {
          $set: {
            lastCheckedAt: { $literal: observation.checkedAt },
            nextCollectionAt: { $literal: observation.nextCollectionAt },
            consecutiveFailures: failureCount,
            status: {
              $cond: [{ $gte: [failureCount, 5] }, SourceStatus.FAILED, SourceStatus.DEGRADED],
            },
            lastError: { $literal: safeError },
            updatedAt: { $literal: new Date() },
          },
        },
      ],
      { timestamps: false, updatePipeline: true, session },
    );
    return result.modifiedCount === 1;
  },

  async enable(id: string): Promise<SourceDto | null> {
    const source = await Source.findOneAndUpdate(
      {
        _id: parseObjectId(id),
        discoveryGrant: { $exists: false },
        externalKey: { $ne: "development-fixture-board" },
      },
      { $set: { isEnabled: true } },
      { returnDocument: "after" },
    );
    return source ? toSourceDto(source) : null;
  },

  async disable(id: string): Promise<SourceDto | null> {
    const source = await Source.findByIdAndUpdate(
      parseObjectId(id),
      {
        $set: { isEnabled: false },
        $unset: { discoverySuspended: 1 },
        $inc: { publicationRevision: 1 },
      },
      { returnDocument: "after" },
    );
    return source ? toSourceDto(source) : null;
  },
};

function healthFilter(id: string, checkedAt: Date, strictlyNewer: boolean) {
  return {
    _id: parseObjectId(id),
    $or: [
      { lastCheckedAt: strictlyNewer ? { $lt: checkedAt } : { $lte: checkedAt } },
      { lastCheckedAt: { $exists: false } },
    ],
  };
}

function validateHealthObservation(value: SourceHealthObservation): void {
  if (
    !Number.isFinite(value.checkedAt.getTime()) ||
    !Number.isFinite(value.nextCollectionAt.getTime())
  ) {
    throw new TypeError("Health observation dates must be valid");
  }
}

function parseDate(value: string | undefined): Date | undefined {
  if (value === undefined) return undefined;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError("Date is invalid");
  return date;
}

function toSourceDto(record: SourceRecord & { _id: Types.ObjectId }): SourceDto {
  return {
    id: record._id.toString(),
    companyId: record.companyId.toString(),
    provider: record.provider,
    externalKey: record.externalKey,
    ...(record.endpointUrl ? { endpointUrl: record.endpointUrl } : {}),
    isEnabled: record.isEnabled && grantActive(record),
    status: record.status,
    pollingIntervalSeconds: record.pollingIntervalSeconds,
    consecutiveFailures: record.consecutiveFailures,
    nextCollectionAt: record.nextCollectionAt.toISOString(),
    ...(record.lastCheckedAt ? { lastCheckedAt: record.lastCheckedAt.toISOString() } : {}),
    ...(record.lastSuccessfulAt ? { lastSuccessfulAt: record.lastSuccessfulAt.toISOString() } : {}),
    ...(record.lastError ? { lastError: record.lastError } : {}),
    ...(record.providerConfig ? { providerConfig: record.providerConfig } : {}),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}
