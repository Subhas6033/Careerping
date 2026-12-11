import { createHash } from "node:crypto";
import type { DiscoveredJobInput } from "@careerping/shared";

/** Hashes only supplied normalized content; never fills unknown fields or derives dates. */
export function hashJobContent(job: DiscoveredJobInput): string | undefined {
  const content = {
    title: normalizeText(job.title),
    description: normalizeText(job.description),
    department: normalizeText(job.department),
    category: normalizeText(job.category),
    location: normalizeText(job.location),
    country: normalizeText(job.country),
    workMode: job.workMode,
    employmentType: job.employmentType,
    experience: job.experience,
    skills: job.skills?.map(normalizeText).sort(),
    education: job.education,
    graduationEligibility: job.graduationEligibility,
    salary: job.salary,
    currency: job.currency?.toUpperCase(),
    jobUrl: job.jobUrl,
    canonicalUrl: job.canonicalUrl,
    applyUrl: job.applyUrl,
    sourceMetadata: job.sourceMetadata,
  };
  const serialized = JSON.stringify(sortObjectKeys(content));
  if (!serialized || serialized === "{}") return undefined;
  return createHash("sha256").update(serialized).digest("hex");
}

function sortObjectKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortObjectKeys);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, sortObjectKeys(item)]),
    );
  }
  return value;
}

function normalizeText(value: string | undefined): string | undefined {
  return value?.normalize("NFKC").replace(/\s+/g, " ").trim() || undefined;
}
