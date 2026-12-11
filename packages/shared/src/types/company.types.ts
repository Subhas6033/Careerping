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
