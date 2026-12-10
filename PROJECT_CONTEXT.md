# CareerPing project context

Developer: Subhas Mondal. Linux repository: `~/Desktop/CareerPing`. See [README](README.md), [architecture](docs/architecture/overview.md) and [progress](DEVELOPMENT_PROGRESS.md).

Act as a senior full-stack engineer and mentor. Preserve the existing monorepo, stack and working functionality. Use exact paths, full updated files when requested, pnpm filter commands, Linux shell commands, strict TypeScript and NodeNext ESM. Shared libraries generate declarations; server/workers do not. Preserve explicit Express type annotation, Node types and Next.js `next typegen && tsc --noEmit`. Keep shared contracts browser-safe. Review existing code before changing shared interfaces. Explain decisions, avoid unnecessary scaffolding, and provide tests and verification commands.

Local API port 5000, web 3000, Redis 6380 (Docker internal 6379); native Redis 6379 remains untouched. MongoDB Atlas only, database careerping. Do not disable TLS or expose credentials. Use real evidence for completion status. Planned UI: accessible, responsive Shadcn/Tailwind SaaS interface with light/dark mode and loading/empty/error states.

Current priority: database models, repositories and first working collection pipeline; then auth, matching, notifications, frontend and production readiness.
