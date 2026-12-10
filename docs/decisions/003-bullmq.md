# ADR: BullMQ

**Status:** Accepted architectural direction; implementation may be pending.

## Context

Collection and notification tasks need independent scheduling and retries.

## Decision

Use BullMQ over Redis, with separate producer and blocking-worker connections; Redis AOF and noeviction.

## Consequences

At-least-once execution requires idempotency, bounded retries and recovery. Redis availability and memory usage matter.

Revisit only when measurable requirements justify changing this decision. Document any superseding decision and migration plan.
