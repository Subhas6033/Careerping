# Architecture overview

**Status:** Target design; foundation is running, business pipeline pending.

![Architecture](../assets/architecture.svg)

CareerPing is a modular monolith with separate worker processes. The web application uses the API, not the database. The API owns HTTP boundaries; worker processes own asynchronous tasks. Shared packages provide reusable contracts and infrastructure.

| Boundary | Responsibility | Dependency rule |
| --- | --- | --- |
| Web | Presentation, server/client state, forms | Browser-safe shared contracts only in client code |
| API | Authentication, authorization, query/command services | Reuse database and queue packages |
| Workers | Scheduled collection, matching, delivery | Reuse provider adapters and persistence |
| Database | Models, indexes, repositories | No dependency on applications |
| Queues | Payloads, producers, queue lifecycle | No dependency on application modules |

Use `@careerping/` workspace dependencies. Avoid circular dependencies. Keep external API payloads separate from normalized domain records. Do not create extra services until a demonstrated scaling or isolation need exists.
