import { createRedisConnection } from "../connection.js";

export function createPublisherClient(url: string) {
  return createRedisConnection(url);
}
