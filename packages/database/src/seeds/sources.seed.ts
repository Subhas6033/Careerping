import {
  greenhouseBoardTokenSchema,
  companySchema,
  JobStatus,
  type CompanyDto,
  type DiscoveredJobInput,
} from "@careerping/shared";
import mongoose from "mongoose";
import { isDuplicateKeyError } from "../utils/duplicate-key.js";
import { companyRepository } from "../repositories/company.repository.js";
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

export function developmentGreenhouseBoard(suppliedBoard: string | undefined): string {
  const board = greenhouseBoardTokenSchema.safeParse(suppliedBoard);
  if (!board.success || board.data === "development-fixture-board")
    throw new Error("Explicit development Greenhouse board token required");
  return board.data;
}

export function developmentCompanyName(slug: string, suppliedName: string | undefined): string {
  const name = companySchema.shape.name.safeParse(suppliedName);
  if (!name.success || /[\p{Cc}]/u.test(name.data))
    throw new Error(
      "Development company display name must be 1–160 characters without control characters",
    );
  if (slug === "careerping-development-fixture" || slug === "careerping-synthetic-studio")
    throw new Error("Development company slug is reserved for synthetic fixtures");
  return name.data;
}

export async function registerGreenhouseDevelopmentSource(
  slug: string,
  name: string,
  board: string,
) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      // Each retry constructs fresh documents. Avoid Mongoose rollback tracking,
      // which attempts to restore __v on the strict providerConfig subdocument.
      return await mongoose.connection.getClient().withSession((session) =>
        session.withTransaction(async () => {
          const company = await companyRepository.createOrReuseBySlug(
            { slug, name, isActive: true },
            session,
          );
          const source = await sourceRepository.registerGreenhouse(
            company.company.id,
            board,
            session,
          );
          assertGreenhouseConfiguration(source.source, board);
          return {
            company: company.company,
            source: source.source,
            companyCreated: company.created,
            sourceCreated: source.created,
          };
        }),
      );
    } catch (error) {
      // A duplicate aborts the transaction. Re-read both identities in a fresh snapshot.
      if (!isDuplicateKeyError(error)) throw error;
      if (attempt === 3)
        throw new Error(
          "Development Greenhouse registration could not resolve an identity collision",
          { cause: error },
        );
    }
  }
}

export async function manageGreenhouseDevelopmentSource(
  mode: string,
  company: CompanyDto,
  board: string,
) {
  const existing = await sourceRepository.findByIdentity(company.id, "greenhouse", board);
  if (!existing) throw new Error("Development Greenhouse source has not been registered");
  if (mode === "enable-greenhouse") {
    assertGreenhouseConfiguration(existing, board);
    return sourceRepository.enable(existing.id);
  }
  if (mode === "disable-greenhouse") return sourceRepository.disable(existing.id);
  if (mode === "inspect-greenhouse") return existing;
  throw new Error("Unsupported development source command");
}

function assertGreenhouseConfiguration(
  source: Awaited<ReturnType<typeof sourceRepository.create>>,
  board: string,
): void {
  if (
    source.endpointUrl ||
    source.providerConfig?.tenantIdentifier !== undefined ||
    source.providerConfig?.apiVersion !== undefined ||
    source.providerConfig?.resourcePath !== undefined ||
    (source.providerConfig?.boardIdentifier !== undefined &&
      source.providerConfig.boardIdentifier !== board)
  ) {
    throw new Error("Development Greenhouse source has incompatible endpoint configuration");
  }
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
