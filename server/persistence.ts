import crypto from 'node:crypto';
import { gt, lt } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { appState, revokedTokens } from '../db/schema.ts';

/**
 * Netlify Database-backed state for the console.
 *
 * Server instances are short-lived and may run side by side, so nothing that
 * must survive lives only in memory. `refreshState()` runs at the start of
 * every API request and loads the current rows into a per-instance cache,
 * which lets the rest of the code read state synchronously. Writes go
 * straight to the database and update the cache.
 */

const SESSION_KEY_STATE = 'session_signing_key';
const FALLBACK_STORE_KEY_STATE = 'fallback_store_key';

export interface EncryptedEnvelope {
  version: 1;
  iv: string;
  tag: string;
  ciphertext: string;
}

let stateCache = new Map<string, unknown>();
let revokedCache = new Set<string>();

async function loadRows(): Promise<void> {
  const [rows, revoked] = await Promise.all([
    db.select().from(appState),
    db
      .select({ jti: revokedTokens.jti })
      .from(revokedTokens)
      .where(gt(revokedTokens.expiresAt, new Date())),
  ]);
  stateCache = new Map(rows.map((row) => [row.key, row.value]));
  revokedCache = new Set(revoked.map((row) => row.jti));
}

export async function refreshState(): Promise<void> {
  await loadRows();
  let created = false;
  for (const key of [SESSION_KEY_STATE, FALLBACK_STORE_KEY_STATE]) {
    if (typeof stateCache.get(key) !== 'string') {
      // Generated once and shared by every instance; the insert is a no-op
      // if another instance created it first.
      await insertStateIfAbsent(key, crypto.randomBytes(32).toString('hex'));
      created = true;
    }
  }
  if (created) {
    await loadRows();
  }
}

export function getState<T>(key: string): T | undefined {
  return stateCache.get(key) as T | undefined;
}

export async function setState(key: string, value: unknown): Promise<void> {
  const now = new Date();
  await db
    .insert(appState)
    .values({ key, value, updatedAt: now })
    .onConflictDoUpdate({ target: appState.key, set: { value, updatedAt: now } });
  stateCache.set(key, value);
}

/** Inserts the value only if the key is unset. Returns true if this call created it. */
export async function insertStateIfAbsent(key: string, value: unknown): Promise<boolean> {
  const inserted = await db
    .insert(appState)
    .values({ key, value })
    .onConflictDoNothing({ target: appState.key })
    .returning({ key: appState.key });
  if (inserted.length > 0) {
    stateCache.set(key, value);
    return true;
  }
  return false;
}

function requireSecret(key: string): Buffer {
  const hex = stateCache.get(key);
  if (typeof hex !== 'string' || hex.length < 64) {
    throw new Error('Server state is not loaded yet.');
  }
  return Buffer.from(hex, 'hex');
}

export function getSessionSigningKey(): Buffer {
  return requireSecret(SESSION_KEY_STATE);
}

// ---------------------------------------------------------------------------
// Revoked session tokens
// ---------------------------------------------------------------------------

export function isTokenRevoked(jti: string): boolean {
  return revokedCache.has(jti);
}

export async function revokeToken(jti: string, expiresAtMs: number): Promise<void> {
  await db
    .insert(revokedTokens)
    .values({ jti, expiresAt: new Date(expiresAtMs) })
    .onConflictDoNothing({ target: revokedTokens.jti });
  revokedCache.add(jti);
  await db.delete(revokedTokens).where(lt(revokedTokens.expiresAt, new Date()));
}

// ---------------------------------------------------------------------------
// Encryption of stored router credentials and customer records
// ---------------------------------------------------------------------------

const derivedKeyCache = new Map<string, Buffer>();

function deriveKey(secret: string, salt: string): Buffer {
  const cacheKey = `${salt}:${crypto.createHash('sha256').update(secret).digest('hex')}`;
  let key = derivedKeyCache.get(cacheKey);
  if (!key) {
    key = crypto.scryptSync(secret, salt, 32);
    derivedKeyCache.set(cacheKey, key);
  }
  return key;
}

/**
 * Keys to try, in order. ROUTER_STORE_KEY is used when set; otherwise a random
 * key kept in the database is used so the app works without extra setup.
 */
function candidateKeys(salt: string): Buffer[] {
  const keys: Buffer[] = [];
  const envSecret = (process.env.ROUTER_STORE_KEY ?? '').trim();
  if (envSecret) {
    keys.push(deriveKey(envSecret, salt));
  }
  keys.push(deriveKey(requireSecret(FALLBACK_STORE_KEY_STATE).toString('hex'), salt));
  return keys;
}

export function usesEnvStoreKey(): boolean {
  return (process.env.ROUTER_STORE_KEY ?? '').trim().length > 0;
}

export function encryptJson(value: unknown, salt: string): EncryptedEnvelope {
  const key = candidateKeys(salt)[0];
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    version: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

export function decryptJson<T>(envelope: EncryptedEnvelope, salt: string): T {
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
  for (const key of candidateKeys(salt)) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return JSON.parse(plaintext.toString('utf8')) as T;
    } catch {
      // Try the next key.
    }
  }
  throw new Error(
    'Stored data could not be decrypted. ROUTER_STORE_KEY may have changed since it was saved.'
  );
}

/**
 * Reads an encrypted list from state, reusing the last decrypted copy when the
 * stored envelope hasn't changed.
 */
export function createEncryptedListStore<T>(stateKey: string, salt: string) {
  let decodedIv: string | null = null;
  let items: T[] = [];

  return {
    read(): T[] {
      const envelope = getState<EncryptedEnvelope>(stateKey);
      if (!envelope || envelope.version !== 1) {
        decodedIv = null;
        items = [];
        return items;
      }
      if (decodedIv !== envelope.iv) {
        const parsed = decryptJson<unknown>(envelope, salt);
        if (!Array.isArray(parsed)) {
          throw new Error(`Corrupt ${stateKey} payload.`);
        }
        items = parsed as T[];
        decodedIv = envelope.iv;
      }
      return items;
    },
    async write(next: T[]): Promise<void> {
      const envelope = encryptJson(next, salt);
      await setState(stateKey, envelope);
      items = next;
      decodedIv = envelope.iv;
    },
  };
}
