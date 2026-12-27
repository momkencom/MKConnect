import { describe, expect, it } from 'vitest';
import { digestToken, generateApiKey } from '@mkconnect/auth';
import { createApp } from '../src/app';
import type { AuthRepository, AuthUser, GatewayRecord, McpServerRecord, ToolRecord, ToolSchemaRecord } from '../src/auth-repository';

const user: AuthUser = { id: 'user-1', email: 'owner@example.com', name: 'Owner', passwordHash: null, status: 'active' };

function setup(scopes: string[]) {
  const generated = generateApiKey();
  const gateways: GatewayRecord[] = [];
  const servers: McpServerRecord[] = [];
  const registeredTools: ToolRecord[] = [];
  const schemaVersions: ToolSchemaRecord[] = [];
  const credentialIds = new Set<string>();
  const repository = {
    findApiKey: async (hash: string) => hash === digestToken(generated.token).hash ? { user, scopes } : undefined,
    listGateways: async (userId: string) => gateways.filter((gateway) => gateway.ownerUserId === userId),
    createGateway: async (input: { ownerUserId: string; name: string; slug: string }) => {
      const gateway: GatewayRecord = { id: '00000000-0000-4000-8000-000000000001', ...input, status: 'active', config: {}, createdAt: new Date(), updatedAt: new Date() };
      gateways.push(gateway);
      return gateway;
    },
    deleteGateway: async (userId: string, id: string) => {
      const index = gateways.findIndex((gateway) => gateway.id === id && gateway.ownerUserId === userId);
      if (index < 0) return false;
      gateways.splice(index, 1);
      return true;
    },
    listMcpServers: async (userId: string, gatewayId: string) => gateways.some((gateway) => gateway.id === gatewayId && gateway.ownerUserId === userId) ? servers.filter((server) => server.gatewayId === gatewayId).map((server) => ({ ...server, hasCredential: credentialIds.has(server.id) })) : undefined,
    createMcpServer: async (input: { userId: string; gatewayId: string; name: string; slug: string; endpointUrl?: string; transport: string }) => {
      if (!gateways.some((gateway) => gateway.id === input.gatewayId && gateway.ownerUserId === input.userId)) return undefined;
      const server: McpServerRecord = { id: `00000000-0000-4000-8000-${String(servers.length + 2).padStart(12, '0')}`, gatewayId: input.gatewayId, name: input.name, slug: input.slug, endpointUrl: input.endpointUrl ?? null, transport: input.transport, status: 'active', createdAt: new Date(), updatedAt: new Date() };
      servers.push(server);
      return server;
    },
    deleteMcpServer: async (userId: string, gatewayId: string, id: string) => {
      if (!gateways.some((gateway) => gateway.id === gatewayId && gateway.ownerUserId === userId)) return false;
      const index = servers.findIndex((server) => server.id === id && server.gatewayId === gatewayId);
      if (index < 0) return false;
      servers.splice(index, 1);
      return true;
    },
    setMcpServerCredential: async (userId: string, gatewayId: string, serverId: string, authConfig: Record<string, unknown>) => {
      if (!gateways.some((gateway) => gateway.id === gatewayId && gateway.ownerUserId === userId) || !servers.some((server) => server.id === serverId && server.gatewayId === gatewayId)) return false;
      if (authConfig.authType === 'bearer') credentialIds.add(serverId); else credentialIds.delete(serverId);
      return true;
    },
    listTools: async (userId: string, gatewayId: string, serverId: string) => {
      if (!gateways.some((gateway) => gateway.id === gatewayId && gateway.ownerUserId === userId) || !servers.some((server) => server.id === serverId && server.gatewayId === gatewayId)) return undefined;
      return registeredTools.filter((tool) => tool.mcpServerId === serverId);
    },
    createTool: async (input: { userId: string; gatewayId: string; serverId: string; name: string; description?: string; inputSchema: Record<string, unknown> }) => {
      if (!gateways.some((gateway) => gateway.id === input.gatewayId && gateway.ownerUserId === input.userId) || !servers.some((server) => server.id === input.serverId && server.gatewayId === input.gatewayId)) return undefined;
      const tool: ToolRecord = { id: '00000000-0000-4000-8000-000000000003', mcpServerId: input.serverId, name: input.name, description: input.description ?? null, inputSchema: input.inputSchema, enabled: true, createdAt: new Date(), updatedAt: new Date() };
      registeredTools.push(tool);
      schemaVersions.push({ id: '00000000-0000-4000-8000-000000000004', toolId: tool.id, version: 1, schema: input.inputSchema, isActive: true, createdAt: new Date() });
      return tool;
    },
    deleteTool: async (userId: string, gatewayId: string, serverId: string, toolId: string) => {
      if (!gateways.some((gateway) => gateway.id === gatewayId && gateway.ownerUserId === userId) || !servers.some((server) => server.id === serverId && server.gatewayId === gatewayId)) return false;
      const index = registeredTools.findIndex((tool) => tool.id === toolId && tool.mcpServerId === serverId);
      if (index < 0) return false;
      registeredTools.splice(index, 1);
      return true;
    },
    listAuditLogs: async (_userId: string, limit: number) => [{ id: 'audit-1', action: 'gateway.created', resourceType: 'gateway', resourceId: 'gateway-1', metadata: {}, createdAt: new Date() }].slice(0, limit),
    listToolSchemas: async (userId: string, gatewayId: string, serverId: string, toolId: string) => {
      if (!gateways.some((gateway) => gateway.id === gatewayId && gateway.ownerUserId === userId) || !servers.some((server) => server.id === serverId && server.gatewayId === gatewayId) || !registeredTools.some((tool) => tool.id === toolId && tool.mcpServerId === serverId)) return undefined;
      return schemaVersions.filter((version) => version.toolId === toolId).sort((a, b) => b.version - a.version);
    },
    createToolSchemaVersion: async (input: { userId: string; gatewayId: string; serverId: string; toolId: string; schema: Record<string, unknown> }) => {
      if (!gateways.some((gateway) => gateway.id === input.gatewayId && gateway.ownerUserId === input.userId) || !servers.some((server) => server.id === input.serverId && server.gatewayId === input.gatewayId)) return undefined;
      const tool = registeredTools.find((item) => item.id === input.toolId && item.mcpServerId === input.serverId);
      if (!tool) return undefined;
      for (const version of schemaVersions.filter((item) => item.toolId === input.toolId)) version.isActive = false;
      const version: ToolSchemaRecord = { id: `schema-${schemaVersions.length + 1}`, toolId: input.toolId, version: Math.max(0, ...schemaVersions.filter((item) => item.toolId === input.toolId).map((item) => item.version)) + 1, schema: input.schema, isActive: true, createdAt: new Date() };
      schemaVersions.push(version);
      tool.inputSchema = input.schema;
      return version;
    },
  } as unknown as AuthRepository;
  return { app: createApp(repository), token: generated.token };
}

describe('gateway management API', () => {

  it('returns only the authenticated owner’s audit feed when audit scope is granted', async () => {
    const { app, token } = setup(['audit:read']);
    const response = await app.request('/v1/audit-logs?limit=10', { headers: { authorization: `Bearer ${token}` } });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ events: [{ action: 'gateway.created', resourceType: 'gateway' }] });
    const invalidLimit = await app.request('/v1/audit-logs?limit=101', { headers: { authorization: `Bearer ${token}` } });
    expect(invalidLimit.status).toBe(400);
    const missingScope = setup(['gateways:read']);
    const forbidden = await missingScope.app.request('/v1/audit-logs', { headers: { authorization: `Bearer ${missingScope.token}` } });
    expect(forbidden.status).toBe(403);
  });

  it('requires a bearer API key and the matching write scope', async () => {
    const { app, token } = setup(['gateways:read']);
    const denied = await app.request('/v1/gateways', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Primary', slug: 'primary' }) });
    expect(denied.status).toBe(403);
    expect((await app.request('/v1/gateways')).status).toBe(401);
  });

  it('creates an owned gateway and registers MCP servers beneath it', async () => {
    const { app, token } = setup(['gateways:read', 'gateways:write', 'servers:read', 'servers:write', 'tools:read', 'tools:write']);
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const created = await app.request('/v1/gateways', { method: 'POST', headers, body: JSON.stringify({ name: 'Primary', slug: 'primary' }) });
    expect(created.status).toBe(201);
    const { gateway } = await created.json() as { gateway: GatewayRecord };
    const insecureEndpoint = await app.request(`/v1/gateways/${gateway.id}/servers`, { method: 'POST', headers, body: JSON.stringify({ name: 'Unsafe', slug: 'unsafe', endpointUrl: 'http://127.0.0.1:8080/mcp' }) });
    expect(insecureEndpoint.status).toBe(400);
    const server = await app.request(`/v1/gateways/${gateway.id}/servers`, { method: 'POST', headers, body: JSON.stringify({ name: 'CRM', slug: 'crm', endpointUrl: 'https://mcp.example.com' }) });
    expect(server.status).toBe(201);
    const listing = await app.request(`/v1/gateways/${gateway.id}/servers`, { headers });
    await expect(listing.json()).resolves.toMatchObject({ servers: [{ slug: 'crm', transport: 'streamable-http' }] });
    const legacySseServer = await app.request(`/v1/gateways/${gateway.id}/servers`, { method: 'POST', headers, body: JSON.stringify({ name: 'Legacy SSE', slug: 'legacy-sse', endpointUrl: 'https://sse.example.com/sse', transport: 'sse' }) });
    expect(legacySseServer.status).toBe(201);
    const unsupportedStdio = await app.request(`/v1/gateways/${gateway.id}/servers`, { method: 'POST', headers, body: JSON.stringify({ name: 'Local process', slug: 'local-process', transport: 'stdio' }) });
    expect(unsupportedStdio.status).toBe(400);
    const preflight = await app.request(`/v1/gateways/${gateway.id}/servers/${'00000000-0000-4000-8000-000000000002'}/credentials`, { method: 'OPTIONS', headers: { origin: 'http://localhost:3000', 'access-control-request-method': 'PUT' } });
    expect(preflight.headers.get('access-control-allow-methods')).toContain('PUT');
    const { server: registeredServer } = await server.json() as { server: McpServerRecord };
    const previousKey = process.env.MCP_CREDENTIALS_ENCRYPTION_KEY;
    process.env.MCP_CREDENTIALS_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64url');
    try {
      const credential = await app.request(`/v1/gateways/${gateway.id}/servers/${registeredServer.id}/credentials`, { method: 'PUT', headers, body: JSON.stringify({ type: 'bearer', token: 'example-bearer-value' }) });
      expect(credential.status).toBe(200);
      await expect(credential.json()).resolves.toMatchObject({ hasCredential: true });
      const listedWithCredential = await (await app.request(`/v1/gateways/${gateway.id}/servers`, { headers })).json() as { servers: McpServerRecord[] };
      expect(listedWithCredential.servers.find((item) => item.id === registeredServer.id)).toMatchObject({ hasCredential: true });
      const removed = await app.request(`/v1/gateways/${gateway.id}/servers/${registeredServer.id}/credentials`, { method: 'DELETE', headers });
      expect(removed.status).toBe(200);
      const listedWithoutCredential = await (await app.request(`/v1/gateways/${gateway.id}/servers`, { headers })).json() as { servers: McpServerRecord[] };
      expect(listedWithoutCredential.servers.find((item) => item.id === registeredServer.id)).toMatchObject({ hasCredential: false });
    } finally {
      if (previousKey === undefined) delete process.env.MCP_CREDENTIALS_ENCRYPTION_KEY;
      else process.env.MCP_CREDENTIALS_ENCRYPTION_KEY = previousKey;
    }
    const tool = await app.request(`/v1/gateways/${gateway.id}/servers/${registeredServer.id}/tools`, { method: 'POST', headers, body: JSON.stringify({ name: 'search_contacts', description: 'Search contacts', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }) });
    expect(tool.status).toBe(201);
    const toolList = await app.request(`/v1/gateways/${gateway.id}/servers/${registeredServer.id}/tools`, { headers });
    await expect(toolList.json()).resolves.toMatchObject({ tools: [{ name: 'search_contacts', enabled: true }] });
    const { tool: createdTool } = await tool.json() as { tool: ToolRecord };
    const version = await app.request(`/v1/gateways/${gateway.id}/servers/${registeredServer.id}/tools/${createdTool.id}/schemas`, { method: 'POST', headers, body: JSON.stringify({ schema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'integer' } } } }) });
    expect(version.status).toBe(201);
    await expect(version.json()).resolves.toMatchObject({ version: { version: 2, isActive: true } });
    const versions = await app.request(`/v1/gateways/${gateway.id}/servers/${registeredServer.id}/tools/${createdTool.id}/schemas`, { headers });
    await expect(versions.json()).resolves.toMatchObject({ versions: [{ version: 2, isActive: true }, { version: 1, isActive: false }] });

    const deleteTool = await app.request(`/v1/gateways/${gateway.id}/servers/${registeredServer.id}/tools/${createdTool.id}`, { method: 'DELETE', headers });
    expect(deleteTool.status).toBe(200);
    expect((await app.request(`/v1/gateways/${gateway.id}/servers/${registeredServer.id}/tools`, { headers })).status).toBe(200);
    await expect((await app.request(`/v1/gateways/${gateway.id}/servers/${registeredServer.id}/tools`, { headers })).json()).resolves.toMatchObject({ tools: [] });

    const deleteServer = await app.request(`/v1/gateways/${gateway.id}/servers/${registeredServer.id}`, { method: 'DELETE', headers });
    expect(deleteServer.status).toBe(200);
    const { server: legacyServer } = await legacySseServer.json() as { server: McpServerRecord };
    const deleteLegacyServer = await app.request(`/v1/gateways/${gateway.id}/servers/${legacyServer.id}`, { method: 'DELETE', headers });
    expect(deleteLegacyServer.status).toBe(200);
    await expect((await app.request(`/v1/gateways/${gateway.id}/servers`, { headers })).json()).resolves.toMatchObject({ servers: [] });

    const deleteGateway = await app.request(`/v1/gateways/${gateway.id}`, { method: 'DELETE', headers });
    expect(deleteGateway.status).toBe(200);
    await expect((await app.request('/v1/gateways', { headers })).json()).resolves.toMatchObject({ gateways: [] });
  });
});
