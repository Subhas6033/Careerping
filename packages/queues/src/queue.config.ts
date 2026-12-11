import type { DefaultJobOptions, QueueOptions } from "bullmq";

export interface QueuePolicy {
  attempts: number;
  backoffMs: number;
  retentionCount: number;
  retentionSeconds: number;
}

export function queueOptions(
  connection: QueueOptions["connection"],
  prefix: string,
  policy: QueuePolicy,
): QueueOptions {
  const retention = { age: policy.retentionSeconds, count: policy.retentionCount };
  const defaultJobOptions: DefaultJobOptions = {
    attempts: policy.attempts,
    backoff: { type: "exponential", delay: policy.backoffMs },
    removeOnComplete: retention,
    removeOnFail: retention,
  };
  return { connection, prefix, defaultJobOptions };
}
