import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import type { RouterProtocol } from '../src/types/console.ts';
import { getCustomerById, isCustomerExpired } from './customerStore.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const ADMIN_AUTH_FILE = path.resolve(DATA_DIR, 'admin-auth.json');

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const SESSION_SIGNING_KEY = crypto.randomBytes(32);

interface StoredAdminHash {
  salt: string;
  hash: string;
  createdAt: string;
  tokenValidAfter?: number;
}

let cachedTokenValidAfter: number | null = null;

interface LoginAttemptState {
  failures: number;
  windowStart: number;
  lockedUntil: number;
}

const loginAttempts = new Map<string, LoginAttemptState>();
const MAX_FAILED_ATTEMPTS = 8;
const ATTEMPT_WINDOW_MS = 5 * 60 * 1000;
const LOCKOUT_MS = 5 * 60 * 1000;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

export function getEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE ?? '').trim();
}

export function readStoredAdminHash(): StoredAdminHash | null {
  if (!fs.existsSync(ADMIN_AUTH_FILE)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(ADMIN_AUTH_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredAdminHash>;
    if (
      typeof parsed.salt === 'string' &&
      typeof parsed.hash === 'string' &&
      parsed.salt.length >= 16 &&
      parsed.hash.length >= 64
    ) {
      return {
        salt: parsed.salt,
        hash: parsed.hash,
        createdAt:
          typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
        ...(typeof parsed.tokenValidAfter === 'number'
          ? { tokenValidAfter: parsed.tokenValidAfter }
          : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function getAdminTokenValidAfter(): number {
  if (cachedTokenValidAfter !== null) {
    return cachedTokenValidAfter;
  }
  const stored = readStoredAdminHash();
  cachedTokenValidAfter = stored?.tokenValidAfter ?? 0;
  return cachedTokenValidAfter;
}

export function isSetupRequired(): boolean {
  if (getEnvPasscode().length > 0) {
    return false;
  }
  return readStoredAdminHash() === null;
}

export function claimFirstRunPasscode(passcode: string): void {
  if (getEnvPasscode().length > 0) {
    throw new Error('ADMIN_PASSCODE is already configured in environment variables.');
  }
  ensureDataDir();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(passcode, salt, 64).toString('hex');
  const payload: StoredAdminHash = {
    salt,
    hash,
    createdAt: new Date().toISOString(),
  };
  try {
    fs.writeFileSync(ADMIN_AUTH_FILE, JSON.stringify(payload, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') {
      throw new Error('Admin passcode has already been claimed.');
    }
    throw err;
  }
}

export function verifyPasscode(candidate: string): boolean {
  const envPasscode = getEnvPasscode();
  if (envPasscode.length > 0) {
    const a = crypto.createHash('sha256').update(candidate, 'utf8').digest();
    const b = crypto.createHash('sha256').update(envPasscode, 'utf8').digest();
    return crypto.timingSafeEqual(a, b);
  }
  const stored = readStoredAdminHash();
  if (!stored) {
    return false;
  }
  const derived = crypto.scryptSync(candidate, stored.salt, 64);
  const expected = Buffer.from(stored.hash, 'hex');
  if (derived.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expected);
}

export function changeAdminPasscode(
  currentPasscode: string,
  newPasscode: string
): { token: string; expiresAt: string } {
  if (getEnvPasscode().length > 0) {
    throw new Error(
      'Admin passcode is managed by the ADMIN_PASSCODE environment secret and cannot be changed here.'
    );
  }
  if (!verifyPasscode(currentPasscode)) {
    throw new Error('Current Admin passcode is incorrect.');
  }
  if (newPasscode.trim().length < 6) {
    throw new Error('Choose a new Admin passcode of at least 6 characters.');
  }
  if (newPasscode === currentPasscode) {
    throw new Error('New Admin passcode must be different from your current passcode.');
  }

  ensureDataDir();
  const existing = readStoredAdminHash();
  const now = Math.max(Date.now(), getAdminTokenValidAfter() + 1);
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(newPasscode, salt, 64).toString('hex');
  const payload: StoredAdminHash = {
    salt,
    hash,
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    tokenValidAfter: now,
  };

  const tempFile = path.resolve(
    DATA_DIR,
    `admin-auth.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  fs.writeFileSync(tempFile, JSON.stringify(payload, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tempFile, ADMIN_AUTH_FILE);

  cachedTokenValidAfter = now;
  return issueAdminToken(now);
}

export function checkLoginRateLimit(clientKey: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const state = loginAttempts.get(clientKey);
  if (!state) {
    return { allowed: true, retryAfterSec: 0 };
  }
  if (state.lockedUntil > now) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((state.lockedUntil - now) / 1000),
    };
  }
  if (now - state.windowStart > ATTEMPT_WINDOW_MS) {
    loginAttempts.delete(clientKey);
    return { allowed: true, retryAfterSec: 0 };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordLoginFailure(clientKey: string): void {
  const now = Date.now();
  const current = loginAttempts.get(clientKey);
  if (!current || now - current.windowStart > ATTEMPT_WINDOW_MS) {
    loginAttempts.set(clientKey, { failures: 1, windowStart: now, lockedUntil: 0 });
    return;
  }
  const failures = current.failures + 1;
  loginAttempts.set(clientKey, {
    failures,
    windowStart: current.windowStart,
    lockedUntil: failures >= MAX_FAILED_ATTEMPTS ? now + LOCKOUT_MS : 0,
  });
}

export function clearLoginFailures(clientKey: string): void {
  loginAttempts.delete(clientKey);
}

export interface SessionTokenPayload {
  role: 'admin' | 'customer';
  customerId?: string;
  iat: number;
  exp: number;
  jti: string;
}

const revokedTokenIds = new Set<string>();

function signTokenPayload(payload: SessionTokenPayload): { token: string; expiresAt: string } {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encoded)
    .digest('base64url');
  return {
    token: `${encoded}.${signature}`,
    expiresAt: new Date(payload.exp).toISOString(),
  };
}

export function issueAdminToken(issuedAt = Date.now()): { token: string; expiresAt: string } {
  return signTokenPayload({
    role: 'admin',
    iat: issuedAt,
    exp: issuedAt + TOKEN_TTL_MS,
    jti: crypto.randomBytes(12).toString('hex'),
  });
}

export function issueCustomerToken(customerId: string): { token: string; expiresAt: string } {
  const now = Date.now();
  return signTokenPayload({
    role: 'customer',
    customerId,
    iat: now,
    exp: now + TOKEN_TTL_MS,
    jti: crypto.randomBytes(12).toString('hex'),
  });
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [encoded, signature] = parts;
  if (!encoded || !signature) {
    return null;
  }
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(signature, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as SessionTokenPayload;
    if (
      (payload.role !== 'admin' && payload.role !== 'customer') ||
      typeof payload.exp !== 'number' ||
      Date.now() >= payload.exp
    ) {
      return null;
    }
    if (revokedTokenIds.has(payload.jti)) {
      return null;
    }
    if (
      payload.role === 'admin' &&
      (typeof payload.iat !== 'number' || payload.iat < getAdminTokenValidAfter())
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string): void {
  const verified = verifySessionToken(token);
  if (verified) {
    revokedTokenIds.add(verified.jti);
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.header('authorization');
  if (!header) {
    return null;
  }
  const match = /^Bearer\s+([A-Za-z0-9\-_.]+)$/.exec(header.trim());
  return match ? match[1] : null;
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const payload = token ? verifySessionToken(token) : null;
  if (!payload || payload.role !== 'admin') {
    res.status(401).json({ error: 'Admin authentication is required for this action.' });
    return;
  }
  res.locals.auth = payload;
  next();
}

export function requireCustomerOrAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const payload = token ? verifySessionToken(token) : null;
  if (!payload) {
    res.status(401).json({ error: 'Sign in as a Customer or Admin to continue.' });
    return;
  }
  if (payload.role === 'customer') {
    const customer = payload.customerId ? getCustomerById(payload.customerId) : undefined;
    if (!customer) {
      res.status(401).json({ error: 'Customer account no longer exists.' });
      return;
    }
    if (customer.disabled) {
      res.status(403).json({ error: 'Your customer access has been suspended by Admin.' });
      return;
    }
    if (isCustomerExpired(customer)) {
      res.status(403).json({
        error: 'Your customer access has expired. Contact your administrator to renew.',
      });
      return;
    }
    res.locals.customer = customer;
  }
  res.locals.auth = payload;
  next();
}

export function checkRouterAccess(res: Response, routerId: string): string | null {
  const auth = res.locals.auth as SessionTokenPayload | undefined;
  if (!auth) {
    return 'Authentication required.';
  }
  if (auth.role === 'admin') {
    return null;
  }
  const customer = res.locals.customer as ReturnType<typeof getCustomerById>;
  if (!customer || !customer.allowedRouterIds.includes(routerId)) {
    return 'You do not have permission to access this router.';
  }
  return null;
}

function isBlockedIpOrHost(host: string): string | null {
  const lower = host.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === 'localhost.localdomain' ||
    lower.endsWith('.localhost') ||
    lower === 'metadata.google.internal'
  ) {
    return 'Loopback and cloud metadata hostnames are not permitted.';
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const octets = host.split('.').map((n) => Number(n));
    const [a, b] = octets;
    if (a === 127 || a === 0) {
      return 'Loopback and unspecified IPv4 addresses are not permitted.';
    }
    if (a === 169 && b === 254) {
      return 'Link-local metadata IPv4 addresses (169.254.0.0/16) are not permitted.';
    }
  } else if (ipVersion === 6) {
    const normalized = host.toLowerCase();
    if (normalized === '::1' || normalized === '::' || normalized.startsWith('fe80:')) {
      return 'Loopback and link-local IPv6 addresses are not permitted.';
    }
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice(7);
      return isBlockedIpOrHost(mapped);
    }
  }
  return null;
}

const HOSTNAME_REGEX =
  /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)*[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;

export function validateHost(rawHost: string): string {
  const host = rawHost.trim().replace(/^\[|\]$/g, '');
  if (!host || host.length > 253) {
    throw new Error('Router host or IP address is required.');
  }
  if (/[\s/:?#@\\]/.test(host) && net.isIP(host) === 0) {
    throw new Error('Enter a plain IP address or hostname without schemes, paths, or ports.');
  }
  const ipType = net.isIP(host);
  if (ipType === 0 && !HOSTNAME_REGEX.test(host)) {
    throw new Error('Invalid router hostname or IP address.');
  }
  const blockedReason = isBlockedIpOrHost(host);
  if (blockedReason) {
    throw new Error(blockedReason);
  }
  return host;
}

export function validateProtocol(raw: unknown): RouterProtocol {
  if (raw === 'api' || raw === 'api-ssl' || raw === 'rest-https' || raw === 'rest-http') {
    return raw;
  }
  throw new Error('Protocol must be api, api-ssl, rest-https, or rest-http.');
}

export function validatePort(raw: unknown, protocol: RouterProtocol): number {
  if (raw === undefined || raw === null || raw === '') {
    if (protocol === 'api') return 8728;
    if (protocol === 'api-ssl') return 8729;
    if (protocol === 'rest-http') return 80;
    return 443;
  }
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new Error('Port must be an integer between 1 and 65535.');
  }
  return num;
}
