import { z } from "zod";
import { databaseSchema } from "./database.schema.js";
import { redisSchema } from "./redis.schema.js";

export const serverSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),

  PORT: z.coerce.number().int().min(1).max(65535).default(5000),

  CLIENT_URL: z.string().url(),

  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
})
.merge(databaseSchema)
.merge(redisSchema);

export type ServerEnv = z.infer<typeof serverSchema>;
