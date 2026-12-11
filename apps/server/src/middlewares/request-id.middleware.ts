import { randomUUID } from "node:crypto";
import type { RequestHandler, Response } from "express";

export const requestIdMiddleware: RequestHandler = (_req, res, next) => {
  res.setHeader("X-Request-Id", randomUUID());
  next();
};

export function requestId(res: Response): string {
  return String(res.getHeader("X-Request-Id") ?? "");
}
