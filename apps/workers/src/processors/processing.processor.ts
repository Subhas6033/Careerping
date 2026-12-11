import { sourceLogRepository, type ObservationTimings } from "@careerping/database";
import { logger } from "@careerping/logger";
import { collectionWindowId, processingJobId, processingPayloadSchema } from "@careerping/queues";
import { UnrecoverableError, type Job } from "bullmq";

export interface ProcessingTimings extends ObservationTimings {
  transactionMs: number;
  finalizationMs?: number;
}

export async function processingProcessor(
  job: Job<unknown>,
  observe?: (sample: ProcessingTimings, runId: string) => void,
) {
  const result = processingPayloadSchema.safeParse(job.data);
  if (!result.success) throw new UnrecoverableError("invalid_processing_payload");
  const payload = result.data;
  const { sourceId, collectionRunId, correlationId, index } = payload;
  const scheduledAt = new Date(payload.scheduledAt);
  if (
    collectionWindowId(sourceId, scheduledAt) !== collectionRunId ||
    job.id !== processingJobId(collectionRunId, index)
  ) {
    throw new UnrecoverableError("invalid_processing_identity");
  }
  let outcome: string;
  const timings = observe
    ? {
        transactionAttempts: 0,
        manifestLookupMs: 0,
        jobUpsertMs: 0,
        receiptAndCounterMs: 0,
        transactionMs: 0,
      }
    : undefined;
  let finalizationMs: number | undefined;
  let phase = "persist";
  const transactionStart = performance.now();
  try {
    const result = await sourceLogRepository.persistObservationWithStatus(
      payload,
      scheduledAt,
      timings,
    );
    if (timings) timings.transactionMs = performance.now() - transactionStart;
    outcome = result.outcome;
    if (result.ready) {
      phase = "finalize";
      const start = performance.now();
      try {
        await sourceLogRepository.finalizeWindow(sourceId, collectionRunId, scheduledAt);
      } finally {
        if (timings) finalizationMs = performance.now() - start;
      }
    }
  } catch {
    logger.warn(
      { sourceId, collectionRunId, correlationId, index, phase },
      "Processing attempt failed",
    );
    throw new Error("processing_operation_failed");
  } finally {
    if (timings) {
      if (phase === "persist" && !timings.transactionMs)
        timings.transactionMs = performance.now() - transactionStart;
      observe?.({ ...timings, finalizationMs }, collectionRunId);
    }
  }
  if (outcome === "invalid") throw new UnrecoverableError("processing_manifest_mismatch");
  logger.debug(
    { sourceId, collectionRunId, correlationId, index, outcome },
    "Processing observation handled",
  );
}
