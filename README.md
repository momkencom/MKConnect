# MKConnect

MKConnect is a multi-tenant integration platform with a REST API, an MCP gateway, a Next.js dashboard shell, and a maintenance worker.

## Workspace

- `apps/web` — Next.js dashboard for session sign-in, API-key management, gateway and MCP registry lifecycle, tool schema versioning, and audit activity
- `apps/api` — authentication, API-key, gateway, MCP-server, and tool-catalog REST API
- `apps/mcp-gateway` — authenticated Streamable HTTP MCP endpoint
- `apps/worker` — SQLite-backed durable job processing and retention cleanup
- `packages/database` — Drizzle ORM SQLite schema, client, and migrations
- `packages/auth` — API-key generation, token hashing, and password primitives
- `packages/schemas` — shared Zod input contracts
- `packages/ui` — shared React UI primitives

Requires Node.js 22+ and pnpm 10+.

## Local setup

```sh
corepack enable
pnpm install
cp .env.example .env
```

Create and migrate the SQLite database:

~~~sh
pnpm db:migrate
~~~

The default database file is .data/mkconnect.sqlite. Set SQLITE_DATABASE_PATH to an absolute path for deployments; relative paths are resolved from the repository root. All services (API, MCP gateway, and worker) must point to the same persistent SQLite file. WAL mode, foreign keys, and a 5-second busy timeout are enabled by the shared client. Back up the database using SQLite's online backup mechanism or a quiesced copy of the database and its WAL state; do not copy only the main file while writers are active.

Set WEB_ORIGIN to the dashboard origin and NEXT_PUBLIC_API_URL to the API base URL. The API enables credentialed CORS only for WEB_ORIGIN. Start all development services with pnpm dev. The API defaults to port 4000, the MCP gateway to 4100, and the web app to its Next.js default. The worker polls the durable SQLite job queue and schedules maintenance cleanup at WORKER_CLEANUP_INTERVAL_MS (minimum 60 seconds). Queue claims use SQLite BEGIN IMMEDIATE transactions, leases, idempotency keys, and bounded exponential retry delays.

## Durable jobs

The database package exports enqueueJob, claimJobs, heartbeatJob, completeJob, and failJob. Jobs are persisted with JSON payload/result fields, queue names, attempt limits, lease ownership, and availability timestamps. The worker claims batches with configurable concurrency, recovers expired leases, and retries failures with capped exponential backoff. Delivery is at-least-once, so handlers must be idempotent; long-running handlers must renew their leases. This is a single-host queue backed by a local persistent SQLite file, not a cross-host message broker. The initial worker handler is maintenance.cleanup; application-specific tool execution handlers will be added in the execution-engine phase. No public job-enqueue HTTP endpoint is exposed yet.

## API overview

### Browser session authentication

- `POST /auth/register`
- `POST /auth/login`
- `GET /auth/me`
- `POST /auth/logout`

Sessions are opaque random tokens stored as SHA-256 digests. The browser cookie is HttpOnly, SameSite Strict, and Secure in production.

### API keys

Use a browser session cookie to manage keys:

- `GET /api-keys`
- `POST /api-keys` — returns the raw `mk_live_...` token once
- `DELETE /api-keys/:id`

Only the digest and public prefix are stored. Scope examples include `gateways:read`, `gateways:write`, `servers:read`, `servers:write`, `tools:read`, `tools:write`, `mcp:connect`, `audit:read`, and `*` (wildcard; grant only to trusted automation).

### Gateway and catalog management

Use `Authorization: Bearer <api-key>`:

- `GET|POST /v1/gateways` (`gateways:read` / `gateways:write`)
- `DELETE /v1/gateways/:id` (`gateways:write`)
- `GET|POST /v1/gateways/:gatewayId/servers` (`servers:read` / `servers:write`)
- `DELETE /v1/gateways/:gatewayId/servers/:id` (`servers:write`)
- `PUT|DELETE /v1/gateways/:gatewayId/servers/:serverId/credentials` (`servers:write`) — configure/remove a static upstream bearer credential
- `GET|POST /v1/gateways/:gatewayId/servers/:serverId/tools` (`tools:read` / `tools:write`)
- `DELETE /v1/gateways/:gatewayId/servers/:serverId/tools/:toolId` (`tools:write`)
- `GET|POST /v1/gateways/:gatewayId/servers/:serverId/tools/:toolId/schemas` (`tools:read` / `tools:write`) — list versions and activate a new schema version
- `GET /v1/audit-logs?limit=50` (`audit:read`, limit 1–100) — read the caller’s audit feed

All gateway, server, and tool operations enforce owner scoping. Tool creation stores schema version 1; schema updates atomically deactivate the previous version, insert the next version, and update the active tool schema. Mutations write audit events. MCP server endpoints are stored as metadata; the API does not fetch or probe supplied endpoints. Upstream bearer credentials are encrypted with AES-256-GCM before being stored in the server auth configuration. Set `MCP_CREDENTIALS_ENCRYPTION_KEY` to the same randomly generated 32-byte base64url key in both the API and MCP gateway services; generate one with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. The key is not stored in the database. Losing or rotating it without a migration/re-encryption procedure makes existing credentials unreadable. Only static bearer authentication is supported; never put credentials in endpoint URLs. Deleting a gateway or MCP server cascades to its child resources through the database foreign keys; deleting a tool also removes its schema history. These destructive actions should be treated as irreversible.

## MCP gateway status

The gateway exposes `/health` and `/mcp/:gatewaySlug` using the MCP Streamable HTTP transport. Requests require a bearer API key with `mcp:connect` (or `*`) and gateway ownership. The MCP surface provides `mkconnect.list_servers` and `mkconnect.list_tools` for catalog discovery. Registered upstream tools are proxied over Streamable HTTP or legacy SSE only when their endpoint uses HTTPS and its exact hostname is listed in `MCP_ALLOWED_HOSTS` (comma-separated). Redirects are rejected and each upstream invocation has a 30-second timeout. The allowlist is an operator trust boundary; production deployments should also enforce network-level egress controls that deny private and link-local destinations. Per-server static bearer credentials are supported and are decrypted only by the gateway at invocation time. OAuth and custom authentication schemes are not supported yet. Legacy SSE is supported for compatibility; stdio is rejected until managed local-process execution is implemented.

## Worker retention policy

The worker periodically removes expired sessions, API keys revoked more than 30 days ago, and audit events older than 365 days. Configure the cadence with `WORKER_CLEANUP_INTERVAL_MS` (default `900000`). It does not process user tool invocations or external jobs yet.

## Database safety

Migration generation and application are separate operations. Do not run migration commands against production without an explicit deployment plan, backup, and approval. The application startup does not automatically apply migrations.
