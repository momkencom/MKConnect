import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export function createPostgresDatabase(connectionString: string) {
  const client = postgres(connectionString, { max: 10, idle_timeout: 20, connect_timeout: 10 });
  return { db: drizzle(client, { schema }), client };
}

export type PostgresDatabase = ReturnType<typeof createPostgresDatabase>['db'];
