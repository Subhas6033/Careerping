# ADR: MongoDB Atlas

**Status:** Accepted architectural direction; implementation may be pending.

## Context

Job records have provider-dependent optional fields and the developer selected Atlas.

## Decision

Use Mongoose and MongoDB Atlas for durable persistence. Use explicit schemas, compound indexes and atomic upserts. No local MongoDB service is required.

## Consequences

Network access, cluster capacity and credentials must be managed. Transactions depend on supported deployment capabilities; queue operations are not part of MongoDB transactions.

Revisit only when measurable requirements justify changing this decision. Document any superseding decision and migration plan.
