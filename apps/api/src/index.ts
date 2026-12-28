import { serve } from '@hono/node-server';
import { createSqliteDatabase } from '@mkconnect/database';
import { createApp } from './app';
import { createDrizzleAuthRepository } from './auth-repository';

const databasePath = process.env.SQLITE_DATABASE_PATH ?? './.data/mkconnect.sqlite';
const { db, client } = createSqliteDatabase(databasePath);
const app = createApp(createDrizzleAuthRepository(db));
const port = Number(process.env.API_PORT ?? 4000);

const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`MKConnect API listening on http://localhost:${info.port}`);
});

const shutdown = async () => {
  server.close();
  client.close();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
