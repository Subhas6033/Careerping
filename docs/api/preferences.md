# Preferences API

**Status: proposed contract.** These business endpoints are not verified implemented. All paths below are relative to `/api/v1`. The existing scaffold health endpoint is `GET /api/v1/health`.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | /preferences | User | Read own preferences |
| PUT | /preferences | User | Replace own preferences |
| GET | /jobs/matches | User | Personalized matches |

## Behavior

Validate arrays, enum values, salary/currency, experience and threshold (0–100). Derive user ID from authenticated context, not request body. Define whether missing fields reset values on PUT. On preference changes, schedule bounded recomputation; do not synchronously scan all jobs. Register the static matches route before a dynamic jobId route if needed.

## Shared response convention (proposed)

```json
{"success":true,"data":{}}
```

```json
{"success":false,"message":"Validation failed","code":"VALIDATION_ERROR"}
```

Use appropriate HTTP status codes: 200/201/202 for successful operations, 400 for invalid inputs, 401 for missing or invalid authentication, 403 for forbidden actions, 404 for inaccessible/missing resources, 409 for conflicts, 429 for rate limiting, and 500 for unexpected failures. Never return internal stack traces. Finalize route paths and contracts against actual implementation and test authorization, validation and error cases.
