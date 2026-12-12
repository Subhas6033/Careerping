import mongoose, { Schema, Types, model, type HydratedDocument, type Model } from "mongoose";
import {
  EMPLOYMENT_TYPES,
  EXPERIENCE_LEVELS,
  JobStatus,
  SALARY_PERIODS,
  WORK_MODES,
  type DiscoveredJobInput,
} from "@careerping/shared";

export interface JobRecord extends Omit<
  DiscoveredJobInput,
  "companyId" | "sourceId" | "observedAt" | "publishedAt" | "providerUpdatedAt"
> {
  companyId: Types.ObjectId;
  sourceId: Types.ObjectId;
  externalId: string;
  workMode: NonNullable<DiscoveredJobInput["workMode"]>;
  skills: string[];
  publishedAt?: Date;
  providerUpdatedAt?: Date;
  discoveredAt: Date;
  firstSeenAt: Date;
  lastSeenAt: Date;
  expiredAt?: Date;
  status: JobStatus;
  publicationRevision?: number;
  approvedSourceRevision?: number;
  isPublic?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type JobDocument = HydratedDocument<JobRecord>;
export type JobModelType = Model<JobRecord>;

const experienceSchema = new Schema(
  {
    minYears: { type: Number, min: 0, max: 60 },
    maxYears: { type: Number, min: 0, max: 60 },
    level: { type: String, enum: EXPERIENCE_LEVELS },
  },
  { _id: false, strict: "throw" },
);

const educationSchema = new Schema(
  {
    level: { type: String, trim: true, maxlength: 120 },
    fieldsOfStudy: { type: [String], default: undefined, validate: boundedStringArray(50, 120) },
  },
  { _id: false, strict: "throw" },
);

const graduationSchema = new Schema(
  {
    minYear: { type: Number, min: 1950, max: 2200, validate: Number.isInteger },
    maxYear: { type: Number, min: 1950, max: 2200, validate: Number.isInteger },
  },
  { _id: false, strict: "throw" },
);

const salarySchema = new Schema(
  {
    min: { type: Number, min: 0, max: 1_000_000_000 },
    max: { type: Number, min: 0, max: 1_000_000_000 },
    period: { type: String, enum: SALARY_PERIODS },
  },
  { _id: false, strict: "throw" },
);

const sourceMetadataSchema = new Schema(
  {
    departmentId: { type: String, trim: true, maxlength: 180 },
    requisitionId: { type: String, trim: true, maxlength: 180 },
    jobCode: { type: String, trim: true, maxlength: 180 },
    locationId: { type: String, trim: true, maxlength: 180 },
    offices: {
      type: [
        new Schema(
          {
            id: { type: String, required: true, maxlength: 180 },
            name: { type: String, required: true, maxlength: 180 },
            location: { type: String, maxlength: 300 },
          },
          { _id: false, strict: "throw" },
        ),
      ],
      default: undefined,
    },
  },
  { _id: false, strict: "throw" },
);

const jobSchema = new Schema<JobRecord>(
  {
    companyId: { type: Schema.Types.ObjectId, ref: "Company", required: true },
    sourceId: { type: Schema.Types.ObjectId, ref: "Source", required: true },
    externalId: { type: String, required: true, trim: true, minlength: 1, maxlength: 240 },
    title: { type: String, required: true, trim: true, minlength: 1, maxlength: 300 },
    description: { type: String, maxlength: 100_000 },
    department: { type: String, trim: true, maxlength: 180 },
    category: { type: String, trim: true, maxlength: 180 },
    location: { type: String, trim: true, maxlength: 300 },
    country: { type: String, trim: true, maxlength: 100 },
    workMode: { type: String, enum: WORK_MODES, default: "unspecified", required: true },
    employmentType: { type: String, enum: EMPLOYMENT_TYPES },
    experience: {
      type: experienceSchema,
      validate: (value: { minYears?: number; maxYears?: number } | undefined) =>
        !value ||
        value.minYears === undefined ||
        value.maxYears === undefined ||
        value.minYears <= value.maxYears,
    },
    skills: { type: [String], default: [], validate: boundedStringArray(100, 100) },
    education: educationSchema,
    graduationEligibility: {
      type: graduationSchema,
      validate: (value: { minYear?: number; maxYear?: number } | undefined) =>
        !value ||
        value.minYear === undefined ||
        value.maxYear === undefined ||
        value.minYear <= value.maxYear,
    },
    salary: {
      type: salarySchema,
      validate: (value: { min?: number; max?: number } | undefined) =>
        !value || value.min === undefined || value.max === undefined || value.min <= value.max,
    },
    currency: { type: String, uppercase: true, trim: true, match: /^[A-Z]{3}$/ },
    jobUrl: { type: String, trim: true, maxlength: 2048, validate: httpUrlValidator },
    canonicalUrl: { type: String, trim: true, maxlength: 2048, validate: httpUrlValidator },
    applyUrl: { type: String, trim: true, maxlength: 2048, validate: httpUrlValidator },
    contentHash: { type: String, trim: true, maxlength: 256 },
    publishedAt: Date,
    providerUpdatedAt: Date,
    publicationRevision: Number,
    approvedSourceRevision: Number,
    isPublic: { type: Boolean, default: false },
    discoveredAt: { type: Date, required: true, default: Date.now },
    firstSeenAt: { type: Date, required: true, default: Date.now },
    lastSeenAt: { type: Date, required: true, default: Date.now },
    expiredAt: Date,
    status: {
      type: String,
      enum: Object.values(JobStatus),
      default: JobStatus.ACTIVE,
      required: true,
    },
    sourceMetadata: sourceMetadataSchema,
  },
  { timestamps: true, strict: "throw", collection: "jobs" },
);

function boundedStringArray(maxItems: number, maxLength: number) {
  return {
    validator: (values: string[]) =>
      Array.isArray(values) &&
      values.length <= maxItems &&
      values.every(
        (value) =>
          typeof value === "string" && value.trim().length > 0 && value.length <= maxLength,
      ),
    message: "Array contains invalid or excessive values",
  };
}

function httpUrlValidator(value: string | undefined): boolean {
  if (value === undefined || value === "") return true;
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password
    );
  } catch {
    return false;
  }
}

jobSchema.path("salary").validate(function (
  this: { currency?: string; get?: (path: string) => unknown },
  value: { min?: number; max?: number } | undefined,
) {
  const currency = this.get?.("currency") ?? this.currency;
  return !value || (value.min === undefined && value.max === undefined) || Boolean(currency);
}, "Currency is required when a salary amount is supplied");

jobSchema.index(
  { sourceId: 1, externalId: 1 },
  { unique: true, name: "job_source_external_unique" },
);
jobSchema.index({ status: 1, discoveredAt: -1, _id: -1 }, { name: "job_status_recent_cursor" });
jobSchema.index(
  { companyId: 1, status: 1, discoveredAt: -1 },
  { name: "job_company_status_recent" },
);
jobSchema.index({ sourceId: 1, status: 1, lastSeenAt: -1 }, { name: "job_source_seen" });
jobSchema.index({ companyId: 1, canonicalUrl: 1 }, { name: "job_company_canonical_candidate" });

const publicJobs = { status: JobStatus.ACTIVE, isPublic: true };
jobSchema.index(
  { discoveredAt: -1, _id: -1 },
  {
    name: "job_public_recent",
    partialFilterExpression: publicJobs,
  },
);
jobSchema.index(
  { companyId: 1, discoveredAt: -1, _id: -1 },
  {
    name: "job_public_company_recent",
    partialFilterExpression: publicJobs,
  },
);
jobSchema.index(
  { title: "text", description: "text", location: "text", department: "text", category: "text" },
  { name: "job_public_keyword", partialFilterExpression: publicJobs, default_language: "none" },
);

export const Job =
  (mongoose.models.Job as JobModelType | undefined) ?? model<JobRecord>("Job", jobSchema);
