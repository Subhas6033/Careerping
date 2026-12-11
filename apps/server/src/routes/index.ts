import { Router } from "express";
import { publicReadLimit } from "../middlewares/rate-limit.middleware.js";
import { companiesRouter } from "../modules/companies/index.js";
import { jobsRouter } from "../modules/jobs/index.js";

export const apiRouter = Router();
apiRouter.use("/jobs", publicReadLimit, jobsRouter);
apiRouter.use("/companies", publicReadLimit, companiesRouter);
