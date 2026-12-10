# System design

**Status:** Proposed operational design, not a deployed production system.

## Boundaries

HTTP: routes → middleware → validation → controller → service → repository. Keep controllers thin. Use `/api/v1` and consistent response/error contracts. Workers handle long-running I/O and retryable work independently of request lifetimes.

## Reliability

- Treat queue processing as at-least-once. Every processor must be safe to retry.
- Persist durable state before acknowledging work. Use an outbox transaction where supported, or a documented reconciliation strategy; do not assume MongoDB and Redis writes are atomic together.
- Bound concurrency globally and per provider. Use retry backoff with jitter and respect Retry-After.
- Use leases with ownership tokens and expiry for overlapping scans; release only if ownership matches. Unique indexes remain the correctness boundary.
- On shutdown, stop accepting work, close workers, then close queue/Redis/database resources with a bounded timeout.

## Observability

Use Pino structured logs with correlation IDs, source ID, run ID and queue job ID. Never log full credentials or raw user tokens. Track collection duration, success/failure rates, jobs discovered, queue lag, notification failures and Atlas/Redis availability. Avoid high-cardinality labels such as individual user IDs.

## Acceptance gates

First prove one Greenhouse board can be fetched, persisted and queried repeatedly without duplicates. Add matching and notification stages only after the ingestion contract is stable. Load-test with fixtures, not uncontrolled traffic to third-party APIs.
