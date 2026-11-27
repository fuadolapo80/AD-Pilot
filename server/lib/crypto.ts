import crypto from 'node:crypto';

let ephemeralKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  const envKey = process.env.TOKEN_ENCRYPTION_KEY?.trim();
  if (envKey) {
    // Derive a deterministic 32-byte key from the configured secret
    return crypto.createHash('sha256').update(envKey).digest();
  }
  if (!ephemeralKey) {
    ephemeralKey = crypto.randomBytes(32);
  }
  return ephemeralKey;
}

export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, encrypted]).toString('base64url');
}

export function decryptSecret(ciphertext: string): string {
  const key = getEncryptionKey();
  const raw = Buffer.from(ciphertext, 'base64url');
  if (raw.length < 28) {
    throw new Error('Invalid encrypted token payload.');
  }
  const iv = raw.subarray(0, 12);
  const authTag = raw.subarray(12, 28);
  const data = raw.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString('utf8');
}

export function signOAuthState(payload: Record<string, unknown>): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getEncryptionKey())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyOAuthState<T = Record<string, unknown>>(state: string): T {
  const parts = state.split('.');
  if (parts.length !== 2) {
    throw new Error('Invalid OAuth state parameter.');
  }
  const [encoded, sig] = parts;
  const expected = crypto
    .createHmac('sha256', getEncryptionKey())
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    throw new Error('OAuth state signature verification failed.');
  }
  return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T;
}
