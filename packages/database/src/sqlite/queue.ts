import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed';

export type JobRecord<TPayload = unknown, TResult = unknown> = {
  id: string;
  queue: string;
  type: string;
  payload: TPayload;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  availableAt: Date;
  lockedAt: Date | null;
  lockedBy: string | null;
  leaseExpiresAt: Date | null;
  lastError: string | null;
  result: TResult | null;
  idempotencyKey: string | null;
  createdAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
};

type JobRow = {
  id: string; queue: string; type: string; payload: string; status: JobStatus;
  attempts: number; max_attempts: number; available_at: number; locked_at: number | null;
  locked_by: string | null; lease_expires_at: number | null; last_error: string | null;
  result: string | null; idempotency_key: string | null; created_at: number; updated_at: number;
  completed_at: number | null;
};

function mapJob<TPayload = unknown, TResult = unknown>(row: JobRow): JobRecord<TPayload, TResult> {
  return {
    id: row.id, queue: row.queue, type: row.type, payload: JSON.parse(row.payload) as TPayload,
    status: row.status, attempts: row.attempts, maxAttempts: row.max_attempts,
    availableAt: new Date(row.available_at), lockedAt: row.locked_at === null ? null : new Date(row.locked_at),
    lockedBy: row.locked_by, leaseExpiresAt: row.lease_expires_at === null ? null : new Date(row.lease_expires_at),
    lastError: row.last_error, result: row.result === null ? null : JSON.parse(row.result) as TResult,
    idempotencyKey: row.idempotency_key, createdAt: new Date(row.created_at), updatedAt: new Date(row.updated_at),
    completedAt: row.completed_at === null ? null : new Date(row.completed_at),
  };
}

export function enqueueJob<TPayload>(
  client: Database.Database,
  input: { type: string; payload: TPayload; queue?: string; maxAttempts?: number; availableAt?: Date; idempotencyKey?: string },
  now = new Date(),
): JobRecord<TPayload> {
  if (!input.type.trim()) throw new Error('Job type is required');
  const queue = input.queue?.trim() || 'default';
  const maxAttempts = input.maxAttempts ?? 5;
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 100) throw new Error('maxAttempts must be an integer between 1 and 100');
  const id = randomUUID();
  client.prepare(`
    INSERT OR IGNORE INTO jobs
      (id, queue, type, payload, status, attempts, max_attempts, available_at, idempotency_key, created_at, updated_at)
    VALUES (@id, @queue, @type, @payload, 'queued', 0, @maxAttempts, @availableAt, @idempotencyKey, @now, @now)
  `).run({
    id, queue, type: input.type, payload: JSON.stringify(input.payload), maxAttempts,
    availableAt: (input.availableAt ?? now).getTime(), idempotencyKey: input.idempotencyKey ?? null, now: now.getTime(),
  });
  const row = input.idempotencyKey
    ? client.prepare('SELECT * FROM jobs WHERE queue = ? AND idempotency_key = ?').get(queue, input.idempotencyKey) as JobRow
    : client.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow;
  return mapJob<TPayload>(row);
}

export function claimJobs(
  client: Database.Database,
  workerId: string,
  options: { now?: Date; limit?: number; leaseMs?: number; queue?: string } = {},
): JobRecord[] {
  if (!workerId.trim()) throw new Error('workerId is required');
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const limit = options.limit ?? 1;
  const leaseMs = options.leaseMs ?? 30_000;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('limit must be an integer between 1 and 100');
  if (!Number.isSafeInteger(leaseMs) || leaseMs < 1000) throw new Error('leaseMs must be at least 1000');

  const claim = client.transaction(() => {
    client.prepare(`
      UPDATE jobs
      SET status = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'queued' END,
          locked_at = NULL, locked_by = NULL, lease_expires_at = NULL,
          available_at = @now, updated_at = @now,
          last_error = 'Job lease expired'
      WHERE status = 'running' AND lease_expires_at <= @now
    `).run({ now: nowMs });

    const eligible = client.prepare(`
      SELECT id FROM jobs
      WHERE status = 'queued' AND available_at <= @now AND (@queue IS NULL OR queue = @queue)
      ORDER BY available_at ASC, created_at ASC, id ASC LIMIT @limit
    `).all({ now: nowMs, queue: options.queue ?? null, limit }) as Array<{ id: string }>;

    const update = client.prepare(`
      UPDATE jobs SET status = 'running', attempts = attempts + 1,
        locked_at = @now, locked_by = @workerId, lease_expires_at = @leaseExpiresAt, updated_at = @now
      WHERE id = @id AND status = 'queued' AND available_at <= @now
    `);
    const select = client.prepare('SELECT * FROM jobs WHERE id = ?');
    const claimed: JobRecord[] = [];
    for (const { id } of eligible) {
      const result = update.run({ id, now: nowMs, workerId, leaseExpiresAt: nowMs + leaseMs });
      if (result.changes === 1) claimed.push(mapJob(select.get(id) as JobRow));
    }
    return claimed;
  });
  return claim.immediate();
}

export function heartbeatJob(client: Database.Database, id: string, workerId: string, leaseMs: number, now = new Date()): boolean {
  if (!Number.isSafeInteger(leaseMs) || leaseMs < 1000) throw new Error('leaseMs must be at least 1000');
  const result = client.prepare(`
    UPDATE jobs SET lease_expires_at = @leaseExpiresAt, updated_at = @now
    WHERE id = @id AND status = 'running' AND locked_by = @workerId AND lease_expires_at > @now
  `).run({ id, workerId, now: now.getTime(), leaseExpiresAt: now.getTime() + leaseMs });
  return result.changes === 1;
}

export function completeJob<TResult>(
  client: Database.Database, id: string, workerId: string, result: TResult, now = new Date(),
): boolean {
  const timestamp = now.getTime();
  const update = client.prepare(`
    UPDATE jobs SET status = 'completed', result = @result, locked_at = NULL, locked_by = NULL,
      lease_expires_at = NULL, completed_at = @now, updated_at = @now
    WHERE id = @id AND status = 'running' AND locked_by = @workerId AND lease_expires_at > @now
  `);
  return update.run({ id, workerId, result: JSON.stringify(result), now: timestamp }).changes === 1;
}

export function failJob(
  client: Database.Database,
  id: string,
  workerId: string,
  error: unknown,
  options: { now?: Date; baseDelayMs?: number; maxDelayMs?: number } = {},
): JobRecord | undefined {
  const now = options.now ?? new Date();
  const baseDelayMs = options.baseDelayMs ?? 1000;
  const maxDelayMs = options.maxDelayMs ?? 60_000;
  if (!Number.isSafeInteger(baseDelayMs) || baseDelayMs < 0 || !Number.isSafeInteger(maxDelayMs) || maxDelayMs < baseDelayMs) {
    throw new Error('Retry delays must be safe non-negative integers and maxDelayMs must be >= baseDelayMs');
  }
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 4000);
  const fail = client.transaction(() => {
    const row = client.prepare(`
      SELECT * FROM jobs WHERE id = ? AND status = 'running' AND locked_by = ? AND lease_expires_at > ?
    `).get(id, workerId, now.getTime()) as JobRow | undefined;
    if (!row) return undefined;
    const terminal = row.attempts >= row.max_attempts;
    const delay = Math.min(maxDelayMs, baseDelayMs * (2 ** Math.max(0, row.attempts - 1)));
    client.prepare(`
      UPDATE jobs SET status = @status, available_at = @availableAt, last_error = @message,
        locked_at = NULL, locked_by = NULL, lease_expires_at = NULL, updated_at = @now
      WHERE id = @id AND status = 'running' AND locked_by = @workerId AND lease_expires_at > @now
    `).run({
      id, workerId, status: terminal ? 'failed' : 'queued',
      availableAt: terminal ? now.getTime() : now.getTime() + delay, message, now: now.getTime(),
    });
    return mapJob(client.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow);
  });
  return fail.immediate();
}
