import { afterEach, describe, expect, it } from 'vitest';
import { createSqliteDatabase } from '../src';

describe('SQLite client', () => {
  let close: (() => void) | undefined;
  afterEach(() => close?.());

  it('opens an isolated database with foreign-key enforcement enabled', () => {
    const connection = createSqliteDatabase(':memory:');
    close = () => connection.client.close();
    const result = connection.client.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    expect(result.foreign_keys).toBe(1);
  });
});
