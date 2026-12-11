import { rateLimit } from "express-rate-limit";
import { ApiError } from "../utils/ApiError.js";
import { sendError } from "../utils/ApiResponse.js";

export const publicReadLimit = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: (_request, response) => {
    sendError(response, new ApiError(429, "rate_limited", "Too many requests"));
  },
});
