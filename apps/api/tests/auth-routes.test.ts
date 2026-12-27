import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { AuthApiKey, AuthRepository, AuthSession, AuthUser, GatewayRecord, McpServerRecord, ToolRecord, ToolSchemaRecord } from '../src/auth-repository';

function createMemoryRepository(): AuthRepository {
  const users = new Map<string, AuthUser>();
  const sessions = new Map<string, AuthSession>();
  let nextId = 0;
  return {
    async findUserByEmail(email) { return [...users.values()].find((user) => user.email === email); },
    async createUser(input) {
      const user: AuthUser = { id: `user-${++nextId}`, email: input.email, name: input.name ?? null, passwordHash: input.passwordHash, status: 'active' };
      users.set(user.id, user);
      return user;
    },
    async createSession(input) {
      const session: AuthSession = { id: `session-${++nextId}`, ...input };
      sessions.set(session.tokenHash, session);
    },
    async findSession(tokenHash, now) {
      const session = sessions.get(tokenHash);
      if (!session || session.expiresAt <= now) return undefined;
      const user = users.get(session.userId);
      if (!user || user.status !== 'active') return undefined;
      return { session, user };
    },
    async revokeSession(tokenHash) { sessions.delete(tokenHash); },
    async listApiKeys(): Promise<AuthApiKey[]> { return []; },
    async createApiKey(input): Promise<AuthApiKey> { return { id: `key-${++nextId}`, name: input.name, keyPrefix: input.keyPrefix, scopes: input.scopes, lastUsedAt: null, expiresAt: input.expiresAt ?? null, createdAt: new Date() }; },
    async revokeApiKey() { return false; },
    async findApiKey() { return undefined; },
    async listGateways(): Promise<GatewayRecord[]> { return []; },
    async createGateway(input): Promise<GatewayRecord> { return { id: `gateway-${++nextId}`, ownerUserId: input.ownerUserId, name: input.name, slug: input.slug, status: 'active', config: {}, createdAt: new Date(), updatedAt: new Date() }; },
    async deleteGateway() { return false; },
    async listMcpServers(): Promise<McpServerRecord[] | undefined> { return undefined; },
    async createMcpServer(): Promise<McpServerRecord | undefined> { return undefined; },
    async deleteMcpServer() { return false; },
    async listTools(): Promise<ToolRecord[] | undefined> { return undefined; },
    async createTool(): Promise<ToolRecord | undefined> { return undefined; },
    async deleteTool() { return false; },
    async listToolSchemas(): Promise<ToolSchemaRecord[] | undefined> { return undefined; },
    async createToolSchemaVersion(): Promise<ToolSchemaRecord | undefined> { return undefined; },
    async listAuditLogs() { return []; },
  };
}

describe('authentication routes', () => {
  let app: ReturnType<typeof createApp>;
  beforeEach(() => { app = createApp(createMemoryRepository()); });

  it('registers a user and establishes an HttpOnly session cookie', async () => {
    const response = await app.request('/auth/register', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'Person@Example.com', name: 'Person', password: 'a-secure-password-123' }),
    });
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({ user: { email: 'person@example.com', name: 'Person' } });
    const cookie = response.headers.get('set-cookie');
    expect(cookie).toContain('mkconnect_session=');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
  });

  it('rejects invalid registration input', async () => {
    const response = await app.request('/auth/register', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email', password: 'short' }),
    });
    expect(response.status).toBe(400);
  });

  it('prevents duplicate account registration', async () => {
    const body = JSON.stringify({ email: 'person@example.com', password: 'a-secure-password-123' });
    await app.request('/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    const duplicate = await app.request('/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    expect(duplicate.status).toBe(409);
  });

  it('logs in, returns the current user, and revokes the session on logout', async () => {
    const body = JSON.stringify({ email: 'person@example.com', password: 'a-secure-password-123' });
    await app.request('/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    const login = await app.request('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    expect(login.status).toBe(200);
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const me = await app.request('/auth/me', { headers: { cookie } });
    expect(me.status).toBe(200);
    await expect(me.json()).resolves.toMatchObject({ user: { email: 'person@example.com' } });
    const logout = await app.request('/auth/logout', { method: 'POST', headers: { cookie } });
    expect(logout.status).toBe(200);
    const afterLogout = await app.request('/auth/me', { headers: { cookie } });
    expect(afterLogout.status).toBe(401);
  });

  it('does not disclose whether an account exists during login', async () => {
    const response = await app.request('/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'missing@example.com', password: 'a-secure-password-123' }),
    });
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: 'Invalid email or password' });
  });
});
