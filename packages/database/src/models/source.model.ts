import mongoose, { Schema, Types, model, type HydratedDocument, type Model } from "mongoose";
import { isIP } from "node:net";
import { JOB_SOURCE_PROVIDERS, SourceStatus, type JobSourceProvider } from "@careerping/shared";

export interface CollectionWindow {
  scheduledAt: Date;
  reservedAt: Date;
  reviewAt: Date;
  deadline?: Date;
}

export interface SourceRecord {
  companyId: Types.ObjectId;
  provider: JobSourceProvider;
  externalKey: string;
  endpointUrl?: string;
  publicationRevision?: number;
  discoveryGrant?: string;
  discoverySuspended?: boolean;
  discoveryExpiresAt?: Date;
  isEnabled: boolean;
  status: SourceStatus;
  pollingIntervalSeconds: number;
  nextCollectionAt: Date;
  collectionWindow?: CollectionWindow;
  lastCheckedAt?: Date;
  lastSuccessfulAt?: Date;
  consecutiveFailures: number;
  lastError?: string;
  providerConfig?: {
    boardIdentifier?: string;
    tenantIdentifier?: string;
    apiVersion?: string;
    resourcePath?: string;
  };
  createdAt: Date;
  updatedAt: Date;
}

export type SourceDocument = HydratedDocument<SourceRecord>;
export type SourceModelType = Model<SourceRecord>;

const providerConfigSchema = new Schema<NonNullable<SourceRecord["providerConfig"]>>(
  {
    boardIdentifier: { type: String, trim: true, maxlength: 180 },
    tenantIdentifier: { type: String, trim: true, maxlength: 180 },
    apiVersion: { type: String, trim: true, maxlength: 60 },
    resourcePath: { type: String, trim: true, maxlength: 500 },
  },
  { _id: false, strict: "throw" },
);

const sourceSchema = new Schema<SourceRecord>(
  {
    companyId: { type: Schema.Types.ObjectId, ref: "Company", required: true },
    provider: { type: String, enum: JOB_SOURCE_PROVIDERS, required: true },
    externalKey: { type: String, required: true, trim: true, minlength: 1, maxlength: 200 },
    endpointUrl: { type: String, trim: true, maxlength: 2048, validate: endpointValidator },
    publicationRevision: Number,
    discoveryGrant: String,
    discoverySuspended: Boolean,
    discoveryExpiresAt: Date,
    isEnabled: { type: Boolean, default: false, required: true },
    status: {
      type: String,
      enum: Object.values(SourceStatus),
      default: SourceStatus.UNKNOWN,
      required: true,
    },
    pollingIntervalSeconds: { type: Number, min: 60, max: 604800, default: 300, required: true },
    nextCollectionAt: { type: Date, default: Date.now, required: true },
    collectionWindow: {
      type: new Schema<CollectionWindow>(
        {
          scheduledAt: { type: Date, required: true },
          reservedAt: { type: Date, required: true },
          reviewAt: { type: Date, required: true },
          deadline: Date,
        },
        { _id: false },
      ),
      default: undefined,
    },
    lastCheckedAt: Date,
    lastSuccessfulAt: Date,
    consecutiveFailures: { type: Number, min: 0, default: 0, required: true },
    lastError: { type: String, trim: true, maxlength: 500 },
    providerConfig: { type: providerConfigSchema, default: undefined },
  },
  { timestamps: true, strict: "throw", collection: "sources" },
);

function endpointValidator(value: string | undefined): boolean {
  if (value === undefined || value === "") return true;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (
      url.username ||
      url.password ||
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    )
      return false;
    if (isIP(host) === 4 && isPrivateIpv4(host)) return false;
    if (isIP(host) === 6) {
      const mappedIpv4 = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
      if (mappedIpv4 && isPrivateIpv4(mappedIpv4)) return false;
      if (/^(::|::1|fc|fd|fe80:|ff)/i.test(host)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isPrivateIpv4(host: string): boolean {
  const octets = host.split(".").map(Number);
  const [first = 0, second = 0, third = 0] = octets;
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 192 && second === 0 && third === 0) ||
    (first === 198 && (second === 18 || second === 19 || (second === 51 && third === 100))) ||
    (first === 203 && second === 0 && third === 113) ||
    first >= 224
  );
}

sourceSchema.path("endpointUrl").validate(function (value: string | undefined) {
  const requiredForProvider =
    this.provider === "authorized_api" ||
    this.provider === "rss" ||
    this.provider === "authorized_career_page";
  return !requiredForProvider || Boolean(value);
}, "Endpoint URL is required for this provider");

sourceSchema.index(
  { companyId: 1, provider: 1, externalKey: 1 },
  { unique: true, name: "source_identity_unique" },
);
sourceSchema.index(
  { discoveryGrant: 1, isEnabled: 1 },
  {
    name: "source_discovery_grant",
    partialFilterExpression: { discoveryGrant: { $exists: true } },
  },
);
sourceSchema.index({ isEnabled: 1, nextCollectionAt: 1, _id: 1 }, { name: "source_due_schedule" });
sourceSchema.index(
  { isEnabled: 1, "collectionWindow.scheduledAt": 1, nextCollectionAt: 1, _id: 1 },
  { name: "source_admission_schedule" },
);
sourceSchema.index(
  { "collectionWindow.reviewAt": 1, _id: 1 },
  {
    name: "source_window_recovery",
    partialFilterExpression: { collectionWindow: { $exists: true } },
  },
);
sourceSchema.index({ status: 1, lastCheckedAt: -1 }, { name: "source_health_history" });

export const Source =
  (mongoose.models.Source as SourceModelType | undefined) ??
  model<SourceRecord>("Source", sourceSchema);

// Legacy/manual sources retain their original eligibility.
export function currentGrant(now = new Date()) {
  return { $or: [{ discoveryGrant: { $exists: false } }, { discoveryExpiresAt: { $gt: now } }] };
}

export function grantActive(source: Pick<SourceRecord, "discoveryGrant" | "discoveryExpiresAt">) {
  return (
    source.discoveryGrant === undefined ||
    (!!source.discoveryExpiresAt && source.discoveryExpiresAt > new Date())
  );
}
