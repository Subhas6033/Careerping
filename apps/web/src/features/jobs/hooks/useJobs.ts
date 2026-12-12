import { useQuery } from "@tanstack/react-query";
import type { JobListQuery } from "@careerping/shared";
import { listJobs } from "../api/jobs.api";

export function useJobs(query: JobListQuery | undefined, scope: "discover" | "recent", companyId?: string) {
  return useQuery({
    queryKey: ["jobs", "list", scope, companyId ?? null, query],
    enabled: Boolean(query),
    queryFn: ({ signal }) => {
      if (!query) throw new Error("Invalid jobs query");
      return listJobs(query, signal, scope, companyId);
    },
  });
}
