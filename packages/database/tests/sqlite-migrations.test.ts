import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { createSqliteDatabase } from '../src';

describe('SQLite migrations', () => {
  let close: (() => void) | undefined;
  afterEach(() => close?.());

  it('applies the versioned migration chain including the durable jobs table', () => {
    const { db, client } = createSqliteDatabase(':memory:');
    close = () => client.close();
    const migrationsFolder = resolve(dirname(fileURLToPath(import.meta.url)), '../migrations/sqlite');
    migrate(db, { migrationsFolder });
    const tables = client.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>;
    expect(tables.map((table) => table.name)).toContain('jobs');
    const indexes = client.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as Array<{ name: string }>;
    expect(indexes.map((index) => index.name)).toContain('jobs_ready_idx');
  });
});
