# ADR: Collector adapters

**Status:** Accepted architectural direction; implementation may be pending.

## Context

Providers expose different job schemas and rate limits.

## Decision

Use common collector interfaces, provider adapters, registry/factory and normalization boundaries. Start with Greenhouse.

## Consequences

Each integration requires fixtures, permission review, schema validation and monitoring for provider changes.

Revisit only when measurable requirements justify changing this decision. Document any superseding decision and migration plan.
