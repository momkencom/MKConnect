import { describe, expect, it } from 'vitest';
import * as sqlite from '../src/sqlite/schema';

const required = ['users', 'sessions', 'apiKeys', 'gateways', 'mcpServers', 'tools', 'toolSchemas', 'auditLogs', 'jobs'] as const;

describe('SQLite schema contract', () => {
  it('defines all logical tables in SQLite', () => {
    for (const table of required) expect(sqlite[table], 'SQLite missing ' + table).toBeDefined();
  });
});
