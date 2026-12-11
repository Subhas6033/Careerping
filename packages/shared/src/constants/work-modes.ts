export const WORK_MODES = ["remote", "hybrid", "onsite", "unspecified"] as const;
export type WorkMode = (typeof WORK_MODES)[number];
