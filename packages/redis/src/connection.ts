import { Redis } from "ioredis";

export function createRedisConnection(
  url: string,
  blocking = false,
): Redis {
  if (!url?.trim()) {
    throw new Error("REDIS_URL is required");
  }

  return new Redis(url, {
    maxRetriesPerRequest: blocking ? null : 3,
    enableReadyCheck: true,
    connectTimeout: 10000,
    retryStrategy(times) {
      return Math.min(times * 200, 5000);
    },
  });
}
