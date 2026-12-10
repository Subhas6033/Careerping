# Jobs API

**Status: proposed contract.** These business endpoints are not verified implemented. All paths below are relative to `/api/v1`. The existing scaffold health endpoint is `GET /api/v1/health`.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | /jobs | User (proposed) | Browse active jobs |
| GET | /jobs/:jobId | User | Job detail |
| GET | /companies | User | Company directory |
| GET | /companies/:companyId | User | Company detail |
| GET | /saved-jobs | User | Own saved jobs |
| POST | /saved-jobs | User | Save job |
| DELETE | /saved-jobs/:jobId | User | Remove own saved job |
| GET | /applications | User | Own application tracker |
| POST | /applications | User | Record application |
| PATCH | /applications/:id | Owner | Update application status |

## Behavior

Proposed job filters: q, companyId, workMode, employmentType, location, cursor and limit. Validate IDs and enforce a bounded limit (e.g. 100 maximum). Use stable cursor sorting on firstSeenAt and _id. Do not accept raw MongoDB operators from the client. Saved-job creation must be idempotent. Application tracking is user-managed, not automated submission.

## Shared response convention (proposed)

```json
{"success":true,"data":{}}
```

```json
{"success":false,"message":"Validation failed","code":"VALIDATION_ERROR"}
```

Use appropriate HTTP status codes: 200/201/202 for successful operations, 400 for invalid inputs, 401 for missing or invalid authentication, 403 for forbidden actions, 404 for inaccessible/missing resources, 409 for conflicts, 429 for rate limiting, and 500 for unexpected failures. Never return internal stack traces. Finalize route paths and contracts against actual implementation and test authorization, validation and error cases.
