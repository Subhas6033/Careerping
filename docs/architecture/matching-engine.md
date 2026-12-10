# Matching engine

**Status:** Proposed.

![Matching workflow](../assets/matching.svg)

Separate eligibility (mandatory rules) from preference scoring. Normalize role names, skills, location, work mode and experience ranges. Unknown source data must not be presented as confirmed eligibility. Make the treatment of missing mandatory information explicit.

An initial illustrative weight scheme is role 35, skills 30, location/work mode 20 and experience 15. These weights are proposals, not implemented defaults. Store scoring version, score (0–100), eligibility, reasons and evaluatedAt. Define behavior for empty preferences and unknown attributes before implementation.

Process candidate users in bounded batches; avoid scanning every user on every job at scale. Persist a unique match per user/job and update it when preferences or scoring rules change. Only qualifying events should reach the notification stage. Test threshold boundaries, exclusions, unknown data and deterministic results.
