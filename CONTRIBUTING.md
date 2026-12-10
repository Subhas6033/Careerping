# Contributing to CareerPing

Use the existing pnpm monorepo and feature boundaries. Create a focused branch; avoid unrelated changes. Follow strict TypeScript, NodeNext ESM imports (`.js` where required), thin controllers, shared repositories and browser-safe shared contracts. Review current interfaces before editing them.

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Add tests for new behavior, including validation, permissions, concurrency and failure handling. Use mocks/fixtures for third-party requests. Update API/schema docs and DEVELOPMENT_PROGRESS.md when behavior changes. Never commit actual environment files or credentials. Review diffs before staging; do not overwrite existing working files without checking them.

Pull requests should describe changes, verification results, migration/security implications and known limitations. Do not claim a command passed unless it was run.
