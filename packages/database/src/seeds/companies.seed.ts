import { companyRepository } from "../repositories/company.repository.js";

export async function seedDevelopmentCompany() {
  requireDevelopmentMode();
  return companyRepository.upsertBySlug({
    name: "CareerPing Development Fixture",
    slug: "careerping-development-fixture",
    website: "https://careerping.example.invalid",
    careersUrl: "https://careerping.example.invalid/careers",
    description: "Development-only fixture. This is not a real employer.",
    industry: "Development fixture",
    isActive: true,
  });
}

function requireDevelopmentMode(): void {
  if (process.env.NODE_ENV !== "development")
    throw new Error("Development seed functions require NODE_ENV=development");
}
