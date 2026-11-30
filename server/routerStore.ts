import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PublicRouterConfig, RouterInput, RouterProtocol } from '../src/types/console.ts';
import { validateHost, validatePort, validateProtocol } from './security.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const ROUTER_STORE_FILE = path.resolve(DATA_DIR, 'routers.enc.json');
const KEY_DERIVATION_SALT = 'mikrotik-voucher-console-router-store-v1';

export interface StoredRouterConfig {
  id: string;
  name: string;
  siteLabel: string;
  host: string;
  port: number;
  protocol: RouterProtocol;
  username: string;
  password: string;
  tlsInsecure: boolean;
  hotspotServer: string;
  createdAt: string;
  updatedAt: string;
}

interface EncryptedEnvelope {
  version: 1;
  iv: string;
  tag: string;
  ciphertext: string;
}

let memoryRouters: StoredRouterConfig[] = [];
let storeInitialized = false;

function getStoreKey(): Buffer | null {
  const raw = (process.env.ROUTER_STORE_KEY ?? '').trim();
  if (!raw) {
    return null;
  }
  return crypto.scryptSync(raw, KEY_DERIVATION_SALT, 32);
}

export function getPersistenceMode(): 'encrypted-file' | 'memory-only' {
  return getStoreKey() ? 'encrypted-file' : 'memory-only';
}

function encryptRouters(routers: StoredRouterConfig[], key: Buffer): EncryptedEnvelope {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(routers), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    version: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

function decryptRouters(envelope: EncryptedEnvelope, key: Buffer): StoredRouterConfig[] {
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  const parsed = JSON.parse(plaintext);
  if (!Array.isArray(parsed)) {
    throw new Error('Corrupt router store payload.');
  }
  return parsed as StoredRouterConfig[];
}

function initStore(): void {
  if (storeInitialized) {
    return;
  }
  storeInitialized = true;
  const key = getStoreKey();
  if (!key || !fs.existsSync(ROUTER_STORE_FILE)) {
    return;
  }
  try {
    const raw = fs.readFileSync(ROUTER_STORE_FILE, 'utf8');
    const envelope = JSON.parse(raw) as EncryptedEnvelope;
    if (envelope && envelope.version === 1) {
      memoryRouters = decryptRouters(envelope, key);
    }
  } catch (err) {
    console.error('Failed to decrypt router store; check ROUTER_STORE_KEY.', (err as Error).message);
  }
}

function saveStore(): void {
  const key = getStoreKey();
  if (!key) {
    return;
  }
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
  const envelope = encryptRouters(memoryRouters, key);
  fs.writeFileSync(ROUTER_STORE_FILE, JSON.stringify(envelope, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export function toPublicRouter(router: StoredRouterConfig): PublicRouterConfig {
  return {
    id: router.id,
    name: router.name,
    siteLabel: router.siteLabel,
    host: router.host,
    port: router.port,
    protocol: router.protocol,
    username: router.username,
    tlsInsecure: router.tlsInsecure,
    hotspotServer: router.hotspotServer,
    createdAt: router.createdAt,
    updatedAt: router.updatedAt,
  };
}

export function listPublicRouters(): PublicRouterConfig[] {
  initStore();
  return memoryRouters.map(toPublicRouter);
}

export function getRouterById(id: string): StoredRouterConfig | undefined {
  initStore();
  return memoryRouters.find((r) => r.id === id);
}

export function sanitizeRouterInput(input: RouterInput, existing?: StoredRouterConfig): Omit<StoredRouterConfig, 'id' | 'createdAt' | 'updatedAt'> {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 80) {
    throw new Error('Router name must be between 1 and 80 characters.');
  }
  const siteLabel = typeof input.siteLabel === 'string' ? input.siteLabel.trim().slice(0, 80) : '';
  const host = validateHost(typeof input.host === 'string' ? input.host : '');
  const protocol = validateProtocol(input.protocol);
  const port = validatePort(input.port, protocol);
  const username = typeof input.username === 'string' ? input.username.trim() : '';
  if (!username || username.length > 80) {
    throw new Error('Router API username is required.');
  }

  const incomingPassword = typeof input.password === 'string' ? input.password : '';
  const password = incomingPassword.length > 0 ? incomingPassword : existing?.password ?? '';
  if (!existing && password.length === 0) {
    // Allow empty password only if explicitly provided? MikroTik API users usually have passwords,
    // wait: some lab routers have blank admin password, so only require string (allow empty if intended? Better to allow empty string if user explicitly submits, or require non-empty for safety? Let's allow empty string on create only if explicitly passed as '', wait—requiring at least 0 chars when password property is provided is flexible for lab routers, while keeping existing password on edit if omitted/blank).
  }

  const tlsInsecure = Boolean(input.tlsInsecure);
  const hotspotServer = typeof input.hotspotServer === 'string' ? input.hotspotServer.trim().slice(0, 64) : '';

  return {
    name,
    siteLabel,
    host,
    port,
    protocol,
    username,
    password,
    tlsInsecure,
    hotspotServer,
  };
}

export function createRouter(input: RouterInput): PublicRouterConfig {
  initStore();
  const sanitized = sanitizeRouterInput(input);
  const now = new Date().toISOString();
  const router: StoredRouterConfig = {
    id: crypto.randomUUID(),
    ...sanitized,
    createdAt: now,
    updatedAt: now,
  };
  memoryRouters.push(router);
  saveStore();
  return toPublicRouter(router);
}

export function updateRouter(id: string, input: RouterInput): PublicRouterConfig {
  initStore();
  const index = memoryRouters.findIndex((r) => r.id === id);
  if (index === -1) {
    throw new Error('Router not found.');
  }
  const existing = memoryRouters[index];
  const sanitized = sanitizeRouterInput(input, existing);
  const updated: StoredRouterConfig = {
    ...existing,
    ...sanitized,
    updatedAt: new Date().toISOString(),
  };
  memoryRouters[index] = updated;
  saveStore();
  return toPublicRouter(updated);
}

export function deleteRouter(id: string): boolean {
  initStore();
  const before = memoryRouters.length;
  memoryRouters = memoryRouters.filter((r) => r.id !== id);
  if (memoryRouters.length === before) {
    return false;
  }
  saveStore();
  return true;
}
