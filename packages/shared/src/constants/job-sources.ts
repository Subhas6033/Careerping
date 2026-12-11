export const JOB_SOURCE_PROVIDERS = [
  "greenhouse",
  "lever",
  "ashby",
  "smartrecruiters",
  "authorized_api",
  "rss",
  "authorized_career_page",
] as const;

export type JobSourceProvider = (typeof JOB_SOURCE_PROVIDERS)[number];
