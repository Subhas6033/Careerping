import {
  greenhouseBoardTokenSchema,
  MAX_SNAPSHOT_BYTES,
  MAX_SNAPSHOT_JOBS,
  processingPayloadSchema,
  type SourceDto,
} from "@careerping/shared";
import { CollectionError, type Collector } from "../../interfaces/collector.interface.js";
import { normalizeGreenhousePost } from "../../normalizers/greenhouse.normalizer.js";
import {
  greenhouseBoardSchema,
  greenhousePostSchema,
  parseGreenhouseJson,
} from "../../schemas/greenhouse.schema.js";
import { createSecureJsonTransport, type SecureJsonTransport } from "../../utils/http-client.js";
import { providerLimiter } from "../../utils/rate-limiter.js";

const HOST = "boards-api.greenhouse.io";

export interface GreenhouseOptions {
  timeoutMs: number;
  maxResponseBytes: number;
  concurrency: number;
  requestsPerMinute: number;
  maxJobs: number;
}

export function greenhouseEndpoint(source: Readonly<SourceDto>): URL {
  const result = greenhouseBoardTokenSchema.safeParse(source.externalKey);
  const config = source.providerConfig;
  if (
    !result.success ||
    source.provider !== "greenhouse" ||
    source.endpointUrl !== undefined ||
    (config?.boardIdentifier !== undefined && config.boardIdentifier !== result.data) ||
    config?.resourcePath !== undefined ||
    config?.tenantIdentifier !== undefined ||
    config?.apiVersion !== undefined
  ) {
    throw new CollectionError("invalid_configuration", false);
  }
  return new URL(`https://${HOST}/v1/boards/${result.data}/jobs?content=true`);
}

export function createGreenhouseCollector(
  options: GreenhouseOptions,
  transport: SecureJsonTransport = createSecureJsonTransport({
    allowedHosts: [HOST],
    maxResponseBytes: options.maxResponseBytes,
    parseJson: parseGreenhouseJson,
  }),
): Collector {
  const limiter = providerLimiter(options.concurrency, options.requestsPerMinute);
  const maxJobs = Math.min(options.maxJobs, MAX_SNAPSHOT_JOBS);

  return {
    provider: "greenhouse",
    validateConfiguration(source) {
      greenhouseEndpoint(source);
    },
    async collect(context) {
      const url = greenhouseEndpoint(context.source);
      const timeout = AbortSignal.timeout(options.timeoutMs);
      const signal = AbortSignal.any([context.signal, timeout]);
      let data: unknown;
      try {
        data = await limiter.run(signal, async () => {
          try {
            return await transport.read(url, signal);
          } catch (error) {
            if (error instanceof CollectionError && error.retryAt)
              limiter.deferUntil(error.retryAt);
            throw error;
          }
        });
        signal.throwIfAborted();
      } catch (error) {
        if (context.signal.aborted) throw new CollectionError("collection_interrupted", true);
        if (timeout.aborted) throw new CollectionError("provider_timeout", true);
        throw error;
      }

      const board = greenhouseBoardSchema.safeParse(data);
      if (!board.success) throw new CollectionError("provider_response_invalid", false);
      const { jobs, meta } = board.data;
      if (jobs.length > maxJobs || meta.total > maxJobs) {
        throw new CollectionError("snapshot_capacity_exceeded", false);
      }
      if (meta.total < jobs.length) throw new CollectionError("provider_response_invalid", false);

      const observedAt = new Date();
      const seen = new Set<number>();
      let bytes = 0;
      const normalized = [];
      for (const raw of jobs) {
        const post = greenhousePostSchema.safeParse(raw);
        if (!post.success || seen.has(post.data.id))
          throw new CollectionError("provider_response_invalid", false);
        seen.add(post.data.id);
        // Greenhouse documents null internal_job_id for prospect posts.
        if (post.data.internal_job_id === null) continue;
        const job = normalizeGreenhousePost(post.data, context.source, observedAt);
        const payload = processingPayloadSchema.safeParse({
          sourceId: context.source.id,
          collectionRunId: context.collectionRunId,
          correlationId: context.correlationId,
          payloadVersion: 1,
          observedAt: observedAt.toISOString(),
          scheduledAt: observedAt.toISOString(),
          index: normalized.length,
          job,
        });
        bytes += Buffer.byteLength(JSON.stringify(job));
        if (!payload.success || bytes > MAX_SNAPSHOT_BYTES) {
          throw new CollectionError("snapshot_capacity_exceeded", false);
        }
        normalized.push(job);
      }
      return {
        observedAt,
        jobs: normalized,
        completeness: jobs.length === meta.total ? "complete" : "partial",
      };
    },
  };
}
