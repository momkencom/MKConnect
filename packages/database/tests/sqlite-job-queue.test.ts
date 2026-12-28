import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { completeJob, enqueueJob, failJob, heartbeatJob, claimJobs } from '../src/sqlite/queue';

describe('SQLite durable job queue', () => {
  let client: Database.Database;
  const now = new Date('2026-01-01T00:00:00.000Z');

  function setup() {
    client = new Database(':memory:');
    client.exec(`
      CREATE TABLE jobs (
        id TEXT PRIMARY KEY NOT NULL,
        queue TEXT NOT NULL DEFAULT 'default',
        type TEXT NOT NULL,
        payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 5,
        available_at INTEGER NOT NULL,
        locked_at INTEGER,
        locked_by TEXT,
        lease_expires_at INTEGER,
        last_error TEXT,
        result TEXT,
        idempotency_key TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        completed_at INTEGER
      );
      CREATE UNIQUE INDEX jobs_queue_idempotency_uq ON jobs(queue, idempotency_key) WHERE idempotency_key IS NOT NULL;
      CREATE INDEX jobs_ready_idx ON jobs(queue, status, available_at, created_at);
      CREATE INDEX jobs_lease_idx ON jobs(status, lease_expires_at);
    `);
    return client;
  }

  afterEach(() => client?.close());

  it('enqueues idempotently within a queue', () => {
    const db = setup();
    const first = enqueueJob(db, { type: 'sync', payload: { account: 7 }, idempotencyKey: 'sync-7' }, now);
    const second = enqueueJob(db, { type: 'sync', payload: { account: 7 }, idempotencyKey: 'sync-7' }, now);
    expect(second.id).toBe(first.id);
    expect(db.prepare('SELECT COUNT(*) AS count FROM jobs').get()).toEqual({ count: 1 });
  });

  it('claims available work and increments attempts atomically', () => {
    const db = setup();
    enqueueJob(db, { type: 'sync', payload: { account: 7 } }, now);
    const claimed = claimJobs(db, 'worker-a', { now, limit: 2, leaseMs: 30_000 });
    expect(claimed).toHaveLength(1);
    expect(claimed[0]).toMatchObject({ type: 'sync', status: 'running', attempts: 1, lockedBy: 'worker-a' });
    expect(claimJobs(db, 'worker-b', { now, limit: 2, leaseMs: 30_000 })).toHaveLength(0);
  });

  it('extends a live lease only for its owning worker', () => {
    const db = setup();
    const job = enqueueJob(db, { type: 'sync', payload: {} }, now);
    claimJobs(db, 'worker-a', { now, limit: 1, leaseMs: 1000 });
    expect(heartbeatJob(db, job.id, 'worker-b', 5000, now)).toBe(false);
    expect(heartbeatJob(db, job.id, 'worker-a', 5000, now)).toBe(true);
  });

  it('completes a job only for its lease owner and stores the result', () => {
    const db = setup();
    const job = enqueueJob(db, { type: 'sync', payload: {} }, now);
    claimJobs(db, 'worker-a', { now, limit: 1, leaseMs: 1000 });
    expect(completeJob(db, job.id, 'worker-b', { ok: true }, now)).toBe(false);
    expect(completeJob(db, job.id, 'worker-a', { ok: true }, now)).toBe(true);
    expect(db.prepare('SELECT status, result FROM jobs WHERE id = ?').get(job.id)).toEqual({ status: 'completed', result: '{"ok":true}' });
  });

  it('retries failures with bounded exponential backoff and eventually marks them failed', () => {
    const db = setup();
    const job = enqueueJob(db, { type: 'sync', payload: {}, maxAttempts: 3 }, now);
    claimJobs(db, 'worker-a', { now, limit: 1, leaseMs: 1000 });
    expect(failJob(db, job.id, 'worker-a', new Error('temporary'), { now, baseDelayMs: 1000, maxDelayMs: 1500 })).toMatchObject({ status: 'queued', attempts: 1, availableAt: new Date(now.getTime() + 1000) });
    const secondAttemptAt = new Date(now.getTime() + 1000);
    claimJobs(db, 'worker-a', { now: secondAttemptAt, limit: 1, leaseMs: 1000 });
    expect(failJob(db, job.id, 'worker-a', new Error('still temporary'), { now: secondAttemptAt, baseDelayMs: 1000, maxDelayMs: 1500 })).toMatchObject({ status: 'queued', attempts: 2, availableAt: new Date(now.getTime() + 2500) });
    const thirdAttemptAt = new Date(now.getTime() + 2500);
    claimJobs(db, 'worker-a', { now: thirdAttemptAt, limit: 1, leaseMs: 1000 });
    expect(failJob(db, job.id, 'worker-a', new Error('permanent'), { now: thirdAttemptAt, baseDelayMs: 1000, maxDelayMs: 1500 })).toMatchObject({ status: 'failed', attempts: 3 });
  });

  it('recovers expired leases and fails jobs whose attempts are exhausted', () => {
    const db = setup();
    const retryable = enqueueJob(db, { type: 'retry', payload: {}, maxAttempts: 3 }, now);
    const exhausted = enqueueJob(db, { type: 'dead', payload: {}, maxAttempts: 1 }, now);
    claimJobs(db, 'worker-a', { now, limit: 2, leaseMs: 1000 });
    const recovered = claimJobs(db, 'worker-b', { now: new Date(now.getTime() + 1001), limit: 2, leaseMs: 1000 });
    expect(recovered.map((job) => job.id)).toEqual([retryable.id]);
    const dead = db.prepare('SELECT status, last_error FROM jobs WHERE id = ?').get(exhausted.id) as { status: string; last_error: string };
    expect(dead).toMatchObject({ status: 'failed', last_error: 'Job lease expired' });
  });
});
