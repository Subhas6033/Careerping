# ADR: Monorepo

**Status:** Accepted architectural direction; implementation may be pending.

## Context

Three applications share types, infrastructure and job processing logic.

## Decision

Use pnpm workspaces and Turborepo with a single root lockfile, workspace namespace and dependency-aware builds.

## Consequences

Shared changes can affect multiple apps; maintain strict package boundaries and explicit dependencies.

Revisit only when measurable requirements justify changing this decision. Document any superseding decision and migration plan.
