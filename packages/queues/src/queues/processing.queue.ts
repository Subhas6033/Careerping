import { Queue, type QueueOptions } from "bullmq";
import { QUEUE_NAMES } from "../queue.constants.js";
import type { ProcessingPayload } from "../types/processing.types.js";

export function createProcessingQueue(options: QueueOptions) {
  return new Queue<ProcessingPayload, void, "persist">(QUEUE_NAMES.PROCESSING, options);
}
