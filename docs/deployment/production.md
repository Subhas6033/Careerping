# Production deployment

**Status:** Planned. Existing production Dockerfiles, Compose and monitoring files are scaffolds until reviewed and tested.

![CI workflow](../assets/ci.svg)

## Release gates

Install pinned dependencies with a frozen lockfile; typecheck, lint, run real tests and build. Do not interpret an empty test suite as coverage. Build versioned images, scan dependencies/images, require review and keep previous release artifacts for rollback.

## Target topology

Nginx terminates HTTPS and proxies web/API traffic, including Socket.IO upgrades where required. API and worker containers run separately. Atlas remains external, with least-privilege database credentials and approved outbound IPs. Redis stays private, persistent, authenticated where appropriate, with noeviction and monitored memory. Containers use service DNS, not host localhost, for peer services.

Use non-root containers, health/readiness checks, resource limits and secret injection. Configure graceful shutdown and restart policies. Restrict metrics and admin endpoints. Use a separate test/staging database; never test destructive migrations against production.

## Release procedure

1. Review schema/index changes and compatibility, back up as appropriate.
2. Deploy immutable images through the reviewed infrastructure configuration.
3. Check readiness and perform authenticated and unauthenticated smoke tests.
4. Observe API errors, queue lag, worker failures, database saturation and Redis memory.
5. Roll back images if necessary; schema changes require their own recovery plan.

Production commands depend on the final Compose configuration; do not execute placeholder deploy/reset scripts blindly. Test restore procedures and define retention/RPO/RTO before launch.
