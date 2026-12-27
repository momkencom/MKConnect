import { and, lt, isNotNull } from 'drizzle-orm';
import { createPostgresDatabase } from '@mkconnect/database';
import { apiKeys, auditLogs, sessions } from '@mkconnect/database/postgres';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is required');

const intervalMs = Number(process.env.WORKER_CLEANUP_INTERVAL_MS ?? 15 * 60 * 1000);
if (!Number.isSafeInteger(intervalMs) || intervalMs < 60_000) throw new Error('WORKER_CLEANUP_INTERVAL_MS must be at least 60000');
const { db, client } = createPostgresDatabase(connectionString);

async function runMaintenance() {
  const now = new Date();
  const auditRetention = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
  const revokedKeyRetention = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const expiredSessions = await db.delete(sessions).where(lt(sessions.expiresAt, now)).returning({ id: sessions.id });
  const retiredKeys = await db.delete(apiKeys).where(and(isNotNull(apiKeys.revokedAt), lt(apiKeys.revokedAt, revokedKeyRetention))).returning({ id: apiKeys.id });
  const oldAuditEvents = await db.delete(auditLogs).where(lt(auditLogs.createdAt, auditRetention)).returning({ id: auditLogs.id });
  console.info('Maintenance completed', { expiredSessions: expiredSessions.length, retiredKeys: retiredKeys.length, oldAuditEvents: oldAuditEvents.length });
}

let running = false;
async function tick() {
  if (running) return;
  running = true;
  try { await runMaintenance(); }
  catch (error) { console.error('Maintenance job failed', error); }
  finally { running = false; }
}

const timer = setInterval(() => void tick(), intervalMs);
void tick();
console.info(`MKConnect worker started; maintenance interval ${intervalMs}ms`);

async function shutdown() {
  clearInterval(timer);
  await client.end({ timeout: 5 });
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
