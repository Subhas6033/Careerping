import { z } from "zod";
import { publicCompanySummarySchema } from "./company.schema.js";
import { publicObjectIdSchema, publicPageQuerySchema } from "./pagination.schema.js";
import { EMPLOYMENT_TYPES, SALARY_PERIODS } from "../constants/job-types.js";
import { EXPERIENCE_LEVELS } from "../constants/experience-levels.js";
import { WORK_MODES } from "../constants/work-modes.js";
import { JOB_STATUSES } from "../enums/job-status.enum.js";

const optionalHttpUrl = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return (
        (parsed.protocol === "https:" || parsed.protocol === "http:") &&
        !parsed.username &&
        !parsed.password
      );
    } catch {
      return false;
    }
  })
  .optional();

const experienceSchema = z
  .object({
    minYears: z.number().min(0).max(60).optional(),
    maxYears: z.number().min(0).max(60).optional(),
    level: z.enum(EXPERIENCE_LEVELS).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.minYears === undefined ||
      value.maxYears === undefined ||
      value.minYears <= value.maxYears,
    "Minimum experience must not exceed maximum experience",
  );

const graduationSchema = z
  .object({
    minYear: z.number().int().min(1950).max(2200).optional(),
    maxYear: z.number().int().min(1950).max(2200).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.minYear === undefined || value.maxYear === undefined || value.minYear <= value.maxYear,
    "Minimum graduation year must not exceed maximum graduation year",
  );

const salarySchema = z
  .object({
    min: z.number().nonnegative().max(1_000_000_000).optional(),
    max: z.number().nonnegative().max(1_000_000_000).optional(),
    period: z.enum(SALARY_PERIODS).optional(),
  })
  .strict()
  .refine(
    (value) => value.min === undefined || value.max === undefined || value.min <= value.max,
    "Minimum salary must not exceed maximum salary",
  );

const safeMetadataSchema = z
  .object({
    departmentId: z.string().trim().max(180).optional(),
    requisitionId: z.string().trim().max(180).optional(),
    jobCode: z.string().trim().max(180).optional(),
    locationId: z.string().trim().max(180).optional(),
    offices: z
      .array(
        z.strictObject({
          id: z.string().min(1).max(180),
          name: z.string().trim().min(1).max(180),
          location: z.string().trim().max(300).optional(),
        }),
      )
      .max(50)
      .optional(),
  })
  .strict();

export const discoveredJobSchema = z
  .object({
    companyId: z.string().trim().min(1).max(64),
    sourceId: z.string().trim().min(1).max(64),
    externalId: z.string().trim().min(1).max(240),
    title: z.string().trim().min(1).max(300),
    description: z.string().max(100_000).optional(),
    department: z.string().trim().max(180).optional(),
    category: z.string().trim().max(180).optional(),
    location: z.string().trim().max(300).optional(),
    country: z.string().trim().max(100).optional(),
    workMode: z.enum(WORK_MODES).optional(),
    employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
    experience: experienceSchema.optional(),
    skills: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
    education: z
      .object({
        level: z.string().trim().max(120).optional(),
        fieldsOfStudy: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
      })
      .strict()
      .optional(),
    graduationEligibility: graduationSchema.optional(),
    salary: salarySchema.optional(),
    currency: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{3}$/)
      .transform((value) => value.toUpperCase())
      .optional(),
    jobUrl: optionalHttpUrl,
    canonicalUrl: optionalHttpUrl,
    applyUrl: optionalHttpUrl,
    contentHash: z.string().trim().min(1).max(256).optional(),
    providerUpdatedAt: z.iso.datetime({ offset: true }).optional(),
    publishedAt: z.string().datetime({ offset: true }).optional(),
    observedAt: z.string().datetime({ offset: true }).optional(),
    sourceMetadata: safeMetadataSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.salary &&
      (value.salary.min !== undefined || value.salary.max !== undefined) &&
      !value.currency
    ) {
      context.addIssue({
        code: "custom",
        path: ["currency"],
        message: "Currency is required when a salary amount is supplied",
      });
    }
  });

export const jobStatusSchema = z.enum(JOB_STATUSES);

const filterText = z.string().trim().min(1).max(100);
const filterDate = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());
const keyword = z
  .string()
  .trim()
  .min(2)
  .max(100)
  .transform((value) => (value.match(/[\p{L}\p{N}]+/gu) ?? []).join(" ").toLowerCase())
  .pipe(
    z
      .string()
      .min(2)
      .refine((value) => value.split(" ").length <= 10),
  );

const jobFilters = publicPageQuerySchema.extend({
  q: keyword.optional(),
  title: filterText.optional(),
  companyId: publicObjectIdSchema.optional(),
  location: filterText.optional(),
  country: filterText.optional(),
  department: filterText.optional(),
  category: filterText.optional(),
  workMode: z.enum(WORK_MODES).optional(),
  employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
  experienceLevel: z.enum(EXPERIENCE_LEVELS).optional(),
  discoveredFrom: filterDate.optional(),
  discoveredTo: filterDate.optional(),
  publishedFrom: filterDate.optional(),
  publishedTo: filterDate.optional(),
  sort: z.enum(["newest", "oldest"]).default("newest"),
});

function validateJobDates(
  value: {
    discoveredFrom?: string;
    discoveredTo?: string;
    publishedFrom?: string;
    publishedTo?: string;
  },
  context: z.RefinementCtx,
) {
  for (const [from, to] of [
    ["discoveredFrom", "discoveredTo"],
    ["publishedFrom", "publishedTo"],
  ] as const) {
    if (value[from] && value[to] && Date.parse(value[from]) > Date.parse(value[to]))
      context.addIssue({ code: "custom", path: [to], message: "End must be on or after start" });
  }
}

export const jobListQuerySchema = jobFilters.superRefine(validateJobDates);
export const recentJobQuerySchema = jobFilters
  .extend({ sort: z.literal("newest").default("newest") })
  .superRefine(validateJobDates);
export const jobSearchQuerySchema = jobFilters.extend({ q: keyword }).superRefine(validateJobDates);
export const companyJobQuerySchema = jobFilters
  .omit({ companyId: true })
  .superRefine(validateJobDates);

export const publicJobListItemSchema = z.object({
  id: publicObjectIdSchema,
  title: discoveredJobSchema.shape.title,
  company: publicCompanySummarySchema,
  location: discoveredJobSchema.shape.location,
  country: discoveredJobSchema.shape.country,
  department: discoveredJobSchema.shape.department,
  category: discoveredJobSchema.shape.category,
  workMode: z.enum(WORK_MODES),
  employmentType: discoveredJobSchema.shape.employmentType,
  experience: experienceSchema.optional(),
  publishedAt: z.iso.datetime().optional(),
  discoveredAt: z.iso.datetime(),
  status: z.literal("active"),
});

export const publicJobDetailSchema = publicJobListItemSchema.extend({
  description: discoveredJobSchema.shape.description,
  skills: discoveredJobSchema.shape.skills,
  education: discoveredJobSchema.shape.education,
  graduationEligibility: graduationSchema.optional(),
  salary: salarySchema.optional(),
  currency: discoveredJobSchema.shape.currency,
  jobUrl: optionalHttpUrl,
  applyUrl: optionalHttpUrl,
});
