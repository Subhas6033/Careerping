import { greenhouseBoardTokenSchema, type CompanyDto } from "@careerping/shared";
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

export async function manageGreenhouseDevelopmentSource(
  mode: string,
  company: CompanyDto,
  suppliedBoard: string | undefined,
) {
  const board = greenhouseBoardTokenSchema.safeParse(suppliedBoard);
  if (
    process.env.NODE_ENV !== "development" ||
    !board.success ||
    board.data === "development-fixture-board"
  ) {
    throw new Error("Explicit development Greenhouse board token required");
  }
  const existing = await sourceRepository.findByIdentity(company.id, "greenhouse", board.data);
  if (mode === "register-greenhouse") {
    if (existing) return existing;
    try {
      return await sourceRepository.create({
        companyId: company.id,
        provider: "greenhouse",
        externalKey: board.data,
        pollingIntervalSeconds: 300,
        isEnabled: false,
      });
    } catch (error) {
      const concurrent = await sourceRepository.findByIdentity(
        company.id,
        "greenhouse",
        board.data,
      );
      if (!concurrent) throw error;
      return concurrent;
    }
  }
  if (!existing) throw new Error("Development Greenhouse source has not been registered");
  if (mode === "enable-greenhouse") {
    if (
      existing.endpointUrl ||
      existing.providerConfig?.tenantIdentifier !== undefined ||
      existing.providerConfig?.apiVersion !== undefined ||
      existing.providerConfig?.resourcePath !== undefined ||
      (existing.providerConfig?.boardIdentifier !== undefined &&
        existing.providerConfig.boardIdentifier !== board.data)
    ) {
      throw new Error("Development Greenhouse source has incompatible endpoint configuration");
    }
    return sourceRepository.enable(existing.id);
  }
  if (mode === "disable-greenhouse") return sourceRepository.disable(existing.id);
  if (mode === "inspect-greenhouse") return existing;
  throw new Error("Unsupported development source command");
}
