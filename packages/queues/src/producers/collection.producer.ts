import { createHash } from "node:crypto";
import type { createCollectionQueue } from "../queues/collection.queue.js";
import { collectionPayloadSchema, type CollectionPayload } from "../types/collection.types.js";

export function collectionWindowId(sourceId: string, scheduledAt: Date): string {
  return createHash("sha256").update(`${sourceId}/${scheduledAt.toISOString()}`).digest("hex");
}

export interface CollectionProducer {
  enqueue(payload: CollectionPayload): Promise<void>;
}

export function collectionProducer(
  queue: ReturnType<typeof createCollectionQueue>,
): CollectionProducer {
  return {
    async enqueue(payload) {
      const value = collectionPayloadSchema.parse(payload);
      if (
        value.collectionRunId !== collectionWindowId(value.sourceId, new Date(value.scheduledAt))
      ) {
        throw new TypeError("Collection run identity does not match its scheduling window");
      }
      await queue.add("collect", value, { jobId: value.collectionRunId });
    },
  };
}
