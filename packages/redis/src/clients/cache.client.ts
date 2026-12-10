import { createRedisConnection } from "../connection.js";

export function createCacheClient(url: string) {
  return createRedisConnection(url);
}
