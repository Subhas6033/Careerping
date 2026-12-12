import { useQuery } from "@tanstack/react-query";
import type { CompanyListQuery } from "@careerping/shared";
import { listCompanies } from "../api/companies.api";

export function useCompanies(query: CompanyListQuery | undefined) {
  return useQuery({
    queryKey: ["companies", "list", query],
    enabled: Boolean(query),
    queryFn: ({ signal }) => listCompanies(query!, signal),
  });
}
