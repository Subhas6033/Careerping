import type { z } from "zod";
import type { companyListQuerySchema, publicCompanySchema } from "../schemas/company.schema.js";
export interface CompanyInput {
  name: string;
  slug: string;
  website?: string;
  careersUrl?: string;
  logoUrl?: string;
  description?: string;
  industry?: string;
  headquarters?: string;
  isActive?: boolean;
}

export interface CompanyDto extends CompanyInput {
  id: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type CompanyListQuery = z.output<typeof companyListQuerySchema>;
export type PublicCompany = z.output<typeof publicCompanySchema>;
