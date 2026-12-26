import { defineConfig } from 'drizzle-kit';
export default defineConfig({ dialect: 'sqlite', schema: './src/sqlite/schema.ts', out: './migrations/sqlite', dbCredentials: { url: process.env.SQLITE_DATABASE_URL ?? 'file:./.data/mkconnect.sqlite' }, strict: true, verbose: true });
