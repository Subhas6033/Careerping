import { RegistrationConflict } from "../utils/duplicate-key.js";
import { companySlugSchema } from "@careerping/shared";
import { companyRepository } from "../repositories/company.repository.js";
import { pathToFileURL } from "node:url";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "../connection.js";
import { initializeCoreIndexes } from "../utils/indexes.js";
import { sanitizeError } from "../utils/safe-error.js";
import { mongoUriForDatabase } from "../utils/mongo-uri.js";
import {
  publicationCommands,
  publicationOptions,
  runPublication,
  PublicationError,
} from "./admin.seed.js";
import { seedDevelopmentCompany } from "./companies.seed.js";
import {
  developmentCompanyName,
  developmentGreenhouseBoard,
  manageGreenhouseDevelopmentSource,
  registerGreenhouseDevelopmentSource,
  seedDevelopmentJobs,
  seedDevelopmentSource,
} from "./sources.seed.js";

export { seedDevelopmentCompany } from "./companies.seed.js";
export { seedDevelopmentSource } from "./sources.seed.js";

export async function runDevelopmentSeeds(
  mode = "fixtures",
  progress = { stage: "validation" },
): Promise<void> {
  if (process.env.NODE_ENV !== "development")
    throw new Error("Seed command requires NODE_ENV=development");
  const uri = process.env.DEV_MONGODB_URI;
  if (!uri)
    throw new Error("DEV_MONGODB_URI is required; MONGODB_URI is never used by the seed command");
  let databaseName: string;
  let pinnedUri: string;
  try {
    const { pathname: path, searchParams } = new URL(uri);
    if (!/^\/careerping_dev(?:_[a-z0-9_-]+)?$/i.test(path)) throw new Error();
    databaseName = path.slice(1);
    for (const [key, value] of searchParams) {
      if (key.toLowerCase() === "dbname" && value !== databaseName) throw new Error();
    }
    pinnedUri = mongoUriForDatabase(uri, databaseName);
  } catch (error) {
    throw new Error(
      "DEV_MONGODB_URI must target a dedicated careerping_dev database with TLS verification preserved",
      { cause: error },
    );
  }

  const publication = publicationCommands.has(mode) ? publicationOptions(mode) : undefined;
  const greenhouse = mode === "fixtures" || publication ? undefined : greenhouseOptions(mode);
  try {
    progress.stage = "connect";
    if (publication?.dryRun)
      await mongoose.connect(pinnedUri, { autoIndex: false, autoCreate: false });
    else await connectDB(pinnedUri);
    progress.stage = "verify-database";
    if (mongoose.connection.name !== databaseName)
      throw new Error("Connected database does not match DEV_MONGODB_URI");
    progress.stage = "initialize-indexes";
    if (!publication?.dryRun) await initializeCoreIndexes();
    progress.stage = "execute";
    if (publication) return await runPublication(publication);
    if (greenhouse) {
      const { slug, board, name } = greenhouse;
      if (name !== undefined) {
        progress.stage = "register-greenhouse";
        const { company, source, companyCreated, sourceCreated } =
          await registerGreenhouseDevelopmentSource(slug, name, board);
        console.info(
          JSON.stringify({
            companyId: company.id,
            companySlug: company.slug,
            company: companyCreated ? "created" : "reused",
            sourceId: source.id,
            source: sourceCreated ? "created" : "reused",
            provider: source.provider,
            boardIdentifier: board,
            enabled: source.isEnabled,
            activationRequired: !source.isEnabled,
          }),
        );
        return;
      }
      const company = await companyRepository.findBySlug(slug);
      if (!company) throw new Error("Development company slug does not exist");
      const source = await manageGreenhouseDevelopmentSource(mode, company, board);
      if (!source) throw new Error("Development source disappeared");
      console.info(
        JSON.stringify({
          sourceId: source.id,
          companyId: source.companyId,
          companySlug: company.slug,
          provider: source.provider,
          boardIdentifier: board,
          enabled: source.isEnabled,
          pollingIntervalSeconds: source.pollingIntervalSeconds,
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
    await disconnectDB().catch((error: unknown) => {
      progress.stage = "disconnect";
      throw error;
    });
  }
}

function greenhouseOptions(mode: string) {
  if (
    ![
      "register-greenhouse",
      "inspect-greenhouse",
      "enable-greenhouse",
      "disable-greenhouse",
    ].includes(mode)
  )
    throw new Error("Unsupported development source command");
  if (
    ["register-greenhouse", "enable-greenhouse"].includes(mode) &&
    process.env.GREENHOUSE_BOARD_AUTHORIZED !== "true"
  ) {
    throw new Error(
      "Set GREENHOUSE_BOARD_AUTHORIZED=true only with explicit collection and storage authorization",
    );
  }
  const slug = companySlugSchema.safeParse(process.env.GREENHOUSE_COMPANY_SLUG);
  if (!slug.success) throw new Error("Development company slug is invalid");
  return {
    slug: slug.data,
    board: developmentGreenhouseBoard(process.env.GREENHOUSE_BOARD_TOKEN),
    name:
      mode === "register-greenhouse"
        ? developmentCompanyName(slug.data, process.env.GREENHOUSE_COMPANY_NAME)
        : undefined,
  };
}

// Driver messages can include connection details. Emit only known class names
// and integer server codes or explicitly recognized transport codes.
function greenhouseDiagnostic(error: unknown, stage: string) {
  const classes = [
    "Error",
    "TypeError",
    "ValidationError",
    "MongoServerError",
    "MongoNetworkError",
    "MongoNetworkTimeoutError",
    "MongoServerSelectionError",
    "MongooseServerSelectionError",
    "MongoParseError",
    "MongoInvalidArgumentError",
    "MongoTransactionError",
    "MongoBulkWriteError",
  ];
  const errorClass =
    error instanceof Error && classes.includes(error.name) ? error.name : "UnknownError";
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  const safeCode =
    (typeof code === "number" && Number.isSafeInteger(code)) ||
    (typeof code === "string" &&
      ["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "ECONNRESET", "EAI_AGAIN"].includes(code))
      ? code
      : "unknown";
  return `stage=${stage} class=${errorClass} code=${safeCode}`;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const progress = { stage: "validation" };
  if (publicationCommands.has(process.argv[2] ?? "") && process.argv.length !== 3) {
    console.error(
      "Publication commands accept environment options only. Use PUBLICATION_DRY_RUN=true for a preview",
    );
    process.exitCode = 1;
  } else
    runDevelopmentSeeds(process.argv[2], progress).catch((error: unknown) => {
      if (publicationCommands.has(process.argv[2] ?? ""))
        console.error(
          error instanceof PublicationError
            ? error.message
            : "Development publication command failed",
        );
      else if (process.argv[2]?.endsWith("-greenhouse")) {
        const message =
          error instanceof Error &&
          (error.constructor === Error || error instanceof RegistrationConflict) &&
          /^(Set GREENHOUSE|Explicit development|Development company|Development Greenhouse|Development source|Unsupported development|DEV_MONGODB_URI|Seed command)/.test(
            error.message,
          )
            ? error.message
            : "Development Greenhouse command failed";
        console.error(message, greenhouseDiagnostic(error, progress.stage));
      } else console.error(sanitizeError(error));
      process.exitCode = 1;
    });
}
