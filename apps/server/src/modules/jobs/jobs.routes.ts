import { jobListQuerySchema, jobSearchQuerySchema, recentJobQuerySchema } from "@careerping/shared";
import { Router } from "express";
import { validate } from "../../middlewares/validate.middleware.js";
import { jobDetails, listJobs } from "./jobs.controller.js";
import { jobDetailsRequest } from "./jobs.validation.js";

export const jobsRouter = Router();
jobsRouter.get(
  "/",
  validate(jobListQuerySchema, (req) => req.query, listJobs),
);
jobsRouter.get(
  "/recent",
  validate(recentJobQuerySchema, (req) => req.query, listJobs),
);
jobsRouter.get(
  "/search",
  validate(jobSearchQuerySchema, (req) => req.query, listJobs),
);
jobsRouter.get(
  "/:jobId",
  validate(jobDetailsRequest, (req) => ({ id: req.params.jobId, query: req.query }), jobDetails),
);
