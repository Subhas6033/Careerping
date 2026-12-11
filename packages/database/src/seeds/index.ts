import { pathToFileURL } from "node:url";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "../connection.js";
import { initializeCoreIndexes } from "../utils/indexes.js";
import { sanitizeError } from "../utils/safe-error.js";
import { mongoUriForDatabase } from "../utils/mongo-uri.js";
import { seedDevelopmentCompany } from "./companies.seed.js";
import { seedDevelopmentSource } from "./sources.seed.js";

export { seedDevelopmentCompany } from "./companies.seed.js";
export { seedDevelopmentSource } from "./sources.seed.js";

export async function runDevelopmentSeeds(): Promise<void> {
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
    const company = await seedDevelopmentCompany();
    await seedDevelopmentSource(company);
    console.info("CareerPing development fixtures are ready; the source remains disabled.");
  } finally {
    await disconnectDB();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  runDevelopmentSeeds().catch((error: unknown) => {
    console.error(sanitizeError(error));
    process.exitCode = 1;
  });
}
