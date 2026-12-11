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

No fixture job is created and the seed never runs during API/worker startup. It does not read `MONGODB_URI` and never deletes records.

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

## Phase 2 worker service

From the repository root, start the existing loopback Redis service, build the worker and its dependencies, and start the service.

```bash
docker compose up -d redis
pnpm exec turbo run build --filter=@careerping/workers
pnpm --filter @careerping/workers start
```

Set `MONGODB_URI` and `REDIS_URL` in the worker environment or its local `.env`. The example lists all role flags. Roles default to disabled. With the production registry empty, active collection workers report unsupported providers for enabled sources. Keep the scheduler disabled on databases with sources you are not testing until an authorized adapter is registered.

To run integration tests, supply a private Redis URL and a dedicated, transaction-capable MongoDB test URI with a database name such as `careerping_test`.

```bash
export TEST_REDIS_URL=redis://127.0.0.1:6380
# Set TEST_MONGODB_URI securely in the shell or CI environment.
pnpm exec turbo run test --force
```

Redis cleanup is restricted to each run's unique BullMQ prefix. MongoDB tests derive unique database names and never use the application URI.
