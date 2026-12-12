import { Queue, Worker, UnrecoverableError, type QueueOptions, type WorkerOptions } from "bullmq";
import { CollectionError } from "@careerping/collectors";
import { logger } from "@careerping/logger";
import { QUEUE_NAMES } from "@careerping/queues";
import { discover } from "../services/collection/source-resolver.js";

export function createDiscoveryQueue(options: QueueOptions) {
  const queue = new Queue(QUEUE_NAMES.DISCOVERY, options);
  queue.on("error", () => logger.warn("Discovery queue error"));
  return queue;
}

export function discoveryTick(queue: Queue, interval: number, now = Date.now()) {
  const slot = Math.floor(now / interval);
  return queue.add("catalog", { slot }, { jobId: "catalog-" + slot });
}

export function startDiscoveryScheduler(queue: Queue, interval: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  async function schedule() {
    try {
      await discoveryTick(queue, interval);
    } catch {
      logger.warn("Discovery scheduling failed");
    }
    if (!stopped)
      timer = setTimeout(
        () => {
          active = schedule();
        },
        Math.min(30000, interval),
      );
  }
  let active = schedule();
  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await active;
    },
  };
}

export function createDiscoveryWorker(options: WorkerOptions, path: string, limit: number) {
  const stop = new AbortController();
  const worker: Worker<unknown, void> = new Worker<unknown, void>(
    QUEUE_NAMES.DISCOVERY,
    async (job) => {
      const { data } = job;
      if (
        job.name !== "catalog" ||
        !data ||
        typeof data !== "object" ||
        !("slot" in data) ||
        !Number.isSafeInteger(data.slot) ||
        job.id !== "catalog-" + data.slot
      )
        throw new UnrecoverableError("invalid_discovery_job");
      const start = performance.now();
      try {
        const counts = await discover(path, limit, stop.signal);
        logger.info(
          { ...counts, durationMs: Math.round(performance.now() - start) },
          "Discovery completed",
        );
      } catch (error) {
        const provider = error instanceof CollectionError;
        logger.warn(
          {
            attempt: job.attemptsMade + 1,
            durationMs: Math.round(performance.now() - start),
            code: provider ? error.code : "discovery_failed",
          },
          "Discovery attempt failed",
        );
        if (provider && !error.retryable) throw new UnrecoverableError(error.code);
        if (provider && error.retryAt && error.retryAt > Date.now())
          await worker.rateLimit(error.retryAt - Date.now());
        // eslint-disable-next-line preserve-caught-error -- Never copy policy or network errors into Redis.
        throw new Error("discovery_failed");
      }
    },
    { ...options, concurrency: 1, maxStalledCount: 1 },
  );
  worker.on("closing", () => stop.abort());
  worker.on("error", () => logger.warn("Discovery worker error"));
  return worker;
}
