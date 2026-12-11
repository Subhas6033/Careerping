import { CollectionError, type CollectionResult } from "@careerping/collectors";
import { sourceLogRepository } from "@careerping/database";
import {
  processingPayloadSchema,
  type CollectionPayload,
  type ProcessingProducer,
} from "@careerping/queues";
import {
  MAX_SNAPSHOT_BYTES,
  MAX_SNAPSHOT_CHUNK_JOBS,
  MAX_SNAPSHOT_JOBS,
  type SourceDto,
} from "@careerping/shared";

export const DISPATCH_BATCH_SIZE = 32;

export function prepareManifest(
  payload: CollectionPayload,
  source: SourceDto,
  snapshot: CollectionResult,
) {
  if (
    (snapshot.completeness !== "complete" && snapshot.completeness !== "partial") ||
    !(snapshot.observedAt instanceof Date) ||
    !Number.isFinite(snapshot.observedAt.getTime()) ||
    snapshot.observedAt > new Date() ||
    !Array.isArray(snapshot.jobs) ||
    snapshot.jobs.length > MAX_SNAPSHOT_JOBS
  ) {
    throw new CollectionError("invalid_snapshot", false);
  }
  const observedAt = snapshot.observedAt.toISOString();
  const keys = new Set<string>();
  let bytes = 0;
  const jobs = snapshot.jobs.map((job, index) => {
    const parsed = processingPayloadSchema.safeParse({
      sourceId: payload.sourceId,
      collectionRunId: payload.collectionRunId,
      correlationId: payload.correlationId,
      payloadVersion: payload.payloadVersion,
      scheduledAt: payload.scheduledAt,
      observedAt,
      index,
      job: { ...job, observedAt },
    });
    if (
      !parsed.success ||
      parsed.data.job.companyId !== source.companyId ||
      keys.has(parsed.data.job.externalId)
    ) {
      throw new CollectionError("invalid_snapshot", false);
    }
    keys.add(parsed.data.job.externalId);
    const serialized = JSON.stringify(parsed.data.job);
    bytes += Buffer.byteLength(serialized);
    if (bytes > MAX_SNAPSHOT_BYTES) throw new CollectionError("invalid_snapshot", false);
    return serialized;
  });
  return {
    observedAt: snapshot.observedAt,
    completeness: snapshot.completeness,
    jobs,
    receipts: jobs.map(() => "pending"),
  };
}

export async function dispatchProcessing(
  payload: CollectionPayload,
  producer: ProcessingProducer,
  previousState?: (index: number) => Promise<string>,
) {
  const batch = await sourceLogRepository.getPendingObservations(
    payload.sourceId,
    payload.collectionRunId,
    previousState ? MAX_SNAPSHOT_CHUNK_JOBS : DISPATCH_BATCH_SIZE,
  );
  if (!batch) return;
  const observedAt = batch.observedAt.toISOString();
  for (const { index, job } of batch.entries) {
    if (previousState) {
      const state = await previousState(index);
      if (state === "failed" || state === "completed") {
        const finalized = await sourceLogRepository.finalizeWindow(
          payload.sourceId,
          payload.collectionRunId,
          new Date(payload.scheduledAt),
          { status: "failed", code: "processing_incomplete", pendingIndex: index },
        );
        if (finalized) return;
      }
      if (state !== "unknown") continue;
    }
    await producer.enqueue(
      processingPayloadSchema.parse({
        sourceId: payload.sourceId,
        collectionRunId: payload.collectionRunId,
        correlationId: payload.correlationId,
        payloadVersion: payload.payloadVersion,
        scheduledAt: payload.scheduledAt,
        observedAt,
        index,
        job: JSON.parse(job),
      }),
    );
  }
  if (!batch.entries.length) {
    await sourceLogRepository.finalizeWindow(
      payload.sourceId,
      payload.collectionRunId,
      new Date(payload.scheduledAt),
    );
  }
}
