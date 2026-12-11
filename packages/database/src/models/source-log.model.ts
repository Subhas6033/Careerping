import mongoose, { Schema, Types, model, type HydratedDocument, type Model } from "mongoose";

export const SourceLogStatus = {
  RUNNING: "running",
  SUCCEEDED: "succeeded",
  PARTIALLY_SUCCEEDED: "partially_succeeded",
  FAILED: "failed",
  INTERRUPTED: "interrupted",
  STALE: "stale",
} as const;

export type SourceLogStatus = (typeof SourceLogStatus)[keyof typeof SourceLogStatus];

export interface CollectionManifest {
  observedAt: Date;
  completeness: "complete" | "partial";
  /** Inline jobs exist only on manifests written by older workers. */
  jobs?: string[];
  generation?: string;
  chunks?: SnapshotChunkDescriptor[];
  encodedBytes?: number;
  receipts: string[];
}

export interface SnapshotChunkDescriptor {
  sequence: number;
  start: number;
  count: number;
  encodedBytes: number;
  digest: string;
}

export interface SnapshotChunkRecord extends SnapshotChunkDescriptor {
  sourceId: Types.ObjectId;
  runId: string;
  generation: string;
  jobs: string[];
  createdAt: Date;
  expiresAt: Date;
}

const chunkBounds = {
  sequence: { type: Number, required: true },
  start: { type: Number, required: true },
  count: { type: Number, required: true },
  encodedBytes: { type: Number, required: true },
  digest: { type: String, required: true },
};

const snapshotChunkSchema = new Schema<SnapshotChunkRecord>(
  {
    sourceId: { type: Schema.Types.ObjectId, required: true },
    runId: { type: String, required: true },
    generation: { type: String, required: true },
    ...chunkBounds,
    jobs: { type: [String], required: true },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { strict: "throw", collection: "snapshotChunks" },
);

snapshotChunkSchema.index(
  { sourceId: 1, runId: 1, generation: 1, sequence: 1 },
  { unique: true, name: "snapshot_chunk_identity" },
);
snapshotChunkSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "snapshot_chunk_ttl" });

export const SnapshotChunk =
  (mongoose.models.SnapshotChunk as Model<SnapshotChunkRecord> | undefined) ??
  model<SnapshotChunkRecord>("SnapshotChunk", snapshotChunkSchema);

export interface SourceLogRecord {
  sourceId: Types.ObjectId;
  runId: string;
  status: SourceLogStatus;
  startedAt: Date;
  completedAt?: Date;
  durationMs?: number;
  fetchedCount: number;
  insertedCount: number;
  updatedCount: number;
  unchangedCount: number;
  failedCount: number;
  expiredCount: number;
  snapshotComplete: boolean;
  error?: string;
  manifest?: CollectionManifest;
  staleCount?: number;
  lastReceiptAt?: Date;
  executionAttempts?: number;
  executionToken?: string;
  executionLeaseUntil?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type SourceLogDocument = HydratedDocument<SourceLogRecord>;
export type SourceLogModelType = Model<SourceLogRecord>;

const sourceLogSchema = new Schema<SourceLogRecord>(
  {
    sourceId: { type: Schema.Types.ObjectId, ref: "Source", required: true },
    runId: { type: String, required: true, trim: true, minlength: 1, maxlength: 180 },
    status: {
      type: String,
      enum: Object.values(SourceLogStatus),
      default: SourceLogStatus.RUNNING,
      required: true,
    },
    startedAt: { type: Date, required: true, default: Date.now },
    completedAt: Date,
    durationMs: { type: Number, min: 0 },
    fetchedCount: { type: Number, min: 0, default: 0, required: true },
    insertedCount: { type: Number, min: 0, default: 0, required: true },
    updatedCount: { type: Number, min: 0, default: 0, required: true },
    unchangedCount: { type: Number, min: 0, default: 0, required: true },
    failedCount: { type: Number, min: 0, default: 0, required: true },
    expiredCount: { type: Number, min: 0, default: 0, required: true },
    snapshotComplete: { type: Boolean, default: false, required: true },
    manifest: {
      type: new Schema<CollectionManifest>(
        {
          observedAt: { type: Date, required: true },
          completeness: { type: String, enum: ["complete", "partial"], required: true },
          jobs: { type: [String], default: undefined },
          generation: String,
          chunks: {
            type: [new Schema<SnapshotChunkDescriptor>(chunkBounds, { _id: false })],
            default: undefined,
          },
          encodedBytes: Number,
          receipts: { type: [String], required: true },
        },
        { _id: false },
      ),
      default: undefined,
    },
    staleCount: { type: Number, min: 0 },
    lastReceiptAt: Date,
    executionAttempts: { type: Number, min: 0 },
    executionToken: String,
    executionLeaseUntil: Date,
    error: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true, strict: "throw", collection: "sourceLogs" },
);

sourceLogSchema.path("completedAt").validate(function (
  this: { startedAt?: Date; get?: (path: string) => unknown },
  completedAt: Date | undefined,
) {
  const startedAt = this.get?.("startedAt") ?? this.startedAt;
  return completedAt === undefined || startedAt === undefined || completedAt >= startedAt;
}, "Completion time cannot precede start time");

sourceLogSchema.index(
  { sourceId: 1, runId: 1 },
  { unique: true, name: "source_log_identity_unique" },
);
sourceLogSchema.index({ sourceId: 1, startedAt: -1 }, { name: "source_log_history" });
sourceLogSchema.index({ status: 1, startedAt: -1 }, { name: "source_log_status_history" });

export const SourceLog =
  (mongoose.models.SourceLog as SourceLogModelType | undefined) ??
  model<SourceLogRecord>("SourceLog", sourceLogSchema);
