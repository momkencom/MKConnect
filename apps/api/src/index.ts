import { serve } from '@hono/node-server';
import { createPostgresDatabase } from '@mkconnect/database';
import { createApp } from './app';
import { createDrizzleAuthRepository } from './auth-repository';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is required');

const { db, client } = createPostgresDatabase(connectionString);
const app = createApp(createDrizzleAuthRepository(db));
const port = Number(process.env.API_PORT ?? 4000);

const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`MKConnect API listening on http://localhost:${info.port}`);
});

const shutdown = async () => {
  server.close();
  await client.end({ timeout: 5 });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
