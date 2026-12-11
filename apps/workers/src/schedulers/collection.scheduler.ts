import { sourceLogRepository, sourceRepository } from "@careerping/database";
import { logger } from "@careerping/logger";
import {
  collectionWindowId,
  processingJobId,
  type CollectionPayload,
  type CollectionProducer,
  type ProcessingProducer,
} from "@careerping/queues";
import { dispatchProcessing } from "../services/collection/collection.service.js";

const MAX_REVIEW_INTERVAL_MS = 30_000;

export interface SchedulerOptions {
  intervalMs: number;
  batchSize: number;
  collection: CollectionProducer;
  processing: ProcessingProducer;
  collectionState(jobId: string): Promise<string>;
  processingState(jobId: string): Promise<string>;
}

export async function scheduleDueCollections(options: SchedulerOptions, stopped = () => false) {
  const candidates = await sourceRepository.listCollectionCandidates(new Date(), options.batchSize);
  for (const candidate of candidates) {
    if (stopped()) break;
    const sourceId = candidate.id;
    try {
      const now = Date.now();
      const window = await sourceRepository.reserveCollectionWindow(
        sourceId,
        candidate.dueAt,
        new Date(now),
        new Date(now + Math.min(options.intervalMs, MAX_REVIEW_INTERVAL_MS)),
        candidate.window,
      );
      if (!window) continue;
      const runId = collectionWindowId(sourceId, window.scheduledAt);
      const payload: CollectionPayload = {
        sourceId,
        collectionRunId: runId,
        trigger: "scheduled",
        scheduledAt: window.scheduledAt.toISOString(),
        correlationId: runId,
        payloadVersion: 1,
      };
      const state = await sourceRepository.getCollectionWindow(sourceId);
      if (state?.collectionWindow?.scheduledAt.getTime() !== window.scheduledAt.getTime()) continue;

      if (!state.isEnabled || (window.deadline && window.deadline <= new Date())) {
        await sourceLogRepository.startRun(sourceId, runId, window.reservedAt);
        await sourceLogRepository.finalizeWindow(sourceId, runId, window.scheduledAt);
        continue;
      }
      const execution = await sourceLogRepository.getExecution(sourceId, runId, false);
      if (execution && execution.status !== "running") {
        await sourceLogRepository.finalizeWindow(sourceId, runId, window.scheduledAt);
        continue;
      }
      if (execution?.manifest) {
        await dispatchProcessing(payload, options.processing, (index) =>
          options.processingState(processingJobId(runId, index)),
        );
        continue;
      }
      if (!execution) await sourceLogRepository.startRun(sourceId, runId, window.reservedAt);
      const queueState = await options.collectionState(runId);
      if (queueState === "failed" || queueState === "completed") {
        await sourceLogRepository.finalizeWindow(sourceId, runId, window.scheduledAt, {
          status: "interrupted",
          code: "collection_dispatch_incomplete",
          requiresMissingManifest: true,
        });
        continue;
      }
      if (queueState === "unknown") await options.collection.enqueue(payload);
    } catch {
      logger.warn({ sourceId }, "Collection scheduling deferred for recovery");
    }
  }
}

export function startCollectionScheduler(options: SchedulerOptions) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: Promise<void>;

  function tick() {
    active = scheduleDueCollections(options, () => stopped)
      .catch(() => logger.warn("Collection scheduler tick failed"))
      .finally(() => {
        if (!stopped) timer = setTimeout(tick, options.intervalMs);
      });
  }
  tick();
  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await active;
    },
  };
}
