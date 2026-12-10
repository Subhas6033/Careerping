# Job collection

**Status:** Planned; Greenhouse is the first implementation milestone.

![Collection workflow](../assets/collection.svg)

## Contract

Each adapter accepts an authorized source configuration and returns normalized candidates or validated provider records plus completeness metadata. Keep provider IDs as strings and use explicit nullable values for missing fields. Validate response schemas before persistence.

## Scheduling

A scheduler selects active sources whose next poll is due. Use stable source IDs and deterministic task keys that include a scan/run identifier. Respect provider rate limits, configurable intervals and bounded timeouts. Do not assume every provider offers webhooks.

## Processing

1. Acquire a source lease and create a run record.
2. Fetch all required pages within a defined limit; distinguish partial results from full snapshots.
3. Validate and normalize fields; sanitize or safely render external HTML.
4. Atomically upsert by `(sourceId, externalJobId)`; preserve firstSeenAt and update lastSeenAt.
5. Emit durable new-job events only for qualifying changes; reconcile missing jobs only after complete successful scans and a configured grace policy.
6. Record run counts, duration and safe failure details; release lease in finally.

Cross-source canonical URL/content matching is a separate heuristic; do not merge distinct roles solely because titles match. A source outage must never close all its jobs. Use a controlled test fixture for retries, duplicate input, pagination, incomplete responses and concurrent upserts.

## Provider order

Greenhouse, Lever, Ashby, then SmartRecruiters/Workable where permitted; licensed aggregators and RSS/Atom later. Use authorized APIs and honor provider terms. No access-control bypass.
