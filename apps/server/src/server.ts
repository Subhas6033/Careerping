import { createServer } from "node:http";

import { connectDB, disconnectDB, initializeCoreIndexes } from "@careerping/database";

import { createCacheClient } from "@careerping/redis";

import { logger } from "@careerping/logger";

import { env } from "./config/env.js";
import { app } from "./app.js";

const server = createServer(app);

const redis = createCacheClient(env.REDIS_URL);

let shuttingDown = false;

type StartupStage =
  "initialization" | "mongodb-connection" | "mongodb-indexes" | "redis-connection" | "http-server";

let startupStage: StartupStage = "initialization";

function getSafeErrorDetails(error: unknown) {
  if (!(error instanceof Error)) {
    return {
      errorName: "UnknownError",
    };
  }

  const code =
    "code" in error && (typeof error.code === "string" || typeof error.code === "number")
      ? error.code
      : undefined;

  const codeName =
    "codeName" in error && typeof error.codeName === "string" ? error.codeName : undefined;

  return {
    errorName: error.name,
    errorCode: code,
    errorCodeName: codeName,
  };
}

redis.on("error", (error: unknown) => {
  logger.error(getSafeErrorDetails(error), "Redis connection error");
});

async function bootstrap() {
  startupStage = "mongodb-connection";

  logger.info("Connecting to MongoDB");

  await connectDB(env.MONGODB_URI);

  logger.info("MongoDB connected successfully");

  startupStage = "mongodb-indexes";

  logger.info("Initializing MongoDB indexes");

  await initializeCoreIndexes();

  logger.info("MongoDB indexes initialized successfully");

  startupStage = "redis-connection";

  logger.info("Verifying Redis connectivity");

  await redis.ping();

  logger.info("Redis connected successfully");

  startupStage = "http-server";

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };

    const onListening = () => {
      server.off("error", onError);
      resolve();
    };

    server.once("error", onError);
    server.once("listening", onListening);

    server.listen(env.PORT, "0.0.0.0");
  });

  logger.info({ port: env.PORT }, "CareerPing API is running");
}

async function shutdown(signal: string) {
  if (shuttingDown) return;

  shuttingDown = true;

  logger.info({ signal }, "Shutting down CareerPing API");

  const timeout = setTimeout(() => {
    process.exit(1);
  }, 10000);

  timeout.unref();

  try {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });

    await Promise.all([disconnectDB(), redis.quit()]);

    process.exit(0);
  } catch (error: unknown) {
    logger.error(getSafeErrorDetails(error), "Shutdown failed");

    process.exit(1);
  }
}

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

bootstrap().catch(async (error: unknown) => {
  logger.fatal(
    {
      stage: startupStage,
      ...getSafeErrorDetails(error),
    },
    "Application startup failed",
  );

  redis.disconnect();

  await disconnectDB().catch(() => {});

  process.exit(1);
});
