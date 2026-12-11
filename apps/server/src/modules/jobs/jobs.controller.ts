import type { JobListQuery } from "@careerping/shared";
import type { Response } from "express";
import { sendData } from "../../utils/ApiResponse.js";
import { jobsService } from "./jobs.service.js";

export async function listJobs(query: JobListQuery, response: Response) {
  sendData(response, await jobsService.list(query));
}

export async function jobDetails(input: { id: string }, response: Response) {
  sendData(response, await jobsService.details(input.id));
}
