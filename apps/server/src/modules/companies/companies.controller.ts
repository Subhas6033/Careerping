import type { CompanyListQuery, JobListQuery } from "@careerping/shared";
import type { Response } from "express";
import { sendData } from "../../utils/ApiResponse.js";
import { companiesService } from "./companies.service.js";

export async function listCompanies(query: CompanyListQuery, response: Response) {
  sendData(response, await companiesService.list(query));
}

export async function companyDetails(input: { id: string }, response: Response) {
  sendData(response, await companiesService.details(input.id));
}

export async function companyJobs(
  input: { id: string; query: Omit<JobListQuery, "companyId"> },
  response: Response,
) {
  sendData(response, await companiesService.jobs(input.id, input.query));
}
