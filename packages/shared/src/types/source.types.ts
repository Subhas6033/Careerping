import type { JobSourceProvider } from "../constants/job-sources.js";
import type { SourceStatus } from "../enums/source-status.enum.js";

export interface SafeProviderConfig {
  boardIdentifier?: string;
  tenantIdentifier?: string;
  apiVersion?: string;
  resourcePath?: string;
}

export interface SourceInput {
  companyId: string;
  provider: JobSourceProvider;
  externalKey: string;
  endpointUrl?: string;
  isEnabled?: boolean;
  pollingIntervalSeconds?: number;
  nextCollectionAt?: string;
  providerConfig?: SafeProviderConfig;
}

export interface SourceDto extends SourceInput {
  id: string;
  isEnabled: boolean;
  status: SourceStatus;
  pollingIntervalSeconds: number;
  consecutiveFailures: number;
  nextCollectionAt?: string;
  lastCheckedAt?: string;
  lastSuccessfulAt?: string;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}
