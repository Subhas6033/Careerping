import { z } from "zod";
import { databaseSchema } from "./database.schema.js";
import { redisSchema } from "./redis.schema.js";

export const workerSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),

  COLLECTION_CONCURRENCY: z.coerce.number().int().positive().default(5),

  PROCESSING_CONCURRENCY: z.coerce.number().int().positive().default(10),

  MATCHING_CONCURRENCY: z.coerce.number().int().positive().default(5),

  NOTIFICATION_CONCURRENCY: z.coerce.number().int().positive().default(5),

  DEFAULT_POLLING_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .default(300000),
})
.merge(databaseSchema)
.merge(redisSchema);

export type WorkerEnv = z.infer<typeof workerSchema>;
