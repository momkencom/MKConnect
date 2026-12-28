import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { createSqliteDatabase } from './sqlite/client';

const databasePath = process.env.SQLITE_DATABASE_PATH ?? './.data/mkconnect.sqlite';
const { db, client } = createSqliteDatabase(databasePath);
const migrationsFolder = resolve(dirname(fileURLToPath(import.meta.url)), '../migrations/sqlite');

try {
  migrate(db, { migrationsFolder });
  console.info('SQLite migrations applied', { databasePath, migrationsFolder });
} finally {
  client.close();
}
