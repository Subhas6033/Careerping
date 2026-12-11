import {
  greenhouseBoardTokenSchema,
  JobStatus,
  type CompanyDto,
  type DiscoveredJobInput,
} from "@careerping/shared";
import mongoose from "mongoose";
import { Company, Job } from "../models/index.js";
import { jobRepository } from "../repositories/job.repository.js";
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

export async function seedDevelopmentJobs(
  companies: readonly {
    company: CompanyDto;
    source: Awaited<ReturnType<typeof seedDevelopmentSource>>;
  }[],
): Promise<void> {
  if (
    process.env.NODE_ENV !== "development" ||
    !/^careerping_dev(?:_[a-z0-9_-]+)?$/i.test(mongoose.connection.name ?? "")
  ) {
    throw new Error("Discovery fixtures require a dedicated development database");
  }

  const fixtures = [
    {
      externalId: "synthetic-platform",
      title: "Synthetic Platform Engineer",
      location: "Bengaluru",
      country: "India",
      department: "Engineering",
      category: "Technology",
      workMode: "remote",
      employmentType: "full_time",
      experience: { level: "mid", minYears: 3 },
      skills: ["TypeScript", "MongoDB"],
      salary: { min: 100000, period: "year" },
      currency: "INR",
      publishedAt: "2026-10-19T00:00:00.000Z",
      status: JobStatus.ACTIVE,
      isPublic: true,
    },
    {
      externalId: "synthetic-designer",
      title: "Synthetic Product Designer",
      location: "Pune",
      country: "India",
      department: "Design",
      workMode: "hybrid",
      employmentType: "contract",
      status: JobStatus.ACTIVE,
      isPublic: true,
    },
    {
      externalId: "synthetic-unknown",
      title: "Synthetic Research Assistant",
      status: JobStatus.ACTIVE,
      isPublic: true,
    },
    {
      externalId: "synthetic-expired",
      title: "Synthetic Expired Role",
      status: JobStatus.EXPIRED,
      isPublic: true,
    },
    {
      externalId: "synthetic-hidden",
      title: "Synthetic Private Role",
      status: JobStatus.ACTIVE,
      isPublic: false,
    },
  ] as const satisfies readonly (Omit<DiscoveredJobInput, "sourceId" | "companyId"> & {
    status: JobStatus;
    isPublic: boolean;
  })[];
  for (const { company, source } of companies) {
    for (const { status, isPublic, ...item } of fixtures) {
      const { job } = await jobRepository.upsertDiscoveredJob({
        ...item,
        companyId: company.id,
        sourceId: source.id,
        observedAt: "2026-11-01T00:00:00.000Z",
        description: "Synthetic CareerPing development fixture. No real opening.",
        jobUrl: `https://careerping.example.invalid/careers/${item.externalId}`,
      });
      await Job.updateOne(
        { _id: job.id },
        {
          $set: {
            status,
            isPublic,
            ...(status === JobStatus.EXPIRED ? { expiredAt: new Date("2026-11-02") } : {}),
          },
        },
      );
    }
    await Company.updateOne({ _id: company.id }, { $set: { isPublic: true } });
  }
}
