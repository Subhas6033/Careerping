import { createServer } from "node:http";

import {
  connectDB,
  disconnectDB,
} from "@careerping/database";

import {
  createCacheClient,
} from "@careerping/redis";

import { logger } from "@careerping/logger";

import { env } from "./config/env.js";
import { app } from "./app.js";

const server = createServer(app);

const redis = createCacheClient(env.REDIS_URL);

let shuttingDown = false;

redis.on("error", (error) => {
  logger.error({ err: error }, "Redis connection error");
});

async function bootstrap() {
  await connectDB(env.MONGODB_URI);

  logger.info("MongoDB connected successfully");

  await redis.ping();

  logger.info("Redis connected successfully");

  server.listen(env.PORT, "0.0.0.0", () => {
    logger.info(
      `CareerPing API running on port ${env.PORT}`,
    );
  });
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

    await Promise.all([
      disconnectDB(),
      redis.quit(),
    ]);

    process.exit(0);
  } catch (error) {
    logger.error({ err: error }, "Shutdown failed");

    process.exit(1);
  }
}

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

bootstrap().catch(async (error) => {
  logger.fatal({ err: error }, "Application startup failed");

  redis.disconnect();

  await disconnectDB().catch(() => {});

  process.exit(1);
});
