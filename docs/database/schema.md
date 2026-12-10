# Database schema

**Status:** Proposed Mongoose model design. Verify existing code before implementing. MongoDB Atlas database: `careerping`.

![Logical model relationships](../assets/database.svg)

## Initial models

| Model | Proposed fields | Constraints |
| --- | --- | --- |
| Company | name, slug, website, careersUrl, active, timestamps | unique slug; normalized identity policy |
| Source | companyId, provider, boardKey, config, active, pollIntervalMs, nextPollAt, lastSuccessAt, failureCount, timestamps | unique provider/board identity; validate provider-specific config |
| Job | companyId, sourceId, externalJobId, title, description, department, category, location, country, workMode, employmentType, experience, skills, education, graduationEligibility, salary, currency, jobUrl, applicationUrl, publishedAt, firstSeenAt, lastSeenAt, contentHash, status, metadata, timestamps | unique sourceId/externalJobId; preserve firstSeenAt; nullable unknown attributes |
| SourceLog | sourceId, runId, status, startedAt, finishedAt, fetchedCount, insertedCount, updatedCount, errorSummary | unique runId; retention policy |

Use ObjectId references, timestamps and schema-level validation. Treat provider data as untrusted. Define enums before use and document transitions; avoid silent coercion of unknown values. Salary needs min/max, currency and pay period when known. Use UTC dates and preserve source publication timestamps only when provided.

## Later models

| Model | Purpose |
| --- | --- |
| User / RefreshToken | Identity, credential/session lifecycle |
| Preference / JobMatch | User filters, scores, reasons, scoring version |
| Notification / NotificationDelivery | Alert intent, delivery attempts and status |
| SavedJob / Application | User-specific saved listings and application state |
| PushSubscription / TelegramSubscription | Opted-in channel endpoints |
| AuditLog / OutboxEvent | Administrative audit and durable event publication |

Field names and indexes are proposed contracts, not verified existing schemas. Review model files and query patterns before committing them.
