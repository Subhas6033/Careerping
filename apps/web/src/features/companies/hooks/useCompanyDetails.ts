import { useQuery } from "@tanstack/react-query";
import { publicObjectIdSchema } from "@careerping/shared";
import { getCompany } from "../api/companies.api";

export function useCompanyDetails(companyId: string) {
  const id = publicObjectIdSchema.safeParse(companyId).data;
  return useQuery({
    queryKey: ["companies", "detail", id],
    enabled: Boolean(id),
    queryFn: ({ signal }) => getCompany(id!, signal),
  });
}
