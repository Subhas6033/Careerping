import { InvalidPublicCursorError } from "@careerping/database";
import { logger } from "@careerping/logger";
import type { ErrorRequestHandler } from "express";
import { ApiError } from "../utils/ApiError.js";
import { sendError } from "../utils/ApiResponse.js";
import { requestId } from "./request-id.middleware.js";

export const errorMiddleware: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  if (error instanceof ApiError) {
    sendError(res, error);
  } else if (error instanceof InvalidPublicCursorError) {
    sendError(
      res,
      new ApiError(400, "invalid_cursor", "Cursor is invalid or incompatible with these filters"),
    );
  } else if (
    error instanceof URIError ||
    (error instanceof Error && "type" in error && error.type === "entity.parse.failed")
  ) {
    sendError(res, new ApiError(400, "invalid_request", "Malformed request"));
  } else if (error instanceof Error && "type" in error && error.type === "entity.too.large") {
    sendError(res, new ApiError(413, "payload_too_large", "Request body exceeds its size limit"));
  } else {
    logger.error({ requestId: requestId(res) }, "API request failed");
    sendError(res, new ApiError(500, "internal_error", "Unable to complete the request"));
  }
};
