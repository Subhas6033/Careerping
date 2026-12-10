# CareerPing

**Discover opportunities early. Apply smarter.**

CareerPing is a production-oriented, near-real-time job discovery and personalized notification platform for students, graduates and professionals. It aims to monitor authorized job sources, normalize listings, prevent duplicates, match user preferences and deliver timely alerts.

> **Status (11 December 2026): Foundation complete.** Clean typecheck: 21/21 tasks; production build: 12/12 tasks; Next.js generated pages: 41/41. Developer reports local services running after Atlas and Redis troubleshooting. Core collection, matching, authentication and delivery are planned, not verified features. Full lint and test results remain pending.

![CareerPing target system architecture](docs/assets/architecture.svg)

## Target features

- Authorized ATS integrations: Greenhouse first, then Lever and Ashby; additional sources as permitted.
- Normalized job feed, deduplication, search, saved jobs and application tracking.
- Preference-based eligibility and explainable scoring.
- Telegram, Web Push, email and in-app alerts.
- Admin controls for sources, collection health and queue monitoring.

## Technology

| Layer | Stack |
| --- | --- |
| Web | Next.js 16.5.1, React, TypeScript, Tailwind v4, Shadcn UI, Zustand, TanStack Query |
| API | Node.js, Express, TypeScript ESM, Zod, Pino |
| Persistence | MongoDB Atlas, Mongoose |
| Background processing | Redis, ioredis, BullMQ |
| Tooling | pnpm workspaces, Turborepo 2.11.14, Vitest, Supertest, Playwright |
| Deployment target | Docker, Nginx, GitHub Actions, Prometheus, Grafana |

## Repository layout

```text
apps/          web, server, workers
packages/      database, redis, queues, collectors, matching,
               notifications, shared, logger, config,
               typescript-config, eslint-config
infrastructure/ docker, nginx, monitoring, scripts
docs/          api, architecture, database, decisions, deployment, security, assets
scripts/       setup, dev, clean, seed, reset-db
```

All 14 child workspaces use the `@careerping/` namespace. One root lockfile and workspace configuration are authoritative.

## Local development

Prerequisites: compatible Node.js (use the repository's pinned version; Node 24 is the intended baseline), pnpm, Docker Compose, an Atlas cluster and authorized IP address. Existing native Redis on port 6379 is not used by CareerPing.

```bash
pnpm install --frozen-lockfile
```

Create local environment files from the existing examples, without overwriting configured secrets. Set `MONGODB_URI` in `apps/server/.env` and `apps/workers/.env` to your Atlas URI targeting `careerping`. Set `REDIS_URL=redis://127.0.0.1:6380` in both; root `.env` sets `REDIS_PORT=6380`. Keep TLS verification enabled.

```bash
docker compose up -d --wait
redis-cli -p 6380 ping
pnpm dev
```

Web: http://localhost:3000 · API: http://localhost:5000/api/v1

```bash
curl http://localhost:5000/api/v1/health
pnpm typecheck
pnpm build
pnpm lint
pnpm test
```

A successful build does not prove business functionality. To verify from clean artifacts, stop dev processes, run `pnpm clean`, then `pnpm exec turbo run typecheck --force` and `pnpm exec turbo run build --force`.

## Workflows

![Job collection workflow](docs/assets/collection.svg)

See [matching](docs/architecture/matching-engine.md), [notification delivery](docs/architecture/notification-pipeline.md), [database design](docs/database/schema.md) and [CI/deployment](docs/deployment/production.md) for additional diagrams.

## Documentation

| Area | Guides |
| --- | --- |
| Architecture | [Overview](docs/architecture/overview.md) · [System design](docs/architecture/system-design.md) · [Collection](docs/architecture/job-collection.md) |
| API | [Authentication](docs/api/authentication.md) · [Jobs](docs/api/jobs.md) · [Preferences](docs/api/preferences.md) · [Notifications](docs/api/notifications.md) · [Admin](docs/api/admin.md) |
| Database | [Schema](docs/database/schema.md) · [Relationships](docs/database/relationships.md) · [Indexes](docs/database/indexes.md) |
| Decisions | [Monorepo](docs/decisions/001-monorepo.md) · [MongoDB](docs/decisions/002-mongodb.md) · [BullMQ](docs/decisions/003-bullmq.md) · [Collectors](docs/decisions/004-collector-pattern.md) |
| Operations | [Local development](docs/deployment/local-development.md) · [Environment](docs/deployment/environment-variables.md) · [Production](docs/deployment/production.md) |
| Security | [Authentication](docs/security/authentication.md) · [Authorization](docs/security/authorization.md) · [Data protection](docs/security/data-protection.md) |

## Next milestone

Implement Company, Source, Job and SourceLog models, indexes, repositories and tests. Then demonstrate the first end-to-end Greenhouse collection pipeline before expanding providers.

See [development progress](DEVELOPMENT_PROGRESS.md), [contributing](CONTRIBUTING.md) and [security](SECURITY.md). No license has been selected in the supplied context; do not assume redistribution rights.
