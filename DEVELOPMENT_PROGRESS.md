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

## Phase 5.1.1 secure Greenhouse source registration

- Replaced the prerequisite company insert with a transactional create-or-reuse operation using the validated company slug and display name.
- New sources remain disabled and new companies private. Repeated registration preserves existing company and source fields. A conflicting board association aborts registration, including any pending company insert.
- Registration and activation require explicit authorization to collect and store board content. Redistribution still requires separate company and job approval. Operator commands followed in Phase 5.1.2.
- Added compiled CLI regression coverage for input and database safety, concurrent registrations, rollback, preservation of source state, and synthetic fixture compatibility. See the [development commands](docs/deployment/local-development.md#register-an-authorized-greenhouse-board).
- Verified forced lint (12/12 tasks), typecheck (21/21), tests (12/12), and build (12/12). Isolated MongoDB and Redis verification finished with 159 passing cases and one skipped opt-in live smoke. A separate snapshot of the discovery UI at `175e193` passed eight Vitest and six mocked Chromium tests.

## Phase 5.1.2 development publication approval

- The branch started at the API merge `0d77861`. Restored registration from `2538d87` and the discovery frontend from `175e193` before integrating publication. The UI implementation and its tests match the frontend branch.
- Added guarded inspection, dry runs, company and job decisions, and an atomic reviewed batch of up to 20 jobs. See the [operator runbook](docs/deployment/local-development.md#publication-review), [environment settings](docs/deployment/environment-variables.md#development-publication-operator), [policy and rollback](docs/architecture/job-collection.md#development-publication-policy) and [audit indexes](docs/database/indexes.md#publication-audit).
- Verified rollback on audit failure and forced concurrent company, source and content changes between the approval snapshot and the first write. Tested a registered synthetic board through BullMQ, both workers, the offline Greenhouse adapter and Express, including unchanged collection, changed content, re-review and withdrawal.
- Forced lint 12/12, typecheck 21/21, test 12/12 and build 12/12 passed. Vitest passed 77 server, 101 worker and eight web cases. Six mocked Chromium scenarios passed using installed build 1248. The opt-in live smoke was skipped. Verification used disposable local MongoDB 8.0 and Redis 7.4 with the 600000 ms collection budget. Atlas was not exercised.
- Authentication, automatic validation of rights and production deployment remain outside this development workflow.

### Integration database naming correction

- Shortened registration and publication database names to `careerping_dev_reg_` and `careerping_dev_pub_` plus 16 hexadecimal characters each. Both use 35 UTF-8 bytes within the observed 38-byte Atlas limit. Local replica-set verification does not establish Atlas compatibility.
- Merge verification on a local MongoDB replica set and isolated Redis passed all 46 database cases and the targeted publication queue case. Forced lint (12/12), typecheck (21/21), tests (12/12) and build (12/12) passed. The full suite passed 186 cases (77 server, 101 worker, 8 web) and skipped the opt-in live smoke. Atlas was unavailable for this run.

### Phase 5.1.2 file inventory

<details>
<summary>Modified paths relative to the API merge, including restored branch changes</summary>

- `DEVELOPMENT_PROGRESS.md`
- `apps/server/tests/integration/database.integration.test.ts`
- `apps/web/README.md`
- `apps/web/src/app/(dashboard)/companies/[companyId]/page.tsx`
- `apps/web/src/app/(dashboard)/companies/page.tsx`
- `apps/web/src/app/(dashboard)/dashboard/page.tsx`
- `apps/web/src/app/(dashboard)/jobs/[jobId]/page.tsx`
- `apps/web/src/app/(dashboard)/jobs/page.tsx`
- `apps/web/src/app/(dashboard)/layout.tsx`
- `apps/web/src/app/(dashboard)/loading.tsx`
- `apps/web/src/app/layout.tsx`
- `apps/web/src/components/common/EmptyState.tsx`
- `apps/web/src/components/common/ErrorState.tsx`
- `apps/web/src/components/common/Pagination.tsx`
- `apps/web/src/components/common/SearchInput.tsx`
- `apps/web/src/components/common/ThemeToggle.tsx`
- `apps/web/src/config/env.ts`
- `apps/web/src/features/companies/api/companies.api.ts`
- `apps/web/src/features/companies/components/CompanyCard.tsx`
- `apps/web/src/features/companies/components/CompanyDetails.tsx`
- `apps/web/src/features/companies/components/CompanyList.tsx`
- `apps/web/src/features/companies/hooks/useCompanies.ts`
- `apps/web/src/features/companies/hooks/useCompanyDetails.ts`
- `apps/web/src/features/jobs/api/jobs.api.ts`
- `apps/web/src/features/jobs/components/JobCard.tsx`
- `apps/web/src/features/jobs/components/JobDetails.tsx`
- `apps/web/src/features/jobs/components/JobFeed.tsx`
- `apps/web/src/features/jobs/components/JobFilters.tsx`
- `apps/web/src/features/jobs/components/JobList.tsx`
- `apps/web/src/features/jobs/hooks/useJobDetails.ts`
- `apps/web/src/features/jobs/hooks/useJobFilters.ts`
- `apps/web/src/features/jobs/hooks/useJobs.ts`
- `apps/web/src/lib/axios.ts`
- `apps/web/src/lib/query-client.ts`
- `apps/web/src/providers/QueryProvider.tsx`
- `apps/web/src/providers/ThemeProvider.tsx`
- `apps/web/src/utils/error.ts`
- `apps/web/src/utils/validation.ts`
- `apps/web/tests/e2e/jobs.spec.ts`
- `apps/web/vitest.config.mts`
- `apps/workers/tests/collection.integration.test.ts`
- `docs/api/jobs.md`
- `docs/architecture/job-collection.md`
- `docs/database/indexes.md`
- `docs/deployment/environment-variables.md`
- `docs/deployment/local-development.md`
- `packages/database/src/models/audit-log.model.ts`
- `packages/database/src/models/company.model.ts`
- `packages/database/src/models/index.ts`
- `packages/database/src/models/job.model.ts`
- `packages/database/src/models/source.model.ts`
- `packages/database/src/repositories/audit-log.repository.ts`
- `packages/database/src/repositories/company.repository.ts`
- `packages/database/src/repositories/job.repository.ts`
- `packages/database/src/repositories/source.repository.ts`
- `packages/database/src/seeds/admin.seed.ts`
- `packages/database/src/seeds/index.ts`
- `packages/database/src/seeds/sources.seed.ts`
- `packages/database/src/utils/indexes.ts`

The only added path relative to the API merge is `apps/web/tests/jobs.test.tsx`, restored from `175e193`. Publication uses existing placeholders and directories.

</details>

## Phase 5.1.3 · Collection and publication runtime · 12 December 2026

The clean starting branch `test/authorized-collection-runtime` matched local `main` and its tracking ref at `eff6f19` (PR #7, resolution `6d9e3e6`). The discovery UI matched `175e193` under `apps/web`. Registration, publication and discovery worked together. No conflict markers or semantic merge regression surfaced.

### Scope and reproduction

See [local development](docs/deployment/local-development.md) for guarded source commands, shared service exports, run summaries, [seeded Chromium checks](docs/deployment/local-development.md#synthetic-discovery-api-data), [operator review](docs/deployment/local-development.md#publication-review) and [forced checks](docs/deployment/local-development.md#verification). The Atlas run used existing local credentials with a dedicated test path, TLS verification, a 600000 ms per-run test budget and private Redis on 6380. The Atlas cluster was shared across isolated databases. API, worker, registration and publication names measured 36, 34, 35 and 35 bytes respectively. Live smoke retains its 35-byte format. No production deadlines or concurrency changed.

No employer collection, storage or redistribution grant was supplied. No real board requests, publication, provider latency or real job counts are claimed. The existing scheduler and both worker roles started together with Express on an isolated development database containing disabled synthetic sources. SIGTERM drained the worker and stopped Express. Actual collection used the existing integration scheduler, BullMQ workers, Greenhouse parser and injected responses in separate databases. The browser used the existing labeled directory seed. These were separate checks.

### Processing evidence

Each large run sealed 727 observations and committed 727 receipts. The first recovered an intentionally removed dispatch. Repeats preserved IDs, first-seen and discovery times and inserted no duplicates. All rows below had zero updates, stale observations, failures and transaction retries. Final processing queue snapshots showed zero waiting, active, delayed and failed jobs. Retention capped completed entries at 100. Queue retry totals were not separately instrumented. Timings include scheduler polling and overlap between isolated suites.

| Environment and pass | Inserted | Unchanged | Elapsed s | Receipts/s | Mean transaction ms | Finalization ms |
|---|---:|---:|---:|---:|---:|---:|
| Atlas baseline initial | 727 | 0 | 253.593 | 2.87 | 343 | 578 |
| Atlas baseline repeat | 0 | 727 | 244.203 | 2.98 | 331 | 333 |
| Atlas verification initial | 727 | 0 | 327.112 | 2.22 | 443 | 410 |
| Atlas verification repeat | 0 | 727 | 295.453 | 2.46 | 401 | 392 |
| MongoDB 8 local replica set initial | 727 | 0 | 14.773 | 49.21 | 17 | 20 |
| MongoDB 8 local replica set repeat | 0 | 727 | 14.015 | 51.87 | 16 | 13 |

At 90 seconds the baseline had 257 receipts compared with the earlier reported 207. At 60 seconds it had 122 waiting and four active. Network and concurrent load varied. The larger test budget allowed completion without changing production settings.

The single-job queue scenario fetched one on each of three runs, recording one insert, one unchanged and one update in sequence. The initial company and job returned 404. Company approval exposed only the company. A reviewed job returned 200 through unchanged collection. Changed content withdrew it, stale approval failed, and a fresh review restored it. Explicit job and company withdrawals hid the job. Re-enabling a disabled source did not restore the prior approval. The extended test checks eight ordered operator events. Separate server cases covered missing company creation, reuse, stable IDs, board ownership, explicit activation, concurrent writes, dry runs, batch eligibility and audit rollback.

A first observation can represent an older posting. Only validated Greenhouse `first_published` supplies publication time. Missing dates stay unknown, `updated_at` tracks provider changes and recent discovery uses `discoveredAt`. The browser rendered separate UTC dates for the October posting discovered in November.

### Express and Next.js

One loopback sample against Atlas returned HTTP 200 for every route below. Times are single client observations including body reads.

| GET under /api/v1 | Result | ms |
|---|---|---:|
| /health | healthy response | 41 |
| /jobs | 6 | 70 |
| /jobs/recent | 6 | 63 |
| /jobs/search?q=Platform | 2 | 78 |
| /jobs/:jobId | 1 | 58 |
| /companies | 2 | 62 |
| /companies/:companyId | 1 | 58 |
| /companies/:companyId/jobs | 3 | 114 |

Six oldest-first one-item cursor pages yielded six unique IDs. Private and expired fixture titles and internal review fields were absent. Chromium rendered dashboard, job and company lists and both detail pages at 1440 and 390 px. Connected checks included associations, description, Bengaluru, remote full-time work, fixture labels, suppressed application links, timestamps, search, empty results, mobile filtering, sorting and theme switching. The six intercepted cases separately exercised cursor navigation, loading, retry, invalid cursors, external link safety and themes. The two opt-in tests use unmodified pages.

### Verification and cleanup

Forced lint completed 12/12 tasks, typecheck 21/21 and build 12/12 with 41 static pages. Both forced Atlas test invocations completed 12/12 tasks each. The final run passed 186 tests (8 web, 77 server, 101 worker) with one opt-in live smoke skipped. Playwright passed six intercepted and two Express cases. Git whitespace and conflict-marker checks were clean.

The final check found no API, registration or publication test databases and no test queue keys. One worker database contained 17 logs with no matching run IDs from this session and was left untouched. The temporary Redis process stopped.

Local targeted integration ran 46 server and 23 worker tests successfully. The live smoke was skipped. The temporary replica set stopped. The disposable browser database initially retained an empty jobs collection after a Mongoose cleanup connection. A native client verified its exact name and empty contents, removed it and confirmed absence. Avoid initializing models in standalone cleanup clients. Keep the suites’ exact identity guards and finally blocks.

Next milestone is candidate discovery from permitted inputs. Keep candidates disabled pending ownership and permission checks. Real collection still requires board-specific collection and storage permission. Public release requires independent redistribution permission and reviewed content.

## Phase 5.1.4 · Automatic source discovery · 12 December 2026

Started on `feat/automated-source-discovery` at PR #8 (`4c79100`). The operator reported two synthetic companies and two disabled sources sharing `development-fixture-board` in `careerping_dev`, ten jobs, six public active jobs and two private jobs. No real employer or persistent real collection was established. This phase left that database and those records alone.

- Added a typed JSON catalog provider for approved local exports and credential-free HTTPS snapshots, strict Greenhouse board-root detection and bounded secure transport. Discovery runs outside Express.
- Added indexed candidate evidence and status tracking. Separate operator policy grants cover exact company/board identities or a licensed complete catalog. Activation requires both collection and storage rights. Policy withdrawal suspends managed sources and invalidates publication revisions. Operator-disabled and manual sources retain independent control.
- Shared the transactional Greenhouse registration function between the CLI and discovery. Company metadata and source reservations are preserved. Collection still uses the existing scheduler, manifests and transactional processing receipts. Publication remains private by default and requires separate approval.
- Added independent opt-in discovery scheduler and worker roles. One catalog run executes at a time per Redis queue. Deterministic interval jobs, retry backoff, current policy reads and idempotent replay support recovery. No new dependencies or folders.
- See [architecture](docs/architecture/job-collection.md#automatic-source-discovery) and [configuration, startup, inspection and verification](docs/deployment/local-development.md#automatic-source-discovery).

### Verification evidence

The deterministic integration case exercised an initial failed feed read, delayed BullMQ retry and seven rows with six distinct candidates. Three synthetic companies and three enabled sources were registered, one candidate stayed pending and two were denied (missing storage permission and expiry). All three boards produced private jobs. Repeating discovery created no duplicates. An identical recollection inserted zero. A subsequent two-post snapshot inserted one and preserved the first. Four private observations were verified across the three boards. Concurrent approval of the pending company produced one source. A conflicting owner rolled back. The extended case also checked catalog-wide licensing, membership withdrawal, operator disablement and expired access.

The compiled service ran against a disposable local MongoDB 8 replica set with discovery roles enabled and collection roles off. One pending candidate produced zero sources and zero jobs. SIGTERM stopped the service cleanly.

Forced lint passed 12/12 tasks, typecheck 21/21 and build 12/12. Final forced local tests passed 12/12 tasks with 205 cases (8 web, 77 server, 120 worker) and one skipped live smoke. Six existing intercepted Chromium cases passed. The seeded API-connected browser cases were not rerun in this phase.

The expanded discovery case passed independently on Atlas with private Redis on 6380. The targeted run selected one test and excluded 24. The full Atlas run started before the final policy and storage refinements and passed 12/12 tasks, 205 cases with the live smoke skipped. The targeted Atlas rerun exercised those final changes. The full Atlas run used a 600000 ms fixture budget. Its large-board fixture committed 727 inserts in 247.015 seconds and 727 unchanged observations in 242.209 seconds with no stale or failed observations. The discovery test reuses the existing 34-byte worker database name and exact cleanup guard.

The local replica sets and temporary Redis process stopped. No test queue prefixes remained. The one remaining Atlas test-pattern database held 17 run IDs, none matching this session. It was left untouched. Git whitespace and conflict-marker checks were clean.

No remote feed credentials, real catalog agreement or employer authorization was supplied. No live employer calls or real publication were attempted. The next milestone is Phase 5.1.5, separately authorized publication policy evaluation, beginning with audited dry runs. A licensed input and a controlled employer pilot remain operational prerequisites for real coverage.
