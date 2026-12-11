import { createRedisConnection } from "../connection.js";

export function createQueueClient(
  url: string,
  role: "producer" | "worker" | "events" = "worker",
  onError?: () => void,
) {
  return createRedisConnection(url, role !== "producer", {
    onError,
    failFast: role === "producer",
  });
}
