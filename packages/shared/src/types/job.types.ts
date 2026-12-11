import type { z } from "zod";
import type {
  jobListQuerySchema,
  publicJobListItemSchema,
  publicJobDetailSchema,
} from "../schemas/job.schema.js";
import type { EmploymentType, SalaryPeriod } from "../constants/job-types.js";
import type { WorkMode } from "../constants/work-modes.js";
import type { ExperienceLevel } from "../constants/experience-levels.js";
import type { JobStatus } from "../enums/job-status.enum.js";

export interface ExperienceRequirements {
  minYears?: number;
  maxYears?: number;
  level?: ExperienceLevel;
}

export interface EducationRequirements {
  level?: string;
  fieldsOfStudy?: string[];
}

export interface GraduationEligibility {
  minYear?: number;
  maxYear?: number;
}

export interface SalaryInformation {
  min?: number;
  max?: number;
  period?: SalaryPeriod;
}

export interface SafeJobMetadata {
  departmentId?: string;
  requisitionId?: string;
  jobCode?: string;
  locationId?: string;
  offices?: { id: string; name: string; location?: string }[];
}

/** Normalized provider observation accepted at the persistence boundary. */
export interface DiscoveredJobInput {
  companyId: string;
  sourceId: string;
  externalId: string;
  title: string;
  description?: string;
  department?: string;
  category?: string;
  location?: string;
  country?: string;
  workMode?: WorkMode;
  employmentType?: EmploymentType;
  experience?: ExperienceRequirements;
  skills?: string[];
  education?: EducationRequirements;
  graduationEligibility?: GraduationEligibility;
  salary?: SalaryInformation;
  currency?: string;
  jobUrl?: string;
  canonicalUrl?: string;
  applyUrl?: string;
  contentHash?: string;
  publishedAt?: string;
  providerUpdatedAt?: string;
  observedAt?: string;
  sourceMetadata?: SafeJobMetadata;
}

/** Internal repository DTO with string IDs and ISO dates. */
export interface JobDto {
  id: string;
  companyId: string;
  sourceId: string;
  externalId: string;
  title: string;
  description?: string;
  department?: string;
  category?: string;
  location?: string;
  country?: string;
  workMode: WorkMode;
  employmentType?: EmploymentType;
  experience?: ExperienceRequirements;
  skills: string[];
  education?: EducationRequirements;
  graduationEligibility?: GraduationEligibility;
  salary?: SalaryInformation;
  currency?: string;
  jobUrl?: string;
  canonicalUrl?: string;
  applyUrl?: string;
  contentHash?: string;
  publishedAt?: string;
  providerUpdatedAt?: string;
  discoveredAt: string;
  firstSeenAt: string;
  lastSeenAt: string;
  expiredAt?: string;
  status: JobStatus;
  sourceMetadata?: SafeJobMetadata;
  createdAt: string;
  updatedAt: string;
}

export type JobObservationResult = "inserted" | "updated" | "unchanged" | "stale";

export type JobListQuery = z.output<typeof jobListQuerySchema>;
export type PublicJobListItem = z.output<typeof publicJobListItemSchema>;
export type PublicJobDetail = z.output<typeof publicJobDetailSchema>;
