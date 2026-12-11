import { z } from "zod";

export const redisSchema = z.object({
  REDIS_URL: z
    .url({ protocol: /^rediss?$/ })
    .refine((value) => Boolean(URL.parse(value)?.hostname), "Redis URL must include a hostname"),
});
