import { logger } from "@careerping/logger";
import type { Worker } from "bullmq";

export function monitorWorker(worker: Worker<unknown, void, string>) {
  worker.on("error", () =>
    logger.error({ queue: worker.name }, "Worker connection or execution error"),
  );
  worker.on("stalled", (jobId) => logger.warn({ queue: worker.name, jobId }, "Worker job stalled"));
  worker.on("failed", (job) =>
    logger.warn(
      {
        queue: worker.name,
        jobId: job?.id,
        attemptsMade: job?.attemptsMade,
      },
      "Worker job attempt failed",
    ),
  );
  return worker;
}
