## Summary
Describe the changes and why they are needed.

## Related Issues
Closes #

## Type of Change
- [ ] feat: New feature
- [ ] fix: Bug fix
- [ ] refactor: Code refactoring
- [ ] perf: Performance improvement
- [ ] docs: Documentation
- [ ] test: Tests
- [ ] ci: CI/CD changes
- [ ] chore: Maintenance/configuration
- [ ] Breaking change

## Affected Workspaces
- [ ] apps/web
- [ ] apps/server
- [ ] apps/workers
- [ ] packages/database
- [ ] packages/redis
- [ ] packages/queues
- [ ] packages/collectors
- [ ] packages/matching
- [ ] packages/notifications
- [ ] packages/shared
- [ ] packages/logger
- [ ] packages/config
- [ ] Shared TypeScript/ESLint configuration
- [ ] Infrastructure / documentation

## Changes Made
-

## Technical Impact
- API contracts:
- Database schema/indexes/migrations:
- Queue payloads/retries/idempotency:
- Environment variables:
- Security/authorization:
- Performance:
- Breaking changes and rollback plan:

Write N/A where not applicable.

## Testing and Verification
Mark only checks actually executed; explain skipped or failing checks.
- [ ] `pnpm typecheck`
- [ ] `pnpm build`
- [ ] `pnpm lint`
- [ ] `pnpm test`
- [ ] Relevant integration/E2E tests
- [ ] Manual runtime verification

### Test Results
```text
Paste relevant test output here.
```

## Screenshots / Workflow Diagrams
For UI or architecture changes, attach relevant before/after images.

## Deployment Notes
Describe configuration, migrations, deployment order or rollback steps.

## Reviewer Checklist
- [ ] Existing architecture and unrelated functionality preserved.
- [ ] TypeScript types and shared package boundaries respected.
- [ ] Validation, error handling and logging considered.
- [ ] No credentials or sensitive data committed.
- [ ] Concurrency, idempotency and retries considered where relevant.
- [ ] Documentation and environment examples updated where needed.
- [ ] No unrelated changes or generated artifacts included.

## Additional Notes
