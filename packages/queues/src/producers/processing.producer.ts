import type { createProcessingQueue } from "../queues/processing.queue.js";
import { processingPayloadSchema, type ProcessingPayload } from "../types/processing.types.js";

export function processingJobId(runId: string, index: number): string {
  return `persist-${runId}-${index}`;
}

export interface ProcessingProducer {
  enqueue(payload: ProcessingPayload): Promise<void>;
}

export function processingProducer(
  queue: ReturnType<typeof createProcessingQueue>,
): ProcessingProducer {
  return {
    async enqueue(payload) {
      const value = processingPayloadSchema.parse(payload);
      await queue.add("persist", value, {
        jobId: processingJobId(value.collectionRunId, value.index),
      });
    },
  };
}
