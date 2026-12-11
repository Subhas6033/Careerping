# Local development

![Local topology](../assets/deployment.svg)

## Setup

From `~/Desktop/CareerPing`, use the repository's compatible Node.js and pnpm versions. Run `pnpm install --frozen-lockfile`. Configure Atlas database user permissions and IP access for the actual development network. Copy environment examples only if the destination does not exist; see [environment variables](environment-variables.md).

```bash
docker compose config --quiet
docker compose up -d --wait
docker compose ps
redis-cli -p 6380 ping
pnpm dev
```

The host Redis port is 6380, mapped to container 6379. Native Redis already listens on host 6379; leave it alone. MongoDB is remote Atlas, not Docker.

In another terminal:

```bash
curl http://localhost:5000/api/v1/health
pnpm lint
pnpm test
```

## Core database fixtures and tests

The development seed is explicit and leaves its authorized-provider source disabled. Set the environment variables only in your shell or an ignored local env file, and use a dedicated database name:

```bash
NODE_ENV=development DEV_MONGODB_URI='mongodb+srv://.../careerping_dev' pnpm --filter @careerping/database seed:dev
```

The seed creates synthetic fixture jobs and runs only when invoked explicitly. It uses `DEV_MONGODB_URI` and preserves existing records.

The server test command always runs unit contract/utility tests. MongoDB integration tests are explicitly reported as skipped if `TEST_MONGODB_URI` is absent. To run them, point it at a dedicated `careerping_test` database (not `careerping`); the suite creates a per-process database name, initializes declared indexes, and drops only that isolated database after the run:

```bash
TEST_MONGODB_URI='mongodb+srv://.../careerping_test' pnpm --filter @careerping/server test
```

The suite refuses a URI whose database name is not `careerping_test` or `careerping_test_*`. It never falls back to `MONGODB_URI`. Use Atlas or a local MongoDB replica set because the expiration integration case verifies a multi-document transaction.

To test a clean build, stop dev first:

```bash
pnpm clean
pnpm exec turbo run typecheck --force
pnpm exec turbo run build --force
```

Expected historical results: 21/21 typecheck tasks, 12/12 build tasks. Counts may change as tasks are added.

## Troubleshooting

- Port conflict: `ss -ltnp | grep -E ':6379|:6380'`; check root REDIS_PORT and server/worker REDIS_URL.
- Atlas TLS: verify cluster state, database user, IP allowlist and DNS; never disable TLS validation.
- Missing LayoutProps: preserve `next typegen && tsc --noEmit`.
- Missing process types: check Node types in NodeNext configs.
- Never run `docker compose down -v` or reset-db against a shared database unless explicitly intended and backed up.

## Collection worker service

From the repository root, start the existing loopback Redis service, build the worker and its dependencies, and start the service.

```bash
docker compose up -d redis
pnpm exec turbo run build --filter=@careerping/workers
pnpm --filter @careerping/workers start
```

Set `MONGODB_URI` and `REDIS_URL` in the worker environment or its local `.env`. The example lists all role flags. Roles default to disabled. Greenhouse is registered. Use only enabled sources with explicit authorization and a dedicated database when testing.

To run integration tests, supply a private Redis URL and a dedicated, transaction-capable MongoDB test URI with a database name such as `careerping_test`.

```bash
export TEST_REDIS_URL=redis://127.0.0.1:6380
# Set TEST_MONGODB_URI securely in the shell or CI environment.
pnpm exec turbo run test --force
```

Redis cleanup is restricted to each run's unique BullMQ prefix. MongoDB tests derive unique database names and never use the application URI.

## Register an authorized Greenhouse board

Use an existing company in the dedicated development database, identified by its slug. Set `DEV_MONGODB_URI` securely to a transaction-capable `careerping_dev` or `careerping_dev_*` database. Supply the authorized board token and company slug in the environment.

```bash
pnpm exec turbo run build --filter=@careerping/workers
NODE_ENV=development GREENHOUSE_BOARD_AUTHORIZED=true pnpm --filter @careerping/database seed:dev register-greenhouse
NODE_ENV=development pnpm --filter @careerping/database seed:dev inspect-greenhouse
NODE_ENV=development GREENHOUSE_BOARD_AUTHORIZED=true pnpm --filter @careerping/database seed:dev enable-greenhouse
```

Registration creates a disabled source with a five-minute poll interval. Re-registering returns the existing source without changing its enablement. Inspect prints its ID, enablement, polling and health fields. Set the worker `MONGODB_URI` to that same development database and `REDIS_URL` to the private Redis service. Run the roles together for local collection, or configure them independently using the environment example.

```bash
docker compose up -d redis
COLLECTION_SCHEDULER_ENABLED=true COLLECTION_WORKER_ENABLED=true PROCESSING_WORKER_ENABLED=true pnpm --filter @careerping/workers start
NODE_ENV=development pnpm --filter @careerping/database seed:dev disable-greenhouse
```

## Opt-in live Greenhouse smoke

Obtain permission to poll the board and store its job data. Supply `GREENHOUSE_BOARD_TOKEN`, `GREENHOUSE_COMPANY_SLUG`, `GREENHOUSE_COMPANY_NAME`, `DEV_MONGODB_URI`, and `GREENHOUSE_SMOKE_REDIS_URL` in the shell. The same development MongoDB naming restriction applies. The smoke test derives a fresh database and Redis prefix and cleans up both. It polls the supplied board twice, 120 seconds apart by default, and supports up to 1,500 provider records by default. Set the documented smoke limits within the approved rate and board size. The real scheduler advances dispatch beyond the initial batch. It prints actual run IDs, completion states, collected and persisted counts, and processing outcomes. It also checks unique IDs and first-seen stability.

```bash
pnpm exec turbo run build --filter=@careerping/workers
GREENHOUSE_LIVE_SMOKE_AUTHORIZED=true pnpm --filter @careerping/workers exec vitest run tests/collection.integration.test.ts -t 'authorized Greenhouse live smoke'
```

Regular tests use deterministic Greenhouse responses. Set `TEST_REDIS_URL` and `TEST_MONGODB_URI` explicitly to exercise real queue and database integration. The live case is skipped unless explicitly authorized.


### Diagnose a large-board timeout

Use both explicit isolated-service variables. Setting only TEST_REDIS_URL skips the MongoDB fixture suite.

```bash
export TEST_REDIS_URL=redis://127.0.0.1:6380
# Set TEST_MONGODB_URI securely to a replica-set URI naming careerping_test or careerping_test_*.
pnpm exec turbo run build --filter=@careerping/workers
pnpm --filter @careerping/workers exec vitest run tests/collection.integration.test.ts -t 'recovers lost Redis dispatch and repeats a sealed 727-post Greenhouse run'
```

For local MongoDB, leave `TEST_COLLECTION_TIMEOUT_MS` unset to use 90 seconds per run. For Atlas, export the isolated `TEST_MONGODB_URI` naming a `careerping_test` database and set the larger budget before running the same targeted command or the full suite.

```bash
export TEST_REDIS_URL=redis://127.0.0.1:6380
export TEST_COLLECTION_TIMEOUT_MS=600000
# Supply the isolated Atlas TEST_MONGODB_URI securely before starting tests.
pnpm exec turbo run build --filter=@careerping/workers
pnpm --filter @careerping/workers exec vitest run tests/collection.integration.test.ts -t 'recovers lost Redis dispatch and repeats a sealed 727-post Greenhouse run'
pnpm exec turbo run test --force
```

The integration deadline is independent of the worker's collection window and the authorized live smoke. The fixture and live smoke capture queue totals and run-specific Redis counts before cleanup. Run-specific scans are bounded and flag truncation. Completed counts are retention-limited. The dispatch counter tracks unique job indexes accepted for the current run, and MongoDB receipts provide the durable processing count. Fixture sources are retired between integration cases so their next polling windows cannot enter a later test's queue. The direct Vitest command also accepts `TEST_GREENHOUSE_FIXTURE_CONCURRENCY` from 1 to 4 for controlled experiments.

The live smoke waits for the approved poll separately from its per-run processing budget. Its default is ten minutes, bounded by the documented configuration and the overall test deadline. This budget accommodates the measured delayed-loopback throughput. It does not establish Atlas performance.

## Synthetic discovery API data

Choose a dedicated development database named `careerping_dev` or `careerping_dev_*`. Set `DEV_MONGODB_URI` securely and set the API's `MONGODB_URI` to the same isolated database. The default development seed adds two labeled synthetic companies and a mix of approved, private, and expired jobs. It is idempotent and leaves its collection sources disabled.

```bash
docker compose up -d redis
pnpm exec turbo run build --filter=@careerping/server
NODE_ENV=development pnpm --filter @careerping/database seed:dev

export CLIENT_URL=http://localhost:3000
export REDIS_URL=redis://127.0.0.1:6380
pnpm --filter @careerping/server start
```

```bash
curl 'http://localhost:5000/api/v1/health'
curl 'http://localhost:5000/api/v1/jobs?limit=2'
curl 'http://localhost:5000/api/v1/jobs/search?q=platform'
curl 'http://localhost:5000/api/v1/companies'
curl 'http://localhost:5000/api/v1/jobs?limit=101'
```

For integration tests, supply `TEST_MONGODB_URI` for an isolated replica-set test database and `TEST_REDIS_URL` explicitly. Use `TEST_COLLECTION_TIMEOUT_MS=600000` when running the full suite on Atlas. See the [API contract](../api/jobs.md) for all routes and filters.
