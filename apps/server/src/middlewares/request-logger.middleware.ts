import { logger } from "@careerping/logger";
import type { RequestHandler } from "express";
import { requestId } from "./request-id.middleware.js";

export const requestLogger: RequestHandler = (req, res, next) => {
  const start = performance.now();
  res.once("finish", () => {
    logger.info(
      {
        requestId: requestId(res),
        method: req.method,
        status: res.statusCode,
        durationMs: Math.round(performance.now() - start),
      },
      "API request completed",
    );
  });
  next();
};
