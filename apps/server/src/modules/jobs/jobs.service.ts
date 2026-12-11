import type { JobListQuery } from "@careerping/shared";
import { ApiError } from "../../utils/ApiError.js";
import { jobRepository } from "./jobs.repository.js";

export const jobsService = {
  list(query: JobListQuery) {
    return jobRepository.listPublic(query);
  },

  async details(id: string) {
    const job = await jobRepository.findPublicById(id);
    if (!job) throw new ApiError(404, "not_found", "Job not found");
    return job;
  },
};
