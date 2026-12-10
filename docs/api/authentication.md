# Authentication API

**Status: proposed contract.** These business endpoints are not verified implemented. All paths below are relative to `/api/v1`. The existing scaffold health endpoint is `GET /api/v1/health`.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| POST | /auth/register | Public | Create account |
| POST | /auth/login | Public | Establish session |
| POST | /auth/refresh | Refresh credential | Rotate refresh token |
| POST | /auth/logout | Session | Revoke session |
| GET | /auth/me | User | Current identity |
| POST | /auth/forgot-password | Public | Request reset |
| POST | /auth/reset-password | Reset token | Set new password |
| GET | /auth/google | Public | Start OAuth |
| GET | /auth/google/callback | OAuth state | Complete OAuth |

## Behavior

Validate email and password; normalize email consistently. Return generic login and reset-request failures to reduce enumeration. Hash passwords and store hashed refresh/reset tokens. Set cookie attributes explicitly and protect state-changing cookie-authenticated requests against CSRF. OAuth requires state and secure account-linking rules. Never return password hashes or refresh-token records.

## Shared response convention (proposed)

```json
{"success":true,"data":{}}
```

```json
{"success":false,"message":"Validation failed","code":"VALIDATION_ERROR"}
```

Use appropriate HTTP status codes: 200/201/202 for successful operations, 400 for invalid inputs, 401 for missing or invalid authentication, 403 for forbidden actions, 404 for inaccessible/missing resources, 409 for conflicts, 429 for rate limiting, and 500 for unexpected failures. Never return internal stack traces. Finalize route paths and contracts against actual implementation and test authorization, validation and error cases.
