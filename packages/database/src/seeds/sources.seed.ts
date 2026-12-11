import type { CompanyDto } from "@careerping/shared";
import { sourceRepository } from "../repositories/source.repository.js";

export async function seedDevelopmentSource(company: CompanyDto) {
  if (process.env.NODE_ENV !== "development")
    throw new Error("Development seed functions require NODE_ENV=development");
  return sourceRepository.upsert({
    companyId: company.id,
    provider: "greenhouse",
    externalKey: "development-fixture-board",
    isEnabled: false,
    providerConfig: { boardIdentifier: "development-fixture-board" },
  });
}
