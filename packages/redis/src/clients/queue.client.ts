import { createRedisConnection } from "../connection.js";

export function createQueueClient(url: string) {
  return createRedisConnection(url, true);
}
