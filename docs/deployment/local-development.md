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
pnpm exec turbo run build --filter=@careerping/database
NODE_ENV=development DEV_MONGODB_URI="${DEV_MONGODB_URI:?Set a dedicated development URI}" pnpm --filter @careerping/database seed:dev
```

The seed creates synthetic fixture jobs and runs only when invoked explicitly. It uses `DEV_MONGODB_URI` and preserves existing records.

The server test command always runs unit contract/utility tests. MongoDB integration tests are explicitly reported as skipped if `TEST_MONGODB_URI` is absent. To run them, point it at a dedicated `careerping_test` database (not `careerping`); the suite creates a per-process database name, initializes declared indexes, and drops only that isolated database after the run:

```bash
pnpm exec turbo run build --filter=@careerping/database
TEST_MONGODB_URI="${TEST_MONGODB_URI:?Set an isolated test URI}" pnpm --filter @careerping/server test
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

Registration previously required a manually inserted company. It now creates or reuses the company and registers its source in one MongoDB replica-set transaction. The company slug is normalized, and reuse requires the existing display name to match the supplied trimmed name exactly. A board already associated with another company, an ambiguous legacy board association, or an incompatible Greenhouse configuration fails without changing either record. A new company is private and a new source is disabled with a five-minute polling interval. Re-registration preserves existing fields, source health, reservations, and enablement.

Discovery of a public board, permission to collect, permission to store, and permission to redistribute are separate. Set the authorization flag only after confirming both collection and storage permission for the exact board and intended use. Record the authorization through your organization's process. The flag is an operator attestation.

From the workspace root in Bash, enter the URI at a hidden prompt. Use a transaction-capable `careerping_dev` or `careerping_dev_*` database and a private Redis service. For Atlas, retain TLS verification.

```bash
read -rs -p 'DEV_MONGODB_URI: ' DEV_MONGODB_URI
printf '\n'
export DEV_MONGODB_URI NODE_ENV=development
node -e 'try {
  const uri = new URL(process.env.DEV_MONGODB_URI);
  if (!["mongodb:", "mongodb+srv:"].includes(uri.protocol) ||
      !/^\/careerping_dev(?:_[a-z0-9_-]+)?$/i.test(uri.pathname)) throw new Error();
  for (const [key, value] of uri.searchParams) {
    if (key.toLowerCase() === "dbname" && value !== uri.pathname.slice(1)) throw new Error();
  }
  console.log(uri.pathname.slice(1));
} catch { console.error("Expected a dedicated careerping_dev database path"); process.exitCode = 1; }'

export GREENHOUSE_BOARD_TOKEN='<authorized-board-token>'
export GREENHOUSE_COMPANY_SLUG='<company-slug>'
export GREENHOUSE_COMPANY_NAME='<exact-company-display-name>'
pnpm exec turbo run build --filter=@careerping/server --filter=@careerping/workers

GREENHOUSE_BOARD_AUTHORIZED=true pnpm --filter @careerping/database seed:dev register-greenhouse
pnpm --filter @careerping/database seed:dev inspect-greenhouse
GREENHOUSE_BOARD_AUTHORIZED=true pnpm --filter @careerping/database seed:dev register-greenhouse
```

Stop if validation fails. The CLI rejects conflicting database-name overrides. The slugs `careerping-development-fixture` and `careerping-synthetic-studio` and the board `development-fixture-board` are reserved.

Compare the two registration results. The second should report `reused` for both records with the same IDs. The inspect command prints the company and source IDs, identity, enablement, polling interval, and health summary. The seed command also checks the actual connected database name and URI TLS options. Registration performs no provider request or queue dispatch.

Once authorized to begin polling, enable the source explicitly. Use a dedicated database containing only sources currently authorized for the worker to poll. Keep the exported database and Redis settings in each process's environment.

```bash
docker compose up -d redis
export REDIS_URL=redis://127.0.0.1:6380
export MONGODB_URI="${DEV_MONGODB_URI:?Load the validated development URI first}"
GREENHOUSE_BOARD_AUTHORIZED=true pnpm --filter @careerping/database seed:dev enable-greenhouse

# Worker terminal
COLLECTION_SCHEDULER_ENABLED=true COLLECTION_WORKER_ENABLED=true PROCESSING_WORKER_ENABLED=true pnpm --filter @careerping/workers start

# API terminal with the same MONGODB_URI and REDIS_URL
CLIENT_URL=http://localhost:3000 PORT=5000 pnpm --filter @careerping/server start

# Frontend terminal on a checkout containing the discovery UI
NEXT_PUBLIC_API_URL=http://localhost:5000/api/v1 pnpm --filter @careerping/web dev
```

The service schemas reject an empty URI. An empty shell variable takes precedence over dotenv, so keep the required expansion above in each service shell. Keep the application database `careerping` separate. The persistent worker uses a fixed queue prefix, so dedicate its Redis instance to one runtime database.

Use the IDs from `inspect-greenhouse` to compare stored counts and public visibility. The query returns flags and the latest three run summaries. A stored approval can be ineligible after source disablement or company withdrawal. Check the public API for effective visibility.

```bash
export SOURCE_ID='<sourceId-from-inspect>'
export COMPANY_ID='<companyId-from-inspect>'
pnpm --filter @careerping/database exec node --input-type=module -e '
  import { connectDB, disconnectDB, Job, SourceLog, mongoUriForDatabase } from "@careerping/database";
  try {
    const uri = process.env.DEV_MONGODB_URI;
    const url = new URL(uri);
    const name = url.pathname.slice(1);
    for (const [key, value] of url.searchParams) {
      if (key.toLowerCase() === "dbname" && value !== name) throw new Error();
    }
    if (!/^[a-f0-9]{24}$/i.test(process.env.SOURCE_ID ?? "")) throw new Error();
    if (!/^careerping_dev(?:_[a-z0-9_-]+)?$/i.test(name)) throw new Error();
    const connection = await connectDB(mongoUriForDatabase(uri, name));
    if (connection.name !== name) throw new Error();
    const filter = { sourceId: process.env.SOURCE_ID };
    console.log({ storedJobs: await Job.countDocuments(filter),
      privateJobs: await Job.countDocuments({ ...filter, isPublic: false }),
      flaggedActiveJobs: await Job.countDocuments({ ...filter, isPublic: true, status: "active" }),
      runs: await SourceLog.find(filter).sort({ startedAt: -1 }).limit(3)
        .select("-_id status startedAt completedAt snapshotComplete fetchedCount insertedCount updatedCount unchangedCount staleCount failedCount")
        .lean() });
  } catch {
    console.error("Could not count jobs in the dedicated development database");
    process.exitCode = 1;
  } finally { await disconnectDB(); }
'
curl 'http://localhost:5000/api/v1/jobs?limit=10'
curl -i "http://localhost:5000/api/v1/companies/$COMPANY_ID"
curl -i "http://localhost:5000/api/v1/companies/$COMPANY_ID/jobs"
pnpm --filter @careerping/database seed:dev disable-greenhouse
```

A newly registered company returns 404 on its public company routes. Collected jobs stay private until the active company and each active job have explicit approval. Existing approvals follow the existing visibility policy, including withdrawal of job approval on a content change. The current [API policy](../api/jobs.md) documents the database approval flags. Use the [publication review commands](#publication-review) after checking content and redistribution rights.

See [verification](#verification) for test database permissions and cleanup.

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
export MONGODB_URI="${DEV_MONGODB_URI:?Load the validated development URI first}"
export NEXT_PUBLIC_API_URL=http://localhost:5000/api/v1
pnpm exec turbo run build --filter=@careerping/server --filter=@careerping/web --filter=@careerping/workers
NODE_ENV=development pnpm --filter @careerping/database seed:dev

export CLIENT_URL=http://localhost:3000
export REDIS_URL=redis://127.0.0.1:6380
PORT=5000 pnpm --filter @careerping/server start
```

Use a fresh database containing only the default fixtures. In separate terminals, start the worker with the same guarded exports and three role flags above, then run the following commands. Keep all seeded sources disabled. Queue integration tests supply their own synthetic transport.

```bash
# Terminal with the compiled frontend
pnpm --filter @careerping/web start --hostname 127.0.0.1 --port 3000

# Verification terminal
pnpm --filter @careerping/web exec playwright install chromium --only-shell
TEST_SEEDED_API=true pnpm --filter @careerping/web exec playwright test tests/e2e/jobs.spec.ts --workers=1
```

The flag adds two Chromium checks against Express on port 5000. The other six tests intercept requests. Expect two synthetic companies, six visible jobs, two platform search matches and three jobs per company. The seeded directory is independent of the private-to-approved queue test.

```bash
curl 'http://localhost:5000/api/v1/health'
curl 'http://localhost:5000/api/v1/jobs?limit=2'
curl 'http://localhost:5000/api/v1/jobs/search?q=platform'
curl 'http://localhost:5000/api/v1/companies'
curl 'http://localhost:5000/api/v1/jobs?limit=101'
```

Stop the services with Ctrl+C and wait for worker shutdown. Remove only the disposable database whose exact identity you recorded at startup. Integration suites clean up their own databases and queue prefixes. Never flush shared Redis.

For integration tests, supply `TEST_MONGODB_URI` for an isolated replica-set test database and `TEST_REDIS_URL` explicitly. Use `TEST_COLLECTION_TIMEOUT_MS=600000` when running the full suite on Atlas. See the [API contract](../api/jobs.md) for all routes and filters.

## Publication review

Use a development replica set. Confirm that the database and Redis are isolated from production. Load the URI privately and use the path check under [registration](#register-an-authorized-greenhouse-board). All commands run from the project root. The CLI refuses other database names, conflicting overrides and insecure TLS settings. No application URI fallback exists.

```bash
cd ~/Desktop/CareerPing
read -rs -p 'DEV_MONGODB_URI: ' DEV_MONGODB_URI
printf '\n'
export DEV_MONGODB_URI NODE_ENV=development
pnpm exec turbo run build --filter=@careerping/database
export PUBLICATION_OPERATOR='<operator-id>'
export COMPANY_ID='<company-object-id>'
export JOB_ID='<job-object-id>'
```

Review the actual stored profile and job version in a trusted private database view, including text and destination URLs. Confirm the applicable agreement allows redistribution. Inspection provides eligibility and concurrency values only. Keep the inspection alongside your review. If a stale review is rejected, inspect and review the new version before proceeding. Never automatically feed the latest hash into approval.

### Company

```bash
export PUBLICATION_TARGET=company PUBLICATION_ID="$COMPANY_ID"
pnpm --filter @careerping/database seed:dev inspect-publication
export PUBLICATION_TOKEN='<company-reviewToken>'
export PUBLICATION_REF='<company-rights-reference>'
PUBLICATION_DRY_RUN=true pnpm --filter @careerping/database seed:dev approve-company
pnpm --filter @careerping/database seed:dev approve-company
```

Inspect the intended change, any blocked reasons and `jobsToWithdraw` before running a mutation. The company must already be active. Review its jobs individually after approval.

### Job

```bash
export PUBLICATION_TARGET=job PUBLICATION_ID="$JOB_ID"
pnpm --filter @careerping/database seed:dev inspect-publication
export PUBLICATION_TOKEN='<job-reviewToken>'
export PUBLICATION_HASH='<reviewed-job-hash>'
export PUBLICATION_REF='<job-rights-reference>'
PUBLICATION_DRY_RUN=true pnpm --filter @careerping/database seed:dev approve-job
pnpm --filter @careerping/database seed:dev approve-job
curl -i "http://localhost:5000/api/v1/companies/$COMPANY_ID"
curl -i "http://localhost:5000/api/v1/jobs/$JOB_ID"
curl -i "http://localhost:5000/api/v1/companies/$COMPANY_ID/jobs"
```

The source must be enabled under the collection and storage policy. A separate publication reference is required. `previousPublic` is the stored flag and `visible` incorporates status, company and source gates. An invalidated source binding can have a true flag and still be invisible.

### Explicit reviewed batch

Prepare 1 to 20 distinct records. Each needs an independent review. The limit is 16,384 characters. A malformed request fails validation before database access. Valid requests return per-record reasons. A blocked record prevents all changes. Dry runs return a report even for blocked reviews. A blocked mutation exits nonzero. Inspect and preview never initialize indexes or write records.

```bash
export PUBLICATION_REVIEWS='[
  {"id":"<job-id-1>","hash":"<hash-1>","reviewToken":"<token-1>","authorizationRef":"<ref-1>"},
  {"id":"<job-id-2>","hash":"<hash-2>","reviewToken":"<token-2>","authorizationRef":"<ref-2>"}
]'
PUBLICATION_DRY_RUN=true pnpm --filter @careerping/database seed:dev approve-reviewed-jobs
pnpm --filter @careerping/database seed:dev approve-reviewed-jobs
unset PUBLICATION_REVIEWS
```

### Withdrawals

Use the token for the generation you intend to withdraw. Reuse the same token when retrying an interrupted request. Inspecting again and withdrawing a new private generation explicitly cancels its outstanding reviews. A company withdrawal clears all flagged jobs for that company. Reapproving the company alone leaves them hidden.

```bash
export PUBLICATION_REASON='<withdrawal-code>'
export PUBLICATION_TARGET=job PUBLICATION_ID="$JOB_ID"
pnpm --filter @careerping/database seed:dev inspect-publication
export PUBLICATION_TOKEN='<job-reviewToken>'
PUBLICATION_DRY_RUN=true pnpm --filter @careerping/database seed:dev revoke-job
pnpm --filter @careerping/database seed:dev revoke-job

export PUBLICATION_TARGET=company PUBLICATION_ID="$COMPANY_ID"
pnpm --filter @careerping/database seed:dev inspect-publication
export PUBLICATION_TOKEN='<company-reviewToken>'
PUBLICATION_DRY_RUN=true pnpm --filter @careerping/database seed:dev revoke-company
pnpm --filter @careerping/database seed:dev revoke-company
```

Use the operation UUID to locate committed events in `audit_logs`. No-op retries do not add audit events. A failed client connection can leave the commit outcome unknown. Reinspect, check history and retry the original reviewed request if appropriate. See [authorization and concurrency](../architecture/job-collection.md#development-publication-policy).

### Verification

Use a separate test deployment with permission to create disposable `careerping_test_*`, `careerping_dev_reg_*` and `careerping_dev_pub_*` databases and a private Redis instance. Use a URI naming `careerping_test` for the test connection. The registration and publication suites append 16 random hexadecimal characters to `careerping_dev_reg_` and `careerping_dev_pub_`, respectively. Each name is 35 UTF-8 bytes, within the observed 38-byte Atlas limit. Cleanup drops only the exact generated database on a matching open connection and attempts disconnection even if the drop fails. If cleanup fails, verify the deployment and exact generated name before any manual removal. Never drop databases by prefix. The publication pipeline injects synthetic responses into the Greenhouse collector.

```bash
read -rs -p 'TEST_MONGODB_URI: ' TEST_MONGODB_URI
printf '\n'
read -rs -p 'TEST_REDIS_URL: ' TEST_REDIS_URL
printf '\n'
export TEST_MONGODB_URI TEST_REDIS_URL TEST_COLLECTION_TIMEOUT_MS=600000
unset GREENHOUSE_LIVE_SMOKE_AUTHORIZED
pnpm exec turbo run build --filter=@careerping/database --force
pnpm --filter @careerping/server exec vitest run tests/integration/database.integration.test.ts
pnpm --filter @careerping/workers exec vitest run tests/collection.integration.test.ts -t "publishes only reviewed Greenhouse fixture versions through the real queue pipeline"
pnpm exec turbo run lint --force
pnpm exec turbo run typecheck --force
pnpm exec turbo run test --force
pnpm exec turbo run build --force
pnpm --filter @careerping/web exec playwright test tests/e2e/jobs.spec.ts --workers=1
git diff --check
git diff --stat
```

## Automatic source discovery

Use one dedicated development database and private Redis instance per policy. Start with the collection roles off. The operator supplies a legally accessible JSON snapshot and stores the policy outside the repository, writable only by trusted operators. The feed must not control the policy path or permission fields. All replicas must read the same policy. The [architecture](../architecture/job-collection.md#automatic-source-discovery) describes failure and withdrawal behavior.

### Input and authorization

The catalog is a JSON array. This example describes **synthetic data only**. Never configure the real collector to poll illustrative tokens.

```json
[
  {
    "slug": "synthetic-directory-entry",
    "name": "Synthetic Directory Entry",
    "website": "https://example.invalid/",
    "careerUrl": "https://boards.greenhouse.io/synthetic-directory-entry"
  }
]
```

Only `website` is optional. Use a stable employer slug from the directory. The current adapter consumes one complete snapshot of up to the configured number of rows. Use an absolute catalog filename or an explicitly approved credential-free HTTPS JSON URL. The adapter has no authentication integration. For authenticated providers, use a separately authorized local export. Never include tokens or secrets in URLs or references.

To configure discovery-only access, run this in Bash with a genuine access reference and UTC expiry. Supply the actual catalog location. The generated policy contains no collection grants.

```bash
cd ~/Desktop/CareerPing
umask 077
mkdir -p "$HOME/.config/careerping"
export SOURCE_DISCOVERY_POLICY_FILE="$HOME/.config/careerping/discovery.json"
read -r -p 'Approved catalog location: ' CATALOG
read -r -p 'Discovery access reference: ' ACCESS_REF
read -r -p 'Discovery expiry (ISO UTC): ' ACCESS_UNTIL
export CATALOG ACCESS_REF ACCESS_UNTIL
node --input-type=module <<'JS'
import {writeFileSync} from "node:fs";
const e = process.env;
writeFileSync(e.SOURCE_DISCOVERY_POLICY_FILE, JSON.stringify({
  catalog: e.CATALOG, accessRef: e.ACCESS_REF, accessUntil: e.ACCESS_UNTIL, grants: []
}, null, 2), { flag: "wx", mode: 0o600 });
JS
```

The exclusive write protects existing policy files. Replace updates atomically on the same filesystem. References are non-secret identifiers of 1–80 letters, digits, dots, underscores or hyphens starting with an alphanumeric character. Use exactly one of these modes.

1. **Discovery only** leaves `grants` empty and omits `catalogGrant`.
2. **Individually authorized boards** populate `grants` from the trusted rights register. Each element has `slug`, `name`, `board`, `ref`, `collection`, `storage`, `expiresAt` and optional `revoked`. Identity must match the catalog. The two permissions and revocation flag are booleans. Both permissions must be true, revocation false and expiry in the future.
3. **Licensed complete snapshot** keeps `grants` empty and adds the following top-level field. Use this only with explicit permission covering collection and storage for every listed Greenhouse board. Replace the placeholders with genuine values. It requires no per-employer token input.

```json
{
  "catalogGrant": {
    "scope": "all-listed-greenhouse-boards",
    "ref": "<actual-agreement-reference>",
    "collection": true,
    "storage": true,
    "expiresAt": "<actual-ISO-UTC-expiry>",
    "revoked": false
  }
}
```

### Run and inspect

From the repository root, use the same validated development URI and Redis settings in each service terminal. Load the URI privately and verify the database path as in [registration](#register-an-authorized-greenhouse-board). Omit all manual board variables.

```bash
docker compose up -d redis
redis-cli -p 6380 ping
pnpm exec turbo run build --filter=@careerping/workers --filter=@careerping/server
export NODE_ENV=development REDIS_URL=redis://127.0.0.1:6380
export MONGODB_URI="${DEV_MONGODB_URI:?Set the dedicated development URI}"
export SOURCE_DISCOVERY_POLICY_FILE="$HOME/.config/careerping/discovery.json"
export SOURCE_DISCOVERY_INTERVAL_MS=3600000 SOURCE_DISCOVERY_BATCH_SIZE=100
SOURCE_DISCOVERY_SCHEDULER_ENABLED=true SOURCE_DISCOVERY_WORKER_ENABLED=true \
COLLECTION_SCHEDULER_ENABLED=false COLLECTION_WORKER_ENABLED=false PROCESSING_WORKER_ENABLED=false \
pnpm --filter @careerping/workers start
```

The two discovery roles may also run separately. Each process needs the trusted file. Defaults are disabled, one hour and 100 rows. Intervals range from 60000 to 86400000 ms, batch sizes from 1 to 500. Each run emits counts and elapsed milliseconds. Inspect the dedicated database without dumping grants or raw data.

```bash
pnpm --filter @careerping/database exec node --input-type=module -e '
  import {connectDB, disconnectDB, mongoUriForDatabase, SourceCandidate, Company, Source, Job} from "@careerping/database";
  try {
    const url = new URL(process.env.DEV_MONGODB_URI);
    const db = url.pathname.slice(1);
    if (!/^careerping_dev(?:_[a-z0-9_-]+)?$/i.test(db)) throw Error();
    for (const [k,v] of url.searchParams) if (k.toLowerCase() === "dbname" && v !== db) throw Error();
    const c = await connectDB(mongoUriForDatabase(url.href, db));
    if (c.name !== db) throw Error();
    console.table(await SourceCandidate.find().sort({lastDiscoveredAt:-1}).limit(50)
      .select("-_id slug board state authorization validated failure retryable expiresAt sourceId").lean());
    console.table(await Company.find().limit(50).select("slug isPublic").lean());
    console.table(await Source.find().limit(50).select("companyId provider externalKey isEnabled discoveryExpiresAt status").lean());
    console.table(await Job.aggregate([{ $group: { _id: "$sourceId", stored: { $sum: 1 } } }, { $limit: 50 }]));
  } catch { console.error("Discovery inspection failed"); process.exitCode = 1; }
  finally { await disconnectDB(); }
'
```

After verifying the enabled sources and permissions, run each service in its own terminal with the same database and Redis exports. Leave discovery running for periodic reconciliation.

```bash
COLLECTION_SCHEDULER_ENABLED=true COLLECTION_WORKER_ENABLED=true PROCESSING_WORKER_ENABLED=true \
SOURCE_DISCOVERY_SCHEDULER_ENABLED=false SOURCE_DISCOVERY_WORKER_ENABLED=false \
pnpm --filter @careerping/workers start

CLIENT_URL=http://localhost:3000 PORT=5000 pnpm --filter @careerping/server start

curl -fsS http://localhost:5000/api/v1/health
curl -fsS http://localhost:5000/api/v1/jobs
curl -fsS http://localhost:5000/api/v1/companies
```

Private jobs are absent from public responses. Follow [publication review](#publication-review) only with independent redistribution rights. To withdraw a grant, mark it revoked or remove it and verify disablement after reconciliation. For urgent action use the existing `disable-greenhouse` command with the exact company slug and board. Stopping discovery alone does not withdraw grants.

For deterministic verification, use the [isolated test exports](#verification), including `TEST_COLLECTION_TIMEOUT_MS=600000` for Atlas, and the build above.

```bash
pnpm --filter @careerping/workers exec vitest run tests/collection.integration.test.ts -t "discovers authorized"
pnpm exec turbo run lint --force
pnpm exec turbo run typecheck --force
pnpm exec turbo run test --force
pnpm exec turbo run build --force
git diff --check
git diff --stat
```
