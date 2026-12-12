import { useQuery } from "@tanstack/react-query";
import { publicObjectIdSchema } from "@careerping/shared";
import { getJob } from "../api/jobs.api";

export function useJobDetails(jobId: string) {
  const id = publicObjectIdSchema.safeParse(jobId).data;
  return useQuery({
    queryKey: ["jobs", "detail", id],
    enabled: Boolean(id),
    queryFn: ({ signal }) => getJob(id!, signal),
  });
}
