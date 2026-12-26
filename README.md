# MKConnect

A modular, multi-tenant integration platform with REST and MCP interfaces.

## Workspace

- `apps/web` — Next.js dashboard
- `apps/api` — HTTP API
- `apps/mcp-gateway` — MCP server and tool gateway
- `apps/worker` — asynchronous jobs
- `packages/database` — Drizzle schemas and migrations for PostgreSQL and SQLite
- `packages/auth` — shared authentication contracts
- `packages/schemas` — shared Zod validation schemas
- `packages/ui` — shared React UI

Requires Node.js 22+ and pnpm 10+. Install with `corepack enable && pnpm install`; copy `.env.example` to `.env`; start with `pnpm dev`.

Generate migrations separately: `pnpm db:generate:pg` and `pnpm db:generate:sqlite`. Apply locally with the matching Drizzle config. Never run local migration commands against production.
