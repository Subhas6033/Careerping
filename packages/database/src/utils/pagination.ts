import { createHash } from "node:crypto";
import { Types } from "mongoose";
import { paginationSchema } from "@careerping/shared";
import { parseObjectId } from "./object-id.js";

export interface JobCursor {
  discoveredAt: Date;
  id: Types.ObjectId;
}

export function parsePagination(input: unknown) {
  return paginationSchema.parse(input);
}

export function encodeJobCursor(value: JobCursor): string {
  if (!Number.isFinite(value.discoveredAt.getTime())) throw new TypeError("Cursor date is invalid");
  const payload = `${value.discoveredAt.toISOString()}|${value.id.toHexString()}`;
  return Buffer.from(payload, "utf8").toString("base64url");
}

export function decodeJobCursor(cursor: string): JobCursor {
  let decoded: string;
  try {
    decoded = Buffer.from(cursor, "base64url").toString("utf8");
  } catch {
    throw new TypeError("Cursor is invalid");
  }
  const separator = decoded.lastIndexOf("|");
  if (separator < 0) throw new TypeError("Cursor is invalid");
  const dateText = decoded.slice(0, separator);
  const date = new Date(dateText);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== dateText)
    throw new TypeError("Cursor date is invalid");
  return { discoveredAt: date, id: parseObjectId(decoded.slice(separator + 1), "cursor id") };
}

export function offsetForPage(page: number, limit: number): number {
  if (!Number.isInteger(page) || page < 1 || page > 100_000)
    throw new RangeError("page is outside the allowed range");
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new RangeError("limit is outside the allowed range");
  return (page - 1) * limit;
}

export class InvalidPublicCursorError extends Error {
  constructor() {
    super("Invalid or incompatible cursor");
  }
}

function publicQueryFingerprint(resource: string, query: object): string {
  const fields = Object.entries(query)
    .filter(([key, value]) => key !== "limit" && key !== "cursor" && value !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return createHash("sha256")
    .update(JSON.stringify([resource, fields]))
    .digest("hex");
}

export function writePublicCursor(
  resource: string,
  query: object,
  value: string,
  id: Types.ObjectId,
): string {
  return Buffer.from(
    JSON.stringify([1, value, id.toHexString(), publicQueryFingerprint(resource, query)]),
  ).toString("base64url");
}

export function readPublicCursor(encoded: string, resource: string, query: object) {
  try {
    if (!/^[A-Za-z0-9_-]{1,1024}$/.test(encoded)) throw new InvalidPublicCursorError();
    const buffer = Buffer.from(encoded, "base64url");
    if (buffer.toString("base64url") !== encoded) throw new InvalidPublicCursorError();
    const parsed: unknown = JSON.parse(buffer.toString("utf8"));
    if (
      !Array.isArray(parsed) ||
      parsed.length !== 4 ||
      parsed[0] !== 1 ||
      typeof parsed[1] !== "string" ||
      typeof parsed[2] !== "string" ||
      parsed[3] !== publicQueryFingerprint(resource, query)
    )
      throw new InvalidPublicCursorError();
    return { value: parsed[1], id: parseObjectId(parsed[2]) };
  } catch {
    throw new InvalidPublicCursorError();
  }
}

export function literalPrefix(value: string, exact = false): RegExp {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}${exact ? "$" : ""}`, "i");
}
