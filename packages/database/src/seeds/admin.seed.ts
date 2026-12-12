import { createHash, randomUUID } from "node:crypto";
import mongoose, { type ClientSession } from "mongoose";
import { greenhouseBoardTokenSchema } from "@careerping/shared";
import { AuditLog, Company, Job, Source, currentGrant, grantActive } from "../models/index.js";
import { appendPublicationEvent } from "../repositories/audit-log.repository.js";
import { isValidObjectId, parseObjectId } from "../utils/object-id.js";

export const publicationCommands = new Set([
  "inspect-publication",
  "approve-company",
  "revoke-company",
  "approve-job",
  "revoke-job",
  "approve-reviewed-jobs",
]);
const digest = /^[a-f0-9]{64}$/;
const identifier = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
const reference = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{1,119}$/;

export class PublicationError extends Error {}
function requireInput(value: unknown, message: string): asserts value {
  if (!value) throw new PublicationError(message);
}

type Entry = { id: string; hash?: string; reviewToken?: string; authorizationRef?: string };
function validateEntry(input: unknown, approve: boolean, job: boolean): Entry {
  requireInput(input && typeof input === "object" && !Array.isArray(input), "Invalid review entry");
  const row = input as Record<string, unknown>;
  requireInput(
    Object.keys(row).every((key) =>
      ["id", "hash", "reviewToken", "authorizationRef"].includes(key),
    ),
    "Unexpected review field",
  );
  requireInput(isValidObjectId(row.id), "Invalid publication target ID");
  const id = row.id.toLowerCase();
  if (!approve) return { id };
  requireInput(
    typeof row.authorizationRef === "string" && reference.test(row.authorizationRef),
    "Invalid redistribution reference",
  );
  requireInput(
    typeof row.reviewToken === "string" && digest.test(row.reviewToken),
    "Missing or invalid review token",
  );
  if (job)
    requireInput(
      typeof row.hash === "string" && digest.test(row.hash),
      "Missing or invalid reviewed hash",
    );
  return {
    id,
    authorizationRef: row.authorizationRef,
    reviewToken: row.reviewToken,
    ...(job ? { hash: row.hash as string } : {}),
  };
}

export function publicationOptions(mode: string) {
  const env = process.env;
  const inspect = mode === "inspect-publication";
  const approve = mode.startsWith("approve-");
  const batch = mode === "approve-reviewed-jobs";
  const target = inspect ? env.PUBLICATION_TARGET : mode.endsWith("company") ? "company" : "job";
  requireInput(target === "company" || target === "job", "Specify company or job");
  requireInput(
    [undefined, "true", "false"].includes(env.PUBLICATION_DRY_RUN),
    "Invalid dry-run setting",
  );
  const operator = env.PUBLICATION_OPERATOR ?? "";
  const reason = env.PUBLICATION_REASON ?? "";
  const revokeToken = env.PUBLICATION_TOKEN ?? "";
  if (!inspect) {
    requireInput(identifier.test(operator), "Invalid publication operator");
    if (!approve) {
      requireInput(reference.test(reason), "Invalid revocation reason code");
      requireInput(digest.test(revokeToken), "Missing or invalid review token");
    }
  }
  let entries: Entry[];
  if (batch) {
    const raw = env.PUBLICATION_REVIEWS ?? "";
    requireInput(raw.length <= 16384, "Review input too large");
    let rows: unknown;
    try {
      rows = JSON.parse(raw);
    } catch {
      throw new PublicationError("Invalid reviewed batch JSON");
    }
    requireInput(
      Array.isArray(rows) && rows.length >= 1 && rows.length <= 20,
      "Supply 1 to 20 reviewed jobs",
    );
    entries = rows
      .map((row) => validateEntry(row, true, true))
      .sort((a, b) => a.id.localeCompare(b.id));
    requireInput(
      new Set(entries.map((e) => e.id)).size === entries.length,
      "Duplicate reviewed job",
    );
  } else {
    entries = [
      validateEntry(
        {
          id: env.PUBLICATION_ID,
          hash: env.PUBLICATION_HASH,
          authorizationRef: env.PUBLICATION_REF,
          reviewToken: env.PUBLICATION_TOKEN,
        },
        approve,
        target === "job",
      ),
    ];
  }
  return {
    inspect,
    approve,
    operator,
    reason,
    revokeToken,
    entries,
    job: target === "job",
    dryRun: inspect || env.PUBLICATION_DRY_RUN === "true",
  };
}

type Options = ReturnType<typeof publicationOptions>;

async function review(entry: Entry, options: Options, session: ClientSession) {
  const id = parseObjectId(entry.id);
  const job = options.job ? await Job.findById(id).session(session).lean() : null;
  const company = await Company.findById(options.job ? job?.companyId : id)
    .session(session)
    .lean();
  const source = job ? await Source.findById(job.sourceId).session(session).lean() : null;
  const record = options.job ? job : company;
  const reasons: string[] = [];
  const approving = options.approve || options.inspect;
  if (!record) reasons.push("missing_target");
  if (approving) {
    if (!company?.isActive) reasons.push("inactive_or_missing_company");
    if (
      company &&
      ["careerping-development-fixture", "careerping-synthetic-studio"].includes(company.slug)
    )
      reasons.push("reserved_fixture");
    if (job) {
      if (!company?.isPublic) reasons.push("private_company");
      if (job.status !== "active") reasons.push("inactive_job");
      if (!job.contentHash || !digest.test(job.contentHash)) reasons.push("missing_content_hash");
      if (options.approve && job.contentHash !== entry.hash) reasons.push("stale_content");
      const config = source?.providerConfig;
      if (
        !source?.isEnabled ||
        !grantActive(source) ||
        !source.companyId.equals(job.companyId) ||
        source.provider !== "greenhouse" ||
        !greenhouseBoardTokenSchema.safeParse(source.externalKey).success ||
        source.externalKey === "development-fixture-board" ||
        source.endpointUrl !== undefined ||
        config?.tenantIdentifier !== undefined ||
        config?.resourcePath !== undefined ||
        config?.apiVersion !== undefined ||
        (config?.boardIdentifier !== undefined && config.boardIdentifier !== source.externalKey)
      )
        reasons.push("source_ineligible");
    }
  }
  // Bind review to content, identity and revocation generations, excluding worker health and timestamps.
  const reviewToken = createHash("sha256")
    .update(
      JSON.stringify([
        entry.id,
        record?.publicationRevision ?? 0,
        company?._id,
        company?.publicationRevision ?? 0,
        company?.slug,
        company?.name,
        company?.website,
        company?.careersUrl,
        company?.description,
        company?.industry,
        company?.logoUrl,
        company?.headquarters,
        job ? company?.isPublic : undefined,
        job?.contentHash,
        job?.sourceId,
        source?.externalKey,
        source?.publicationRevision ?? 0,
      ]),
    )
    .digest("hex");
  if (options.approve && reviewToken !== entry.reviewToken) reasons.push("stale_review");
  const previousPublic = record?.isPublic === true;
  const currentBinding = !job || job.approvedSourceRevision === (source?.publicationRevision ?? 0);
  // A revoke is tied to the inspected generation, so retries cannot revoke a later approval.
  const revoking = !approving;
  const staleRevoke = revoking && options.revokeToken !== reviewToken;
  const repeated =
    staleRevoke &&
    !previousPublic &&
    Boolean(
      await AuditLog.exists({
        target: options.job ? "job" : "company",
        targetId: id,
        action: "revoke",
        reviewToken: options.revokeToken,
      }).session(session),
    );
  if (staleRevoke && !repeated) reasons.push("stale_review");
  const unchanged = approving ? previousPublic && currentBinding : repeated;
  const summary = {
    id: entry.id,
    previousPublic,
    visible:
      previousPublic &&
      !!company?.isActive &&
      !!company.isPublic &&
      (!job ||
        (job.status === "active" &&
          (job.approvedSourceRevision === undefined ||
            (currentBinding &&
              !!source?.isEnabled &&
              grantActive(source) &&
              source.companyId.equals(job.companyId))))),
    ...(!options.job && company && !unchanged && !reasons.length
      ? {
          jobsToWithdraw: await Job.countDocuments({ companyId: id, isPublic: true }).session(
            session,
          ),
        }
      : {}),
    eligible: reasons.length === 0,
    reasons,
    intended: reasons.length
      ? "blocked"
      : unchanged
        ? "unchanged"
        : approving
          ? "approve"
          : "revoke",
    ...(record ? { reviewToken } : {}),
    ...(job
      ? {
          companyId: job.companyId,
          sourceId: job.sourceId,
          hash: job.contentHash && digest.test(job.contentHash) ? job.contentHash : undefined,
          status: job.status,
          sourceBindingCurrent: currentBinding,
        }
      : {}),
  };
  return { summary, job, company, source, entry };
}

async function applyReview(
  row: Awaited<ReturnType<typeof review>>,
  options: Options,
  operationId: string,
  session: ClientSession,
) {
  const { job, company, source, entry, summary } = row;
  const { approve, operator, reason } = options;
  const targetId = parseObjectId(entry.id);
  if (summary.intended === "unchanged") return;
  const flags = { session, timestamps: false };
  let withdrawnJobs: number | undefined;
  if (job) {
    if (approve) {
      requireInput(company && source, "Missing publication parent");
      // Force write conflicts with concurrent revocation/disable, even under snapshot isolation.
      const parent = await Company.updateOne(
        { _id: company._id, isActive: true, isPublic: true },
        { $inc: { __v: 1 } },
        flags,
      );
      const binding = await Source.updateOne(
        { _id: source._id, companyId: company._id, ...currentGrant(), isEnabled: true },
        { $inc: { __v: 1 } },
        flags,
      );
      requireInput(parent.modifiedCount && binding.modifiedCount, "Publication parent changed");
    }
    const result = await Job.updateOne(
      { _id: targetId, ...(approve ? { status: "active", contentHash: entry.hash } : {}) },
      approve
        ? { $set: { isPublic: true, approvedSourceRevision: source?.publicationRevision ?? 0 } }
        : { $set: { isPublic: false }, $inc: { publicationRevision: 1 } },
      flags,
    );
    requireInput(result.modifiedCount, "Job changed during review");
  } else {
    const result = await Company.updateOne(
      { _id: targetId, ...(approve ? { isActive: true } : {}) },
      { $set: { isPublic: approve }, ...(!approve ? { $inc: { publicationRevision: 1 } } : {}) },
      flags,
    );
    requireInput(result.modifiedCount, "Company changed during review");
    // A private legacy company may still have individually flagged jobs.
    // Neither first approval nor reapproval may expose them implicitly.
    const affected = await Job.updateMany(
      { companyId: targetId, isPublic: true },
      { $set: { isPublic: false }, $inc: { publicationRevision: 1 } },
      flags,
    );
    withdrawnJobs = affected.modifiedCount;
  }
  await appendPublicationEvent(
    {
      operationId,
      operator,
      target: options.job ? "job" : "company",
      targetId,
      action: approve ? "approve" : "revoke",
      previousPublic: summary.previousPublic,
      nextPublic: approve,
      occurredAt: new Date(),
      ...(job ? { sourceId: job.sourceId } : {}),
      reviewToken: summary.reviewToken,
      withdrawnJobs,
      ...(approve
        ? { authorizationRef: entry.authorizationRef, reviewedHash: entry.hash }
        : { reason }),
    },
    session,
  );
}

export async function runPublication(options: Options) {
  const operationId = randomUUID();
  const result = await mongoose.connection.getClient().withSession((session) =>
    session.withTransaction(
      async () => {
        const rows = [];
        for (const entry of options.entries) rows.push(await review(entry, options, session));
        const blocked = rows.some((row) => !row.summary.eligible);
        if (!options.dryRun && !blocked) {
          for (const row of rows) await applyReview(row, options, operationId, session);
        }
        return {
          operationId,
          dryRun: options.dryRun,
          blocked,
          results: rows.map((row) => row.summary),
        };
      },
      { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } },
    ),
  );
  console.info(JSON.stringify(result));
  if (result.blocked && !options.dryRun)
    throw new PublicationError("Publication blocked. No changes committed");
}
