# Development progress

Baseline: 11 December 2026. Based on supplied terminal logs and developer confirmation, not an independent repository audit.

- [x] pnpm/Turborepo monorepo and 14 child workspaces scaffolded
- [x] Next.js, Express and worker scaffolds
- [x] Atlas and Redis configuration; host Redis port 6380 avoids native 6379
- [x] Clean forced typecheck: 21/21; build: 12/12; pages generated: 41/41
- [x] Runtime infrastructure reported working by developer
- [ ] Full lint and automated test verification
- [ ] Company, Source, Job and SourceLog models, indexes, repositories, seeds
- [ ] Greenhouse ingestion, BullMQ, scheduling, deduplication, source health
- [ ] Lever and Ashby adapters
- [ ] Authentication and authorization
- [ ] Preferences and deterministic matching
- [ ] Notification delivery and retry tracking
- [ ] Functional frontend and admin dashboard
- [ ] Production Docker, CI/CD, monitoring, security and load testing

Next milestone: one authorized Greenhouse board → worker → MongoDB Atlas → Express jobs API, with repeat polling and concurrency tests proving source-level deduplication.

Update this file after each verified milestone. Record evidence, not estimated percentages.

## Phase 2 collection infrastructure

- Added the MongoDB-backed collection scheduler, versioned BullMQ queues, worker roles and provider registry.
- Added durable processing receipts and transactional run finalization.
- Deferred automatic expiration and provider HTTP collection. See [job collection architecture](docs/architecture/job-collection.md).
- Verified forced workspace lint (12/12 tasks), typecheck (21/21), tests (12/12 tasks, 39 passing Vitest cases), and build (12/12).
- Exercised the fixture collector through real BullMQ workers and isolated MongoDB transactions. Verified native Node worker startup and SIGINT/SIGTERM shutdown against disposable local services.
