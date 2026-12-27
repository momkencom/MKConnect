import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';

/** Opens a SQLite database. Use :memory: for isolated tests and a file path for local deployments. */
export function createSqliteDatabase(filename: string) {
  const client = new Database(filename);
  client.pragma('foreign_keys = ON');
  client.pragma('journal_mode = WAL');
  return { db: drizzle(client, { schema }), client };
}

export type SqliteDatabase = ReturnType<typeof createSqliteDatabase>['db'];
