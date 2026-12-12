# CareerPing web

The discovery routes are `/dashboard`, `/jobs`, `/jobs/[jobId]`, `/companies`, and `/companies/[companyId]`. Server Components render route shells and Suspense boundaries. The interactive feeds and details use TanStack Query to fetch the public API through the existing Axios client. Feature code lives in `src/features/jobs` and `src/features/companies`. Shared discovery controls live in `src/components/common`.

## Run locally

From the workspace root, set `DEV_MONGODB_URI` securely to a dedicated transaction-capable database named `careerping_dev` or `careerping_dev_*`. Use the same database for the API.

```bash
docker compose up -d redis
pnpm exec turbo run build --filter=@careerping/server
NODE_ENV=development pnpm --filter @careerping/database seed:dev

export MONGODB_URI="$DEV_MONGODB_URI"
export CLIENT_URL=http://localhost:3000
export REDIS_URL=redis://127.0.0.1:6380
pnpm --filter @careerping/server start
```

In another terminal:

```bash
NEXT_PUBLIC_API_URL=http://localhost:5000/api/v1 pnpm --filter @careerping/web dev
```

Open [Discover jobs](http://localhost:3000/jobs). `NEXT_PUBLIC_API_URL` is the public browser API base with `/api/v1` included. Next.js embeds it at build time for production. The development seed is idempotent, labels its synthetic fixtures, leaves sources disabled, and includes private and expired test cases. Synthetic job details suppress application actions.

## Discovery behavior

- List query keys include the resource, scope, validated filter values, sort, page size and cursor. Detail keys include a normalized resource ID. API envelopes and DTOs are checked with browser-safe shared Zod schemas.
- Keyword input waits 350 ms before committing to URL history. Job filters use the backend's supported parameters. Date controls submit inclusive UTC calendar-day boundaries. Filter and sort changes clear the cursor. Browser back and forward restore both the filters and the page.
- Each cursor navigation replaces one bounded page of results. The UI uses the API's optional `nextCursor` and exposes a way back to the first results. It does not calculate page numbers or totals.
- Axios receives TanStack Query's cancellation signal. Public queries are fresh for 30 seconds and inactive entries are collected after two minutes. Network and server failures get one automatic retry. Rate limits and permanent client errors require user action.
- API calls run in the browser. The production build needs no running CareerPing API. The frontend inherits the API's publication policy, and an active job may already be closed at the provider.

## Test

```bash
pnpm --filter @careerping/web test
pnpm --filter @careerping/web exec playwright install chromium
pnpm --filter @careerping/web exec playwright test tests/e2e/jobs.spec.ts
```

The browser suite intercepts the HTTP requests and supplies deterministic fixture responses. Vitest and Testing Library cover debounced search, cursor controls, and outbound URL validation. For an end-to-end data-path check, start both apps using the isolated seed above. See the [public API contract](../../docs/api/jobs.md).
