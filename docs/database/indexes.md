# Database indexes

**Status:** Proposed indexes; confirm with real queries and `explain` before deployment.

| Collection | Keys | Purpose |
| --- | --- | --- |
| companies | slug (unique) | canonical company identity |
| sources | provider + boardKey (unique, if provider board identity is global) | source identity |
| sources | active + nextPollAt | scheduler selection |
| jobs | sourceId + externalJobId (unique) | atomic ingestion deduplication |
| jobs | status + firstSeenAt desc + _id desc | stable recent-feed pagination |
| jobs | companyId + status + firstSeenAt desc | company feed |
| sourceLogs | runId (unique) | execution identity |
| sourceLogs | sourceId + startedAt desc | health history |
| preferences | userId (unique) | one preference document per user |
| jobMatches | userId + jobId (unique) | idempotent match |
| savedJobs | userId + jobId (unique) | duplicate prevention |
| notificationDeliveries | deliveryKey (unique) | delivery intent deduplication |

A unique index is required for concurrent upsert correctness; handle duplicate-key races by reading/updating the winning document. Mongoose `unique` is not a validator. Create indexes before accepting ingestion traffic and migrate existing duplicates before adding constraints. Use TTL indexes only for explicitly disposable data, such as expired tokens or retained logs; TTL deletion is asynchronous. Avoid unnecessary indexes and use stable cursor pagination for large feeds.
