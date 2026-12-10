# Environment variables

Use existing `.env.example` files and actual Zod config as authoritative. The table distinguishes known setup from proposed feature settings; names for pending integrations may change.

| Scope | Variable | Example / meaning | Status |
| --- | --- | --- | --- |
| Root | REDIS_PORT | 6380 | Current |
| API, workers | MONGODB_URI | mongodb+srv://USERNAME:PASSWORD@CLUSTER.mongodb.net/careerping | Current |
| API, workers | REDIS_URL | redis://127.0.0.1:6380 | Current |
| API, workers | NODE_ENV | development | Current |
| API | PORT | 5000 | Current |
| API | CLIENT_URL | http://localhost:3000 | Current |
| API | LOG_LEVEL | debug | Current |
| Workers | COLLECTION_CONCURRENCY / PROCESSING_CONCURRENCY / MATCHING_CONCURRENCY / NOTIFICATION_CONCURRENCY | 5 / 10 / 5 / 5 | Initial config defaults |
| Workers | DEFAULT_POLLING_INTERVAL_MS | 300000 | Initial config default |
| API | JWT_ACCESS_SECRET / JWT_REFRESH_SECRET | Separate generated secrets | Planned |
| API | GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET | OAuth credentials | Planned |
| Workers | TELEGRAM_BOT_TOKEN / RESEND_API_KEY | Provider credentials | Planned |
| Workers | VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT | Web Push config | Planned |

Keep secrets in server and worker `.env`, never frontend `NEXT_PUBLIC_*`. The web app uses only public API configuration; check its existing variable names before setting them. URL-encode Atlas credentials and keep TLS enabled. Containers on a shared network should use `redis://redis:6379` when the service is named redis; host-based development uses 6380. Validate required settings at startup and redact values from logs.

Verify ignore rules with `git check-ignore .env apps/server/.env apps/workers/.env apps/web/.env.local`. Do not commit secret examples, tokens or database exports.
