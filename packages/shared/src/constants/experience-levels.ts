export const EXPERIENCE_LEVELS = [
  "internship",
  "entry",
  "associate",
  "mid",
  "senior",
  "lead",
  "executive",
  "unspecified",
] as const;

export type ExperienceLevel = (typeof EXPERIENCE_LEVELS)[number];
