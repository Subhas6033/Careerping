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

// A future transport must enforce provider allowlists, DNS/IP pinning,
// redirect policy and deadlines before supplying this capability to adapters.
export interface AuthorizedProviderTransport {
  read(resource: string, signal: AbortSignal): Promise<Uint8Array>;
}

export type CollectionErrorCode =
  | "unsupported_provider"
  | "invalid_configuration"
  | "invalid_snapshot"
  | "provider_unavailable"
  | "collection_interrupted"
  | "collection_attempts_exhausted";

export class CollectionError extends Error {
  constructor(
    readonly code: CollectionErrorCode,
    readonly retryable: boolean,
  ) {
    super(code);
    this.name = "CollectionError";
  }
}
