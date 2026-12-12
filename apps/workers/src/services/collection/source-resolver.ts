import { createHash } from "node:crypto";
import { z } from "zod";
import {
  detectGreenhouse,
  jsonCatalog,
  readBoundedJson,
  type CompanyCandidate,
} from "@careerping/collectors";
import {
  Source,
  SourceCandidate,
  RegistrationConflict,
  registerGreenhouse,
  isDuplicateKeyError,
} from "@careerping/database";
import { companySlugSchema, companySchema, greenhouseBoardTokenSchema } from "@careerping/shared";

const reference = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/);
const permissions = z.strictObject({
  ref: reference,
  collection: z.boolean(),
  storage: z.boolean(),
  expiresAt: z.iso.datetime({ offset: true }),
  revoked: z.boolean().default(false),
});
const policySchema = z.strictObject({
  catalog: z.string().min(1).max(2048),
  accessRef: reference,
  accessUntil: z.iso.datetime({ offset: true }),
  catalogGrant: permissions.extend({ scope: z.literal("all-listed-greenhouse-boards") }).optional(),
  grants: z
    .array(
      permissions.extend({
        slug: companySlugSchema,
        name: companySchema.shape.name,
        board: greenhouseBoardTokenSchema,
      }),
    )
    .max(500),
});

type Policy = z.infer<typeof policySchema>;
type Grant = Policy["grants"][number];
const hash = (...values: string[]) =>
  createHash("sha256").update(JSON.stringify(values)).digest("hex");
const identity = ({ slug, name, board }: Pick<CompanyCandidate, "slug" | "name" | "board">) =>
  hash("greenhouse", slug, name, board);
const grantKey = (grant: Grant) => hash(identity(grant), grant.ref, grant.expiresAt);
const allowed = (grant: z.infer<typeof permissions>) =>
  grant.collection && grant.storage && !grant.revoked && Date.parse(grant.expiresAt) > Date.now();

export async function loadDiscoveryPolicy(path: string) {
  const policy = policySchema.parse(await readBoundedJson(path));
  const grants = new Map(policy.grants.map((grant) => [identity(grant), grant]));
  if (grants.size !== policy.grants.length || (policy.catalogGrant && grants.size))
    throw new Error("ambiguous_discovery_policy");
  return { policy, grants, catalog: jsonCatalog(policy.catalog) };
}

// This deployment owns one authoritative policy. Withdrawal must work even if the feed is down.
async function reconcile(grants: Grant[]) {
  const active = grants.filter(allowed).map(grantKey);
  const expired = { $lte: new Date() };
  const result = await Source.updateMany(
    {
      discoveryGrant: { $exists: true },
      isEnabled: true,
      $or: [{ discoveryGrant: { $nin: active } }, { discoveryExpiresAt: expired }],
    },
    { $set: { isEnabled: false, discoverySuspended: true }, $inc: { publicationRevision: 1 } },
  );
  await SourceCandidate.updateMany(
    {
      authorization: "approved",
      $or: [{ grantKey: { $nin: active } }, { expiresAt: expired }],
    },
    { $set: { authorization: "withdrawn", state: "withdrawn", retryable: false } },
  );
  return result.modifiedCount;
}

export async function discover(path: string, limit: number, signal?: AbortSignal) {
  const { policy, grants, catalog } = await loadDiscoveryPolicy(path);
  const bulk = policy.catalogGrant;
  const accessUntil = Date.parse(policy.accessUntil);
  // A licensed snapshot is authoritative for membership. Explicit grants are
  // independent of feed availability and can be withdrawn before a fetch.
  const listed = bulk && allowed(bulk) && accessUntil > Date.now();
  let withdrawn = listed ? 0 : await reconcile(policy.grants);
  if (Date.parse(policy.accessUntil) <= Date.now()) throw new Error("discovery_access_expired");
  const rows = (await catalog.read(limit)).map(detectGreenhouse);
  if (bulk) {
    for (const candidate of rows) {
      if (!candidate) continue;
      grants.set(identity(candidate), {
        ...bulk,
        slug: candidate.slug,
        name: candidate.name,
        board: candidate.board,
        expiresAt: new Date(Math.min(Date.parse(bulk.expiresAt), accessUntil)).toISOString(),
      });
    }
    if (listed) withdrawn = await reconcile([...grants.values()]);
  }
  const stats = {
    discovered: rows.length,
    duplicates: 0,
    greenhouse: 0,
    validated: 0,
    invalid: 0,
    pending: 0,
    rejected: 0,
    denied: 0,
    conflicts: 0,
    companies: 0,
    sources: 0,
    enabled: 0,
    withdrawn,
  };
  const seen = new Set<string>();
  for (const candidate of rows) {
    signal?.throwIfAborted();
    if (accessUntil <= Date.now()) throw new Error("discovery_access_expired");
    if (!candidate) {
      stats.invalid++;
      continue;
    }
    stats.greenhouse++;
    stats.validated++;
    const key = identity(candidate);
    if (seen.has(key)) {
      stats.duplicates++;
      continue;
    }
    seen.add(key);
    const now = new Date();
    const grant = grants.get(key);
    const approved = grant && allowed(grant);
    const state = approved ? "approved" : grant ? "rejected" : "pending";
    const observed = {
      ...candidate,
      discoveryProvider: catalog.provider,
      accessRef: policy.accessRef,
      validated: true,
    };
    const update = {
      $set: observed,
      $max: { lastDiscoveredAt: now },
      $setOnInsert: {
        firstDiscoveredAt: now,
        state,
        retryable: !!approved,
        authorization: approved ? "approved" : grant ? "denied" : "pending",
      },
    };
    try {
      const write = await SourceCandidate.updateOne({ key }, update, { upsert: true });
      if (!write.upsertedCount) stats.duplicates++;
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      await SourceCandidate.updateOne({ key }, update);
      stats.duplicates++;
    }
    if (!grant || !approved) {
      if (grant) {
        stats.rejected++;
        stats.denied++;
      } else stats.pending++;
      await SourceCandidate.updateOne(
        { key, sourceId: { $exists: false } },
        {
          $set: {
            state,
            authorization: grant ? "denied" : "pending",
            retryable: false,
            ...(grant ? { grantRef: grant.ref, expiresAt: new Date(grant.expiresAt) } : {}),
          },
        },
      );
      continue;
    }
    const rights = {
      grantKey: grantKey(grant),
      grantRef: grant.ref,
      expiresAt: new Date(grant.expiresAt),
    };
    // A retry after a crash replays the same candidate and registration transaction.
    await SourceCandidate.updateOne(
      { key, state: { $ne: "registered" } },
      {
        $set: { ...rights, state: "approved", authorization: "approved", retryable: true },
      },
    );
    try {
      let activated = false;
      const result = await registerGreenhouse(
        candidate.slug,
        candidate.name,
        candidate.board,
        async (source, created, session) => {
          if (!allowed(grant) || accessUntil <= Date.now()) throw new Error("grant_expired");
          // An operator-disabled or manual source is never activated by replay.
          const activation = await Source.updateOne(
            {
              _id: source.id,
              isEnabled: false,
              ...(created ? {} : { discoverySuspended: true, discoveryGrant: { $exists: true } }),
            },
            {
              $set: {
                discoveryGrant: rights.grantKey,
                discoveryExpiresAt: rights.expiresAt,
                isEnabled: true,
                discoverySuspended: false,
              },
            },
            { session },
          );
          activated = activation.modifiedCount === 1;
          const persisted = await SourceCandidate.updateOne(
            { key, authorization: "approved", grantKey: rights.grantKey },
            {
              $set: {
                ...rights,
                sourceId: source.id,
                state: "registered",
                authorization: "approved",
                retryable: false,
              },
              $unset: { failure: 1 },
            },
            { session },
          );
          if (!persisted.matchedCount) throw new Error("discovery_grant_changed");
        },
      );
      stats.companies += Number(result.companyCreated);
      stats.sources += Number(result.sourceCreated);
      stats.enabled += Number(activated);
    } catch (error) {
      const conflict = error instanceof RegistrationConflict;
      await SourceCandidate.updateOne(
        { key, state: { $ne: "registered" } },
        {
          $set: {
            state: conflict ? "rejected" : "approved",
            retryable: !conflict,
            failure: conflict ? "identity_conflict" : "registration_failed",
          },
        },
      );
      if (!conflict) throw error;
      stats.rejected++;
      stats.conflicts++;
    }
  }
  return stats;
}
