import { createRedisConnection } from "../connection.js";

export function createSubscriberClient(url: string) {
  return createRedisConnection(url);
}
