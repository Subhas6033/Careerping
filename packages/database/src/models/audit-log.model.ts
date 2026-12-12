import mongoose, { Schema, model, type Model, type InferSchemaType } from "mongoose";

const auditSchema = new Schema(
  {
    operationId: { type: String, required: true },
    action: { type: String, enum: ["approve", "revoke"], required: true },
    target: { type: String, enum: ["company", "job"], required: true },
    targetId: { type: Schema.Types.ObjectId, required: true },
    operator: { type: String, required: true, maxlength: 80 },
    occurredAt: { type: Date, required: true, default: Date.now },
    previousPublic: { type: Boolean, required: true },
    nextPublic: { type: Boolean, required: true },
    reviewedHash: String,
    reviewToken: String,
    authorizationRef: {
      type: String,
      required: function () {
        return this.action === "approve";
      },
    },
    reason: {
      type: String,
      required: function () {
        return this.action === "revoke";
      },
    },
    sourceId: Schema.Types.ObjectId,
    withdrawnJobs: Number,
  },
  { collection: "audit_logs", strict: "throw", versionKey: false },
);
auditSchema.index(
  { target: 1, targetId: 1, occurredAt: -1, _id: -1 },
  { name: "audit_target_history" },
);
auditSchema.index(
  { operationId: 1, targetId: 1 },
  { unique: true, name: "audit_operation_target" },
);
export type AuditEvent = InferSchemaType<typeof auditSchema>;
export const AuditLog: Model<AuditEvent> =
  (mongoose.models.AuditLog as Model<AuditEvent> | undefined) ??
  model<AuditEvent>("AuditLog", auditSchema);
