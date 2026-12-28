import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { createSqliteDatabase } from '@mkconnect/database';
import { createDrizzleAuthRepository } from '../src/auth-repository';

describe('SQLite auth repository', () => {
  let close: (() => void) | undefined;
  afterEach(() => close?.());

  it('creates tools and publishes schema versions inside synchronous SQLite transactions', async () => {
    const { db, client } = createSqliteDatabase(':memory:');
    close = () => client.close();
    const migrationsFolder = resolve(dirname(fileURLToPath(import.meta.url)), '../../../packages/database/migrations/sqlite');
    migrate(db, { migrationsFolder });
    const repository = createDrizzleAuthRepository(db);
    const user = await repository.createUser({ email: 'owner@example.com', name: 'Owner', passwordHash: 'test-hash' });
    const gateway = await repository.createGateway({ ownerUserId: user.id, name: 'Primary', slug: 'primary' });
    const server = await repository.createMcpServer({ userId: user.id, gatewayId: gateway.id, name: 'CRM', slug: 'crm', endpointUrl: 'https://mcp.example.com', transport: 'streamable-http' });
    expect(server).toBeDefined();
    const tool = await repository.createTool({ userId: user.id, gatewayId: gateway.id, serverId: server!.id, name: 'search', inputSchema: { type: 'object' } });
    expect(tool).toMatchObject({ name: 'search', inputSchema: { type: 'object' } });
    const versions = await repository.listToolSchemas(user.id, gateway.id, server!.id, tool!.id);
    expect(versions).toMatchObject([{ version: 1, isActive: true }]);
    const next = await repository.createToolSchemaVersion({ userId: user.id, gatewayId: gateway.id, serverId: server!.id, toolId: tool!.id, schema: { type: 'object', properties: { q: { type: 'string' } } } });
    expect(next).toMatchObject({ version: 2, isActive: true });
    await expect(repository.listToolSchemas(user.id, gateway.id, server!.id, tool!.id)).resolves.toMatchObject([
      { version: 2, isActive: true },
      { version: 1, isActive: false },
    ]);
  });
});
