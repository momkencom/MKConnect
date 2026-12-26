import { defineConfig } from 'drizzle-kit';
export default defineConfig({ dialect: 'postgresql', schema: './src/postgres/schema.ts', out: './migrations/postgres', dbCredentials: { url: process.env.DATABASE_URL ?? 'postgresql://mkconnect:mkconnect@localhost:5432/mkconnect' }, strict: true, verbose: true });
