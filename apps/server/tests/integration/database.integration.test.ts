import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import request from "supertest";
import { app } from "../../src/app.js";
import {
  companyDetailsResponseSchema,
  jobDetailsResponseSchema,
  JobStatus,
  type DiscoveredJobInput,
} from "@careerping/shared";
import {
  AuditLog,
  Company,
  Job,
  Source,
  SourceLog,
  SourceLogStatus,
  connectDB,
  disconnectDB,
  initializeCoreIndexes,
  mongoUriForDatabase,
  companyRepository,
  jobRepository,
  sourceLogRepository,
  sourceRepository,
  verifyCoreIndexes,
} from "@careerping/database";

async function cleanUpTestDatabase(expectedName: string | undefined) {
  try {
    if (
      expectedName &&
      mongoose.connection.readyState === 1 &&
      mongoose.connection.name === expectedName
    ) {
      await mongoose.connection.dropDatabase();
    }
  } finally {
    await disconnectDB();
  }
}

const configuredTestUri = process.env.TEST_MONGODB_URI;
const isolated = configuredTestUri ? createIsolatedTestUri(configuredTestUri) : undefined;

describe.skipIf(!isolated)("MongoDB persistence integration", () => {
  beforeAll(async () => {
    if (!isolated) throw new Error("TEST_MONGODB_URI is required");
    await connectDB(isolated.uri);
    if (mongoose.connection.name !== isolated.databaseName)
      throw new Error("Connected database name does not match isolated test database");
    await initializeCoreIndexes();
    expect((await verifyCoreIndexes()).every((item) => item.missing.length === 0)).toBe(true);
  }, 30_000);

  beforeEach(async () => {
    await Promise.all([
      Company.deleteMany({}),
      Source.deleteMany({}),
      Job.deleteMany({}),
      SourceLog.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await cleanUpTestDatabase(isolated?.databaseName);
  }, 30_000);

  it("upserts companies idempotently and enforces unique source identity", async () => {
    const companyInput = { name: "Fixture Employer", slug: "fixture-employer" };
    const [first, second] = await Promise.all([
      companyRepository.upsertBySlug(companyInput),
      companyRepository.upsertBySlug(companyInput),
    ]);
    expect(first.id).toBe(second.id);
    expect(
      (await companyRepository.list({ isActive: true, limit: 10 })).items.map(({ id }) => id),
    ).toContain(first.id);
    const source = await sourceRepository.create({
      companyId: first.id,
      provider: "greenhouse",
      externalKey: "board-a",
    });
    const duplicate = await sourceRepository.upsert({
      companyId: first.id,
      provider: "greenhouse",
      externalKey: "board-a",
    });
    expect(duplicate.id).toBe(source.id);
    await expect(
      sourceRepository.create({
        companyId: first.id,
        provider: "greenhouse",
        externalKey: "board-a",
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it("deduplicates concurrent job upserts and protects first-seen timestamps from stale changes", async () => {
    const { companyId, sourceId } = await makeFixture();
    const initialTime = new Date("2026-11-01T10:00:00.000Z");
    const base = {
      companyId,
      sourceId,
      externalId: "gh-100",
      title: "Platform Engineer",
      observedAt: initialTime.toISOString(),
    };
    const parallel = await Promise.all(
      Array.from({ length: 6 }, () => jobRepository.upsertDiscoveredJob(base)),
    );
    expect(await Job.countDocuments({ sourceId })).toBe(1);
    expect(parallel.filter((item) => item.outcome === "inserted")).toHaveLength(1);
    const initialJob = parallel.find((item) => item.outcome === "inserted");
    expect(initialJob).toBeDefined();

    const changedTime = new Date("2026-11-02T10:00:00.000Z");
    const changed = await jobRepository.upsertDiscoveredJob({
      ...base,
      description: "Updated role",
      observedAt: changedTime.toISOString(),
    });
    expect(changed.outcome).toBe("updated");
    expect(changed.job.contentHash).not.toBe(initialJob?.job.contentHash);
    expect(changed.job.discoveredAt).toBe(initialTime.toISOString());
    expect(changed.job.firstSeenAt).toBe(initialTime.toISOString());
    expect(changed.job.lastSeenAt).toBe(changedTime.toISOString());

    const stale = await jobRepository.upsertDiscoveredJob({
      ...base,
      title: "Stale title",
      observedAt: initialTime.toISOString(),
    });
    expect(stale.outcome).toBe("stale");
    expect(stale.job.title).toBe("Platform Engineer");
    expect(stale.job.lastSeenAt).toBe(changedTime.toISOString());
  });

  it("tracks source failure and recovery atomically and ignores delayed health results", async () => {
    const { sourceId } = await makeFixture();
    const failureTimes = Array.from(
      { length: 5 },
      (_, index) => new Date(Date.parse("2026-11-03T10:00:00.000Z") + index * 60_000),
    );
    for (const checkedAt of failureTimes) {
      expect(
        await sourceRepository.recordFailure(
          sourceId,
          {
            checkedAt,
            nextCollectionAt: new Date(checkedAt.getTime() + 300_000),
          },
          new Error("Bearer super-secret"),
        ),
      ).toBe(true);
    }
    const unhealthy = await sourceRepository.findById(sourceId);
    expect(unhealthy?.status).toBe("failed");
    expect(unhealthy?.lastError).not.toContain("super-secret");
    expect(
      await sourceRepository.recordFailure(
        sourceId,
        {
          checkedAt: failureTimes[0]!,
          nextCollectionAt: failureTimes[0]!,
        },
        new Error("delayed"),
      ),
    ).toBe(false);
    const recoveredAt = new Date(failureTimes[4]!.getTime() + 60_000);
    const recovered = await sourceRepository.recordSuccess(sourceId, {
      checkedAt: recoveredAt,
      nextCollectionAt: new Date(recoveredAt.getTime() + 300_000),
    });
    expect(recovered).toBe(true);
    const source = await sourceRepository.findById(sourceId);
    expect(source?.status).toBe("healthy");
    expect(source?.consecutiveFailures).toBe(0);
    expect(source?.lastError).toBeUndefined();
    expect(source?.lastSuccessfulAt).toBe(recoveredAt.toISOString());
  });

  it("makes run completion idempotent and supports safe full-snapshot expiration only", async () => {
    const { sourceId, companyId } = await makeFixture();
    const startedAt = new Date("2026-11-04T10:00:00.000Z");
    const completedAt = new Date("2026-11-04T10:10:00.000Z");
    const run = await sourceLogRepository.startRun(sourceId, "run-complete-1", startedAt);
    expect(run.status).toBe(SourceLogStatus.RUNNING);
    const completed = await sourceLogRepository.completeRun(
      sourceId,
      run.runId,
      {
        fetchedCount: 1,
        insertedCount: 0,
        updatedCount: 0,
        unchangedCount: 1,
        failedCount: 0,
        expiredCount: 0,
        snapshotComplete: true,
      },
      completedAt,
    );
    const repeated = await sourceLogRepository.completeRun(
      sourceId,
      run.runId,
      {
        fetchedCount: 1,
        insertedCount: 1,
        updatedCount: 0,
        unchangedCount: 0,
        failedCount: 0,
        expiredCount: 0,
      },
      completedAt,
    );
    expect(repeated.insertedCount).toBe(completed.insertedCount);
    expect(repeated.snapshotComplete).toBe(true);

    const candidate = await jobRepository.upsertDiscoveredJob({
      companyId,
      sourceId,
      externalId: "old-listing",
      title: "Old listing",
      observedAt: new Date(startedAt.getTime() - 1000).toISOString(),
    });
    expect(candidate.outcome).toBe("inserted");
    const expiration = await jobRepository.expireMissingFromSnapshot(sourceId, run.runId, []);
    expect(expiration.expiredCount).toBe(1);
    expect((await jobRepository.findById(candidate.job.id))?.status).toBe("expired");
    expect((await sourceLogRepository.findByRunId(sourceId, run.runId))?.expiredCount).toBe(1);
    expect(await jobRepository.expireMissingFromSnapshot(sourceId, run.runId, [])).toEqual({
      expiredCount: 0,
    });
    expect((await sourceLogRepository.findByRunId(sourceId, run.runId))?.expiredCount).toBe(1);
    const reopened = await jobRepository.upsertDiscoveredJob({
      companyId,
      sourceId,
      externalId: "old-listing",
      title: "Old listing",
      observedAt: new Date(completedAt.getTime() + 1_000).toISOString(),
    });
    expect(reopened.job.status).toBe("active");
    expect(reopened.job.firstSeenAt).toBe(candidate.job.firstSeenAt);
    expect(reopened.job.expiredAt).toBeUndefined();

    const failedRun = await sourceLogRepository.startRun(
      sourceId,
      "run-failed-1",
      new Date("2026-11-05T10:00:00.000Z"),
    );
    await sourceLogRepository.failRun(
      sourceId,
      failedRun.runId,
      new Error("mongodb://secret"),
      new Date("2026-11-05T10:01:00.000Z"),
    );
    expect(await jobRepository.expireMissingFromSnapshot(sourceId, failedRun.runId, [])).toEqual({
      expiredCount: 0,
      reason: "snapshot_not_complete",
    });
  });

  it("uses stable cursor pagination and DTO projections", async () => {
    const { companyId, sourceId } = await makeFixture();
    for (let index = 0; index < 3; index += 1) {
      await jobRepository.upsertDiscoveredJob({
        companyId,
        sourceId,
        externalId: `page-${index}`,
        title: `Role ${index}`,
        observedAt: new Date(`2026-11-0${index + 1}T10:00:00.000Z`).toISOString(),
      });
    }
    const first = await jobRepository.list({ limit: 2, status: "active" });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toBeDefined();
    expect(first.items[0]).not.toHaveProperty("_id");
    const second = await jobRepository.list({
      limit: 2,
      status: "active",
      cursor: first.nextCursor,
    });
    expect(second.items).toHaveLength(1);
    expect(new Set([...first.items, ...second.items].map((job) => job.id)).size).toBe(3);
  });
  it("returns empty public pages and safe 404s for missing resources", async () => {
    for (const path of ["jobs", "jobs/recent", "jobs/search?q=engineer", "companies"]) {
      const { body } = await request(app).get(`/api/v1/${path}`).expect(200);
      expect(body.data).toEqual({ items: [] });
    }
    const absent = new mongoose.Types.ObjectId().toString();
    for (const path of [`jobs/${absent}`, `companies/${absent}`, `companies/${absent}/jobs`]) {
      const { body } = await request(app).get(`/api/v1/${path}`).expect(404);
      expect(body.error.code).toBe("not_found");
    }
  });

  it("enforces job and company publication independently of collection authorization", async () => {
    const primary = await makeFixture();
    const hiddenCompany = await makeFixture();
    await Company.updateOne({ _id: primary.companyId }, { $set: { isPublic: true } });
    await Source.updateOne({ _id: primary.sourceId }, { $set: { isEnabled: true } });
    const publicJob = await putPublicJob(primary, "public", {
      description: "<script>bad()</script> Data platform",
      jobUrl: "https://example.invalid/job",
      applyUrl: "https://example.invalid/apply?token=private",
      sourceMetadata: { requisitionId: "sensitive" },
    });
    const privateJob = await putPublicJob(primary, "private", {}, false);
    const expired = await putPublicJob(primary, "expired");
    await Job.updateOne({ _id: expired }, { $set: { status: JobStatus.EXPIRED } });
    const employerHidden = await putPublicJob(hiddenCompany, "company-hidden");

    const list = await request(app).get("/api/v1/jobs/search?q=Engineer").expect(200);
    expect(list.body.data.items.map(({ id }: { id: string }) => id)).toEqual([publicJob]);
    expect(list.body.data.items[0]).not.toHaveProperty("description");
    const single = await request(app).get(`/api/v1/jobs/${publicJob}`).expect(200);
    expect(jobDetailsResponseSchema.safeParse(single.body).success).toBe(true);
    expect(single.body.data).toMatchObject({
      id: publicJob,
      company: { id: primary.companyId },
      workMode: "unspecified",
      status: "active",
      jobUrl: "https://example.invalid/job",
    });
    expect(single.body.data.description).toBe("‹script›bad()‹/script› Data platform");
    for (const field of [
      "sourceId",
      "contentHash",
      "sourceMetadata",
      "applyUrl",
      "salary",
      "publishedAt",
      "isPublic",
    ]) {
      expect(single.body.data).not.toHaveProperty(field);
    }
    for (const id of [privateJob, expired, employerHidden])
      await request(app).get(`/api/v1/jobs/${id}`).expect(404);
    await request(app).get(`/api/v1/companies/${hiddenCompany.companyId}/jobs`).expect(404);

    await jobRepository.upsertDiscoveredJob({
      ...primary,
      externalId: "public",
      title: "Engineer public",
      observedAt: "2026-11-04T00:00:00.000Z",
    });
    await request(app).get(`/api/v1/jobs/${publicJob}`).expect(200);
    await jobRepository.upsertDiscoveredJob({
      ...primary,
      externalId: "public",
      title: "Changed title",
      observedAt: "2026-11-05T00:00:00.000Z",
    });
    await request(app).get(`/api/v1/jobs/${publicJob}`).expect(404);
    await Company.updateOne({ _id: primary.companyId }, { $set: { isActive: false } });
    await request(app).get(`/api/v1/companies/${primary.companyId}`).expect(404);
  });

  it("filters combined job attributes and sorts recent results by discovery", async () => {
    const fixture = await makeFixture();
    await Company.updateOne({ _id: fixture.companyId }, { $set: { isPublic: true } });
    const first = await putPublicJob(fixture, "platform", {
      title: "Platform Engineer",
      location: "Bengaluru",
      country: "India",
      department: "Engineering",
      category: "Technology",
      workMode: "remote",
      employmentType: "full_time",
      experience: { level: "mid" },
      observedAt: "2026-11-02T00:00:00.000Z",
      publishedAt: "2026-10-01T00:00:00.000Z",
    });
    const older = await putPublicJob(fixture, "frontend", {
      observedAt: "2026-11-01T00:00:00.000Z",
      publishedAt: "2026-10-10T00:00:00.000Z",
    });
    const found = await request(app)
      .get("/api/v1/jobs")
      .query({
        q: "platform",
        title: "plat",
        companyId: fixture.companyId,
        location: "bengaluru",
        country: "india",
        department: "engineering",
        category: "technology",
        workMode: "remote",
        employmentType: "full_time",
        experienceLevel: "mid",
        discoveredFrom: "2026-11-02T05:30:00+05:30",
        discoveredTo: "2026-11-02T00:00:00Z",
        publishedFrom: "2026-10-01T00:00:00Z",
        publishedTo: "2026-10-01T23:59:59Z",
      })
      .expect(200);
    expect(found.body.data.items.map(({ id }: { id: string }) => id)).toEqual([first]);
    const recent = await request(app).get("/api/v1/jobs/recent").expect(200);
    expect(recent.body.data.items.map(({ id }: { id: string }) => id)).toEqual([first, older]);
    const reverse = await request(app).get("/api/v1/jobs?sort=oldest").expect(200);
    expect(reverse.body.data.items.map(({ id }: { id: string }) => id)).toEqual([older, first]);
    const scoped = await request(app)
      .get(`/api/v1/companies/${fixture.companyId}/jobs?workMode=remote`)
      .expect(200);
    expect(scoped.body.data.items.map(({ id }: { id: string }) => id)).toEqual([first]);
  });

  it("pages tied job search results and binds cursor state to filters and sorting", async () => {
    const fixture = await makeFixture();
    await Company.updateOne({ _id: fixture.companyId }, { $set: { isPublic: true } });
    const ids = [];
    for (const slot of ["one", "two", "three"]) ids.push(await putPublicJob(fixture, slot));
    const initial = await request(app).get("/api/v1/jobs/search?q=engineer&limit=1").expect(200);
    expect(initial.body.data.items[0].id).toBe(ids[2]);
    const { nextCursor } = initial.body.data;
    const between = await putPublicJob(fixture, "between", {
      observedAt: "2026-11-10T00:00:00.000Z",
    });
    const next = await request(app)
      .get("/api/v1/jobs/search")
      .query({ q: "engineer", limit: 2, cursor: nextCursor })
      .expect(200);
    expect(next.body.data.items.map(({ id }: { id: string }) => id)).toEqual([ids[1], ids[0]]);
    expect(next.body.data).not.toHaveProperty("nextCursor");
    expect(next.body.data.items.map(({ id }: { id: string }) => id)).not.toContain(between);
    for (const query of [
      { q: "different", cursor: nextCursor },
      { q: "engineer", sort: "oldest", cursor: nextCursor },
    ])
      await request(app).get("/api/v1/jobs/search").query(query).expect(400);
    await request(app).get("/api/v1/companies").query({ cursor: nextCursor }).expect(400);
  });

  it("searches and pages public companies with tied names and safe details", async () => {
    const one = await companyRepository.create({
      name: "Synthetic Studio",
      slug: "studio-one",
      website: "https://example.invalid",
    });
    const two = await companyRepository.create({ name: "Synthetic Studio", slug: "studio-two" });
    const privateCompany = await companyRepository.create({
      name: "Synthetic Private",
      slug: "studio-private",
    });
    await Company.updateMany({ _id: { $in: [one.id, two.id] } }, { $set: { isPublic: true } });
    const initial = await request(app).get("/api/v1/companies?q=synthetic&limit=1").expect(200);
    expect(initial.body.data.items[0].id).toBe(one.id);
    const next = await request(app)
      .get("/api/v1/companies")
      .query({
        q: "synthetic",
        cursor: initial.body.data.nextCursor,
      })
      .expect(200);
    expect(next.body.data.items.map(({ id }: { id: string }) => id)).toEqual([two.id]);
    expect(next.body.data).not.toHaveProperty("nextCursor");
    const descending = await request(app)
      .get("/api/v1/companies?sort=name_desc&limit=1")
      .expect(200);
    expect(descending.body.data.items[0].id).toBe(two.id);
    const detail = await request(app).get(`/api/v1/companies/${one.id}`).expect(200);
    expect(companyDetailsResponseSchema.safeParse(detail.body).success).toBe(true);
    expect(detail.body.data).toEqual({
      id: one.id,
      name: one.name,
      slug: one.slug,
      website: one.website,
    });
    await request(app).get(`/api/v1/companies/${privateCompany.id}`).expect(404);
  });
});

async function makeFixture(): Promise<{ companyId: string; sourceId: string }> {
  const company = await companyRepository.create({
    name: "Integration Fixture",
    slug: `fixture-${randomBytes(4).toString("hex")}`,
  });
  const source = await sourceRepository.create({
    companyId: company.id,
    provider: "greenhouse",
    externalKey: `board-${randomBytes(4).toString("hex")}`,
  });
  return { companyId: company.id, sourceId: source.id };
}

async function putPublicJob(
  fixture: { companyId: string; sourceId: string },
  externalId: string,
  input: Partial<DiscoveredJobInput> = {},
  isPublic = true,
) {
  const { job } = await jobRepository.upsertDiscoveredJob({
    ...fixture,
    externalId,
    title: `Engineer ${externalId}`,
    observedAt: "2026-11-03T00:00:00.000Z",
    ...input,
  });
  if (isPublic) await Job.updateOne({ _id: job.id }, { $set: { isPublic: true } });
  return job.id;
}

const seedCli = fileURLToPath(
  new URL("../../../../packages/database/dist/seeds/index.js", import.meta.url),
);
const runSeed = promisify(execFile);
const registrationDatabase = `careerping_dev_reg_${randomBytes(8).toString("hex")}`;

if (Buffer.byteLength(registrationDatabase, "utf8") > 38) {
  throw new Error("Generated registration test database name exceeds 38 bytes");
}
const registrationUri = isolated && mongoUriForDatabase(isolated.uri, registrationDatabase);

function seedCommand(mode = "register-greenhouse", overrides: Record<string, string> = {}) {
  return runSeed(process.execPath, [seedCli, mode], {
    env: {
      ...process.env,
      NODE_ENV: "development",
      DEV_MONGODB_URI: registrationUri ?? "mongodb://127.0.0.1:1/careerping_dev_validation",
      GREENHOUSE_BOARD_AUTHORIZED: "true",
      GREENHOUSE_BOARD_TOKEN: "synthetic-registration-board",
      GREENHOUSE_COMPANY_SLUG: " Synthetic_Registration ",
      GREENHOUSE_COMPANY_NAME: "Synthetic Registration",
      ...overrides,
    },
    timeout: 60_000,
  });
}

describe("Greenhouse registration input safety", () => {
  it.each([
    [{ NODE_ENV: "production" }, "Seed command requires NODE_ENV=development"],
    [{ GREENHOUSE_BOARD_AUTHORIZED: "" }, "explicit collection and storage authorization"],
    [{ GREENHOUSE_COMPANY_SLUG: "../invalid" }, "company slug is invalid"],
    [{ GREENHOUSE_COMPANY_SLUG: "CareerPing_Synthetic_Studio" }, "reserved for synthetic fixtures"],
    [{ GREENHOUSE_COMPANY_NAME: "" }, "company display name"],
    [{ GREENHOUSE_COMPANY_NAME: "   " }, "company display name"],
    [{ GREENHOUSE_COMPANY_NAME: "example\u0007invalid" }, "company display name"],
    [{ GREENHOUSE_BOARD_TOKEN: "board?credential=secret" }, "board token required"],
    [
      { DEV_MONGODB_URI: "", MONGODB_URI: "mongodb://localhost/careerping" },
      "DEV_MONGODB_URI is required",
    ],
    [
      { DEV_MONGODB_URI: "mongodb://localhost/careerping_dev?DBName=secret" },
      "dedicated careerping_dev",
    ],
    [{ DEV_MONGODB_URI: "mongodb://user:secret@localhost/careerping" }, "dedicated careerping_dev"],
    [
      { DEV_MONGODB_URI: "mongodb://user:secret@localhost/careerping_dev?tlsInsecure=true" },
      "TLS verification",
    ],
    [
      { DEV_MONGODB_URI: "mongodb://user:secret@localhost/careerping_dev/other" },
      "dedicated careerping_dev",
    ],
  ] as const)(
    "rejects unsafe input before opening a connection (%#)",
    async (overrides, message) => {
      const result = seedCommand("register-greenhouse", overrides);
      await expect(result).rejects.toMatchObject({
        code: 1,
        stdout: "",
        stderr: expect.stringContaining(message),
      });
      // The CLI error must never include its inputs or credentials.
      await expect(result).rejects.toMatchObject({ stderr: expect.not.stringContaining("secret") });
    },
  );
});

describe("publication input guard", () => {
  const entry = {
    id: "a".repeat(24),
    reviewToken: "a".repeat(64),
    hash: "b".repeat(64),
    authorizationRef: "test-license",
  };
  it.each([
    ["approve-job", { NODE_ENV: "production" }],
    ["approve-job", { DEV_MONGODB_URI: "mongodb://user:secret@localhost/careerping" }],
    ["approve-job", { DEV_MONGODB_URI: "mongodb://localhost/careerping_dev?dbName=other" }],
    ["approve-job", { PUBLICATION_ID: "bad" }],
    ["approve-job", { PUBLICATION_OPERATOR: "" }],
    ["approve-job", { PUBLICATION_REF: "" }],
    ["approve-job", { PUBLICATION_HASH: "" }],
    ["approve-job", { PUBLICATION_TOKEN: "" }],
    ["approve-company", { PUBLICATION_REF: "" }],
    ["revoke-company", { PUBLICATION_REASON: "" }],
    ["approve-job", { PUBLICATION_DRY_RUN: "yes" }],
    ["approve-reviewed-jobs", { PUBLICATION_REVIEWS: JSON.stringify([entry, entry]) }],
    ["approve-reviewed-jobs", { PUBLICATION_REVIEWS: JSON.stringify(Array(21).fill(entry)) }],
    ["approve-reviewed-jobs", { PUBLICATION_REVIEWS: "[{}]" }],
  ] as const)("rejects invalid command %#", async (mode, overrides) => {
    await expect(
      seedCommand(mode, {
        PUBLICATION_ID: entry.id,
        PUBLICATION_OPERATOR: "test",
        PUBLICATION_TOKEN: entry.reviewToken,
        PUBLICATION_REF: entry.authorizationRef,
        PUBLICATION_HASH: entry.hash,
        PUBLICATION_DRY_RUN: "false",
        ...overrides,
      }),
    ).rejects.toMatchObject({ code: 1, stdout: "", stderr: expect.not.stringContaining("secret") });
  });
});

describe.skipIf(!registrationUri)("Greenhouse development registration CLI", () => {
  beforeAll(async () => {
    if (!registrationUri) throw new Error("TEST_MONGODB_URI is required");
    await connectDB(registrationUri);
    expect(mongoose.connection.name).toBe(registrationDatabase);
    await initializeCoreIndexes();
  }, 30_000);

  afterAll(async () => {
    await cleanUpTestDatabase(registrationDatabase);
  }, 30_000);

  it("creates one private company and disabled source under concurrent registration", async () => {
    const attempts = await Promise.all(Array.from({ length: 5 }, () => seedCommand()));
    const rows = attempts.map(({ stdout }) => JSON.parse(stdout.trim()));
    const first = rows[0];
    expect(rows.filter((row) => row.company === "created")).toHaveLength(1);
    expect(rows.filter((row) => row.source === "created")).toHaveLength(1);
    for (const row of rows) {
      expect(row).toMatchObject({
        companyId: first.companyId,
        companySlug: "synthetic-registration",
        sourceId: first.sourceId,
        provider: "greenhouse",
        boardIdentifier: "synthetic-registration-board",
        enabled: false,
        activationRequired: true,
      });
    }
    expect(await Company.countDocuments()).toBe(1);
    expect(await Source.countDocuments()).toBe(1);
    expect(await SourceLog.countDocuments()).toBe(0);
    expect(await Job.countDocuments()).toBe(0);
    expect(await Source.findById(first.sourceId)).toMatchObject({
      providerConfig: { boardIdentifier: first.boardIdentifier },
      pollingIntervalSeconds: 300,
    });
    expect(await Company.findById(first.companyId)).toMatchObject({ isPublic: false });
    expect(await companyRepository.findPublicById(first.companyId)).toBeNull();
  }, 60_000);

  it("preserves health, reservations, configuration, and state of a pre-existing source", async () => {
    const company = await companyRepository.create({
      slug: "legacy-company",
      name: "Legacy Company",
      industry: "Test industry",
      isActive: true,
    });
    const board = "legacy-test-board";
    const env = {
      GREENHOUSE_COMPANY_SLUG: company.slug,
      GREENHOUSE_COMPANY_NAME: company.name,
      GREENHOUSE_BOARD_TOKEN: board,
    };
    const source = await sourceRepository.create({
      companyId: company.id,
      provider: "greenhouse",
      externalKey: board,
      isEnabled: false,
      pollingIntervalSeconds: 900,
      providerConfig: { boardIdentifier: board },
    });
    await expect(
      seedCommand("enable-greenhouse", { ...env, GREENHOUSE_BOARD_AUTHORIZED: "" }),
    ).rejects.toMatchObject({ code: 1 });
    await seedCommand("enable-greenhouse", env);
    const now = new Date();
    await Source.updateOne(
      { _id: source.id },
      {
        $set: {
          consecutiveFailures: 2,
          lastError: "secret internal health details",
          lastCheckedAt: now,
          collectionWindow: { scheduledAt: now, reservedAt: now, reviewAt: now },
        },
      },
    );
    const saved = await Source.findById(source.id).lean();
    const savedCompany = await Company.findById(company.id).lean();
    for (let repeat = 0; repeat < 2; repeat += 1) {
      const { stdout } = await seedCommand("register-greenhouse", env);
      expect(JSON.parse(stdout)).toMatchObject({
        company: "reused",
        source: "reused",
        sourceId: source.id,
        enabled: true,
        activationRequired: false,
      });
      expect(stdout).not.toContain("secret");
    }
    expect(await Source.findById(source.id).lean()).toEqual(saved);
    expect(await Company.findById(company.id).lean()).toEqual(savedCompany);
    const inspected = await seedCommand("inspect-greenhouse", {
      ...env,
      GREENHOUSE_BOARD_AUTHORIZED: "",
    });
    expect(JSON.parse(inspected.stdout)).toMatchObject({
      enabled: true,
      pollingIntervalSeconds: 900,
    });
    expect(inspected.stdout).not.toContain("secret");
    const disabled = await seedCommand("disable-greenhouse", {
      ...env,
      GREENHOUSE_BOARD_AUTHORIZED: "",
    });
    expect(JSON.parse(disabled.stdout)).toMatchObject({ enabled: false });
  }, 60_000);

  it("rejects name collisions and rolls back the losing company in a cross-company race", async () => {
    const board = "synthetic-cross-company";
    const attempts = await Promise.allSettled(
      ["alpha", "beta"].map((slug) =>
        seedCommand("register-greenhouse", {
          GREENHOUSE_BOARD_TOKEN: board,
          GREENHOUSE_COMPANY_SLUG: slug,
        }),
      ),
    );
    const successes = attempts.filter((attempt) => attempt.status === "fulfilled");
    const failures = attempts.filter((attempt) => attempt.status === "rejected");
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(failures[0]?.reason).toMatchObject({
      stderr: expect.stringContaining("board is already associated with another company"),
    });
    expect(await Company.countDocuments({ slug: { $in: ["alpha", "beta"] } })).toBe(1);
    expect(await Source.countDocuments({ externalKey: board })).toBe(1);

    const winner = await Company.findOne({ slug: { $in: ["alpha", "beta"] } }).orFail();
    await expect(
      seedCommand("register-greenhouse", {
        GREENHOUSE_COMPANY_SLUG: winner.slug,
        GREENHOUSE_COMPANY_NAME: "Unrelated Company",
        GREENHOUSE_BOARD_TOKEN: "another-synthetic-board",
      }),
    ).rejects.toMatchObject({ stderr: expect.stringContaining("different display name") });
    expect(await Source.countDocuments({ externalKey: "another-synthetic-board" })).toBe(0);
  }, 60_000);

  it("adds a board to an existing company and rejects contradictory legacy identities", async () => {
    const company = await companyRepository.create({
      slug: "existing",
      name: "Existing",
      isActive: false,
    });
    const env = { GREENHOUSE_COMPANY_SLUG: company.slug, GREENHOUSE_COMPANY_NAME: company.name };
    const before = await Company.findById(company.id).lean();
    const result = await seedCommand("register-greenhouse", {
      ...env,
      GREENHOUSE_BOARD_TOKEN: "new-board",
    });
    expect(JSON.parse(result.stdout)).toMatchObject({
      company: "reused",
      companyId: company.id,
      source: "created",
      enabled: false,
    });
    const legacy = await sourceRepository.create({
      companyId: company.id,
      provider: "greenhouse",
      externalKey: "old-key",
      providerConfig: { boardIdentifier: "other-board" },
      isEnabled: false,
    });
    const saved = await Source.findById(legacy.id).lean();
    for (const board of ["old-key", "other-board"]) {
      await expect(
        seedCommand("register-greenhouse", { ...env, GREENHOUSE_BOARD_TOKEN: board }),
      ).rejects.toMatchObject({
        stderr: expect.stringMatching(
          /incompatible endpoint|conflicts with an existing external key/,
        ),
      });
    }
    expect(await Company.findById(company.id).lean()).toEqual(before);
    expect(await Source.countDocuments({ companyId: company.id })).toBe(2);
    expect(await Source.findById(legacy.id).lean()).toEqual(saved);
  }, 60_000);

  const operator = "test-reviewer";
  const ref = "synthetic-rights-1";
  async function cli(mode: string, env: Record<string, string> = {}) {
    const { stdout } = await seedCommand(mode, {
      PUBLICATION_OPERATOR: operator,
      PUBLICATION_REF: ref,
      PUBLICATION_REASON: "rights-ended",
      PUBLICATION_DRY_RUN: "false",
      ...env,
    });
    expect(stdout).not.toContain(ref);
    return JSON.parse(stdout);
  }
  async function inspect(target: string, id: string) {
    const {
      results: [row],
    } = await cli("inspect-publication", { PUBLICATION_TARGET: target, PUBLICATION_ID: id });
    return {
      PUBLICATION_ID: id,
      PUBLICATION_TOKEN: row.reviewToken,
      PUBLICATION_HASH: row.hash ?? "",
    };
  }
  async function publicationFixture(slug: string) {
    const { companyId, sourceId } = await cli("register-greenhouse", {
      GREENHOUSE_COMPANY_SLUG: slug,
      GREENHOUSE_BOARD_TOKEN: slug,
    });
    await sourceRepository.enable(sourceId);
    const input = {
      companyId,
      sourceId,
      externalId: "post-1",
      title: "Synthetic Engineer",
      observedAt: "2026-01-01T00:00:00Z",
    };
    const { job } = await jobRepository.upsertDiscoveredJob(input);
    const company = await inspect("company", companyId);
    return { companyId, sourceId, input, job, company };
  }

  it("guards review, approval, batch atomicity, API exposure and withdrawals", async () => {
    const { job, company, companyId, input } = await publicationFixture("publication-lifecycle");
    const detail = "/api/v1/jobs/" + job.id;
    const companyPath = "/api/v1/companies/" + companyId;
    await request(app).get(detail).expect(404);
    await request(app).get(companyPath).expect(404);
    const early = await inspect("job", job.id);
    await expect(cli("approve-job", early)).rejects.toMatchObject({ code: 1 });
    // A legacy job flag on a private company must not leak through initial approval.
    await Job.updateOne({ _id: job.id }, { $set: { isPublic: true } });
    const before = await Company.findById(companyId).lean();
    const preview = await cli("approve-company", { ...company, PUBLICATION_DRY_RUN: "true" });
    expect(preview.results[0]).toMatchObject({ intended: "approve", jobsToWithdraw: 1 });
    expect(await Company.findById(companyId).lean()).toEqual(before);
    expect(await AuditLog.countDocuments({ targetId: companyId })).toBe(0);
    await cli("approve-company", company);
    await cli("approve-company", company);
    expect(await AuditLog.countDocuments({ targetId: companyId })).toBe(1);
    await request(app).get(companyPath).expect(200);
    await request(app).get(detail).expect(404);
    const review = await inspect("job", job.id);
    const other = (await jobRepository.upsertDiscoveredJob({ ...input, externalId: "post-2" })).job;
    const second = await inspect("job", other.id);
    const rows = [review, second].map((env) => ({
      id: env.PUBLICATION_ID,
      hash: env.PUBLICATION_HASH,
      reviewToken: env.PUBLICATION_TOKEN,
      authorizationRef: ref,
    }));
    const stale = {
      PUBLICATION_REVIEWS: JSON.stringify([rows[0], { ...rows[1], hash: "0".repeat(64) }]),
    };
    const dry = await cli("approve-reviewed-jobs", { ...stale, PUBLICATION_DRY_RUN: "true" });
    expect(dry.results.map((r: { eligible: boolean }) => r.eligible).sort()).toEqual([false, true]);
    await expect(cli("approve-reviewed-jobs", stale)).rejects.toMatchObject({ code: 1 });
    expect(await Job.countDocuments({ companyId, isPublic: true })).toBe(0);
    const batch = await cli("approve-reviewed-jobs", { PUBLICATION_REVIEWS: JSON.stringify(rows) });
    expect(
      await AuditLog.countDocuments({
        operationId: batch.operationId,
        operator,
        authorizationRef: ref,
      }),
    ).toBe(2);
    for (const path of [
      detail,
      companyPath,
      companyPath + "/jobs",
      "/api/v1/jobs",
      "/api/v1/jobs/recent",
      "/api/v1/jobs/search?q=Engineer",
      "/api/v1/companies",
    ]) {
      const response = await request(app).get(path).expect(200);
      expect(response.text).toContain(
        path.includes("companies") && !path.endsWith("/jobs") ? companyId : job.id,
      );
      expect(response.text).not.toMatch(
        /synthetic-rights|test-reviewer|publicationRevision|reviewToken|approvedSourceRevision|authorizationRef/,
      );
    }
    await cli("revoke-job", review);
    await cli("revoke-job", review);
    expect(
      await AuditLog.countDocuments({ targetId: job.id, action: "revoke", reason: "rights-ended" }),
    ).toBe(1);
    await jobRepository.upsertDiscoveredJob({ ...input, observedAt: "2026-02-01T00:00:00Z" });
    await request(app).get(detail).expect(404);
    await expect(cli("approve-job", review)).rejects.toMatchObject({ code: 1 });
    await cli("revoke-company", company);
    await cli("revoke-company", company);
    await request(app).get(companyPath).expect(404);
    await request(app)
      .get("/api/v1/jobs/" + other.id)
      .expect(404);
    await cli("approve-company", await inspect("company", companyId));
    await request(app)
      .get("/api/v1/jobs/" + other.id)
      .expect(404);
    await expect(cli("approve-job", second)).rejects.toMatchObject({ code: 1 });
  }, 120000);

  it("blocks missing, inactive and expired targets and rolls back a failed audit insert", async () => {
    const { companyId, company, job } = await publicationFixture("publication-rollback");
    for (const mode of ["approve-company", "approve-job"]) {
      await expect(
        cli(mode, {
          ...company,
          PUBLICATION_ID: new mongoose.Types.ObjectId().toString(),
          PUBLICATION_HASH: "1".repeat(64),
        }),
      ).rejects.toMatchObject({ code: 1 });
    }
    await Company.updateOne({ _id: companyId }, { $set: { isActive: false } });
    await expect(cli("approve-company", company)).rejects.toMatchObject({ code: 1 });
    await Company.updateOne({ _id: companyId }, { $set: { isActive: true } });
    // Force a real E11000 on the audit write in this disposable database only.
    const index = await AuditLog.collection.createIndex(
      { operator: 1 },
      { unique: true, partialFilterExpression: { operator: "rollback-test" } },
    );
    try {
      await cli("approve-company", { ...company, PUBLICATION_OPERATOR: "rollback-test" });
      const reviewed = await inspect("job", job.id);
      await expect(
        cli("approve-job", { ...reviewed, PUBLICATION_OPERATOR: "rollback-test" }),
      ).rejects.toMatchObject({ code: 1 });
      expect((await Job.findById(job.id))?.isPublic).toBe(false);
      expect(await AuditLog.countDocuments({ targetId: job.id })).toBe(0);
      await Job.updateOne({ _id: job.id }, { $set: { status: "expired" } });
      await expect(cli("approve-job", reviewed)).rejects.toMatchObject({ code: 1 });
    } finally {
      await AuditLog.collection.dropIndex(index);
    }
  }, 60000);

  it("serializes competing approvals, revocation, source disable and collection", async () => {
    const { company, companyId, sourceId, input, job } =
      await publicationFixture("publication-races");
    await cli("approve-company", company);
    let review = await inspect("job", job.id);
    await Promise.all([cli("approve-job", review), cli("approve-job", review)]);
    expect(await AuditLog.countDocuments({ targetId: job.id })).toBe(1);
    await cli("revoke-job", review);
    review = await inspect("job", job.id);
    const race = async (action: Promise<unknown>) => {
      const [approval] = await Promise.all([
        cli("approve-job", review).then(
          () => 0,
          (e) => e.code,
        ),
        action,
      ]);
      expect([0, 1]).toContain(approval);
      expect(await jobRepository.findPublicById(job.id)).toBeNull();
      await expect(cli("approve-job", review)).rejects.toMatchObject({ code: 1 });
    };
    await race(cli("revoke-job", review));
    review = await inspect("job", job.id);
    await race(cli("revoke-company", company));
    await cli("approve-company", await inspect("company", companyId));
    review = await inspect("job", job.id);
    await cli("approve-job", review);
    await race(sourceRepository.disable(sourceId));
    await sourceRepository.enable(sourceId);
    expect(await jobRepository.findPublicById(job.id)).toBeNull();
    await expect(cli("approve-job", review)).rejects.toMatchObject({ code: 1 });
    review = await inspect("job", job.id);
    await cli("approve-job", review);
    expect(await jobRepository.findPublicById(job.id)).not.toBeNull();
    await race(
      jobRepository.upsertDiscoveredJob({
        ...input,
        title: "Revised title",
        observedAt: "2026-03-01T00:00:00Z",
      }),
    );
    expect((await jobRepository.upsertDiscoveredJob(input)).outcome).toBe("stale");
    expect(await jobRepository.findPublicById(job.id)).toBeNull();
  }, 120000);
  it("rechecks a transaction snapshot when a parent or the job changes before its first write", async () => {
    const { runPublication } =
      await import("../../../../packages/database/dist/seeds/admin.seed.js");
    const { job, company, sourceId, input } = await publicationFixture("snapshot-fences");
    await cli("approve-company", company);
    const interrupt = async (change: () => Promise<unknown>) => {
      const review = await inspect("job", job.id);
      // Run the competing write after all snapshot reads, before acquiring the first parent fence.
      const write = Company.collection.updateOne.bind(Company.collection);
      const gate = vi
        .spyOn(Company.collection, "updateOne")
        .mockImplementationOnce(async (...args) => {
          await change();
          return write(...args);
        });
      try {
        await expect(
          runPublication({
            inspect: false,
            approve: true,
            operator,
            reason: "",
            revokeToken: "",
            dryRun: false,
            job: true,
            entries: [
              {
                id: job.id,
                hash: review.PUBLICATION_HASH,
                reviewToken: review.PUBLICATION_TOKEN,
                authorizationRef: ref,
              },
            ],
          }),
        ).rejects.toThrow("Publication blocked");
        expect(gate).toHaveBeenCalledOnce();
        expect(await AuditLog.countDocuments({ targetId: job.id })).toBe(0);
        expect(await jobRepository.findPublicById(job.id)).toBeNull();
      } finally {
        gate.mockRestore();
      }
    };
    await interrupt(() => sourceRepository.disable(sourceId));
    await sourceRepository.enable(sourceId);
    await interrupt(() =>
      jobRepository.upsertDiscoveredJob({
        ...input,
        title: "Changed after review",
        observedAt: "2026-04-01T00:00:00Z",
      }),
    );
    await interrupt(() => cli("revoke-company", company));
  }, 60000);
  it("still seeds synthetic public, private, and expired fixtures with disabled sources", async () => {
    await seedCommand("fixtures");
    const sources = await Source.find({ externalKey: "development-fixture-board" }).lean();
    expect(sources).toHaveLength(2);
    expect(sources.every(({ isEnabled }) => !isEnabled)).toBe(true);
    expect(await Job.countDocuments({ sourceId: { $in: sources.map(({ _id }) => _id) } })).toBe(10);
    expect(await SourceLog.countDocuments()).toBe(0);
  }, 60_000);
});

function createIsolatedTestUri(input: string): { uri: string; databaseName: string } {
  const url = new URL(input);
  if (url.protocol !== "mongodb:" && url.protocol !== "mongodb+srv:")
    throw new Error("TEST_MONGODB_URI must use MongoDB protocol");
  const configuredName = decodeURIComponent(url.pathname.replace(/^\//, "").split("/")[0] ?? "");
  if (!/^careerping_test(?:_[a-z0-9_-]+)?$/i.test(configuredName)) {
    throw new Error("TEST_MONGODB_URI must target a dedicated careerping_test database");
  }
  const databaseName = `careerping_test_api_${randomBytes(8).toString("hex")}`;
  return { uri: mongoUriForDatabase(input, databaseName), databaseName };
}
