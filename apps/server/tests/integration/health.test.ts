import { describe, expect, it, vi } from "vitest";
import { apiFailureSchema } from "@careerping/shared";
import { jobRepository } from "@careerping/database";
import request from "supertest";
import { app } from "../../src/app.js";

describe("Health API", () => {
  it("returns a successful response", async () => {
    const response = await request(app).get("/api/v1/health");

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
  });
});

describe("Public API validation and errors", () => {
  it.each([
    "/jobs/bad-id",
    "/jobs/123456789012345678901234?unexpected=true",
    "/jobs?limit=101",
    "/jobs?limit=1&limit=2",
    "/jobs?sort=salary",
    "/jobs/recent?sort=oldest",
    "/jobs?discoveredFrom=2026-02-30T00:00:00Z",
    "/jobs?publishedFrom=2026-05-01T00:00:00Z&publishedTo=2026-04-01T00:00:00Z",
    "/jobs?companyId=%7B%22%24ne%22%3Anull%7D",
    "/jobs?q%5B%24ne%5D=anything",
    "/jobs/search",
    "/jobs?cursor=YWJj",
    "/companies?limit=-1",
    "/companies?cursor=YWJj",
    "/companies/bad-id/jobs",
    "/companies/123456789012345678901234/jobs?companyId=123456789012345678901234",
  ])("rejects invalid input at %s", async (path) => {
    const response = await request(app).get(`/api/v1${path}`).expect(400);
    expect(response.body).toMatchObject({
      success: false,
      error: { code: expect.stringMatching(/^invalid_/) },
      requestId: response.headers["x-request-id"],
    });
    expect(apiFailureSchema.safeParse(response.body).success).toBe(true);
    expect(response.headers.ratelimit).toBeDefined();
  });

  it("sanitizes unexpected data errors and returns consistent route errors", async () => {
    const sample = vi
      .spyOn(jobRepository, "listPublic")
      .mockRejectedValueOnce(new Error("mongodb://secret"));
    try {
      const failed = await request(app).get("/api/v1/jobs").expect(500);
      expect(failed.body).toEqual({
        success: false,
        error: { code: "internal_error", message: "Unable to complete the request" },
        requestId: failed.headers["x-request-id"],
      });
      const missing = await request(app).get("/api/v1/unknown").expect(404);
      expect(missing.body.error.code).toBe("not_found");
    } finally {
      sample.mockRestore();
    }
  });
});
