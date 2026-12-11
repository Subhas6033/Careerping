import { Schema, Types, model, models, type HydratedDocument, type Model } from "mongoose";

export const SourceLogStatus = {
  RUNNING: "running",
  SUCCEEDED: "succeeded",
  PARTIALLY_SUCCEEDED: "partially_succeeded",
  FAILED: "failed",
} as const;

export type SourceLogStatus = (typeof SourceLogStatus)[keyof typeof SourceLogStatus];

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
  (models.SourceLog as SourceLogModelType | undefined) ??
  model<SourceLogRecord>("SourceLog", sourceLogSchema);
