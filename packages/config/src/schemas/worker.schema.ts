import { z } from "zod";
import { databaseSchema } from "./database.schema.js";
import { redisSchema } from "./redis.schema.js";

const enabled = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");
const integer = (min: number, max: number, fallback: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

export const workerSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

    SOURCE_DISCOVERY_SCHEDULER_ENABLED: enabled,
    SOURCE_DISCOVERY_WORKER_ENABLED: enabled,
    SOURCE_DISCOVERY_POLICY_FILE: z.string().default(""),
    SOURCE_DISCOVERY_INTERVAL_MS: integer(60000, 86400000, 3600000),
    SOURCE_DISCOVERY_BATCH_SIZE: integer(1, 500, 100),
    COLLECTION_SCHEDULER_ENABLED: enabled,
    COLLECTION_WORKER_ENABLED: enabled,
    PROCESSING_WORKER_ENABLED: enabled,
    COLLECTION_SCHEDULER_INTERVAL_MS: integer(1000, 60_000, 5_000),
    COLLECTION_SCHEDULER_BATCH_SIZE: integer(1, 50, 10),
    COLLECTION_CONCURRENCY: integer(1, 32, 2),
    PROCESSING_CONCURRENCY: integer(1, 64, 4),
    COLLECTION_MAX_RETRIES: integer(1, 6, 3),
    PROCESSING_MAX_RETRIES: integer(1, 6, 4),
    QUEUE_RETRY_BACKOFF_MS: integer(500, 15_000, 3_000),
    QUEUE_RETENTION_COUNT: integer(100, 100_000, 5000),
    QUEUE_RETENTION_SECONDS: integer(3600, 604_800, 86_400),
    WORKER_SHUTDOWN_TIMEOUT_MS: integer(1000, 180_000, 60_000),

    GREENHOUSE_REQUEST_TIMEOUT_MS: integer(1000, 30_000, 12_000),
    GREENHOUSE_MAX_RESPONSE_BYTES: integer(1024, 32 * 1024 * 1024, 16 * 1024 * 1024),
    GREENHOUSE_PROVIDER_CONCURRENCY: integer(1, 8, 2),
    GREENHOUSE_REQUESTS_PER_MINUTE: integer(1, 60, 12),
    GREENHOUSE_MAX_JOBS: integer(1, 2500, 1500),

    MATCHING_CONCURRENCY: z.coerce.number().int().positive().default(5),

    NOTIFICATION_CONCURRENCY: z.coerce.number().int().positive().default(5),

    DEFAULT_POLLING_INTERVAL_MS: z.coerce.number().int().min(1000).default(300000),
  })
  .merge(databaseSchema)
  .merge(redisSchema)
  .refine(
    (env) =>
      !(env.SOURCE_DISCOVERY_SCHEDULER_ENABLED || env.SOURCE_DISCOVERY_WORKER_ENABLED) ||
      env.SOURCE_DISCOVERY_POLICY_FILE.startsWith("/"),
    { path: ["SOURCE_DISCOVERY_POLICY_FILE"] },
  );

export type WorkerEnv = z.infer<typeof workerSchema>;
