import crypto from 'node:crypto';
import type { PublicRouterConfig, RouterInput, RouterProtocol } from '../src/types/console.ts';
import { createEncryptedListStore } from './persistence.ts';
import { validateHost, validatePort, validateProtocol } from './security.ts';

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

const store = createEncryptedListStore<StoredRouterConfig>('routers', KEY_DERIVATION_SALT);

export function getPersistenceMode(): 'encrypted-file' | 'memory-only' {
  // Routers are always stored encrypted in Netlify Database.
  return 'encrypted-file';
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
  return store.read().map(toPublicRouter);
}

export function getRouterById(id: string): StoredRouterConfig | undefined {
  return store.read().find((r) => r.id === id);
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

export async function createRouter(input: RouterInput): Promise<PublicRouterConfig> {
  const sanitized = sanitizeRouterInput(input);
  const now = new Date().toISOString();
  const router: StoredRouterConfig = {
    id: crypto.randomUUID(),
    ...sanitized,
    createdAt: now,
    updatedAt: now,
  };
  await store.write([...store.read(), router]);
  return toPublicRouter(router);
}

export async function updateRouter(id: string, input: RouterInput): Promise<PublicRouterConfig> {
  const routers = store.read();
  const index = routers.findIndex((r) => r.id === id);
  if (index === -1) {
    throw new Error('Router not found.');
  }
  const existing = routers[index];
  const sanitized = sanitizeRouterInput(input, existing);
  const updated: StoredRouterConfig = {
    ...existing,
    ...sanitized,
    updatedAt: new Date().toISOString(),
  };
  const next = [...routers];
  next[index] = updated;
  await store.write(next);
  return toPublicRouter(updated);
}

export async function deleteRouter(id: string): Promise<boolean> {
  const routers = store.read();
  const next = routers.filter((r) => r.id !== id);
  if (next.length === routers.length) {
    return false;
  }
  await store.write(next);
  return true;
}
