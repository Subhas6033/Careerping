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
