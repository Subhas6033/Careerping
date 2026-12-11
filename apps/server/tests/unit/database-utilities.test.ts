import { describe, expect, it } from "vitest";
import { Types } from "mongoose";
import {
  canonicalizeUrl,
  decodeJobCursor,
  encodeJobCursor,
  isDuplicateKeyError,
  isValidObjectId,
  mongoUriForDatabase,
  offsetForPage,
  parsePagination,
  sanitizeError,
} from "@careerping/database";

describe("database utilities", () => {
  it("validates ObjectIds strictly", () => {
    expect(isValidObjectId(new Types.ObjectId().toString())).toBe(true);
    expect(isValidObjectId("abcdefghijkl")).toBe(false);
    expect(isValidObjectId("not-an-id")).toBe(false);
  });

  it("removes known tracking parameters but preserves job identity parameters", () => {
    expect(
      canonicalizeUrl("https://jobs.example/jobs?id=42&utm_source=mail&gh_jid=991#apply"),
    ).toBe("https://jobs.example/jobs?gh_jid=991&id=42");
    expect(() => canonicalizeUrl("javascript:alert(1)")).toThrow();
  });

  it("encodes and validates stable cursor tuples", () => {
    const cursor = { discoveredAt: new Date("2026-10-01T12:00:00.000Z"), id: new Types.ObjectId() };
    expect(decodeJobCursor(encodeJobCursor(cursor))).toEqual(cursor);
    expect(() => decodeJobCursor("invalid")).toThrow();
  });

  it("bounds pagination input", () => {
    expect(parsePagination({ limit: "12" })).toEqual({ limit: 12 });
    expect(() => parsePagination({ limit: 101 })).toThrow();
    expect(offsetForPage(3, 10)).toBe(20);
    expect(() => offsetForPage(0, 10)).toThrow();
  });

  it("pins MongoDB URIs to an isolated database and rejects TLS bypass options", () => {
    const uri = mongoUriForDatabase(
      "mongodb://localhost:27017/careerping_test?authSource=admin",
      "careerping_test_it_123_abcd",
    );
    expect(new URL(uri).pathname).toBe("/careerping_test_it_123_abcd");
    expect(new URL(uri).searchParams.get("dbName")).toBe("careerping_test_it_123_abcd");
    expect(() =>
      mongoUriForDatabase(
        "mongodb+srv://cluster/db?tlsInsecure=true",
        "careerping_test_it_123_abcd",
      ),
    ).toThrow(/TLS/i);
    expect(() =>
      mongoUriForDatabase("mongodb://localhost/db?sslValidate=true", "careerping_test_it_123_abcd"),
    ).not.toThrow();
  });

  it("classifies duplicate keys and sanitizes sensitive error material", () => {
    expect(isDuplicateKeyError({ code: 11000 })).toBe(true);
    expect(isDuplicateKeyError(new Error("ordinary"))).toBe(false);
    const safe = sanitizeError(new Error("bad mongodb+srv://user:pass@host/db?secret=abc"));
    expect(safe).not.toContain("pass");
    expect(safe).not.toContain("abc");
  });
});
