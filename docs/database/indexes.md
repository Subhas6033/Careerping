# Core database indexes

These named indexes are declared by the Mongoose models and are aligned to repository queries. Compound field order follows equality predicates first, then range/sort fields.

| Collection | Keys                                                   | Purpose                                                                       |
| ---------- | ------------------------------------------------------ | ----------------------------------------------------------------------------- |
| companies  | `{ slug: 1 }` unique                                   | Atomic company upsert identity.                                               |
| companies  | `{ isActive: 1, name: 1, _id: 1 }`                     | Active company browsing with deterministic tie ordering.                      |
| sources    | `{ companyId: 1, provider: 1, externalKey: 1 }` unique | Source identity and race-safe upsert.                                         |
| sources    | `{ isEnabled: 1, nextCollectionAt: 1, _id: 1 }`        | Enabled due-source selection ordered by schedule.                             |
| sources    | `{ status: 1, lastCheckedAt: -1 }`                     | Source health/history queries.                                                |
| jobs       | `{ sourceId: 1, externalId: 1 }` unique                | Collection identity; required for concurrent de-duplication.                  |
| jobs       | `{ status: 1, discoveredAt: -1, _id: -1 }`             | Stable recent-feed cursor pagination.                                         |
| jobs       | `{ companyId: 1, status: 1, discoveredAt: -1 }`        | Company job feed.                                                             |
| jobs       | `{ sourceId: 1, status: 1, lastSeenAt: -1 }`           | Source reconciliation and status queries.                                     |
| jobs       | `{ companyId: 1, canonicalUrl: 1 }`                    | Candidate lookup for human/service-reviewed cross-source duplicate detection. |
| sourceLogs | `{ sourceId: 1, runId: 1 }` unique                     | Idempotent run identity.                                                      |
| sourceLogs | `{ sourceId: 1, startedAt: -1 }`                       | Source run history and latest snapshot lookup.                                |
| sourceLogs | `{ status: 1, startedAt: -1 }`                         | Operational run-state monitoring.                                             |
| snapshotChunks | sourceId, runId, generation, sequence | Unique staged chunk identity. |
| snapshotChunks | expiresAt | TTL cleanup of abandoned and terminal snapshot bodies. |

`initializeCoreIndexes()` calls Mongoose `createIndexes()` for the four core models. It creates declared indexes and never drops them. `verifyCoreIndexes()` reports missing named indexes. Neither is run automatically by the API or worker. Apply them through a reviewed deployment migration before ingestion traffic. Existing duplicate data can prevent unique-index creation; audit and resolve it first. Mongoose's `unique` option is an index declaration, not document validation.

No TTL index is declared. Define a retention policy and review its operational effect before deleting source logs. Verify actual query plans with Atlas `explain()` before adding further indexes; indexes increase write and storage costs.

## Public API indexes

| Collection | Name | Keys and purpose |
| --- | --- | --- |
| jobs | `job_public_recent` | `discoveredAt`, `_id` descending for public browse |
| jobs | `job_public_company_recent` | `companyId`, then discovery and ID descending |
| jobs | `job_public_keyword` | Text keys for title, description, location, department, and category |
| companies | `company_public_name_cursor` | `name`, `_id` ascending for directory browse |

Job indexes are partial on active approved jobs. The directory index is partial on active approved companies. Queries traverse the date or name indexes in either direction. Public job reads join on the company's indexed ID and then enforce company approval. No production indexes are dropped automatically.

## Publication audit

| Collection | Name | Keys and purpose |
| --- | --- | --- |
| audit_logs | `audit_target_history` | `{ target: 1, targetId: 1, occurredAt: -1, _id: -1 }` for a target's decision history |
| audit_logs | `audit_operation_target` | Unique `{ operationId: 1, targetId: 1 }` for correlating a reviewed batch and preventing duplicate target events within one operation |

The publication CLI initializes these indexes before a mutation. Read-only inspection and previews skip initialization. Public job queries also join the source by its existing indexed ID to check managed reviews. Measure that join and the cost of withdrawing large sets of jobs before production rollout.
