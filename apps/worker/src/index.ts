import { randomUUID } from 'node:crypto';
import { and, isNotNull, lt } from 'drizzle-orm';
import { createSqliteDatabase, claimJobs, completeJob, failJob, enqueueJob } from '@mkconnect/database';
import { apiKeys, auditLogs, sessions } from '@mkconnect/database/sqlite';

const databasePath = process.env.SQLITE_DATABASE_PATH ?? './.data/mkconnect.sqlite';
const { db, client } = createSqliteDatabase(databasePath);
const workerId = process.env.WORKER_ID ?? 'worker-' + randomUUID();
const pollIntervalMs = Number(process.env.WORKER_POLL_INTERVAL_MS ?? 1000);
const concurrency = Number(process.env.WORKER_CONCURRENCY ?? 4);
const leaseMs = Number(process.env.WORKER_JOB_LEASE_MS ?? 5 * 60 * 1000);
const cleanupIntervalMs = Number(process.env.WORKER_CLEANUP_INTERVAL_MS ?? 15 * 60 * 1000);

for (const [name, value, minimum] of [
  ['WORKER_POLL_INTERVAL_MS', pollIntervalMs, 250],
  ['WORKER_CONCURRENCY', concurrency, 1],
  ['WORKER_JOB_LEASE_MS', leaseMs, 1000],
  ['WORKER_CLEANUP_INTERVAL_MS', cleanupIntervalMs, 60_000],
] as const) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new Error(name + ' must be an integer >= ' + minimum);
}

async function runMaintenance() {
  const now = new Date();
  const auditRetention = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
  const revokedKeyRetention = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const expiredSessions = await db.delete(sessions).where(lt(sessions.expiresAt, now)).returning({ id: sessions.id });
  const retiredKeys = await db.delete(apiKeys).where(and(isNotNull(apiKeys.revokedAt), lt(apiKeys.revokedAt, revokedKeyRetention))).returning({ id: apiKeys.id });
  const oldAuditEvents = await db.delete(auditLogs).where(lt(auditLogs.createdAt, auditRetention)).returning({ id: auditLogs.id });
  const summary = { expiredSessions: expiredSessions.length, retiredKeys: retiredKeys.length, oldAuditEvents: oldAuditEvents.length };
  console.info('Maintenance completed', summary);
  return summary;
}

async function processJob(job: ReturnType<typeof claimJobs>[number]) {
  try {
    if (job.type === 'maintenance.cleanup') {
      const result = await runMaintenance();
      if (!completeJob(client, job.id, workerId, result)) throw new Error('Job lease was lost before completion');
      return;
    }
    throw new Error('No handler registered for job type: ' + job.type);
  } catch (error) {
    const updated = failJob(client, job.id, workerId, error);
    if (!updated) console.warn('Job result discarded because its lease is no longer owned', { jobId: job.id });
    else console.error('Job processing failed', { jobId: job.id, status: updated.status, error: updated.lastError });
  }
}

let polling = false;
let stopping = false;
async function poll() {
  if (polling || stopping) return;
  polling = true;
  try {
    const jobs = claimJobs(client, workerId, { limit: concurrency, leaseMs });
    await Promise.all(jobs.map(processJob));
  } catch (error) {
    console.error('Job queue poll failed', error);
  } finally {
    polling = false;
  }
}

const timer = setInterval(() => void poll(), pollIntervalMs);
void poll();
console.info('MKConnect SQLite worker started', { workerId, pollIntervalMs, concurrency, leaseMs });

async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  clearInterval(maintenanceTimer);
  while (polling) await new Promise((resolve) => setTimeout(resolve, 25));
  client.close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

function enqueueMaintenanceJob() {
  try {
    enqueueJob(client, {
      type: 'maintenance.cleanup',
      payload: {},
      idempotencyKey: 'maintenance:' + Math.floor(Date.now() / cleanupIntervalMs),
    });
  } catch (error) {
    console.error('Could not enqueue maintenance job', error);
  }
}

enqueueMaintenanceJob();
const maintenanceTimer = setInterval(enqueueMaintenanceJob, cleanupIntervalMs);
