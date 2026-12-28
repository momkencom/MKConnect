import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

/** Opens the shared SQLite database. Relative paths are anchored at the monorepo root. */
export function createSqliteDatabase(filename = './.data/mkconnect.sqlite') {
  const resolvedFilename = filename === ':memory:' || isAbsolute(filename) ? filename : resolve(repositoryRoot, filename);
  if (resolvedFilename !== ':memory:') mkdirSync(dirname(resolvedFilename), { recursive: true });
  const client = new Database(resolvedFilename);
  client.pragma('foreign_keys = ON');
  client.pragma('journal_mode = WAL');
  client.pragma('busy_timeout = 5000');
  return { db: drizzle(client, { schema }), client };
}

export type SqliteDatabase = ReturnType<typeof createSqliteDatabase>['db'];
