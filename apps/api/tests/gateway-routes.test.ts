import { describe, expect, it } from 'vitest';
import { digestToken, generateApiKey } from '@mkconnect/auth';
import { createApp } from '../src/app';
import type { AuthRepository, AuthUser, GatewayRecord, McpServerRecord, ToolRecord } from '../src/auth-repository';

const user: AuthUser = { id: 'user-1', email: 'owner@example.com', name: 'Owner', passwordHash: null, status: 'active' };

function setup(scopes: string[]) {
  const generated = generateApiKey();
  const gateways: GatewayRecord[] = [];
  const servers: McpServerRecord[] = [];
  const registeredTools: ToolRecord[] = [];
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
    listMcpServers: async (userId: string, gatewayId: string) => gateways.some((gateway) => gateway.id === gatewayId && gateway.ownerUserId === userId) ? servers.filter((server) => server.gatewayId === gatewayId) : undefined,
    createMcpServer: async (input: { userId: string; gatewayId: string; name: string; slug: string; endpointUrl?: string; transport: string }) => {
      if (!gateways.some((gateway) => gateway.id === input.gatewayId && gateway.ownerUserId === input.userId)) return undefined;
      const server: McpServerRecord = { id: '00000000-0000-4000-8000-000000000002', gatewayId: input.gatewayId, name: input.name, slug: input.slug, endpointUrl: input.endpointUrl ?? null, transport: input.transport, status: 'active', createdAt: new Date(), updatedAt: new Date() };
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
    listTools: async (userId: string, gatewayId: string, serverId: string) => {
      if (!gateways.some((gateway) => gateway.id === gatewayId && gateway.ownerUserId === userId) || !servers.some((server) => server.id === serverId && server.gatewayId === gatewayId)) return undefined;
      return registeredTools.filter((tool) => tool.mcpServerId === serverId);
    },
    createTool: async (input: { userId: string; gatewayId: string; serverId: string; name: string; description?: string; inputSchema: Record<string, unknown> }) => {
      if (!gateways.some((gateway) => gateway.id === input.gatewayId && gateway.ownerUserId === input.userId) || !servers.some((server) => server.id === input.serverId && server.gatewayId === input.gatewayId)) return undefined;
      const tool: ToolRecord = { id: '00000000-0000-4000-8000-000000000003', mcpServerId: input.serverId, name: input.name, description: input.description ?? null, inputSchema: input.inputSchema, enabled: true, createdAt: new Date(), updatedAt: new Date() };
      registeredTools.push(tool);
      return tool;
    },
    deleteTool: async (userId: string, gatewayId: string, serverId: string, toolId: string) => {
      if (!gateways.some((gateway) => gateway.id === gatewayId && gateway.ownerUserId === userId) || !servers.some((server) => server.id === serverId && server.gatewayId === gatewayId)) return false;
      const index = registeredTools.findIndex((tool) => tool.id === toolId && tool.mcpServerId === serverId);
      if (index < 0) return false;
      registeredTools.splice(index, 1);
      return true;
    },
  } as unknown as AuthRepository;
  return { app: createApp(repository), token: generated.token };
}

describe('gateway management API', () => {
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
    const { server: registeredServer } = await server.json() as { server: McpServerRecord };
    const tool = await app.request(`/v1/gateways/${gateway.id}/servers/${registeredServer.id}/tools`, { method: 'POST', headers, body: JSON.stringify({ name: 'search_contacts', description: 'Search contacts', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }) });
    expect(tool.status).toBe(201);
    const toolList = await app.request(`/v1/gateways/${gateway.id}/servers/${registeredServer.id}/tools`, { headers });
    await expect(toolList.json()).resolves.toMatchObject({ tools: [{ name: 'search_contacts', enabled: true }] });
  });
});
