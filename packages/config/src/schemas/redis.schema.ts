import { z } from "zod";

export const redisSchema = z.object({
  REDIS_URL: z.string().min(1),
});
