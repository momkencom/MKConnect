import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash, createCipheriv, createDecipheriv } from 'node:crypto';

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

export type EncryptedSecret = { version: 1; iv: string; authTag: string; ciphertext: string };

function decodeEncryptionKey(encodedKey: string): Buffer {
  if (!/^[A-Za-z0-9_-]{43}$/.test(encodedKey)) throw new Error('MCP_CREDENTIALS_ENCRYPTION_KEY must be a 32-byte base64url key');
  const key = Buffer.from(encodedKey, 'base64url');
  if (key.length !== 32 || key.toString('base64url') !== encodedKey) throw new Error('MCP_CREDENTIALS_ENCRYPTION_KEY must be a 32-byte base64url key');
  return key;
}

/** Encrypts a server credential with AES-256-GCM. The caller must keep the key outside the database. */
export function encryptSecret(value: string, encodedKey: string, associatedData: string): EncryptedSecret {
  if (!value || value.length > 4096) throw new Error('Secret must contain between 1 and 4096 characters');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', decodeEncryptionKey(encodedKey), iv);
  cipher.setAAD(Buffer.from(associatedData, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return { version: 1, iv: iv.toString('base64url'), authTag: cipher.getAuthTag().toString('base64url'), ciphertext: ciphertext.toString('base64url') };
}

/** Decrypts a credential and rejects malformed payloads, wrong keys, or altered ciphertext. */
export function decryptSecret(payload: EncryptedSecret, encodedKey: string, associatedData: string): string {
  if (payload.version !== 1 || !/^[A-Za-z0-9_-]{16}$/.test(payload.iv) || !/^[A-Za-z0-9_-]{22}$/.test(payload.authTag) || !/^[A-Za-z0-9_-]*$/.test(payload.ciphertext)) {
    throw new Error('Invalid encrypted secret payload');
  }
  const key = decodeEncryptionKey(encodedKey);
  const iv = Buffer.from(payload.iv, 'base64url');
  const authTag = Buffer.from(payload.authTag, 'base64url');
  const ciphertext = Buffer.from(payload.ciphertext, 'base64url');
  if (iv.length !== 12 || authTag.length !== 16) throw new Error('Invalid encrypted secret payload');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(associatedData, 'utf8'));
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
