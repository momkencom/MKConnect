import { and, eq, gt, isNull, or } from 'drizzle-orm';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { getAllowedUpstreamUrl } from './upstream-policy';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { decryptSecret, digestToken, type EncryptedSecret } from '@mkconnect/auth';
import { createPostgresDatabase } from '@mkconnect/database';
import { apiKeys, gateways, mcpServers, tools, users } from '@mkconnect/database/postgres';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is required');
const { db, client } = createPostgresDatabase(connectionString);
const app = new Hono();
const port = Number(process.env.MCP_GATEWAY_PORT ?? 4100);

app.get('/health', (c) => c.json({ status: 'ok', service: 'mcp-gateway' }));

app.all('/mcp/:gatewaySlug', async (c) => {
  const authorization = c.req.header('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  if (!match || match[1].length < 32 || match[1].length > 512) return c.json({ error: 'Unauthenticated' }, 401);

  const keyHash = digestToken(match[1]).hash;
  const now = new Date();
  const [principal] = await db.select({ keyId: apiKeys.id, userId: users.id, scopes: apiKeys.scopes })
    .from(apiKeys).innerJoin(users, eq(apiKeys.userId, users.id))
    .where(and(eq(apiKeys.keyHash, keyHash), isNull(apiKeys.revokedAt), eq(users.status, 'active'), or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, now))))
    .limit(1);
  if (!principal) return c.json({ error: 'Unauthenticated' }, 401);
  if (!principal.scopes.includes('mcp:connect') && !principal.scopes.includes('*')) return c.json({ error: 'Insufficient scope' }, 403);

  const [gateway] = await db.select({ id: gateways.id, name: gateways.name, slug: gateways.slug })
    .from(gateways).where(and(eq(gateways.slug, c.req.param('gatewaySlug')), eq(gateways.ownerUserId, principal.userId), eq(gateways.status, 'active'))).limit(1);
  if (!gateway) return c.json({ error: 'Gateway not found' }, 404);
  await db.update(apiKeys).set({ lastUsedAt: now }).where(eq(apiKeys.id, principal.keyId));

  const registeredServers = await db.select({ id: mcpServers.id, name: mcpServers.name, slug: mcpServers.slug, transport: mcpServers.transport, endpointUrl: mcpServers.endpointUrl, status: mcpServers.status, authConfig: mcpServers.authConfig })
    .from(mcpServers).where(and(eq(mcpServers.gatewayId, gateway.id), eq(mcpServers.status, 'active')));
  const registeredTools = registeredServers.length
    ? await db.select({ id: tools.id, mcpServerId: tools.mcpServerId, name: tools.name, description: tools.description, inputSchema: tools.inputSchema, enabled: tools.enabled })
      .from(tools).where(and(eq(tools.enabled, true), or(...registeredServers.map((server) => eq(tools.mcpServerId, server.id)))))
    : [];

  const server = new McpServer({ name: `mkconnect-${gateway.slug}`, version: '0.1.0' });
  server.registerTool('mkconnect.list_servers', { description: 'List MCP servers registered in this gateway.', inputSchema: {} }, async () => ({
    content: [{ type: 'text', text: JSON.stringify(registeredServers.map(({ id, name, slug, transport, endpointUrl, authConfig }) => ({ id, name, slug, transport, endpointUrl, hasCredential: authConfig.authType === 'bearer' && Boolean(authConfig.encrypted) }))) }],
  }));
  server.registerTool('mkconnect.list_tools', { description: 'List tool definitions registered in this gateway.', inputSchema: {} }, async () => ({
    content: [{ type: 'text', text: JSON.stringify(registeredTools.map(({ id, mcpServerId, name, description, inputSchema }) => ({ id, mcpServerId, name, description, inputSchema }))) }],
  }));

  const allowedHosts = new Set((process.env.MCP_ALLOWED_HOSTS ?? '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean));
  const serversById = new Map(registeredServers.map((item) => [item.id, item]));
  for (const tool of registeredTools) {
    const upstream = serversById.get(tool.mcpServerId);
    if (!upstream?.endpointUrl || !['streamable-http', 'sse'].includes(upstream.transport)) continue;
    // Outbound connections are disabled unless an operator explicitly allowlists the exact HTTPS host.
    const upstreamUrl = getAllowedUpstreamUrl(upstream.endpointUrl, allowedHosts);
    if (!upstreamUrl) continue;
    const exposedName = `${upstream.slug}__${tool.name}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    server.registerTool(exposedName, {
      description: tool.description ?? `Proxy ${tool.name} from ${upstream.name}`,
      inputSchema: z.record(z.string(), z.unknown()),
    }, async (args) => {
      const remoteClient = new Client({ name: 'mkconnect-gateway-proxy', version: '0.1.0' });
      let authorization: string | undefined;
      try {
        if (upstream.authConfig.authType === 'bearer') {
          const encryptionKey = process.env.MCP_CREDENTIALS_ENCRYPTION_KEY;
          if (!encryptionKey || !upstream.authConfig.encrypted || typeof upstream.authConfig.encrypted !== 'object') throw new Error('Credential decryption is unavailable');
          authorization = `Bearer ${decryptSecret(upstream.authConfig.encrypted as EncryptedSecret, encryptionKey, `mkconnect:mcp-server:${upstream.id}:credential:v1`)}`;
        }
      } catch {
        return { isError: true, content: [{ type: 'text', text: `Upstream credentials for ${upstream.name} are unavailable or invalid.` }] };
      }
      const requestInit: RequestInit = { ...(authorization ? { headers: { Authorization: authorization } } : {}), redirect: 'error', signal: AbortSignal.timeout(30_000) };
      const remoteTransport = upstream.transport === 'sse'
        ? new SSEClientTransport(upstreamUrl, { redirectPolicy: 'same-origin', requestInit })
        : new StreamableHTTPClientTransport(upstreamUrl, { redirectPolicy: 'same-origin', requestInit });
      try {
        await remoteClient.connect(remoteTransport);
        return await remoteClient.callTool({ name: tool.name, arguments: args as Record<string, unknown> }) as CallToolResult;
      } catch {
        return { isError: true, content: [{ type: 'text', text: `Upstream MCP tool ${tool.name} failed or is unavailable.` }] };
      } finally {
        await remoteTransport.close().catch(() => undefined);
      }
    });
  }

  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  await server.connect(transport);
  try {
    return await transport.handleRequest(c.req.raw);
  } catch {
    await transport.close();
    await server.close();
    return c.json({ error: 'MCP request failed' }, 500);
  }
});

const httpServer = serve({ fetch: app.fetch, port }, (info) => console.info(`MKConnect MCP gateway listening on ${info.port}`));
async function shutdown() {
  httpServer.close();
  await client.end({ timeout: 5 });
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
