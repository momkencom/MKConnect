import { describe, expect, it } from 'vitest';
import {
  decryptSecret,
  digestToken,
  encryptSecret,
  generateApiKey,
  hashPassword,
  verifyPassword,
  verifyToken,
} from '../src/index';

describe('API key and token primitives', () => {
  it('generates a unique API key and exposes only its digest metadata for persistence', () => {
    const first = generateApiKey();
    const second = generateApiKey();

    expect(first.token).toMatch(/^mk_live_[a-f0-9]{18}\.[A-Za-z0-9_-]{43}$/);
    expect(first.prefix).toBe(first.token.split('.')[0]);
    expect(first.hash).toHaveLength(64);
    expect(first.token).not.toBe(second.token);
    expect(verifyToken(first.token, first.hash)).toBe(true);
    expect(verifyToken(second.token, first.hash)).toBe(false);
  });

  it('digests session tokens without retaining the raw token', () => {
    const token = `session_${'x'.repeat(48)}`;
    const digest = digestToken(token);

    expect(digest.prefix).toBe(token.slice(0, 16));
    expect(digest.hash).not.toContain(token);
    expect(verifyToken(token, digest.hash)).toBe(true);
    expect(verifyToken('short', digest.hash)).toBe(false);
  });

  it('rejects tokens that are too short to be secure', () => {
    expect(() => digestToken('short')).toThrow('Invalid token length');
  });
});

describe('password hashing', () => {
  it('hashes passwords with a salted scrypt digest and verifies the original', async () => {
    const encoded = await hashPassword('correct horse battery staple');

    expect(encoded).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(encoded).not.toContain('correct horse');
    await expect(verifyPassword('correct horse battery staple', encoded)).resolves.toBe(true);
    await expect(verifyPassword('incorrect password', encoded)).resolves.toBe(false);
  });

  it('rejects passwords outside the supported length range', async () => {
    await expect(hashPassword('too-short')).rejects.toThrow('12 and 1024');
  });

  it('rejects malformed or unsupported password hashes', async () => {
    await expect(verifyPassword('any password', 'bcrypt$invalid')).resolves.toBe(false);
  });
});

describe('encrypted upstream credentials', () => {
  const key = Buffer.alloc(32, 7).toString('base64url');
  const aad = 'mkconnect:mcp-server:server-123:credential:v1';

  it('round-trips a credential with authenticated encryption', () => {
    const encrypted = encryptSecret('upstream-secret-value', key, aad);
    expect(encrypted.ciphertext).not.toContain('upstream-secret-value');
    expect(decryptSecret(encrypted, key, aad)).toBe('upstream-secret-value');
  });

  it('rejects a modified payload, a different key, and a different server context', () => {
    const encrypted = encryptSecret('upstream-secret-value', key, aad);
    expect(() => decryptSecret({ ...encrypted, ciphertext: `${encrypted.ciphertext.slice(0, -1)}A` }, key, aad)).toThrow();
    expect(() => decryptSecret(encrypted, Buffer.alloc(32, 8).toString('base64url'), aad)).toThrow();
    expect(() => decryptSecret(encrypted, key, 'mkconnect:mcp-server:other:credential:v1')).toThrow();
  });

  it('rejects invalid encryption keys and empty secrets', () => {
    expect(() => encryptSecret('value', 'not-a-key', aad)).toThrow('32-byte base64url key');
    expect(() => encryptSecret('', key, aad)).toThrow('between 1 and 4096');
  });
});
