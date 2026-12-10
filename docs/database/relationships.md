# Database relationships

**Status:** Proposed logical relationships.

![Relationships](../assets/database.svg)

Company owns many Sources and Jobs; Source owns many Jobs and SourceLogs. User owns one Preference document (initial design), many JobMatches, SavedJobs and Applications. Job participates in many user matches. Notification belongs to a user and job or match; deliveries belong to a notification. References are not automatically enforced by MongoDB: validate ownership and existence in services, and design deletion/deactivation policies explicitly.

Prefer soft deactivation of companies and sources to destructive cascades. Keep job history according to retention requirements. Define privacy deletion for users, tokens, subscriptions and related personal data. Never run destructive cleanup against Atlas without verifying the database and scope.
