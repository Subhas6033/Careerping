import { QUEUE_NAMES } from "@careerping/queues";
import { Worker, type WorkerOptions } from "bullmq";
import { monitorWorker } from "../events/worker.events.js";
import { processingProcessor } from "../processors/processing.processor.js";

export function createProcessingWorker(options: WorkerOptions) {
  return monitorWorker(
    new Worker<unknown, void>(QUEUE_NAMES.PROCESSING, processingProcessor, options),
  );
}
