import { companyListQuerySchema } from "@careerping/shared";
import { Router } from "express";
import { validate } from "../../middlewares/validate.middleware.js";
import { companyDetails, companyJobs, listCompanies } from "./companies.controller.js";
import { companyDetailsRequest, companyJobsRequest } from "./companies.validation.js";

export const companiesRouter = Router();
companiesRouter.get(
  "/",
  validate(companyListQuerySchema, (req) => req.query, listCompanies),
);
companiesRouter.get(
  "/:companyId/jobs",
  validate(
    companyJobsRequest,
    (req) => ({ id: req.params.companyId, query: req.query }),
    companyJobs,
  ),
);
companiesRouter.get(
  "/:companyId",
  validate(
    companyDetailsRequest,
    (req) => ({ id: req.params.companyId, query: req.query }),
    companyDetails,
  ),
);
