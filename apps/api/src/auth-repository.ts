import { and, desc, eq, gt, ilike, isNull, max } from 'drizzle-orm';
import type { PostgresDatabase } from '@mkconnect/database';
import { apiKeys, auditLogs, gateways, mcpServers, sessions, toolSchemas, tools, users } from '@mkconnect/database/postgres';

export type AuthUser = { id: string; email: string; name: string | null; passwordHash: string | null; status: string };
export type AuthSession = { id: string; userId: string; tokenHash: string; expiresAt: Date };
export type AuthApiKey = { id: string; name: string; keyPrefix: string; scopes: string[]; lastUsedAt: Date | null; expiresAt: Date | null; createdAt: Date };
export type GatewayRecord = { id: string; ownerUserId: string | null; name: string; slug: string; status: string; config: Record<string, unknown>; createdAt: Date; updatedAt: Date };
export type McpServerRecord = { id: string; gatewayId: string; name: string; slug: string; endpointUrl: string | null; transport: string; status: string; hasCredential?: boolean; createdAt: Date; updatedAt: Date };
export type ToolRecord = { id: string; mcpServerId: string; name: string; description: string | null; inputSchema: Record<string, unknown>; enabled: boolean; createdAt: Date; updatedAt: Date };
export type ToolSchemaRecord = { id: string; toolId: string; version: number; schema: Record<string, unknown>; isActive: boolean; createdAt: Date };

export interface AuthRepository {
  findUserByEmail(email: string): Promise<AuthUser | undefined>;
  createUser(input: { email: string; name?: string; passwordHash: string }): Promise<AuthUser>;
  createSession(input: { userId: string; tokenHash: string; expiresAt: Date; ipAddress?: string; userAgent?: string }): Promise<void>;
  findSession(tokenHash: string, now: Date): Promise<{ session: AuthSession; user: AuthUser } | undefined>;
  revokeSession(tokenHash: string): Promise<void>;
  listApiKeys(userId: string): Promise<AuthApiKey[]>;
  createApiKey(input: { userId: string; name: string; keyPrefix: string; keyHash: string; scopes: string[]; expiresAt?: Date }): Promise<AuthApiKey>;
  revokeApiKey(userId: string, id: string): Promise<boolean>;
  findApiKey(keyHash: string, now: Date): Promise<{ user: AuthUser; scopes: string[] } | undefined>;
  listGateways(userId: string): Promise<GatewayRecord[]>;
  createGateway(input: { ownerUserId: string; name: string; slug: string }): Promise<GatewayRecord>;
  deleteGateway(userId: string, id: string): Promise<boolean>;
  listMcpServers(userId: string, gatewayId: string): Promise<McpServerRecord[] | undefined>;
  createMcpServer(input: { userId: string; gatewayId: string; name: string; slug: string; endpointUrl?: string; transport: string }): Promise<McpServerRecord | undefined>;
  deleteMcpServer(userId: string, gatewayId: string, id: string): Promise<boolean>;
  setMcpServerCredential(userId: string, gatewayId: string, serverId: string, authConfig: Record<string, unknown>): Promise<boolean>;
  listTools(userId: string, gatewayId: string, serverId: string): Promise<ToolRecord[] | undefined>;
  createTool(input: { userId: string; gatewayId: string; serverId: string; name: string; description?: string; inputSchema: Record<string, unknown> }): Promise<ToolRecord | undefined>;
  deleteTool(userId: string, gatewayId: string, serverId: string, toolId: string): Promise<boolean>;
  listToolSchemas(userId: string, gatewayId: string, serverId: string, toolId: string): Promise<ToolSchemaRecord[] | undefined>;
  createToolSchemaVersion(input: { userId: string; gatewayId: string; serverId: string; toolId: string; schema: Record<string, unknown> }): Promise<ToolSchemaRecord | undefined>;
  listAuditLogs(userId: string, limit: number): Promise<Array<{ id: string; action: string; resourceType: string; resourceId: string | null; metadata: Record<string, unknown>; createdAt: Date }>>;
}

export function createDrizzleAuthRepository(db: PostgresDatabase): AuthRepository {
  async function audit(actorUserId: string, action: string, resourceType: string, resourceId: string) {
    await db.insert(auditLogs).values({ actorUserId, action, resourceType, resourceId });
  }

  return {
    async findUserByEmail(email) {
      const [user] = await db.select({ id: users.id, email: users.email, name: users.name, passwordHash: users.passwordHash, status: users.status }).from(users).where(ilike(users.email, email.toLowerCase())).limit(1);
      return user;
    },
    async createUser(input) {
      const [user] = await db.insert(users).values({ email: input.email.toLowerCase(), name: input.name, passwordHash: input.passwordHash }).returning({ id: users.id, email: users.email, name: users.name, passwordHash: users.passwordHash, status: users.status });
      return user;
    },
    async createSession(input) { await db.insert(sessions).values(input); },
    async findSession(tokenHash, now) {
      const [row] = await db.select({ session: { id: sessions.id, userId: sessions.userId, tokenHash: sessions.tokenHash, expiresAt: sessions.expiresAt }, user: { id: users.id, email: users.email, name: users.name, passwordHash: users.passwordHash, status: users.status } }).from(sessions).innerJoin(users, eq(sessions.userId, users.id)).where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now), eq(users.status, 'active'))).limit(1);
      return row;
    },
    async revokeSession(tokenHash) { await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash)); },
    async listApiKeys(userId) {
      return db.select({ id: apiKeys.id, name: apiKeys.name, keyPrefix: apiKeys.keyPrefix, scopes: apiKeys.scopes, lastUsedAt: apiKeys.lastUsedAt, expiresAt: apiKeys.expiresAt, createdAt: apiKeys.createdAt }).from(apiKeys).where(and(eq(apiKeys.userId, userId), isNull(apiKeys.revokedAt)));
    },
    async createApiKey(input) {
      const [key] = await db.insert(apiKeys).values(input).returning({ id: apiKeys.id, name: apiKeys.name, keyPrefix: apiKeys.keyPrefix, scopes: apiKeys.scopes, lastUsedAt: apiKeys.lastUsedAt, expiresAt: apiKeys.expiresAt, createdAt: apiKeys.createdAt });
      await audit(input.userId, 'api_key.created', 'api_key', key.id);
      return key;
    },
    async revokeApiKey(userId, id) {
      const result = await db.update(apiKeys).set({ revokedAt: new Date() }).where(and(eq(apiKeys.userId, userId), eq(apiKeys.id, id), isNull(apiKeys.revokedAt))).returning({ id: apiKeys.id });
      if (result[0]) await audit(userId, 'api_key.revoked', 'api_key', id);
      return result.length > 0;
    },
    async findApiKey(keyHash, now) {
      const [row] = await db.select({ keyId: apiKeys.id, expiresAt: apiKeys.expiresAt, user: { id: users.id, email: users.email, name: users.name, passwordHash: users.passwordHash, status: users.status }, scopes: apiKeys.scopes }).from(apiKeys).innerJoin(users, eq(apiKeys.userId, users.id)).where(and(eq(apiKeys.keyHash, keyHash), isNull(apiKeys.revokedAt), eq(users.status, 'active'))).limit(1);
      if (!row || (row.expiresAt !== null && row.expiresAt <= now)) return undefined;
      await db.update(apiKeys).set({ lastUsedAt: now }).where(eq(apiKeys.id, row.keyId));
      return { user: row.user, scopes: row.scopes };
    },
    async listGateways(userId) {
      return db.select().from(gateways).where(eq(gateways.ownerUserId, userId));
    },
    async createGateway(input) {
      const [gateway] = await db.insert(gateways).values(input).returning();
      await audit(input.ownerUserId, 'gateway.created', 'gateway', gateway.id);
      return gateway;
    },
    async deleteGateway(userId, id) {
      const rows = await db.delete(gateways).where(and(eq(gateways.ownerUserId, userId), eq(gateways.id, id))).returning({ id: gateways.id });
      if (rows[0]) await audit(userId, 'gateway.deleted', 'gateway', id);
      return rows.length > 0;
    },
    async listMcpServers(userId, gatewayId) {
      const [owned] = await db.select({ id: gateways.id }).from(gateways).where(and(eq(gateways.id, gatewayId), eq(gateways.ownerUserId, userId))).limit(1);
      if (!owned) return undefined;
      const rows = await db.select({ id: mcpServers.id, gatewayId: mcpServers.gatewayId, name: mcpServers.name, slug: mcpServers.slug, endpointUrl: mcpServers.endpointUrl, transport: mcpServers.transport, status: mcpServers.status, authConfig: mcpServers.authConfig, createdAt: mcpServers.createdAt, updatedAt: mcpServers.updatedAt }).from(mcpServers).where(eq(mcpServers.gatewayId, gatewayId));
      return rows.map(({ authConfig, ...server }) => ({ ...server, hasCredential: authConfig.authType === 'bearer' && Boolean(authConfig.encrypted) }));
    },
    async createMcpServer(input) {
      const [gateway] = await db.select({ id: gateways.id }).from(gateways).where(and(eq(gateways.id, input.gatewayId), eq(gateways.ownerUserId, input.userId))).limit(1);
      if (!gateway) return undefined;
      const [server] = await db.insert(mcpServers).values({ gatewayId: input.gatewayId, name: input.name, slug: input.slug, endpointUrl: input.endpointUrl, transport: input.transport }).returning({ id: mcpServers.id, gatewayId: mcpServers.gatewayId, name: mcpServers.name, slug: mcpServers.slug, endpointUrl: mcpServers.endpointUrl, transport: mcpServers.transport, status: mcpServers.status, createdAt: mcpServers.createdAt, updatedAt: mcpServers.updatedAt });
      await audit(input.userId, 'mcp_server.created', 'mcp_server', server.id);
      return server;
    },
    async deleteMcpServer(userId, gatewayId, id) {
      const [owned] = await db.select({ id: gateways.id }).from(gateways).where(and(eq(gateways.id, gatewayId), eq(gateways.ownerUserId, userId))).limit(1);
      if (!owned) return false;
      const rows = await db.delete(mcpServers).where(and(eq(mcpServers.gatewayId, gatewayId), eq(mcpServers.id, id))).returning({ id: mcpServers.id });
      if (rows[0]) await audit(userId, 'mcp_server.deleted', 'mcp_server', id);
      return rows.length > 0;
    },
    async setMcpServerCredential(userId, gatewayId, serverId, authConfig) {
      const [owned] = await db.select({ id: mcpServers.id }).from(mcpServers).innerJoin(gateways, eq(mcpServers.gatewayId, gateways.id)).where(and(eq(gateways.ownerUserId, userId), eq(gateways.id, gatewayId), eq(mcpServers.id, serverId))).limit(1);
      if (!owned) return false;
      const rows = await db.update(mcpServers).set({ authConfig, updatedAt: new Date() }).where(and(eq(mcpServers.gatewayId, gatewayId), eq(mcpServers.id, serverId))).returning({ id: mcpServers.id });
      if (rows[0]) await audit(userId, authConfig.authType ? 'mcp_server.credentials_updated' : 'mcp_server.credentials_removed', 'mcp_server', serverId);
      return rows.length > 0;
    },
    async listTools(userId, gatewayId, serverId) {
      const [owned] = await db.select({ id: mcpServers.id }).from(mcpServers).innerJoin(gateways, eq(mcpServers.gatewayId, gateways.id)).where(and(eq(gateways.ownerUserId, userId), eq(gateways.id, gatewayId), eq(mcpServers.id, serverId))).limit(1);
      if (!owned) return undefined;
      return db.select({ id: tools.id, mcpServerId: tools.mcpServerId, name: tools.name, description: tools.description, inputSchema: tools.inputSchema, enabled: tools.enabled, createdAt: tools.createdAt, updatedAt: tools.updatedAt }).from(tools).where(eq(tools.mcpServerId, serverId));
    },
    async createTool(input) {
      const [owned] = await db.select({ id: mcpServers.id }).from(mcpServers).innerJoin(gateways, eq(mcpServers.gatewayId, gateways.id)).where(and(eq(gateways.ownerUserId, input.userId), eq(gateways.id, input.gatewayId), eq(mcpServers.id, input.serverId))).limit(1);
      if (!owned) return undefined;
      const tool = await db.transaction(async (tx) => {
        const [created] = await tx.insert(tools).values({ mcpServerId: input.serverId, name: input.name, description: input.description, inputSchema: input.inputSchema }).returning();
        await tx.insert(toolSchemas).values({ toolId: created.id, version: 1, schema: input.inputSchema, isActive: true });
        return created;
      });
      await audit(input.userId, 'tool.created', 'tool', tool.id);
      return tool;
    },
    async deleteTool(userId, gatewayId, serverId, toolId) {
      const [owned] = await db.select({ id: mcpServers.id }).from(mcpServers).innerJoin(gateways, eq(mcpServers.gatewayId, gateways.id)).where(and(eq(gateways.ownerUserId, userId), eq(gateways.id, gatewayId), eq(mcpServers.id, serverId))).limit(1);
      if (!owned) return false;
      const rows = await db.delete(tools).where(and(eq(tools.id, toolId), eq(tools.mcpServerId, serverId))).returning({ id: tools.id });
      if (rows[0]) await audit(userId, 'tool.deleted', 'tool', toolId);
      return rows.length > 0;
    },
    async listToolSchemas(userId, gatewayId, serverId, toolId) {
      const [owned] = await db.select({ id: tools.id }).from(tools).innerJoin(mcpServers, eq(tools.mcpServerId, mcpServers.id)).innerJoin(gateways, eq(mcpServers.gatewayId, gateways.id)).where(and(eq(gateways.ownerUserId, userId), eq(gateways.id, gatewayId), eq(mcpServers.id, serverId), eq(tools.id, toolId))).limit(1);
      if (!owned) return undefined;
      return db.select().from(toolSchemas).where(eq(toolSchemas.toolId, toolId)).orderBy(desc(toolSchemas.version));
    },
    async createToolSchemaVersion(input) {
      const created = await db.transaction(async (tx) => {
        const [owned] = await tx.select({ id: tools.id }).from(tools).innerJoin(mcpServers, eq(tools.mcpServerId, mcpServers.id)).innerJoin(gateways, eq(mcpServers.gatewayId, gateways.id)).where(and(eq(gateways.ownerUserId, input.userId), eq(gateways.id, input.gatewayId), eq(mcpServers.id, input.serverId), eq(tools.id, input.toolId))).limit(1);
        if (!owned) return undefined;
        const [current] = await tx.select({ version: max(toolSchemas.version) }).from(toolSchemas).where(eq(toolSchemas.toolId, input.toolId));
        const nextVersion = (current?.version ?? 0) + 1;
        await tx.update(toolSchemas).set({ isActive: false }).where(eq(toolSchemas.toolId, input.toolId));
        const [schemaVersion] = await tx.insert(toolSchemas).values({ toolId: input.toolId, version: nextVersion, schema: input.schema, isActive: true }).returning();
        await tx.update(tools).set({ inputSchema: input.schema, updatedAt: new Date() }).where(eq(tools.id, input.toolId));
        return schemaVersion;
      });
      if (created) await audit(input.userId, 'tool.schema_version.created', 'tool', input.toolId);
      return created;
    },
    async listAuditLogs(userId, limit) {
      return db.select({ id: auditLogs.id, action: auditLogs.action, resourceType: auditLogs.resourceType, resourceId: auditLogs.resourceId, metadata: auditLogs.metadata, createdAt: auditLogs.createdAt }).from(auditLogs).where(eq(auditLogs.actorUserId, userId)).orderBy(desc(auditLogs.createdAt)).limit(limit);
    },
  };
}
