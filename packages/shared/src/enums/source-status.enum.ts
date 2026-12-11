export const SourceStatus = {
  UNKNOWN: "unknown",
  HEALTHY: "healthy",
  DEGRADED: "degraded",
  FAILED: "failed",
} as const;

export const SOURCE_STATUSES = [
  SourceStatus.UNKNOWN,
  SourceStatus.HEALTHY,
  SourceStatus.DEGRADED,
  SourceStatus.FAILED,
] as const;
export type SourceStatus = (typeof SourceStatus)[keyof typeof SourceStatus];
