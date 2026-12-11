import { Redis } from "ioredis";

interface RedisConnectionOptions {
  onError?: () => void;
  failFast?: boolean;
}

export function createRedisConnection(
  url: string,
  blocking = false,
  { onError = () => {}, failFast = false }: RedisConnectionOptions = {},
): Redis {
  if (!url?.trim()) {
    throw new Error("REDIS_URL is required");
  }

  const client = new Redis(url, {
    maxRetriesPerRequest: blocking ? null : 3,
    ...(failFast && !blocking ? { enableOfflineQueue: false, commandTimeout: 5_000 } : {}),
    enableReadyCheck: true,
    connectTimeout: 10000,
    retryStrategy(times) {
      return Math.min(times * 200, 5000);
    },
  });
  client.on("error", onError);
  return client;
}
