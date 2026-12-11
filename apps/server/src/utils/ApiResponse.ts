import type { ApiFailure, ApiSuccess } from "@careerping/shared";
import type { Response } from "express";
import { requestId } from "../middlewares/request-id.middleware.js";
import type { ApiError } from "./ApiError.js";

export function sendData<T>(res: Response, data: T) {
  const body: ApiSuccess<T> = { success: true, data, requestId: requestId(res) };
  res.status(200).json(body);
}

export function sendError(res: Response, error: ApiError) {
  const body: ApiFailure = {
    success: false,
    error: {
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    },
    requestId: requestId(res),
  };
  res.status(error.status).json(body);
}
