import type { DiscoveredJobInput, JobSourceProvider, SourceDto } from "@careerping/shared";

export interface CollectorContext {
  source: Readonly<SourceDto>;
  collectionRunId: string;
  correlationId: string;
  signal: AbortSignal;
}

export interface CollectionResult {
  completeness: "complete" | "partial";
  observedAt: Date;
  jobs: readonly DiscoveredJobInput[];
}

export interface Collector {
  readonly provider: JobSourceProvider;
  validateConfiguration(source: Readonly<SourceDto>): void;
  collect(context: CollectorContext): Promise<CollectionResult>;
}

/** Byte-oriented transport contract for adapters that consume non-JSON formats. */
export interface AuthorizedProviderTransport {
  read(resource: string, signal: AbortSignal): Promise<Uint8Array>;
}

export type CollectionErrorCode =
  | "unsupported_provider"
  | "invalid_configuration"
  | "invalid_snapshot"
  | "provider_unavailable"
  | "collection_interrupted"
  | "collection_attempts_exhausted"
  | "provider_busy"
  | "provider_address_rejected"
  | "provider_redirect_rejected"
  | "provider_board_not_found"
  | "provider_rate_limited"
  | "provider_response_invalid"
  | "provider_response_too_large"
  | "provider_timeout"
  | "snapshot_capacity_exceeded";

export class CollectionError extends Error {
  constructor(
    readonly code: CollectionErrorCode,
    readonly retryable: boolean,
    readonly retryAt?: number,
  ) {
    super(code);
    this.name = "CollectionError";
  }
}
