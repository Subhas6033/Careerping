import type { CollectorRegistry } from "@careerping/collectors";
import { QUEUE_NAMES, type ProcessingProducer } from "@careerping/queues";
import { Worker, type WorkerOptions } from "bullmq";
import { monitorWorker } from "../events/worker.events.js";
import { collectionProcessor } from "../processors/collection.processor.js";

export function createCollectionWorker(
  registry: CollectorRegistry,
  processing: ProcessingProducer,
  options: WorkerOptions,
  maxAttempts: number,
) {
  return monitorWorker(
    new Worker<unknown, void>(
      QUEUE_NAMES.COLLECTION,
      collectionProcessor(registry, processing, maxAttempts),
      options,
    ),
  );
}
