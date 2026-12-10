import type { Redis } from "ioredis";

export async function isRedisHealthy(
  client: Redis,
): Promise<boolean> {
  try {
    return (await client.ping()) === "PONG";
  } catch {
    return false;
  }
}
