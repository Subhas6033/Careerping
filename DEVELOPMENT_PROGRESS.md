# Development progress

Baseline: 11 December 2026. Based on supplied terminal logs and developer confirmation, not an independent repository audit.

- [x] pnpm/Turborepo monorepo and 14 child workspaces scaffolded
- [x] Next.js, Express and worker scaffolds
- [x] Atlas and Redis configuration; host Redis port 6380 avoids native 6379
- [x] Clean forced typecheck: 21/21; build: 12/12; pages generated: 41/41
- [x] Runtime infrastructure reported working by developer
- [x] Full lint and automated test verification
- [x] Company, Source, Job and SourceLog models, indexes, repositories, seeds
- [x] BullMQ, scheduling, deduplication, source health and fixture-verified Greenhouse integration
- [ ] Lever and Ashby adapters
- [ ] Authentication and authorization
- [ ] Preferences and deterministic matching
- [ ] Notification delivery and retry tracking
- [ ] Functional frontend and admin dashboard
- [ ] Production Docker, CI/CD, monitoring, security and load testing

Next milestone: verify an explicitly authorized Greenhouse board end to end in the isolated live smoke, then review additional providers or snapshot-based expiration separately.

Update this file after each verified milestone. Record evidence, not estimated percentages.

## Phase 2 collection infrastructure

- Added the MongoDB-backed collection scheduler, versioned BullMQ queues, worker roles and provider registry.
- Added durable processing receipts and transactional run finalization.
- Deferred automatic expiration and provider HTTP collection. See [job collection architecture](docs/architecture/job-collection.md).
- Verified forced workspace lint (12/12 tasks), typecheck (21/21), tests (12/12 tasks, 39 passing Vitest cases), and build (12/12).
- Exercised the fixture collector through real BullMQ workers and isolated MongoDB transactions. Verified native Node worker startup and SIGINT/SIGTERM shutdown against disposable local services.

## Phase 3 Greenhouse collection

- Implemented the Job Board API adapter, the allowlisted and DNS-pinned HTTPS transport, safe normalization, and disabled-by-default development source registration.
- Added fixture verification for idempotent repeats, content changes, first-discovery timestamps, Retry-After handling, and failed or partial snapshots.
- Live verification requires an operator-authorized board and is pending. Automatic expiration remains deferred.
- Verified forced lint (12/12 tasks), typecheck (21/21), tests (12/12 tasks), and build (12/12). Vitest reported 94 passed, zero failed, and one skipped authorized live case.
- Verified native Node collector imports, worker startup with enabled and disabled roles, SIGTERM/SIGINT shutdown, and the compiled development registration, inspection, enablement, and disablement commands.

## Phase 3.1 large-board collection

- Raised the bounded response and manifest capacities and added chunk staging, lease-fenced sealing, scheduler dispatch windows, and scoped chunk cleanup.
- Retained compatibility with existing inline manifests and queued version-1 observations. Stop old workers before enabling chunk-writing workers and initialize the new chunk indexes.
- The opt-in live smoke uses scheduler-assisted dispatch, configurable caps, conservative polling, and the short isolated database name. Live authorization remains an operator requirement. Automatic expiration remains deferred.
- Verified forced lint (12/12 tasks), typecheck (21/21), tests (12/12), and production build (12/12). Vitest reported 109 passed, zero failed, and one authorized live smoke skipped.
- The isolated 727-job fixture recovered one deliberately removed Redis dispatch. Two sealed snapshots produced 727 inserts followed by 727 unchanged outcomes, with unchanged database identities and discovery timestamps.

## Large-board smoke timeout diagnosis

- The deterministic 727-job fixture passed on loopback MongoDB and Redis. Delaying MongoDB responses reproduced a processing timeout before finalization, with 120 committed receipts, 124 jobs waiting, two active jobs, zero failed jobs, and 103 transaction callback retries at the 120-second test budget.
- Processing now serializes transactions per run inside each worker process and eliminates redundant database reads. The smoke logs bounded progress and makes its authorized polling wait separate from its per-run budget.
- Both 727-job runs passed after the fix with zero transaction callback retries on loopback. The live Atlas timeout remains unverified against Atlas because no isolated Atlas URI was supplied.
- At the same 60-second checkpoint with injected loopback delay, the final code reached 80 committed receipts versus 56 before, with zero retries versus 42. The isolated undelayed suite passed 110 cases with zero failures and one opt-in live smoke skipped.

## Atlas large-board integration timeout

- The reported Atlas run committed 207 of 727 observations in 90 seconds and continued processing without transaction retries or queue failures. The deterministic fixture now uses a validated per-run budget with a separate overall deadline for two polls and fixture overhead.
- Queue diagnostics expose both queue-wide and run-scoped counts. Integration fixtures retire their sources between tests because prior test sources can become due again during long Atlas runs and enter a later test's Redis namespace.
- Verified the targeted fixture with the 600-second override on isolated local services. Both 727-job runs finalized. The full suite passed 119 tests and skipped the opt-in live smoke. No isolated Atlas URI was available for this verification.

## Phase 4 job discovery and company directory

- Implemented seven versioned Express read endpoints with shared browser-safe response schemas, strict filters, cursor pagination, and bounded MongoDB queries. Public jobs and companies require explicit approval. A detected job content change withdraws approval.
- Added synthetic development fixtures, partial indexes for public browsing, and a native text index for keyword search. See the [API contract](docs/api/jobs.md) and [index requirements](docs/database/indexes.md).
- Verified forced lint (12/12 tasks), typecheck (21/21), tests (12/12), and build (12/12). Vitest reported 141 passed, zero failed, and one skipped opt-in live provider test. Integration tests used isolated local MongoDB and Redis.
- Verified the compiled server with an empty development database, then seeded it twice and confirmed six public jobs and two public companies. Checked health, listings, details, search, filtering, pagination, 400 and 404 responses, and clean SIGTERM shutdown.
- Deferred frontend integration, publisher tooling, automatic expiration, and production query benchmarking.

## Phase 5 job discovery frontend

- Implemented live job discovery, job details, the company directory, company details with scoped results, and a recent-jobs dashboard. Server Components render the route shells. Browser requests use Axios, shared public Zod contracts and TanStack Query.
- Added URL-synchronized search, filters, sorting and one-page cursor navigation. Added responsive filter controls, accessible loading and error states, light and dark themes, synthetic fixture labels, and validated outbound application links.
- Verified the compiled frontend in desktop and mobile Chromium against Express, Redis and a disposable local MongoDB replica set seeded with the existing six public jobs and two public companies. Confirmed that private and expired fixtures were excluded and that stopping Express produced a retryable error state.
- The workspace Vitest suite passed 149 cases with one opt-in provider smoke test skipped. Six deterministic Playwright scenarios passed in Chromium.
- Atlas and live provider verification were outside the available runtime configuration. Authentication, personalization, and automatic expiration remain deferred. See the [web development guide](apps/web/README.md).
