import { Queue, type QueueOptions } from "bullmq";
import { QUEUE_NAMES } from "../queue.constants.js";
import type { CollectionPayload } from "../types/collection.types.js";

export function createCollectionQueue(options: QueueOptions) {
  return new Queue<CollectionPayload, void, "collect">(QUEUE_NAMES.COLLECTION, options);
}
