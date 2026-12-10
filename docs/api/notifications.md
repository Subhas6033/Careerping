# Notifications API

**Status: proposed contract.** These business endpoints are not verified implemented. All paths below are relative to `/api/v1`. The existing scaffold health endpoint is `GET /api/v1/health`.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | /notifications | User | Own notification history |
| PATCH | /notifications/:id/read | Owner | Mark read |
| POST | /notifications/read-all | User | Mark own notifications read |
| POST | /subscriptions/push | User | Register push endpoint |
| DELETE | /subscriptions/push/:id | Owner | Remove endpoint |
| POST | /subscriptions/telegram/link | User | Generate linking challenge |

## Behavior

Use authenticated ownership checks and bounded pagination. Do not accept arbitrary destinations for another account. Verify Telegram linking using short-lived one-time challenges. Store push endpoints and tokens as sensitive data. Socket.IO clients authenticate and join only authorized user rooms; reconnecting clients fetch durable history.

## Shared response convention (proposed)

```json
{"success":true,"data":{}}
```

```json
{"success":false,"message":"Validation failed","code":"VALIDATION_ERROR"}
```

Use appropriate HTTP status codes: 200/201/202 for successful operations, 400 for invalid inputs, 401 for missing or invalid authentication, 403 for forbidden actions, 404 for inaccessible/missing resources, 409 for conflicts, 429 for rate limiting, and 500 for unexpected failures. Never return internal stack traces. Finalize route paths and contracts against actual implementation and test authorization, validation and error cases.
