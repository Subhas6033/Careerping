import { sourceLogRepository } from "@careerping/database";
import { logger } from "@careerping/logger";
import { collectionWindowId, processingJobId, processingPayloadSchema } from "@careerping/queues";
import { UnrecoverableError, type Job } from "bullmq";

export async function processingProcessor(job: Job<unknown>) {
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
  try {
    outcome = await sourceLogRepository.persistObservation(payload, scheduledAt);
    if (outcome !== "invalid" && outcome !== "inactive") {
      await sourceLogRepository.finalizeWindow(sourceId, collectionRunId, scheduledAt);
    }
  } catch {
    logger.warn({ sourceId, collectionRunId, correlationId, index }, "Processing attempt failed");
    throw new Error("processing_operation_failed");
  }
  if (outcome === "invalid") throw new UnrecoverableError("processing_manifest_mismatch");
  logger.info(
    { sourceId, collectionRunId, correlationId, index, outcome },
    "Processing observation handled",
  );
}
