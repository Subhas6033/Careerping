import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import {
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
  });

  beforeEach(async () => {
    await Promise.all([
      Company.deleteMany({}),
      Source.deleteMany({}),
      Job.deleteMany({}),
      SourceLog.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    if (
      isolated &&
      mongoose.connection.readyState === 1 &&
      mongoose.connection.name === isolated.databaseName
    ) {
      await mongoose.connection.dropDatabase();
      await disconnectDB();
    }
  });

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

function createIsolatedTestUri(input: string): { uri: string; databaseName: string } {
  const url = new URL(input);
  if (url.protocol !== "mongodb:" && url.protocol !== "mongodb+srv:")
    throw new Error("TEST_MONGODB_URI must use MongoDB protocol");
  const configuredName = decodeURIComponent(url.pathname.replace(/^\//, "").split("/")[0] ?? "");
  if (!/^careerping_test(?:_[a-z0-9_-]+)?$/i.test(configuredName)) {
    throw new Error("TEST_MONGODB_URI must target a dedicated careerping_test database");
  }
  const databaseName = `${configuredName}_it_${process.pid}_${randomBytes(4).toString("hex")}`;
  return { uri: mongoUriForDatabase(input, databaseName), databaseName };
}
