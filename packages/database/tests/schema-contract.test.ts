import { describe, expect, it } from 'vitest';
import * as pg from '../src/postgres/schema';
import * as sqlite from '../src/sqlite/schema';
const required = ['users', 'sessions', 'apiKeys', 'gateways', 'mcpServers', 'tools', 'toolSchemas', 'auditLogs'] as const;
describe('database dialect schema contract', () => { it('defines all logical tables in PostgreSQL and SQLite', () => { for (const table of required) { expect(pg[table], `PostgreSQL missing ${table}`).toBeDefined(); expect(sqlite[table], `SQLite missing ${table}`).toBeDefined(); } }); });
