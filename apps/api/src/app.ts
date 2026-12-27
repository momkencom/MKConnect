import { randomBytes } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { secureHeaders } from 'hono/secure-headers';
import { cors } from 'hono/cors';
import { ZodError } from 'zod';
import { digestToken, encryptSecret, generateApiKey, hashPassword, verifyPassword } from '@mkconnect/auth';
import { createApiKeySchema, createGatewaySchema, createMcpServerSchema, createToolSchema, createToolSchemaVersionSchema, emailSchema, idSchema } from '@mkconnect/schemas';
import type { AuthRepository } from './auth-repository';

const SESSION_COOKIE = 'mkconnect_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;

type RegisterInput = { email: string; password: string; name?: string };
type LoginInput = { email: string; password: string };

function parseRegister(value: unknown): RegisterInput {
  if (!value || typeof value !== 'object') throw new Error('Invalid request body');
  const body = value as Record<string, unknown>;
  const email = emailSchema.parse(body.email).toLowerCase();
  if (typeof body.password !== 'string' || body.password.length < 12 || body.password.length > 1024) {
    throw new Error('Password must be between 12 and 1024 characters');
  }
  if (body.name !== undefined && (typeof body.name !== 'string' || body.name.trim().length > 120)) {
    throw new Error('Name must be 120 characters or fewer');
  }
  return { email, password: body.password, name: typeof body.name === 'string' ? body.name.trim() : undefined };
}

function parseLogin(value: unknown): LoginInput {
  if (!value || typeof value !== 'object') throw new Error('Invalid request body');
  const body = value as Record<string, unknown>;
  const email = emailSchema.parse(body.email).toLowerCase();
  if (typeof body.password !== 'string' || body.password.length > 1024) throw new Error('Invalid credentials');
  return { email, password: body.password };
}

function issueSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

function readSessionHash(token: string | undefined): string | undefined {
  if (!token || token.length < 32 || token.length > 512) return undefined;
  return digestToken(token).hash;
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === '23505');
}

export function createApp(repository: AuthRepository) {
  const app = new Hono();
  app.use('*', cors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000', credentials: true, allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'], allowHeaders: ['Content-Type', 'Authorization'] }));
  app.use('*', secureHeaders());

  app.get('/health', (c) => c.json({ status: 'ok', service: 'api' }));

  app.post('/auth/register', async (c) => {
    try {
      const input = parseRegister(await c.req.json());
      if (await repository.findUserByEmail(input.email)) {
        return c.json({ error: 'An account with this email already exists' }, 409);
      }
      const passwordHash = await hashPassword(input.password);
      const user = await repository.createUser({ email: input.email, name: input.name, passwordHash });
      const token = issueSessionToken();
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
      await repository.createSession({
        userId: user.id,
        tokenHash: digestToken(token).hash,
        expiresAt,
        ipAddress: c.req.header('x-forwarded-for')?.split(',')[0]?.trim(),
        userAgent: c.req.header('user-agent'),
      });
      setCookie(c, SESSION_COOKIE, token, {
        httpOnly: true, secure: process.env.NODE_ENV === 'production',
        sameSite: 'Strict', path: '/', maxAge: SESSION_TTL_SECONDS,
      });
      return c.json({ user: { id: user.id, email: user.email, name: user.name } }, 201);
    } catch (error) {
      if (isUniqueViolation(error)) {
        return c.json({ error: 'An account with this email already exists' }, 409);
      }
      if (error instanceof ZodError) return c.json({ error: 'Invalid email address' }, 400);
      if (error instanceof Error && /Password|Name|Invalid request/.test(error.message)) {
        return c.json({ error: error.message }, 400);
      }
      throw error;
    }
  });

  app.post('/auth/login', async (c) => {
    let input: LoginInput;
    try {
      input = parseLogin(await c.req.json());
    } catch {
      return c.json({ error: 'Invalid credentials' }, 400);
    }
    const user = await repository.findUserByEmail(input.email);
    if (!user || user.status !== 'active' || !user.passwordHash ||
      !(await verifyPassword(input.password, user.passwordHash))) {
      return c.json({ error: 'Invalid email or password' }, 401);
    }
    const token = issueSessionToken();
    await repository.createSession({
      userId: user.id,
      tokenHash: digestToken(token).hash,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
      ipAddress: c.req.header('x-forwarded-for')?.split(',')[0]?.trim(),
      userAgent: c.req.header('user-agent'),
    });
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true, secure: process.env.NODE_ENV === 'production',
      sameSite: 'Strict', path: '/', maxAge: SESSION_TTL_SECONDS,
    });
    return c.json({ user: { id: user.id, email: user.email, name: user.name } });
  });

  app.get('/auth/me', async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    const tokenHash = readSessionHash(token);
    if (!tokenHash) return c.json({ error: 'Unauthenticated' }, 401);
    const result = await repository.findSession(tokenHash, new Date());
    if (!result) {
      deleteCookie(c, SESSION_COOKIE, { path: '/' });
      return c.json({ error: 'Unauthenticated' }, 401);
    }
    return c.json({ user: { id: result.user.id, email: result.user.email, name: result.user.name } });
  });

  app.post('/auth/logout', async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    const tokenHash = readSessionHash(token);
    if (tokenHash) await repository.revokeSession(tokenHash);
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ status: 'ok' });
  });

  async function getAuthenticatedUser(c: Context) {
    const tokenHash = readSessionHash(getCookie(c, SESSION_COOKIE));
    if (!tokenHash) return undefined;
    const result = await repository.findSession(tokenHash, new Date());
    return result?.user;
  }

  app.get('/api-keys', async (c) => {
    const user = await getAuthenticatedUser(c);
    if (!user) return c.json({ error: 'Unauthenticated' }, 401);
    const keys = await repository.listApiKeys(user.id);
    return c.json({ apiKeys: keys });
  });

  app.post('/api-keys', async (c) => {
    const user = await getAuthenticatedUser(c);
    if (!user) return c.json({ error: 'Unauthenticated' }, 401);
    let input;
    try {
      input = createApiKeySchema.parse(await c.req.json());
    } catch {
      return c.json({ error: 'Invalid API key details' }, 400);
    }
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : undefined;
    if (expiresAt && expiresAt <= new Date()) return c.json({ error: 'Expiration must be in the future' }, 400);
    const generated = generateApiKey();
    const apiKey = await repository.createApiKey({
      userId: user.id,
      name: input.name,
      keyPrefix: generated.prefix,
      keyHash: generated.hash,
      scopes: input.scopes,
      expiresAt,
    });
    return c.json({ apiKey: { ...apiKey, token: generated.token } }, 201);
  });

  app.delete('/api-keys/:id', async (c) => {
    const user = await getAuthenticatedUser(c);
    if (!user) return c.json({ error: 'Unauthenticated' }, 401);
    const parsedId = idSchema.safeParse(c.req.param('id'));
    if (!parsedId.success) return c.json({ error: 'API key not found' }, 404);
    const revoked = await repository.revokeApiKey(user.id, parsedId.data);
    if (!revoked) return c.json({ error: 'API key not found' }, 404);
    return c.json({ status: 'ok' });
  });

  async function getBearerPrincipal(c: Context) {
    const authorization = c.req.header('authorization');
    if (!authorization || !/^Bearer\s+/i.test(authorization)) return undefined;
    const token = authorization.replace(/^Bearer\s+/i, '').trim();
    if (token.length < 32 || token.length > 512) return undefined;
    const result = await repository.findApiKey(digestToken(token).hash, new Date());
    return result;
  }

  function hasScope(scopes: string[], required: string) {
    return scopes.includes(required) || scopes.includes('*');
  }

  app.get('/v1/gateways', async (c) => {
    const principal = await getBearerPrincipal(c);
    if (!principal) return c.json({ error: 'Unauthenticated' }, 401);
    if (!hasScope(principal.scopes, 'gateways:read')) return c.json({ error: 'Insufficient scope' }, 403);
    return c.json({ gateways: await repository.listGateways(principal.user.id) });
  });

  app.post('/v1/gateways', async (c) => {
    const principal = await getBearerPrincipal(c);
    if (!principal) return c.json({ error: 'Unauthenticated' }, 401);
    if (!hasScope(principal.scopes, 'gateways:write')) return c.json({ error: 'Insufficient scope' }, 403);
    const parsed = createGatewaySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid gateway details' }, 400);
    try {
      const gateway = await repository.createGateway({ ...parsed.data, ownerUserId: principal.user.id });
      return c.json({ gateway }, 201);
    } catch (error) {
      if (isUniqueViolation(error)) return c.json({ error: 'Gateway slug already exists' }, 409);
      throw error;
    }
  });

  app.delete('/v1/gateways/:id', async (c) => {
    const principal = await getBearerPrincipal(c);
    if (!principal) return c.json({ error: 'Unauthenticated' }, 401);
    if (!hasScope(principal.scopes, 'gateways:write')) return c.json({ error: 'Insufficient scope' }, 403);
    const id = idSchema.safeParse(c.req.param('id'));
    if (!id.success || !(await repository.deleteGateway(principal.user.id, id.data))) return c.json({ error: 'Gateway not found' }, 404);
    return c.json({ status: 'ok' });
  });

  app.get('/v1/audit-logs', async (c) => {
    const principal = await getBearerPrincipal(c);
    if (!principal) return c.json({ error: 'Unauthenticated' }, 401);
    if (!hasScope(principal.scopes, 'audit:read')) return c.json({ error: 'Insufficient scope' }, 403);
    const requestedLimit = Number(c.req.query('limit') ?? 50);
    if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 100) return c.json({ error: 'Limit must be between 1 and 100' }, 400);
    return c.json({ events: await repository.listAuditLogs(principal.user.id, requestedLimit) });
  });

  app.put('/v1/gateways/:gatewayId/servers/:serverId/credentials', async (c) => {
    const principal = await getBearerPrincipal(c);
    if (!principal) return c.json({ error: 'Unauthenticated' }, 401);
    if (!hasScope(principal.scopes, 'servers:write')) return c.json({ error: 'Insufficient scope' }, 403);
    const gatewayId = idSchema.safeParse(c.req.param('gatewayId'));
    const serverId = idSchema.safeParse(c.req.param('serverId'));
    const body = await c.req.json().catch(() => null) as { type?: unknown; token?: unknown } | null;
    if (!gatewayId.success || !serverId.success || body?.type !== 'bearer' || typeof body.token !== 'string' || !body.token.trim() || body.token.length > 4096 || /[\r\n]/.test(body.token)) {
      return c.json({ error: 'Provide a bearer token between 1 and 4096 characters' }, 400);
    }
    const encryptionKey = process.env.MCP_CREDENTIALS_ENCRYPTION_KEY;
    if (!encryptionKey) return c.json({ error: 'Upstream credential encryption is not configured' }, 503);
    let encrypted;
    try { encrypted = encryptSecret(body.token.trim(), encryptionKey, `mkconnect:mcp-server:${serverId.data}:credential:v1`); }
    catch { return c.json({ error: 'Upstream credential encryption is not configured correctly' }, 503); }
    const saved = await repository.setMcpServerCredential(principal.user.id, gatewayId.data, serverId.data, { authType: 'bearer', encrypted });
    if (!saved) return c.json({ error: 'MCP server not found' }, 404);
    return c.json({ status: 'ok', hasCredential: true });
  });

  app.delete('/v1/gateways/:gatewayId/servers/:serverId/credentials', async (c) => {
    const principal = await getBearerPrincipal(c);
    if (!principal) return c.json({ error: 'Unauthenticated' }, 401);
    if (!hasScope(principal.scopes, 'servers:write')) return c.json({ error: 'Insufficient scope' }, 403);
    const gatewayId = idSchema.safeParse(c.req.param('gatewayId'));
    const serverId = idSchema.safeParse(c.req.param('serverId'));
    if (!gatewayId.success || !serverId.success || !(await repository.setMcpServerCredential(principal.user.id, gatewayId.data, serverId.data, {}))) return c.json({ error: 'MCP server not found' }, 404);
    return c.json({ status: 'ok', hasCredential: false });
  });

  app.get('/v1/gateways/:gatewayId/servers', async (c) => {
    const principal = await getBearerPrincipal(c);
    if (!principal) return c.json({ error: 'Unauthenticated' }, 401);
    if (!hasScope(principal.scopes, 'servers:read')) return c.json({ error: 'Insufficient scope' }, 403);
    const gatewayId = idSchema.safeParse(c.req.param('gatewayId'));
    if (!gatewayId.success) return c.json({ error: 'Gateway not found' }, 404);
    const servers = await repository.listMcpServers(principal.user.id, gatewayId.data);
    if (!servers) return c.json({ error: 'Gateway not found' }, 404);
    return c.json({ servers });
  });

  app.post('/v1/gateways/:gatewayId/servers', async (c) => {
    const principal = await getBearerPrincipal(c);
    if (!principal) return c.json({ error: 'Unauthenticated' }, 401);
    if (!hasScope(principal.scopes, 'servers:write')) return c.json({ error: 'Insufficient scope' }, 403);
    const gatewayId = idSchema.safeParse(c.req.param('gatewayId'));
    const input = createMcpServerSchema.safeParse(await c.req.json().catch(() => null));
    if (!gatewayId.success || !input.success) return c.json({ error: 'Invalid MCP server details' }, 400);
    try {
      const server = await repository.createMcpServer({ ...input.data, gatewayId: gatewayId.data, userId: principal.user.id });
      if (!server) return c.json({ error: 'Gateway not found' }, 404);
      return c.json({ server }, 201);
    } catch (error) {
      if (isUniqueViolation(error)) return c.json({ error: 'MCP server slug already exists' }, 409);
      throw error;
    }
  });

  app.delete('/v1/gateways/:gatewayId/servers/:id', async (c) => {
    const principal = await getBearerPrincipal(c);
    if (!principal) return c.json({ error: 'Unauthenticated' }, 401);
    if (!hasScope(principal.scopes, 'servers:write')) return c.json({ error: 'Insufficient scope' }, 403);
    const gatewayId = idSchema.safeParse(c.req.param('gatewayId'));
    const id = idSchema.safeParse(c.req.param('id'));
    if (!gatewayId.success || !id.success || !(await repository.deleteMcpServer(principal.user.id, gatewayId.data, id.data))) return c.json({ error: 'MCP server not found' }, 404);
    return c.json({ status: 'ok' });
  });

  app.get('/v1/gateways/:gatewayId/servers/:serverId/tools', async (c) => {
    const principal = await getBearerPrincipal(c);
    if (!principal) return c.json({ error: 'Unauthenticated' }, 401);
    if (!hasScope(principal.scopes, 'tools:read')) return c.json({ error: 'Insufficient scope' }, 403);
    const gatewayId = idSchema.safeParse(c.req.param('gatewayId'));
    const serverId = idSchema.safeParse(c.req.param('serverId'));
    if (!gatewayId.success || !serverId.success) return c.json({ error: 'MCP server not found' }, 404);
    const registeredTools = await repository.listTools(principal.user.id, gatewayId.data, serverId.data);
    if (!registeredTools) return c.json({ error: 'MCP server not found' }, 404);
    return c.json({ tools: registeredTools });
  });

  app.post('/v1/gateways/:gatewayId/servers/:serverId/tools', async (c) => {
    const principal = await getBearerPrincipal(c);
    if (!principal) return c.json({ error: 'Unauthenticated' }, 401);
    if (!hasScope(principal.scopes, 'tools:write')) return c.json({ error: 'Insufficient scope' }, 403);
    const gatewayId = idSchema.safeParse(c.req.param('gatewayId'));
    const serverId = idSchema.safeParse(c.req.param('serverId'));
    const input = createToolSchema.safeParse(await c.req.json().catch(() => null));
    if (!gatewayId.success || !serverId.success || !input.success) return c.json({ error: 'Invalid tool details' }, 400);
    try {
      const tool = await repository.createTool({ ...input.data, gatewayId: gatewayId.data, serverId: serverId.data, userId: principal.user.id });
      if (!tool) return c.json({ error: 'MCP server not found' }, 404);
      return c.json({ tool }, 201);
    } catch (error) {
      if (isUniqueViolation(error)) return c.json({ error: 'Tool name already exists on this server' }, 409);
      throw error;
    }
  });

  app.delete('/v1/gateways/:gatewayId/servers/:serverId/tools/:toolId', async (c) => {
    const principal = await getBearerPrincipal(c);
    if (!principal) return c.json({ error: 'Unauthenticated' }, 401);
    if (!hasScope(principal.scopes, 'tools:write')) return c.json({ error: 'Insufficient scope' }, 403);
    const gatewayId = idSchema.safeParse(c.req.param('gatewayId'));
    const serverId = idSchema.safeParse(c.req.param('serverId'));
    const toolId = idSchema.safeParse(c.req.param('toolId'));
    if (!gatewayId.success || !serverId.success || !toolId.success || !(await repository.deleteTool(principal.user.id, gatewayId.data, serverId.data, toolId.data))) return c.json({ error: 'Tool not found' }, 404);
    return c.json({ status: 'ok' });
  });

  app.get('/v1/gateways/:gatewayId/servers/:serverId/tools/:toolId/schemas', async (c) => {
    const principal = await getBearerPrincipal(c);
    if (!principal) return c.json({ error: 'Unauthenticated' }, 401);
    if (!hasScope(principal.scopes, 'tools:read')) return c.json({ error: 'Insufficient scope' }, 403);
    const gatewayId = idSchema.safeParse(c.req.param('gatewayId'));
    const serverId = idSchema.safeParse(c.req.param('serverId'));
    const toolId = idSchema.safeParse(c.req.param('toolId'));
    if (!gatewayId.success || !serverId.success || !toolId.success) return c.json({ error: 'Tool not found' }, 404);
    const versions = await repository.listToolSchemas(principal.user.id, gatewayId.data, serverId.data, toolId.data);
    if (!versions) return c.json({ error: 'Tool not found' }, 404);
    return c.json({ versions });
  });

  app.post('/v1/gateways/:gatewayId/servers/:serverId/tools/:toolId/schemas', async (c) => {
    const principal = await getBearerPrincipal(c);
    if (!principal) return c.json({ error: 'Unauthenticated' }, 401);
    if (!hasScope(principal.scopes, 'tools:write')) return c.json({ error: 'Insufficient scope' }, 403);
    const gatewayId = idSchema.safeParse(c.req.param('gatewayId'));
    const serverId = idSchema.safeParse(c.req.param('serverId'));
    const toolId = idSchema.safeParse(c.req.param('toolId'));
    const input = createToolSchemaVersionSchema.safeParse(await c.req.json().catch(() => null));
    if (!gatewayId.success || !serverId.success || !toolId.success || !input.success) return c.json({ error: 'Invalid tool schema version' }, 400);
    const version = await repository.createToolSchemaVersion({ userId: principal.user.id, gatewayId: gatewayId.data, serverId: serverId.data, toolId: toolId.data, schema: input.data.schema });
    if (!version) return c.json({ error: 'Tool not found' }, 404);
    return c.json({ version }, 201);
  });

  return app;
}
