export const JobStatus = {
  ACTIVE: "active",
  EXPIRED: "expired",
  CLOSED: "closed",
} as const;

export const JOB_STATUSES = [JobStatus.ACTIVE, JobStatus.EXPIRED, JobStatus.CLOSED] as const;
export type JobStatus = (typeof JobStatus)[keyof typeof JobStatus];
