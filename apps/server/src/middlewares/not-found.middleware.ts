import type { RequestHandler } from "express";
import { ApiError } from "../utils/ApiError.js";

export const notFound: RequestHandler = (_req, _res, next) => {
  next(new ApiError(404, "not_found", "Route not found"));
};
