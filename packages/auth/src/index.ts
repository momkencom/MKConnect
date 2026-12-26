import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from 'node:crypto';

const API_KEY_PREFIX = 'mk_live';
const API_KEY_PUBLIC_BYTES = 9;
const API_KEY_SECRET_BYTES = 32;
const SCRYPT_N = 32_768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_MAX_MEMORY = 64 * 1024 * 1024;

function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, SCRYPT_KEY_LENGTH, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
      maxmem: SCRYPT_MAX_MEMORY,
    }, (error, key) => {
      if (error) reject(error);
      else resolve(key as Buffer);
    });
  });
}

export type AuthPrincipal = { userId: string; sessionId?: string; scopes: readonly string[] };
export type AuthContext = { principal: AuthPrincipal; requestId: string };
/** Persist only token digests; never persist raw API or session tokens. */
export type TokenDigest = { prefix: string; hash: string };
export type GeneratedApiKey = TokenDigest & { token: string };

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function constantTimeHexEqual(left: string, right: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
}

/** Creates a high-entropy API key. Store only prefix/hash; display token once. */
export function generateApiKey(): GeneratedApiKey {
  const publicId = randomBytes(API_KEY_PUBLIC_BYTES).toString('hex');
  const secret = randomBytes(API_KEY_SECRET_BYTES).toString('base64url');
  const token = `${API_KEY_PREFIX}_${publicId}.${secret}`;
  return { token, prefix: `${API_KEY_PREFIX}_${publicId}`, hash: sha256(token) };
}

/** Hashes a bearer token for storage. SHA-256 is suitable because tokens are random and high entropy. */
export function digestToken(token: string, prefixLength = 16): TokenDigest {
  if (token.length < 32 || token.length > 512) throw new Error('Invalid token length');
  return { prefix: token.slice(0, prefixLength), hash: sha256(token) };
}

/** Verify a presented token against a stored digest using constant-time comparison. */
export function verifyToken(token: string, expectedHash: string): boolean {
  if (token.length < 32 || token.length > 512) return false;
  return constantTimeHexEqual(sha256(token), expectedHash);
}

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 12 || password.length > 1024) {
    throw new Error('Password must be between 12 and 1024 characters');
  }
  const salt = randomBytes(16);
  const derived = await deriveKey(password, salt);
  return [
    'scrypt',
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString('base64url'),
    derived.toString('base64url'),
  ].join('$');
}

export async function verifyPassword(password: string, encodedHash: string): Promise<boolean> {
  const parts = encodedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, nText, rText, pText, saltText, hashText] = parts;
  const n = Number(nText);
  const r = Number(rText);
  const p = Number(pText);
  if (n !== SCRYPT_N || r !== SCRYPT_R || p !== SCRYPT_P) return false;
  if (!/^[A-Za-z0-9_-]{20,24}$/.test(saltText) || !/^[A-Za-z0-9_-]{80,90}$/.test(hashText)) return false;

  try {
    const salt = Buffer.from(saltText, 'base64url');
    const expected = Buffer.from(hashText, 'base64url');
    if (salt.length !== 16 || expected.length !== SCRYPT_KEY_LENGTH) return false;
    const actual = await deriveKey(password, salt);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
