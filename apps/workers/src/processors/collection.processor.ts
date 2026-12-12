import { CollectionError, type CollectorRegistry } from "@careerping/collectors";
import { sourceLogRepository, sourceRepository } from "@careerping/database";
import { logger } from "@careerping/logger";
import {
  collectionPayloadSchema,
  collectionWindowId,
  type ProcessingProducer,
} from "@careerping/queues";
import { DelayedError, UnrecoverableError, type Job } from "bullmq";
import { dispatchProcessing, prepareManifest } from "../services/collection/collection.service.js";

const COLLECTOR_TIMEOUT_MS = 60_000;
const EXECUTION_LEASE_MS = 120_000;
const RUN_DEADLINE_MS = 30 * 60_000;

export function collectionProcessor(
  registry: CollectorRegistry,
  processing: ProcessingProducer,
  maxAttempts: number,
) {
  return async (job: Job<unknown>, jobToken?: string, workerSignal?: AbortSignal) => {
    const result = collectionPayloadSchema.safeParse(job.data);
    if (!result.success) throw new UnrecoverableError("invalid_collection_payload");
    const payload = result.data;
    const { sourceId, collectionRunId, correlationId } = payload;
    const scheduledAt = new Date(payload.scheduledAt);
    if (
      collectionWindowId(sourceId, scheduledAt) !== collectionRunId ||
      job.id !== collectionRunId
    ) {
      throw new UnrecoverableError("invalid_collection_identity");
    }

    let token: string | null = null;
    let runDeadline: Date | undefined;
    try {
      const state = await sourceRepository.getCollectionWindow(sourceId);
      const window = state?.collectionWindow;
      if (!window || window.scheduledAt.getTime() !== scheduledAt.getTime()) return;
      const run = await sourceLogRepository.startRun(sourceId, collectionRunId, window.reservedAt);
      if (run.status !== "running") return;
      if (!state.isEnabled) {
        await sourceLogRepository.finalizeWindow(sourceId, collectionRunId, scheduledAt);
        return;
      }

      const now = new Date();
      const active = window.deadline
        ? state
        : await sourceRepository.beginCollectionWindow(
            sourceId,
            scheduledAt,
            new Date(now.getTime() + RUN_DEADLINE_MS),
          );
      const deadline = active?.collectionWindow?.deadline;
      if (
        !active?.isEnabled ||
        active.collectionWindow?.scheduledAt.getTime() !== scheduledAt.getTime() ||
        !deadline ||
        deadline <= now
      ) {
        await sourceLogRepository.finalizeWindow(sourceId, collectionRunId, scheduledAt);
        return;
      }

      runDeadline = deadline;
      token = await sourceLogRepository.claimExecution(
        sourceId,
        collectionRunId,
        now,
        new Date(Math.min(now.getTime() + EXECUTION_LEASE_MS, deadline.getTime())),
        maxAttempts,
      );
      if (token) {
        const source = await sourceRepository.findById(sourceId);
        if (!source?.isEnabled) {
          await sourceLogRepository.releaseExecution(sourceId, collectionRunId, token);
          token = null;
          await sourceLogRepository.finalizeWindow(sourceId, collectionRunId, scheduledAt);
          return;
        }
        const collector = registry.resolve(source.provider);
        try {
          collector.validateConfiguration(source);
        } catch {
          throw new CollectionError("invalid_configuration", false);
        }
        const authorizedUntil = Math.min(
          deadline.getTime(),
          active.discoveryExpiresAt?.getTime() ?? Infinity,
        );
        const timeout = AbortSignal.timeout(
          Math.max(1, Math.min(COLLECTOR_TIMEOUT_MS, authorizedUntil - Date.now())),
        );
        const signal = workerSignal ? AbortSignal.any([workerSignal, timeout]) : timeout;
        const manifest = await collector
          .collect({
            source,
            collectionRunId,
            correlationId,
            signal,
          })
          .then((snapshot) => {
            if (signal.aborted) throw new CollectionError("collection_interrupted", true);
            return prepareManifest(payload, source, snapshot);
          });
        if (
          active.discoveryGrant &&
          !(await sourceRepository.getCollectionWindow(sourceId))?.isEnabled
        )
          throw new CollectionError("collection_interrupted", true);
        if (
          !(await sourceLogRepository.publishManifest(
            sourceId,
            collectionRunId,
            token,
            manifest,
            signal,
          ))
        ) {
          throw new CollectionError("collection_interrupted", true);
        }
        token = null;
        logger.info(
          {
            sourceId,
            collectionRunId,
            correlationId,
            fetchedCount: manifest.jobs.length,
            completeness: manifest.completeness,
          },
          "Collection manifest stored",
        );
      } else {
        const execution = await sourceLogRepository.getExecution(sourceId, collectionRunId, false);
        if (execution?.status !== "running") return;
        if (!execution.manifest) {
          const leaseUntil = execution.executionLeaseUntil?.getTime() ?? 0;
          if (jobToken && leaseUntil > Date.now()) {
            await job.moveToDelayed(leaseUntil, jobToken);
            throw new DelayedError();
          }
          if ((execution.executionAttempts ?? 0) >= maxAttempts) {
            throw new CollectionError("collection_attempts_exhausted", false);
          }
          throw new CollectionError("collection_interrupted", true);
        }
      }
      await dispatchProcessing(payload, processing);
    } catch (error) {
      if (error instanceof DelayedError) throw error;
      if (token)
        await sourceLogRepository
          .releaseExecution(sourceId, collectionRunId, token)
          .catch(() =>
            logger.warn({ sourceId, collectionRunId }, "Collection lease release deferred"),
          );
      const code = error instanceof CollectionError ? error.code : "collection_operation_failed";
      logger.warn({ sourceId, collectionRunId, correlationId, code }, "Collection attempt failed");
      const retryAt = error instanceof CollectionError ? error.retryAt : undefined;
      const attemptLimit = job.opts?.attempts ?? maxAttempts;
      const exhausted =
        token &&
        (retryAt ? job.attemptsStarted >= attemptLimit : job.attemptsMade + 1 >= attemptLimit);
      const retryOutsideWindow =
        retryAt !== undefined && runDeadline !== undefined && retryAt >= runDeadline.getTime();
      const permanent =
        (error instanceof CollectionError && !error.retryable) || retryOutsideWindow;
      if (retryAt && retryAt > Date.now() && token && jobToken && !exhausted && !permanent) {
        await job.moveToDelayed(retryAt, jobToken);
        throw new DelayedError();
      }
      if (permanent || exhausted) {
        try {
          await sourceLogRepository.finalizeWindow(sourceId, collectionRunId, scheduledAt, {
            status: "failed",
            code,
            requiresMissingManifest: true,
            ...(retryAt ? { retryNotBefore: new Date(retryAt) } : {}),
          });
        } catch {
          throw new Error("collection_finalization_failed");
        }
        if (permanent) throw new UnrecoverableError(code);
      }
      if (error instanceof CollectionError) throw error;
      // eslint-disable-next-line preserve-caught-error -- Driver errors may contain connection secrets.
      throw new Error(code);
    }
  };
}
