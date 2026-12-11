# Job collection

Phase 2 implements scheduling, queue transport, worker orchestration and normalized job persistence. The production collector registry is empty. The first authorized Greenhouse adapter is a separate milestone.

```mermaid
flowchart LR
    S[Bounded scheduler] -->|Reserve or reconcile window| DB[(MongoDB sources and run logs)]
    S -->|Deterministic run ID| CQ[Redis job-collection]
    CQ --> CW[Collection worker and provider registry]
    CW -->|Commit bounded manifest| DB
    CW --> PQ[Redis job-processing]
    S -->|Replay pending manifest entries| PQ
    PQ --> PW[Processing worker]
    PW -->|Job upsert and receipt in one transaction| DB
    PW -->|Finalize completed snapshot| DB
    S -->|Finalize interrupted or exhausted runs| DB
    CQ -. queue events .-> E[Operational logs]
    PQ -. queue events .-> E
```

## Queue contracts

Both queues use strict, versioned Zod contracts at enqueue and processing. Redis stores normalized observations only. Source configuration and provider credentials are outside the queue payloads.

| Queue | Payload version 1 |
| --- | --- |
| `job-collection` | `sourceId`, `collectionRunId`, `trigger`, `scheduledAt`, `correlationId`, `payloadVersion` |
| `job-processing` | `sourceId`, `collectionRunId`, `scheduledAt`, `observedAt`, `index`, `job`, `correlationId`, `payloadVersion` |

Dates are ISO 8601 strings and source IDs are lowercase MongoDB ObjectId strings. Collection run IDs are SHA-256 hashes of the source ID and canonical scheduled timestamp. Processing IDs derive from the run ID and manifest index. The contract reserves a manual trigger value for future use. The scheduler is the implemented admission path.

Reserved queue names are `job-matching`, `job-notification`, `source-health`, `job-expiration`, `job-cleanup` and `outbox`. Current workers create resources only for the two implemented queues they need. The Redis key prefix is `careerping`.

## Redis connections and retries

Producer queues share a fail-fast ioredis client with an offline queue disabled, up to three reconnect retries per command, and a five-second command timeout. Workers share a separate command connection with `maxRetriesPerRequest: null`. BullMQ creates the blocking connection each worker needs. Scheduler processes listen to each implemented queue's event stream on a dedicated blocking connection. Queue events are observability signals. Recovery state lives in MongoDB. Redis errors are logged without URL, connection options or raw exception details.

BullMQ applies a configurable attempt count and exponential backoff. Completed and failed records are bounded by age and count, with BullMQ's lazy trimming. Workers validate identity and classify malformed payloads and unsupported provider configurations as permanent. Transient provider and infrastructure errors retry. BullMQ stalled-job recovery is enabled, and the collection execution lease fences manifest publication. The collector deadline is 60 seconds, the lease is two minutes and the run deadline is 30 minutes from the first worker start. Adapters must honor the abort signal and await cancellation of any transport requests.

## Scheduling and crash recovery

- A bounded, ordered MongoDB query selects enabled due sources and windows awaiting recovery. MongoDB conditionally reserves each source's due timestamp and stores a single active window with majority acknowledgment. Concurrent schedulers may observe the same candidate but only one wins the conditional reservation for that review.
- The active window stores its own review time, independent of the source's `nextCollectionAt`. Each successful reservation advances review by 30 seconds. Once the run reaches a terminal state, the current source polling interval is measured from finalization. Missed intervals are coalesced into one run.
- The reservation survives a crash before Redis enqueue. The scheduler retries the same deterministic ID when its queue job is missing. Retention can remove IDs, so durable source and run checks fence delayed replays. Historical terminal runs are released without applying health a second time if an operator rewinds a source to a previously used timestamp.
- A collection worker stores a validated manifest before enqueueing processing work. It dispatches the first 32 pending entries. Each scheduler review can dispatch up to 32 more pending entries and repair an interrupted dispatch. Reconciliation can recover queue entries lost before a processing receipt committed.
- A reserved window has no execution deadline until a worker starts it, so a prolonged enqueue outage preserves the original window. Once started, the deadline continues to apply when Redis is unavailable. Expired or disabled windows are reconciled into terminal state. A running adapter's cooperative cancellation and execution lease prevent stale attempts from publishing. A process unable to communicate with MongoDB recovers through the next review after service returns.
- MongoDB must support transactions through a replica set or sharded deployment. MongoDB and Redis are separate systems, and BullMQ delivery is at least once. A transactional event outbox remains future work.

## Processing, snapshot and health semantics

Each manifest accepts at most 500 distinct external IDs and 4 MiB of normalized job JSON. A processing payload contains one observation and has a 192 KiB serialized limit. The processing worker verifies the source, run, manifest slot, normalized observation and timestamp before calling `JobRepository`. The job upsert, counter increment and receipt commit in one MongoDB transaction. Replays cannot increment counters again. The existing repository preserves discovery timestamps, deduplicates by source and external ID, and preserves monotonic `lastSeenAt`. Outcomes are inserted, updated, unchanged and stale.

| Snapshot outcome | Finalization |
| --- | --- |
| Complete | Every manifest entry has a committed receipt, the provider declared completeness, and the observation is current. An explicitly complete empty manifest qualifies. |
| Partial | The provider reported incomplete coverage and all returned observations have receipts. This records degraded source health. |
| Failed | A permanent collection error or a terminal processing failure leaves the snapshot incomplete. |
| Interrupted | The source was disabled, the window timed out, or collection delivery stopped before producing a result. A disabled source does not accumulate failures. |
| Stale | A completed manifest had stale observations, a snapshot timestamp before the run began, or a health observation from a newer run. |

Finalization transactionally seals the run, updates source health only for a newer qualifying observation, releases the window, and removes stored manifest bodies. Jobs committed during a partial or interrupted run remain available as individual observations.

**Automatic job expiration is deferred.** Phase 2 does not retain a complete external-ID membership set for later reconciliation or atomically fence that reconciliation against a newer window. The existing repository expiration API remains available to explicitly coordinated callers. The scheduler and workers never invoke it.

## Lifecycle and verification

Scheduler, collection and processing roles have separate enablement flags and can run in one process or independently. Active roles wait for MongoDB, indexes and Redis before consuming. Shutdown stops scheduling, drains active workers, closes queue and event resources, then disconnects Redis and MongoDB. On timeout, the process exits so a replacement can recover stalled jobs. Applications should allow at least the configured drain time before sending a hard kill.

Run the scheduler whenever live workers are enabled, and use the same retry policy for all roles. It is needed for dispatch beyond the initial batch, repair and terminal failure reconciliation. Set accurate clocks on worker and scheduler hosts for lease deadlines and observation ordering. Full snapshots above the bounded manifest limit need staged manifests before expanding provider coverage.

Integration tests use `TEST_REDIS_URL` with unique BullMQ key prefixes and `TEST_MONGODB_URI` with unique database names derived from a dedicated test URI. Cleanup targets only those resources. Tests skip a service's integration cases when its explicit test URI is absent. Turbo forwards the two variables and disables test task caching.

Future adapters should resolve resources through an authorized transport that applies provider-specific endpoint allowlists, DNS and IP validation, restricted redirects, request deadlines, response limits, and credential isolation. Phase 2 includes no outbound collection transport or adapters.
