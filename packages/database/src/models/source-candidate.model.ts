import mongoose, { Schema, model, type InferSchemaType, type Model } from "mongoose";

const schema = new Schema(
  {
    key: { type: String, required: true },
    slug: { type: String, required: true },
    name: { type: String, required: true },
    website: String,
    careerUrl: { type: String, required: true },
    discoveryProvider: { type: String, required: true },
    provider: { type: String, required: true },
    board: { type: String, required: true },
    accessRef: { type: String, required: true },
    firstDiscoveredAt: { type: Date, required: true },
    lastDiscoveredAt: { type: Date, required: true },
    state: {
      type: String,
      enum: ["pending", "approved", "registered", "rejected", "withdrawn"],
      required: true,
    },
    validated: { type: Boolean, required: true },
    authorization: {
      type: String,
      enum: ["pending", "approved", "denied", "withdrawn"],
      required: true,
    },
    grantRef: String,
    grantKey: String,
    expiresAt: Date,
    sourceId: Schema.Types.ObjectId,
    retryable: Boolean,
    failure: String,
  },
  { strict: "throw", collection: "sourceCandidates" },
);
schema.index({ key: 1 }, { unique: true, name: "discovery_identity" });
schema.index({ state: 1, lastDiscoveredAt: 1 }, { name: "discovery_status" });

type Candidate = InferSchemaType<typeof schema>;
export const SourceCandidate =
  (mongoose.models.SourceCandidate as Model<Candidate> | undefined) ??
  model<Candidate>("SourceCandidate", schema);
