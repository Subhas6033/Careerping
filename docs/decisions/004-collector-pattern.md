# ADR: Collector adapters

**Status:** Accepted and implemented for Greenhouse.

## Context

Providers expose different job schemas and rate limits.

## Decision

Use the common collector contract, production registry, provider-specific schemas, and a separate normalization boundary. Greenhouse builds a documented Job Board URL from its authorized source token and fetches it through a hostname-allowlisted HTTPS transport with pinned, validated DNS answers.

## Consequences

Each integration requires fixtures, permission review, schema validation and monitoring for provider changes.

Revisit only when measurable requirements justify changing this decision. Document any superseding decision and migration plan.
