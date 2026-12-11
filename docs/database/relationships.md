# Core database relationships

![Relationships](../assets/database.svg)

```mermaid
erDiagram
  COMPANY ||--o{ SOURCE : configures
  COMPANY ||--o{ JOB : owns
  SOURCE ||--o{ JOB : discovers
  SOURCE ||--o{ SOURCE_LOG : runs
```

`Source.companyId` and `Job.companyId` reference `Company`; `Job.sourceId` and `SourceLog.sourceId` reference `Source`. The job repository checks that a source belongs to the supplied company before writing. MongoDB does not enforce foreign keys, so direct model writes should remain limited to migrations and tests. Company and source removal is represented by deactivation; no destructive cascade is implemented.

Other user and notification relationships shown in the broader logical database diagram remain future-phase models and are outside this persistence implementation.
