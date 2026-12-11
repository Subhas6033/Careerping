import { Types } from "mongoose";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

export function isValidObjectId(value: unknown): value is string {
  return (
    typeof value === "string" && OBJECT_ID_PATTERN.test(value) && Types.ObjectId.isValid(value)
  );
}

export function parseObjectId(value: string, fieldName = "id"): Types.ObjectId {
  if (!isValidObjectId(value)) throw new TypeError(`${fieldName} must be a 24-character ObjectId`);
  return new Types.ObjectId(value);
}
