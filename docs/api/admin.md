# Administration API

**Status: proposed contract.** These business endpoints are not verified implemented. All paths below are relative to `/api/v1`. The existing scaffold health endpoint is `GET /api/v1/health`.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | /admin/sources | Admin | Source inventory |
| POST | /admin/sources | Admin | Create source |
| PATCH | /admin/sources/:id | Admin | Update source |
| POST | /admin/sources/:id/collect | Admin | Request collection |
| GET | /admin/sources/:id/logs | Admin | Run history |
| GET | /admin/queues | Admin | Queue summaries |
| GET | /admin/workers | Admin | Worker health |
| GET | /admin/audit-logs | Admin | Audit history |

## Behavior

Administrative mutations require explicit role checks and audit records. Validate provider/board configuration; prevent SSRF by restricting outbound hosts, redirects and address ranges. Manual collection enqueues a task and returns 202 when accepted, not a claim of completed collection. Never expose secrets, full queue payloads or raw connection strings. Rate-limit expensive actions.

## Shared response convention (proposed)

```json
{"success":true,"data":{}}
```

```json
{"success":false,"message":"Validation failed","code":"VALIDATION_ERROR"}
```

Use appropriate HTTP status codes: 200/201/202 for successful operations, 400 for invalid inputs, 401 for missing or invalid authentication, 403 for forbidden actions, 404 for inaccessible/missing resources, 409 for conflicts, 429 for rate limiting, and 500 for unexpected failures. Never return internal stack traces. Finalize route paths and contracts against actual implementation and test authorization, validation and error cases.
