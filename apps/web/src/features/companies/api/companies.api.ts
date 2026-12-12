import { companiesResponseSchema, companyDetailsResponseSchema, type CompanyListQuery } from "@careerping/shared";
import { readPublicApi } from "@/lib/axios";

export function listCompanies(query: CompanyListQuery, signal: AbortSignal) {
  return readPublicApi("/companies", companiesResponseSchema, signal, query).then(({ data }) => data);
}

export function getCompany(id: string, signal: AbortSignal) {
  return readPublicApi(`/companies/${encodeURIComponent(id)}`, companyDetailsResponseSchema, signal).then(({ data }) => data);
}
