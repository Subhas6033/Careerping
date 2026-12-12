# Job collection

The Greenhouse adapter uses the existing scheduler, collection and processing workers, durable manifests, and transactional receipts. Greenhouse is the sole registered production provider. Sources and worker roles require explicit enablement.

```mermaid
flowchart LR
    S[Bounded scheduler] -->|Reserve or reconcile window| DB[(MongoDB sources and run logs)]
    S -->|Deterministic run ID| CQ[Redis job-collection]
    CQ --> CW[Collection worker and Greenhouse registry]
    CW -->|Authorized fixed HTTPS endpoint| GH[Greenhouse Job Board API]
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
- The active window stores its own review time, independent of the source's `nextCollectionAt`. Each successful reservation advances review by the scheduler tick interval, capped at 30 seconds. Once the run reaches a terminal state, the current source polling interval is measured from finalization. Missed intervals are coalesced into one run.
- The reservation survives a crash before Redis enqueue. The scheduler retries the same deterministic ID when its queue job is missing. Retention can remove IDs, so durable source and run checks fence delayed replays. Historical terminal runs are released without applying health a second time if an operator rewinds a source to a previously used timestamp.
- A collection worker seals the manifest before enqueueing up to 32 pending entries. Each scheduler review examines up to 128 pending entries and at most 4 MiB of normalized bodies per run, skipping queue jobs already waiting, active, or delayed. Reconciliation repairs jobs missing from Redis without requesting a sealed snapshot again.
- A reserved window has no execution deadline until a worker starts it, so a prolonged enqueue outage preserves the original window. Once started, the deadline continues to apply when Redis is unavailable. Expired or disabled windows are reconciled into terminal state. A running adapter's cooperative cancellation and execution lease prevent stale attempts from publishing. A process unable to communicate with MongoDB recovers through the next review after service returns.
- MongoDB must support transactions through a replica set or sharded deployment. MongoDB and Redis are separate systems, and BullMQ delivery is at least once. A transactional event outbox remains future work.

## Processing, snapshot and health semantics

Each manifest accepts at most 2,500 distinct external IDs and 24 MiB of UTF-8 normalized job JSON. A processing payload contains one observation and has a 192 KiB serialized limit. The processing worker verifies the source, run, manifest slot, normalized observation and timestamp before calling `JobRepository`. The job upsert, counter increment and receipt commit in one MongoDB transaction. Replays cannot increment counters again. The existing repository preserves discovery timestamps, deduplicates by source and external ID, and preserves monotonic `lastSeenAt`. Outcomes are inserted, updated, unchanged and stale.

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

Run the scheduler whenever live workers are enabled, and use the same retry policy for all roles. It is needed for dispatch beyond the initial batch, repair and terminal failure reconciliation. Set accurate clocks on worker and scheduler hosts for lease deadlines and observation ordering. Boards above the total manifest ceiling fail explicitly.

Integration tests use `TEST_REDIS_URL` with unique BullMQ key prefixes and `TEST_MONGODB_URI` with unique database names derived from a dedicated test URI. Cleanup targets only those resources. Tests skip a service's integration cases when its explicit test URI is absent. Turbo forwards the two variables and disables test task caching.

## Greenhouse API and authorization

Use only a board your organization is authorized to collect from. Confirm that the board owner and applicable terms permit the intended storage, use, and redistribution. The Job Board API exposes published posts through a public GET. Public access alone does not grant a redistribution license. [Official Greenhouse Job Board API](https://docs.greenhouse.io/job-board.html#list-jobs)

The collector requests `GET https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs?content=true`. The source's `externalKey` is the board URL token. CareerPing accepts one 1–100 character ASCII slug with letters, digits, underscores or hyphens, starting with a letter or digit. An optional `boardIdentifier` must match. The official guide identifies the token as a board URL segment and does not specify a comprehensive character grammar. Custom endpoint URLs, custom resource paths, Harvest credentials, application submission, and JSONP are outside this integration. The list endpoint documents the full list and `meta.total`. It specifies no pagination parameters or fixed public rate quota. [Greenhouse authentication and jobs](https://docs.greenhouse.io/job-board.html#authentication)

The transport uses Node HTTPS with an exact hostname allowlist, default HTTPS port, no credentials, no redirects, and TLS verification with the original hostname. It resolves A and AAAA, rejects the request if any answer is outside the public-address policy, and supplies the selected address through the socket's lookup function. This preserves TLS SNI and hostname verification and avoids a second DNS lookup or proxy-selected address. The policy rejects private, local, metadata, reserved, multicast, scoped and IPv4-mapped IPv6 addresses. The request uses one validated IP per attempt, with a new validated resolution on a later attempt. [Node HTTPS](https://nodejs.org/api/https.html) · [IANA IPv4 special-purpose addresses](https://www.iana.org/assignments/iana-ipv4-special-registry/iana-ipv4-special-registry.xhtml) · [IANA IPv6 special-purpose addresses](https://www.iana.org/assignments/iana-ipv6-special-registry/iana-ipv6-special-registry.xhtml)

HTTP 200 must contain complete UTF-8 JSON with `application/json` content type. The transport requests identity encoding and rejects compressed responses, so the byte ceiling applies directly to accepted decoded bodies. The deadline includes rate-limit waiting, DNS, connection, and body transfer. Provider concurrency and start-rate limits apply per worker process. Coordinate replicas to stay within the board owner's approved request budget. HTTP 404, malformed data, policy violations and oversized responses are permanent for the run. HTTP 429, 408, 5xx, temporary network errors, and timeouts can retry through BullMQ. An applicable `Retry-After` on 429 or 503 sets the next eligible retry or next source poll if it outlasts the collection window. A 24-day upper bound keeps very large headers within supported timer ranges.

### Development registration

The development CLI atomically creates or reuses a company and registers a disabled Greenhouse source. It uses the existing unique company slug, compound source identity, and MongoDB transaction support. A company match requires an exact trimmed display name. Legacy sources are checked by board token across companies and reused only when the binding and configuration agree. A conflicting board identifier in legacy provider configuration also blocks registration. Separate board tokens may belong to the same company. For new registrations, the first 96 bits of SHA-256 over `greenhouse:<exact board token>` form the source ID. This ID makes concurrent claims contend on the existing MongoDB unique ID index even when they use different company slugs. Existing IDs are preserved. This cross-company guarantee applies to the registration command. Generic source writes still use the company-scoped identity.

Duplicate-key races restart the transaction with a fresh snapshot, subject to a bounded retry. If a conflicting association wins, the losing registration rolls back, including any company it inserted. After interruption, rerun the same command to retrieve the committed IDs or retry an aborted insert. Existing records are read without writes on reuse.

Authorization to collect and store is required for registration and activation. Discovery and public redistribution have their own permissions. Registration and activation leave the company and job approval flags alone. See the [development commands](../deployment/local-development.md#register-an-authorized-greenhouse-board) and [public visibility policy](../api/jobs.md).

## Greenhouse field mapping

| Greenhouse field | CareerPing destination |
| --- | --- |
| Post `id` | Decimal-string `externalId`; unsafe JSON integers are rejected |
| Configured company and source | `companyId`, `sourceId` |
| `title`, `content` | Title and inert plain-text description; script and active markup are removed |
| `location.name` | Location label |
| `departments` | Lowest numeric department ID wins for the single department field; ID is retained |
| `offices` | Sorted office IDs, names, and optional locations in safe metadata |
| `requisition_id` | Safe requisition metadata |
| `absolute_url` | Job URL and canonical URL; keep identity query parameters such as `gh_jid`. A hosted HTTPS Greenhouse URL ending in the matching post ID also becomes the application URL |
| `updated_at` | Monotonic `providerUpdatedAt`, independent of publication and excluded from the content hash |
| `first_published`, when provided | Publication time; the list endpoint does not guarantee this field |
| Successful response time | `observedAt`, used by persistence for discovery and last-seen timestamps |

The collector ignores raw custom metadata and does not infer salary, currency, work mode, employment type, experience, education, graduation eligibility, skills, or country. The existing repository hashes normalized job content. Render stored descriptions as text.

Greenhouse prospect posts have a null `internal_job_id` and are excluded after validation. A validated list with matching totals can be complete, including an empty list. A smaller valid list than the provider total is partial. Duplicate IDs, invalid records, contradictory counts, and boards beyond the configured raw record ceiling fail the run. The default Greenhouse raw-record limit is 1,500 and can be configured up to the 2,500-observation manifest ceiling. The manifest and processing payload apply separate byte limits. No records are silently truncated to fit. Automatic job expiration remains deferred.


## Chunk staging, sealing, and compatibility

The collection service validates the full normalized snapshot, including source identity, timestamps, and duplicate external IDs across the board. The repository writes immutable chunks with majority acknowledgment under the execution token. A chunk can contain at most 128 observations and 1 MiB of encoded job strings. Its indexed identity is the source, run, generation, and sequence. It also records the starting global index, count, encoded byte total, creation time, and SHA-256 digest.

Sealing compares the expected descriptors to the stored majority-visible descriptors and conditionally publishes the manifest on the run using the still-current lease. No processing job becomes dispatchable before this update. A stale attempt cannot seal an old generation. A crash that interrupts staging can leave isolated chunks until their two-hour TTL, and the retry can stage a new generation. A crash after sealing resumes dispatch from the sealed generation. Terminal runs delete their sealed generation after the finalization transaction commits. A process crash or cleanup error falls back to TTL, which exceeds the 30-minute execution window. Permanent run counters and outcomes remain on SourceLog. [MongoDB TTL indexes](https://www.mongodb.com/docs/manual/core/index-ttl/)

Each processing attempt looks up the global index in the sealed manifest and reads its durable observation from MongoDB. The per-observation receipt, outcome counter, and job update commit together. Receipt updates serialize on the run document, so very high processing concurrency for one board can cause transaction retries. The finalization predicate verifies both the receipt set and the total committed outcomes. This phase leaves automatic job expiration disabled. [Mongoose transactions](https://mongoosejs.com/docs/transactions.html)

Existing inline manifests and queued version-1 payloads remain readable. New runs use chunks without requiring a backfill. Stop older scheduler and worker processes before starting chunk-writing workers because older binaries only understand inline jobs and processing indexes below 500. Before rolling back to those binaries, drain chunked runs with the current workers or let them reach terminal state. Initialize and verify the new chunk indexes before admitting collection traffic.

## Response and worker memory bounds

Greenhouse defaults to 16 MiB per HTTP response with a hard 32 MiB ceiling. Actual received bytes are counted even when the response omits or misstates its content length. JSON is limited to 64 nested containers and 500,000 structural tokens before parsing. The transport preserves the existing identity-encoding, TLS, DNS pinning, and redirect policies. The provider endpoint still uses the documented full-list response.

Responses are buffered because the provider returns one JSON document. For a response limit R, geometric buffer growth can allocate under 3R in raw buffers per attempt before garbage collection. Decoded text and parsed strings can together add up to roughly 4R in two-byte string storage. This is a budgeting estimate for payload data. Parsed objects, the per-description HTML parser, normalized objects, MongoDB and Redis clients, and garbage collector behavior add memory overhead. Each staged run can also hold up to 24 MiB of serialized UTF-8 job data, which can occupy up to roughly 48 MiB as JavaScript strings. BSON writes and scheduler reads are chunked, and Redis messages retain their 192 KiB per-job limit.

Budget network parsing for up to the lower of collection and provider concurrency per process, and staged snapshots for up to collection concurrency. The defaults are both two. Multiply by the number of processes and profile with representative boards before increasing limits or concurrency. There is no measured RSS envelope for large live boards in this phase.

## Development publication policy

The database CLI owns explicit operator decisions. No HTTP write route exists. A reviewer checks the stored company profile, job text and destinations against an agreement that permits this public use. Operator names and rights references are assertions. The application cannot validate the agreement, its expiry or the identity of the person using the shell. Disable collection if collection authorization lapses. Revoke publication promptly if redistribution authorization lapses.

### State and invalidation

- `isPublic` remains the approval flag. Active status is independently required on both records. Registration, enablement and processing never approve content. Reserved synthetic identities cannot receive real approvals.
- A company transition clears outstanding job flags in the same transaction, including flags left under a legacy private company. The company audit records the count. Reapproval requires fresh individual job reviews. No jobs are deleted. Large employers can exceed transaction budgets. The entire transition then fails and requires operational investigation.
- The CLI requires an enabled Greenhouse source of the same company with compatible board configuration. Enablement is the existing operator control for collection and storage. A separate rights reference is mandatory for each approval. Each newly approved job stores `approvedSourceRevision`. Public queries check the source ID, company, enabled state and revision before returning a result or advancing pagination. Disabling via the repository advances the source revision. Even after re-enablement the old binding remains hidden until reviewed again. Stored job flags alone cannot be used for public counts.
- Company, source and job `publicationRevision` fields are optional counters, with missing values read as zero. Explicit withdrawal advances the target revision. Changed job content or expiration clears approval and advances the job revision. An unchanged or stale observation cannot reinstate a withdrawn approval. The existing normalized SHA-256 hash and comparison of mutable fields remain in use. The revision also distinguishes content that later returns to an earlier hash.
- Inspection supplies a digest over target identity, relevant company fields, applicable revision counters, source identity and persisted content hash. The digest is a concurrency precondition. Only the reviewed digest and job hash may be submitted. A fresh withdrawal against a private generation fences pending approvals. Replaying that withdrawal while private is a no-op. An older withdrawal cannot reverse a later approval. Duplicate current approvals preserve the first authorization record. To change the reference, revoke and review again.

### Consistency and audit

The CLI acquires a snapshot transaction with majority write concern. Each job approval makes actual version writes to its company and source and conditionally writes the active job with its expected hash. Concurrent withdrawal, source disable or collection updates force a conflict on a shared document. Driver retries repeat eligibility and digest checks. If approval commits first, subsequent withdrawal or content change hides it. If withdrawal commits first, the earlier review is stale. Batch entries run sequentially in ID order under one transaction. Any invalid entry or failed audit insert prevents the whole batch from committing.

The application appends one `audit_logs` document per explicit decision, including operation UUID, target, operator, time, old and new flags, review digest, source and reviewed content hash where applicable, and rights reference or reason. The indexes are `audit_target_history` on target type, ID, descending time and descending ID, and unique `audit_operation_target` on operation UUID and target ID. The CLI never updates or deletes events. These are application controls, without tamper-proof storage. Processing receipts, automatic invalidations and source health updates do not issue operator decisions. Repeated or rejected operations produce no extra success events.

### Compatibility and rollback

Existing private data remains private. Previously public jobs lacking a source binding retain the historical visibility rules, including the disabled synthetic fixtures. Inventory existing explicit flags and re-review real legacy publications. Index initialization creates the audit collection indexes. No data backfill runs. Before reverting to readers unaware of source revisions, stop publication operations and explicitly withdraw affected job flags while the new guards are available. Preserve the audit collection and counters. Older readers could expose a stale binding. Restrict direct database writes to trusted operators. Future administrator tooling should authenticate identities, enforce scoped roles, validate rights expiry, and reuse these transaction checks.

## Automatic source discovery

The discovery scheduler adds a version-independent catalog trigger to BullMQ `source-discovery`. Express never reads a catalog. The worker loads the current operator policy on every attempt. Queue payloads contain only a time slot. The job ID is `catalog-<floor(epochMillis / intervalMillis)>`. Replicas sharing Redis must use the same database, policy and interval. The scheduler checks every 30 seconds and on startup. The queue allows one global run at a time. Each run reads one bounded snapshot and processes candidates serially. Three attempts with exponential backoff, stalled-job recovery, and subsequent snapshots allow interrupted work to resume idempotently. Recovery requires the candidate to remain listed. On shutdown the scheduler stops, the worker finishes its current candidate and the service closes its resources.

The JSON catalog provider accepts a local regular file or an explicitly configured HTTPS location. The secure transport validates DNS answers, pins a public address, verifies TLS, rejects redirects, bounds the request at ten seconds and limits JSON to 512 KiB. No credential-bearing URLs or arbitrary link following are supported. The same byte cap applies locally. Oversize batches fail as a whole. Invalid rows are counted and discarded without retaining raw input.

The [Greenhouse Job Board API](https://docs.greenhouse.io/job-board.html) requires a board token. CareerPing extracts one validated path segment from HTTPS board roots on `boards.greenhouse.io` or `job-boards.greenhouse.io`. See [Greenhouse hosted board URLs](https://support.greenhouse.io/hc/en-us/articles/360020776251-Job-board-URL-for-Greenhouse-hosted-job-board). Detection is structural. No board probe occurs before authorization. Availability is established by the existing collection worker. The detector rejects credentials, query strings, fragments, ports, nested paths, reserved fixture identities and host lookalikes.

### Candidate and policy lifecycle

MongoDB `sourceCandidates` has a unique digest of provider, canonical company slug, trimmed display name and board token. Each valid candidate records URL evidence, optional website, catalog access reference, first and last observation, authorization, retry eligibility, registration state and source ID when registered. A name change creates a distinct claim subject to existing company checks. Invalid catalog rows never create claims. The source and company ownership checks remain authoritative across claims.

- A missing grant yields `pending`. An explicit denial, missing collection or storage permission, expiry or ownership conflict yields rejection for a new candidate.
- Approval stages a retryable candidate. The same transaction used by manual registration creates or reuses the company and source and links the approved candidate. New managed sources become enabled in that transaction. Existing company metadata, manual sources, health and reservations are preserved. Replaying the same snapshot cannot undo operator disablement.
- The trusted policy can contain exact identity grants or one explicitly licensed complete catalog. The latter covers every validated row and must only be used when the agreement covers the entire feed. Its expiry is capped by discovery access expiry. Missing membership in a successfully read licensed snapshot withdraws approval, including rows that become invalid. Per-board grants remain independent of feed membership.
- Removing or revoking an explicit grant disables managed sources at the next reconciliation, even if the subsequent feed request fails. Expired managed grants are also checked during scheduling, collection, processing, publication review and public reads. Withdrawal advances the source publication revision. A renewed policy may reactivate a policy-suspended source. Prior job approvals stay invalid. An operator-disabled source stays disabled.
- A missing, malformed or inaccessible policy cannot confer new permission. Existing database grants remain effective until expiry or successful withdrawal. A failed catalog read cannot establish disappearance. For urgent withdrawal, disable the source immediately and update the policy. Use short grants and monitor failed runs.

Collection uses the existing reservation, manifest, transaction and receipt pipeline. Publication remains separately reviewed. A discovery grant confers no redistribution rights. Discovery never sets job publication time. Greenhouse `first_published`, provider updates and immutable discovery dates retain their separate meanings.
