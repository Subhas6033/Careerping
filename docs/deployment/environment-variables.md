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

Keep secrets in server and worker `.env`, never frontend `NEXT_PUBLIC_*`. The web app uses only public API configuration; check its existing variable names before setting them. URL-encode Atlas credentials and keep TLS enabled. Containers on a shared network should use `redis://redis:6379` when the service is named redis; host-based development uses 6380. Validate required settings at startup and redact values from logs.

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
