# Core persistence schema

**Status:** Implemented in `@careerping/database`; shared browser-safe inputs and DTOs are in `@careerping/shared`.

![Logical model relationships](../assets/database.svg)

## Core records

| Model     | Identity and behavior                                                                                                                                                                                                                                |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Company   | Required name and normalized unique slug; optional public metadata; soft deactivation through `isActive`.                                                                                                                                            |
| Source    | Belongs to a company. Identity is `(companyId, provider, externalKey)`. `isEnabled` controls scheduling separately from its `unknown`, `healthy`, `degraded`, or `failed` health status. Provider configuration is an allowlisted non-secret object. |
| Job       | Belongs to a company and source. Identity is `(sourceId, externalId)`. Nullable fields remain unknown; only a provider-supplied publication timestamp populates `publishedAt`.                                                                       |
| SourceLog | Belongs to a source. Identity is `(sourceId, runId)`. States are `running`, `succeeded`, `partially_succeeded`, and `failed`; no automatic TTL policy is installed.                                                                                  |

MongoDB references are ObjectIds and are only used within the database package. Repository results are DTOs with string identifiers and ISO timestamps. Shared contracts import Zod and plain TypeScript types only; they do not import Mongoose, Node APIs, or secrets.

## Collection and timestamp contract

`upsertDiscoveredJob` normalizes and validates a provider observation before persistence. `firstSeenAt` and `discoveredAt` are assigned on insertion and never updated. `lastSeenAt` advances only when the observation timestamp is newer. Delayed observations are returned with outcome `stale` and cannot replace newer fields. Missing optional fields do not erase persisted values. `publishedAt` is omitted unless the provider supplied it.

Known fields are compared to return `inserted`, `updated`, `unchanged`, or `stale`. Provider content hashes are accepted as supplied; otherwise a deterministic SHA-256 hash is calculated from the normalized known content without filling missing fields. Hashes are not unique identities.

An expired job may reopen on a newer valid observation. A job explicitly marked `closed` is not reopened by collection. Expiration requires the latest successful, complete SourceLog snapshot with zero per-record failures. The repository accepts the complete set of observed source external IDs and expires only active jobs not seen by the snapshot whose last observation predates its start. Job updates and the snapshot's `expiredCount` are committed in one MongoDB transaction. Partial, failed, stale, or oversized snapshots do not expire jobs. Production collectors must provide a genuinely complete snapshot and honor the repository's 10,000-ID bound; larger sources need staged snapshot membership before expiration can be enabled. The target Atlas/test deployment must support transactions.

## Source health transitions

Success sets status to `healthy`, resets `consecutiveFailures` to zero, clears the sanitized last error, and records the successful check. A failure increments the counter atomically and sets `degraded` until the fifth consecutive failure, then `failed`. Every health write is guarded by `lastCheckedAt <= checkedAt`, so delayed runs cannot roll health backwards. `isEnabled` is independent and is not implicitly changed by health.

## Repository surface

| Repository            | Methods                                                                                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `companyRepository`   | `create`, `upsertBySlug`, `findById`, `findBySlug`, bounded `list`, `update`, `deactivate`                                                                                 |
| `sourceRepository`    | `create`, identity `upsert`, `findById`, `listByCompany`, bounded `findDueSources`, `recordSuccess`, `recordFailure`, `enable`, `disable`                                  |
| `jobRepository`       | `upsertDiscoveredJob`, `findById`, `findByExternalId`, `findDuplicateCandidates`, stable cursor `list`, `findRecent`, `findByCompany`, guarded `expireMissingFromSnapshot` |
| `sourceLogRepository` | `startRun`, `completeRun`, `failRun`, `findByRunId`, cursor `listBySource`                                                                                                 |

Repositories validate external arguments and return safe DTOs or explicit operation results; they do not expose raw query builders. Upserts rely on matching unique indexes and handle duplicate-key races by reading or updating the winning identity. The job repository validates source/company ownership before writing. Cross-provider canonical URL matching returns candidates only and never merges records automatically.

Source `endpointUrl` is treated as untrusted: it must be an HTTP(S) URL without user-info and rejects local/private literal hosts and common internal host suffixes. DNS resolution, redirects, and provider-specific allowlists must still be enforced by the future fetch adapter on every connection; validation at model time alone cannot prevent DNS rebinding.

## Shared contract distinctions

- `DiscoveredJobInput` is the normalized input from an authorized provider adapter, not raw provider JSON or a persistence document.
- `JobDto`, `CompanyDto`, and `SourceDto` use string IDs and serialized dates for API/browser use.
- Source provider configuration and job source metadata use strict allowlists; credentials and arbitrary provider payloads are not accepted.
- Unknown employment, location, salary, experience, education, and publication data remain absent.

## Safe local fixture

`pnpm --filter @careerping/database seed:dev` builds and inserts a clearly labeled `careerping_dev` fixture only when `NODE_ENV=development` and `DEV_MONGODB_URI` names a dedicated `careerping_dev` database. It never reads `MONGODB_URI`, deletes data, creates live job records, or enables its placeholder Greenhouse source. The seed command is never run from app startup.

## Production migration

Model indexes are explicit. Run `initializeCoreIndexes()` as a deliberate deployment/migration step before enabling ingestion, and review `verifyCoreIndexes()` output. Index creation does not drop indexes. Before adding unique indexes to an existing database, audit and resolve duplicate slugs, source identities, job identities, and run identities with a reviewed migration. Do not use automatic index dropping in production. Confirm query plans with `explain()` on representative Atlas data before increasing traffic.

## Native Node ESM model initialization

Mongoose 9 exposes its model registry through the default import as `mongoose.models`. Database models use that registry before registering their schemas. The native Node worker and server entry points use it when loading the compiled package.
