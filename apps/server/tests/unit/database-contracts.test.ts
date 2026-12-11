import { describe, expect, it } from "vitest";
import { companySchema, discoveredJobSchema, sourceSchema } from "@careerping/shared";
import { Source, SourceLog, SourceLogStatus, hashJobContent } from "@careerping/database";
import { Types } from "mongoose";

describe("shared database contracts", () => {
  it("normalizes company slugs and rejects non-HTTP URLs", () => {
    const company = companySchema.parse({ name: " Example Corp ", slug: "Example Corp" });
    expect(company.slug).toBe("example-corp");
    expect(() =>
      companySchema.parse({ name: "Bad", slug: "bad", website: "javascript:alert(1)" }),
    ).toThrow();
  });

  it("requires endpoints for untrusted custom source providers and rejects secret config keys", () => {
    const base = { companyId: new Types.ObjectId().toString(), externalKey: "board-1" };
    expect(() => sourceSchema.parse({ ...base, provider: "rss" })).toThrow(/endpoint/i);
    expect(() =>
      sourceSchema.parse({ ...base, provider: "greenhouse", providerConfig: { apiKey: "secret" } }),
    ).toThrow();
    expect(sourceSchema.parse({ ...base, provider: "greenhouse" }).isEnabled).toBe(false);
  });

  it("rejects local and credential-bearing source endpoints at the persistence boundary", async () => {
    const source = new Source({
      companyId: new Types.ObjectId(),
      provider: "authorized_api",
      externalKey: "private-endpoint",
      endpointUrl: "http://127.0.0.1/admin",
    });
    await expect(source.validate()).rejects.toThrow();
  });

  it("validates salary and experience ranges without fabricating publication dates", () => {
    const valid = discoveredJobSchema.parse({
      companyId: new Types.ObjectId().toString(),
      sourceId: new Types.ObjectId().toString(),
      externalId: "job-1",
      title: "Engineer",
      salary: { min: 100_000, max: 120_000 },
      currency: "usd",
    });
    expect(valid.currency).toBe("USD");
    expect(valid.publishedAt).toBeUndefined();
    expect(() =>
      discoveredJobSchema.parse({
        companyId: new Types.ObjectId().toString(),
        sourceId: new Types.ObjectId().toString(),
        externalId: "job-2",
        title: "Engineer",
        salary: { min: 120_000, max: 100_000 },
        currency: "USD",
      }),
    ).toThrow();
  });

  it("rejects invalid ranges and preserves unknown publishedAt", () => {
    const input = {
      companyId: "a",
      sourceId: "b",
      externalId: "j",
      title: "Engineer",
      experience: { minYears: 8, maxYears: 2 },
    };
    expect(() => discoveredJobSchema.parse(input)).toThrow();
    expect(
      discoveredJobSchema.parse({
        companyId: "a",
        sourceId: "b",
        externalId: "j",
        title: "Engineer",
      }).publishedAt,
    ).toBeUndefined();
  });

  it("hashes supplied normalized content deterministically without dates or identity", () => {
    const input = {
      companyId: "a",
      sourceId: "b",
      externalId: "x",
      title: " Engineer  Role ",
      description: "Role details",
    };
    expect(hashJobContent(input)).toBe(
      hashJobContent({ ...input, observedAt: "2026-11-01T00:00:00.000Z" }),
    );
    expect(hashJobContent(input)).toBe(hashJobContent({ ...input, title: "Engineer Role" }));
  });

  it("validates SourceLog counters and chronology in Mongoose", async () => {
    const invalid = new SourceLog({
      sourceId: new Types.ObjectId(),
      runId: "run-1",
      status: SourceLogStatus.RUNNING,
      startedAt: new Date("2026-01-02T00:00:00.000Z"),
      completedAt: new Date("2026-01-01T00:00:00.000Z"),
      fetchedCount: -1,
    });
    await expect(invalid.validate()).rejects.toThrow();
  });
});
