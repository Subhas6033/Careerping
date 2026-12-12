import { jobDetailsResponseSchema, jobsResponseSchema, type JobListQuery } from "@careerping/shared";
import { readPublicApi } from "@/lib/axios";

export function listJobs(query: JobListQuery, signal: AbortSignal, scope: "discover" | "recent", companyId?: string) {
  const endpoint = companyId ? `/companies/${encodeURIComponent(companyId)}/jobs`
    : scope === "recent" ? "/jobs/recent" : query.q ? "/jobs/search" : "/jobs";
  return readPublicApi(endpoint, jobsResponseSchema, signal, query).then(({ data }) => data);
}

export function getJob(id: string, signal: AbortSignal) {
  return readPublicApi(`/jobs/${encodeURIComponent(id)}`, jobDetailsResponseSchema, signal).then(({ data }) => data);
}
