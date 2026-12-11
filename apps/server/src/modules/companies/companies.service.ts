import type { CompanyListQuery, JobListQuery } from "@careerping/shared";
import { ApiError } from "../../utils/ApiError.js";
import { jobsService } from "../jobs/jobs.service.js";
import { companyRepository } from "./companies.repository.js";

async function publicCompany(id: string) {
  const company = await companyRepository.findPublicById(id);
  if (!company) throw new ApiError(404, "not_found", "Company not found");
  return company;
}

export const companiesService = {
  list(query: CompanyListQuery) {
    return companyRepository.listPublic(query);
  },
  details: publicCompany,
  async jobs(id: string, query: Omit<JobListQuery, "companyId">) {
    await publicCompany(id);
    return jobsService.list({ ...query, companyId: id });
  },
};
