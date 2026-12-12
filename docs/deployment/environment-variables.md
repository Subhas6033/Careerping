# Environment variables

Use existing `.env.example` files and actual Zod config as authoritative. The table distinguishes known setup from proposed feature settings; names for pending integrations may change.

| Scope             | Variable                                                                                          | Example / meaning                                                                                          | Status                                 |
| ----------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Root              | REDIS_PORT                                                                                        | 6380                                                                                                       | Current                                |
| API, workers      | MONGODB_URI                                                                                       | mongodb+srv://USERNAME:PASSWORD@CLUSTER.mongodb.net/careerping                                             | Current                                |
| API, workers      | REDIS_URL                                                                                         | redis://127.0.0.1:6380                                                                                     | Current                                |
| API, workers      | NODE_ENV                                                                                          | development                                                                                                | Current                                |
| API               | PORT                                                                                              | 5000                                                                                                       | Current                                |
| API               | CLIENT_URL                                                                                        | http://localhost:3000                                                                                      | Current                                |
| API               | LOG_LEVEL                                                                                         | debug                                                                                                      | Current                                |
| Workers           | COLLECTION_CONCURRENCY / PROCESSING_CONCURRENCY / MATCHING_CONCURRENCY / NOTIFICATION_CONCURRENCY | 2 / 4 / 5 / 5                                                                                              | Initial config defaults                |
| Workers           | DEFAULT_POLLING_INTERVAL_MS                                                                       | 300000                                                                                                     | Initial config default                 |
| API               | JWT_ACCESS_SECRET / JWT_REFRESH_SECRET                                                            | Separate generated secrets                                                                                 | Planned                                |
| API               | GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET                                                           | OAuth credentials                                                                                          | Planned                                |
| Workers           | TELEGRAM_BOT_TOKEN / RESEND_API_KEY                                                               | Provider credentials                                                                                       | Planned                                |
| Workers           | VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT                                              | Web Push config                                                                                            | Planned                                |
| Local development | DEV_MONGODB_URI                                                                                   | Dedicated database named `careerping_dev` or `careerping_dev_*`; required by the explicit seed command     | Current for core DB fixtures           |
| Tests             | TEST_MONGODB_URI                                                                                  | Dedicated database named `careerping_test` or `careerping_test_*`; required for database integration tests | Current for database integration tests |

Keep secrets in server and worker `.env`, never frontend `NEXT_PUBLIC_*`. Set `NEXT_PUBLIC_API_URL` to the public Express API base including `/api/v1`. Local development defaults to `http://localhost:5000/api/v1`. Next.js embeds this value into the production browser bundle at build time. URL-encode Atlas credentials and keep TLS enabled. Containers on a shared network should use `redis://redis:6379` when the service is named redis; host-based development uses 6380. Validate required settings at startup and redact values from logs.

Verify ignore rules with `git check-ignore .env apps/server/.env apps/workers/.env apps/web/.env.local`. Do not commit secret examples, tokens or database exports.

The seed command reads only `DEV_MONGODB_URI`; it will not fall back to the application `MONGODB_URI`. Database integration tests read only `TEST_MONGODB_URI`, validate its database name, and append a unique run suffix. Never point either variable at the shared `careerping` application database. Do not add TLS-disable options to Atlas URIs.

## Collection worker configuration

Worker settings are read by `@careerping/workers` and documented in `apps/workers/.env.example`. Enable roles with the literal value `true`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `MONGODB_URI` | Required | MongoDB connection for active roles. Use a transaction-capable replica set or sharded deployment. |
| `REDIS_URL` | Required | Private Redis connection. Local Compose binds to `127.0.0.1:6380`. |
| `COLLECTION_SCHEDULER_ENABLED` | `false` | Enable durable scheduling and recovery. |
| `COLLECTION_WORKER_ENABLED` | `false` | Enable collection job consumption. |
| `PROCESSING_WORKER_ENABLED` | `false` | Enable processing job consumption. |
| `COLLECTION_SCHEDULER_INTERVAL_MS` | `5000` | Delay between scheduler ticks. |
| `COLLECTION_SCHEDULER_BATCH_SIZE` | `10` | Cap sources visited per tick. |
| `COLLECTION_CONCURRENCY` | `2` | Per-process collection concurrency. |
| `PROCESSING_CONCURRENCY` | `4` | Per-process processing concurrency. |
| `COLLECTION_MAX_RETRIES` | `3` | Total collection attempts including the first execution. |
| `PROCESSING_MAX_RETRIES` | `4` | Total processing attempts including the first execution. |
| `QUEUE_RETRY_BACKOFF_MS` | `3000` | Initial exponential retry delay. |
| `QUEUE_RETENTION_COUNT` | `5000` | Per-queue count limit for each terminal job state. |
| `QUEUE_RETENTION_SECONDS` | `86400` | Age limit for completed and failed jobs. |
| `WORKER_SHUTDOWN_TIMEOUT_MS` | `60000` | Total signal handling and shutdown budget. |
| `TEST_REDIS_URL` | Unset | Opt into Redis integration tests. |
| `TEST_MONGODB_URI` | Unset | Opt into MongoDB integration tests. Use a dedicated database name starting with `careerping_test`. |
| `TEST_COLLECTION_TIMEOUT_MS` | `90000` | Per-run budget for the repeated 727-job fixture. Integer range 30,000–900,000 ms. Set to 600,000 for Atlas. |

The large-board Vitest deadline is twice the configured per-run budget plus 90,000 ms for queue readiness, dispatch recovery, finalization checks, diagnostics, and worker cleanup. MongoDB suite hooks have separate 30-second budgets. `TEST_GREENHOUSE_FIXTURE_TIMEOUT_MS` remains a fallback. `TEST_COLLECTION_TIMEOUT_MS` takes precedence when both are set. Turbo forwards both in strict mode and test caching is disabled. The production 30-minute collection window and the opt-in live smoke budget are separate.

## Greenhouse limits and development commands

| Variable | Default | Purpose |
| --- | --- | --- |
| `GREENHOUSE_REQUEST_TIMEOUT_MS` | `12000` | End-to-end attempt deadline including admission, DNS and response transfer |
| `GREENHOUSE_MAX_RESPONSE_BYTES` | `16777216` | Maximum identity-encoded response bytes, hard ceiling 32 MiB |
| `GREENHOUSE_PROVIDER_CONCURRENCY` | `2` | Per-process provider attempt slots, including rate-limit waiters |
| `GREENHOUSE_REQUESTS_PER_MINUTE` | `12` | Per-process request starts, evenly spaced |
| `GREENHOUSE_MAX_JOBS` | `1500` | Raw board record limit, hard ceiling 2,500 |
| `DEV_MONGODB_URI` | Unset | Dedicated development MongoDB for source commands and live smoke isolation |
| `GREENHOUSE_BOARD_TOKEN` | Unset | Operator-supplied board URL token for source commands and smoke |
| `GREENHOUSE_COMPANY_SLUG` | Unset | Explicit development company identity |
| `GREENHOUSE_BOARD_AUTHORIZED` | Unset | Set to `true` for registration and enablement only with explicit authorization to collect and store the board content |
| `GREENHOUSE_LIVE_SMOKE_AUTHORIZED` | Unset | Set to `true` only with explicit authorization for live requests |
| `GREENHOUSE_COMPANY_NAME` | Unset | Required for registration and isolated live smoke. Registration reuse requires an exact trimmed match |
| `GREENHOUSE_SMOKE_REDIS_URL` | Unset | Private Redis URL for the isolated live smoke |

| GREENHOUSE_SMOKE_MAX_JOBS | 1500 | Optional live smoke raw-record cap, range 1–2,500 |
| GREENHOUSE_SMOKE_MAX_RESPONSE_BYTES | 16777216 | Optional live smoke response ceiling, range 1 KiB–32 MiB |
| GREENHOUSE_SMOKE_POLL_SECONDS | 120 | Minimum delay after the first run, range 60–300 seconds within the authorized budget |
| GREENHOUSE_SMOKE_RUN_TIMEOUT_MS | 600000 | Per-run collection and processing budget, range 120,000–600,000 ms, measured from the due time after waiting for the source poll |

## Development publication operator

Use the [operator runbook](local-development.md#publication-review) in a private shell. Only `NODE_ENV=development` and a dedicated `DEV_MONGODB_URI` are accepted. None of these inputs belong in browser configuration.

| Variable | Meaning |
| --- | --- |
| `PUBLICATION_TARGET` | Inspection requires `company` or `job`. Other commands derive the target type from their name. |
| `PUBLICATION_ID` | Single target, 24 hexadecimal ObjectId digits |
| `PUBLICATION_OPERATOR` | Required for mutations and their previews. ASCII alphanumeric first, then letters, digits, dots, underscores or hyphens, up to 80 characters |
| `PUBLICATION_REF` | Required redistribution reference for single approval. Use an opaque internal ID, 2–120 characters, same alphabet as operator plus colon |
| `PUBLICATION_REASON` | Required revocation reason code, same syntax as reference |
| `PUBLICATION_HASH` | Persisted job content SHA-256 from the inspected review, 64 lowercase hex digits |
| `PUBLICATION_TOKEN` | Review generation digest from inspection for single approvals and revocations, 64 lowercase hex digits. This is a concurrency check, not a credential. |
| `PUBLICATION_DRY_RUN` | Optional exact `true` or `false`. Defaults to false. Inspection always runs read-only. |
| `PUBLICATION_REVIEWS` | JSON array of 1–20 distinct objects containing `id`, `hash`, `reviewToken` and `authorizationRef`, up to 16,384 characters total |

Never put credentials, agreement text, personal data or URLs in a reference, operator ID or reason. Use a nonsecret code that resolves in your restricted records system. Collection authorization flags do not confer publication rights.
