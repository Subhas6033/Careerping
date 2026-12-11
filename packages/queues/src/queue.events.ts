import { QueueEvents, type QueueEventsOptions } from "bullmq";

export function createQueueEvents(
  queue: string,
  options: QueueEventsOptions,
  report: (event: string, queue: string, jobId?: string) => void,
) {
  const events = new QueueEvents(queue, options);
  events.on("error", () => report("error", queue));
  events.on("failed", ({ jobId }) => report("failed", queue, jobId));
  events.on("stalled", ({ jobId }) => report("stalled", queue, jobId));
  events.on("completed", ({ jobId }) => report("completed", queue, jobId));
  return events;
}
