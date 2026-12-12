export const QUEUE_NAMES = {
  DISCOVERY: "source-discovery",
  COLLECTION: "job-collection",
  PROCESSING: "job-processing",
  MATCHING: "job-matching",
  NOTIFICATION: "job-notification",
  CLEANUP: "job-cleanup",
  SOURCE_HEALTH: "source-health",
  JOB_EXPIRATION: "job-expiration",
  OUTBOX: "outbox",
} as const;
