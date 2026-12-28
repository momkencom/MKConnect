import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

const id = () => text('id').primaryKey().$defaultFn(() => crypto.randomUUID());
const createdAt = () => integer('created_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(() => new Date());
const updatedAt = () => integer('updated_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(() => new Date());
const jsonText = <T extends Record<string, unknown> | string[]>(name: string) => text(name, { mode: 'json' }).$type<T>();

export const users = sqliteTable('users', {
  id: id(), email: text('email').notNull(), name: text('name'), passwordHash: text('password_hash'),
  role: text('role').notNull().default('member'), status: text('status').notNull().default('active'),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [uniqueIndex('users_email_uq').on(sql`lower(${t.email})`)]);

export const sessions = sqliteTable('sessions', {
  id: id(), userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(), expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  ipAddress: text('ip_address'), userAgent: text('user_agent'), createdAt: createdAt(),
}, (t) => [index('sessions_user_id_idx').on(t.userId), index('sessions_expires_at_idx').on(t.expiresAt)]);

export const apiKeys = sqliteTable('api_keys', {
  id: id(), userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(), keyPrefix: text('key_prefix').notNull(), keyHash: text('key_hash').notNull().unique(),
  scopes: jsonText<string[]>('scopes').notNull().default([]),
  lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }), expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
  revokedAt: integer('revoked_at', { mode: 'timestamp_ms' }), createdAt: createdAt(),
}, (t) => [index('api_keys_user_id_idx').on(t.userId), index('api_keys_prefix_idx').on(t.keyPrefix)]);

export const gateways = sqliteTable('gateways', {
  id: id(), ownerUserId: text('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
  name: text('name').notNull(), slug: text('slug').notNull().unique(), status: text('status').notNull().default('active'),
  config: jsonText<Record<string, unknown>>('config').notNull().default({}), createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [index('gateways_owner_user_id_idx').on(t.ownerUserId)]);

export const mcpServers = sqliteTable('mcp_servers', {
  id: id(), gatewayId: text('gateway_id').notNull().references(() => gateways.id, { onDelete: 'cascade' }),
  name: text('name').notNull(), slug: text('slug').notNull(), endpointUrl: text('endpoint_url'),
  transport: text('transport').notNull().default('streamable-http'), status: text('status').notNull().default('active'),
  authConfig: jsonText<Record<string, unknown>>('auth_config').notNull().default({}), createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [uniqueIndex('mcp_servers_gateway_slug_uq').on(t.gatewayId, t.slug), index('mcp_servers_gateway_id_idx').on(t.gatewayId)]);

export const tools = sqliteTable('tools', {
  id: id(), mcpServerId: text('mcp_server_id').notNull().references(() => mcpServers.id, { onDelete: 'cascade' }),
  name: text('name').notNull(), description: text('description'), inputSchema: jsonText<Record<string, unknown>>('input_schema').notNull().default({}),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true), createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [uniqueIndex('tools_server_name_uq').on(t.mcpServerId, t.name), index('tools_mcp_server_id_idx').on(t.mcpServerId)]);

export const toolSchemas = sqliteTable('tool_schemas', {
  id: id(), toolId: text('tool_id').notNull().references(() => tools.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(), schema: jsonText<Record<string, unknown>>('schema').notNull(),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(false), createdAt: createdAt(),
}, (t) => [uniqueIndex('tool_schemas_tool_version_uq').on(t.toolId, t.version), index('tool_schemas_tool_active_idx').on(t.toolId, t.isActive)]);

export const auditLogs = sqliteTable('audit_logs', {
  id: id(), actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  action: text('action').notNull(), resourceType: text('resource_type').notNull(), resourceId: text('resource_id'),
  ipAddress: text('ip_address'), userAgent: text('user_agent'), metadata: jsonText<Record<string, unknown>>('metadata').notNull().default({}),
  createdAt: createdAt(),
}, (t) => [index('audit_logs_actor_created_idx').on(t.actorUserId, t.createdAt), index('audit_logs_resource_idx').on(t.resourceType, t.resourceId), index('audit_logs_created_at_idx').on(t.createdAt)]);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

export const jobs = sqliteTable('jobs', {
  id: id(),
  queue: text('queue').notNull().default('default'),
  type: text('type').notNull(),
  payload: jsonText<Record<string, unknown>>('payload').notNull(),
  status: text('status', { enum: ['queued', 'running', 'completed', 'failed'] }).notNull().default('queued'),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(5),
  availableAt: integer('available_at').notNull(),
  lockedAt: integer('locked_at'),
  lockedBy: text('locked_by'),
  leaseExpiresAt: integer('lease_expires_at'),
  lastError: text('last_error'),
  result: jsonText<Record<string, unknown>>('result'),
  idempotencyKey: text('idempotency_key'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  completedAt: integer('completed_at'),
}, (t) => [
  uniqueIndex('jobs_queue_idempotency_uq').on(t.queue, t.idempotencyKey),
  index('jobs_ready_idx').on(t.queue, t.status, t.availableAt, t.createdAt),
  index('jobs_lease_idx').on(t.status, t.leaseExpiresAt),
]);

export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;
