import { companyRepository } from "../repositories/company.repository.js";
import { pathToFileURL } from "node:url";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "../connection.js";
import { initializeCoreIndexes } from "../utils/indexes.js";
import { sanitizeError } from "../utils/safe-error.js";
import { mongoUriForDatabase } from "../utils/mongo-uri.js";
import { seedDevelopmentCompany } from "./companies.seed.js";
import {
  manageGreenhouseDevelopmentSource,
  seedDevelopmentJobs,
  seedDevelopmentSource,
} from "./sources.seed.js";

export { seedDevelopmentCompany } from "./companies.seed.js";
export { seedDevelopmentSource } from "./sources.seed.js";

export async function runDevelopmentSeeds(mode = "fixtures"): Promise<void> {
  if (process.env.NODE_ENV !== "development")
    throw new Error("Seed command requires NODE_ENV=development");
  const uri = process.env.DEV_MONGODB_URI;
  if (!uri)
    throw new Error("DEV_MONGODB_URI is required; MONGODB_URI is never used by the seed command");
  const databaseName = new URL(uri).pathname.replace(/^\//, "").split("/")[0] ?? "";
  if (!/^careerping_dev(?:_[a-z0-9_-]+)?$/i.test(databaseName)) {
    throw new Error("DEV_MONGODB_URI must target a dedicated careerping_dev database");
  }

  await connectDB(mongoUriForDatabase(uri, databaseName));
  try {
    if (mongoose.connection.name !== databaseName)
      throw new Error("Connected database does not match DEV_MONGODB_URI");
    await initializeCoreIndexes();
    if (mode !== "fixtures") {
      const slug = process.env.GREENHOUSE_COMPANY_SLUG;
      if (
        !slug ||
        (["register-greenhouse", "enable-greenhouse"].includes(mode) &&
          process.env.GREENHOUSE_BOARD_AUTHORIZED !== "true")
      ) {
        throw new Error(
          "Set GREENHOUSE_COMPANY_SLUG and explicitly authorize registration or enablement",
        );
      }
      const company = await companyRepository.findBySlug(slug);
      if (!company) throw new Error("Development company slug does not exist");
      const source = await manageGreenhouseDevelopmentSource(
        mode,
        company,
        process.env.GREENHOUSE_BOARD_TOKEN,
      );
      if (!source) throw new Error("Development source disappeared");
      console.info(
        JSON.stringify({
          sourceId: source.id,
          companyId: source.companyId,
          enabled: source.isEnabled,
          status: source.status,
          nextCollectionAt: source.nextCollectionAt,
          lastCheckedAt: source.lastCheckedAt,
          lastSuccessfulAt: source.lastSuccessfulAt,
          consecutiveFailures: source.consecutiveFailures,
        }),
      );
      return;
    }
    const company = await seedDevelopmentCompany();
    const second = await companyRepository.upsertBySlug({
      name: "CareerPing Synthetic Studio",
      slug: "careerping-synthetic-studio",
      description: "Synthetic directory fixture, no real employer.",
      industry: "Design",
    });
    const sources = await Promise.all(
      [company, second].map(async (entry) => ({
        company: entry,
        source: await seedDevelopmentSource(entry),
      })),
    );
    await seedDevelopmentJobs(sources);
    console.info(
      "Synthetic CareerPing directory and job fixtures are ready. Collection sources are disabled.",
    );
  } finally {
    await disconnectDB();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  runDevelopmentSeeds(process.argv[2]).catch((error: unknown) => {
    if (process.argv[2]?.endsWith("-greenhouse")) {
      const message =
        error instanceof Error &&
        /^(Set GREENHOUSE|Explicit development|Development company|Development Greenhouse|Development source|Unsupported development|DEV_MONGODB_URI|Seed command)/.test(
          error.message,
        )
          ? error.message
          : "Development Greenhouse command failed";
      console.error(message);
    } else console.error(sanitizeError(error));
    process.exitCode = 1;
  });
}
