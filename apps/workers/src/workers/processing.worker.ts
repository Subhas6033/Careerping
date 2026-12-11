import { QUEUE_NAMES } from "@careerping/queues";
import { Worker, type WorkerOptions } from "bullmq";
import { monitorWorker } from "../events/worker.events.js";
import { processingProcessor, type ProcessingTimings } from "../processors/processing.processor.js";

export function createProcessingWorker(
  options: WorkerOptions,
  observe?: (sample: ProcessingTimings, runId: string) => void,
) {
  const pendingByRun = new Map<string, Promise<void>>();
  return monitorWorker(
    new Worker<unknown, void>(
      QUEUE_NAMES.PROCESSING,
      (job) => {
        // A run's observations update the same receipt document. Keep competing transactions
        // out of this process while retaining parallelism across different runs.
        const runId = /^persist-([a-f0-9]{64})-\d+$/.exec(job.id ?? "")?.[1];
        if (!runId) return processingProcessor(job, observe);
        const prior = pendingByRun.get(runId);
        const pending = Promise.resolve(prior)
          .catch(() => undefined)
          .then(() => processingProcessor(job, observe));
        pendingByRun.set(runId, pending);
        return pending.finally(() => {
          if (pendingByRun.get(runId) === pending) pendingByRun.delete(runId);
        });
      },
      options,
    ),
  );
}
