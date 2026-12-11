import type { Request, RequestHandler, Response } from "express";
import type { z } from "zod";
import { ApiError } from "../utils/ApiError.js";

export function validate<T>(
  schema: z.ZodType<T>,
  read: (request: Request) => unknown,
  handle: (value: T, response: Response) => void | Promise<void>,
): RequestHandler {
  return async (req, res) => {
    const parsed = schema.safeParse(read(req));
    if (!parsed.success) {
      throw new ApiError(
        400,
        "invalid_request",
        "Request validation failed",
        parsed.error.issues.map(({ path }) => ({
          field: path.join(".") || "request",
          message: "Invalid or unsupported input",
        })),
      );
    }
    await handle(parsed.data, res);
  };
}
