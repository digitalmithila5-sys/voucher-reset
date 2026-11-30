import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CustomerExpiryPreset,
  CustomerInput,
  PublicCustomerAccount,
} from '../src/types/console.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const CUSTOMER_STORE_FILE = path.resolve(DATA_DIR, 'customers.enc.json');
const KEY_DERIVATION_SALT = 'mikrotik-voucher-console-customer-store-v1';

export interface StoredCustomerAccount {
  id: string;
  displayName: string;
  username: string;
  passcodeSalt: string;
  passcodeHash: string;
  allowedRouterIds: string[];
  expiryPreset: CustomerExpiryPreset;
  expiresAt: string | null;
  disabled: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

interface EncryptedEnvelope {
  version: 1;
  iv: string;
  tag: string;
  ciphertext: string;
}

let memoryCustomers: StoredCustomerAccount[] = [];
let storeInitialized = false;

function getStoreKey(): Buffer | null {
  const raw = (process.env.ROUTER_STORE_KEY ?? '').trim();
  if (!raw) {
    return null;
  }
  return crypto.scryptSync(raw, KEY_DERIVATION_SALT, 32);
}

function encryptCustomers(customers: StoredCustomerAccount[], key: Buffer): EncryptedEnvelope {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(customers), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    version: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

function decryptCustomers(envelope: EncryptedEnvelope, key: Buffer): StoredCustomerAccount[] {
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  const parsed = JSON.parse(plaintext);
  if (!Array.isArray(parsed)) {
    throw new Error('Corrupt customer store payload.');
  }
  return parsed as StoredCustomerAccount[];
}

function initStore(): void {
  if (storeInitialized) {
    return;
  }
  storeInitialized = true;
  const key = getStoreKey();
  if (!key || !fs.existsSync(CUSTOMER_STORE_FILE)) {
    return;
  }
  try {
    const raw = fs.readFileSync(CUSTOMER_STORE_FILE, 'utf8');
    const envelope = JSON.parse(raw) as EncryptedEnvelope;
    if (envelope && envelope.version === 1) {
      memoryCustomers = decryptCustomers(envelope, key);
    }
  } catch (err) {
    console.error('Failed to decrypt customer store; check ROUTER_STORE_KEY.', (err as Error).message);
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
  const envelope = encryptCustomers(memoryCustomers, key);
  fs.writeFileSync(CUSTOMER_STORE_FILE, JSON.stringify(envelope, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

function hashPasscode(passcode: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return { salt, hash };
}

export function verifyCustomerPasscode(customer: StoredCustomerAccount, candidate: string): boolean {
  if (!candidate) return false;
  const derived = crypto.scryptSync(candidate, customer.passcodeSalt, 64);
  const expected = Buffer.from(customer.passcodeHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function computeExpiryDate(
  preset: CustomerExpiryPreset,
  customDate?: string | null,
  baseDate: Date = new Date()
): string | null {
  if (preset === 'never') {
    return null;
  }
  if (preset === 'custom') {
    if (!customDate || typeof customDate !== 'string') {
      throw new Error('Select a custom expiry date.');
    }
    const trimmed = customDate.trim();
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
      ? new Date(`${trimmed}T23:59:59.999Z`)
      : new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw new Error('Invalid custom expiry date.');
    }
    return parsed.toISOString();
  }
  const next = new Date(baseDate.getTime());
  if (preset === '1_month') {
    next.setMonth(next.getMonth() + 1);
  } else if (preset === '3_months') {
    next.setMonth(next.getMonth() + 3);
  } else if (preset === '6_months') {
    next.setMonth(next.getMonth() + 6);
  } else if (preset === '1_year') {
    next.setFullYear(next.getFullYear() + 1);
  } else {
    throw new Error('Invalid expiry plan.');
  }
  return next.toISOString();
}

export function isCustomerExpired(customer: StoredCustomerAccount | PublicCustomerAccount): boolean {
  if (!customer.expiresAt) return false;
  const exp = new Date(customer.expiresAt).getTime();
  return Number.isFinite(exp) && exp <= Date.now();
}

export function toPublicCustomer(customer: StoredCustomerAccount): PublicCustomerAccount {
  return {
    id: customer.id,
    displayName: customer.displayName,
    username: customer.username,
    allowedRouterIds: [...customer.allowedRouterIds],
    expiryPreset: customer.expiryPreset,
    expiresAt: customer.expiresAt,
    disabled: customer.disabled,
    notes: customer.notes,
    createdAt: customer.createdAt,
    updatedAt: customer.updatedAt,
  };
}

export function listPublicCustomers(): PublicCustomerAccount[] {
  initStore();
  return memoryCustomers.map(toPublicCustomer);
}

export function getCustomerById(id: string): StoredCustomerAccount | undefined {
  initStore();
  return memoryCustomers.find((c) => c.id === id);
}

export function getCustomerByUsername(username: string): StoredCustomerAccount | undefined {
  initStore();
  const normalized = username.trim().toLowerCase();
  return memoryCustomers.find((c) => c.username.toLowerCase() === normalized);
}

function validateExpiryPreset(raw: unknown): CustomerExpiryPreset {
  if (
    raw === '1_month' ||
    raw === '3_months' ||
    raw === '6_months' ||
    raw === '1_year' ||
    raw === 'custom' ||
    raw === 'never'
  ) {
    return raw;
  }
  throw new Error('Invalid expiry mode.');
}

function validateAllowedRouterIds(raw: unknown, validRouterIds: Set<string>): string[] {
  if (!Array.isArray(raw)) {
    throw new Error('Select at least one router for this customer.');
  }
  const unique = Array.from(
    new Set(
      raw
        .filter((item): item is string => typeof item === 'string')
        .map((s) => s.trim())
        .filter((s) => validRouterIds.has(s))
    )
  );
  if (unique.length === 0) {
    throw new Error('Select at least one valid router for this customer.');
  }
  return unique;
}

export function createCustomer(
  input: CustomerInput,
  validRouterIds: Set<string>
): PublicCustomerAccount {
  initStore();
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
  if (!displayName || displayName.length > 80) {
    throw new Error('Customer name must be between 1 and 80 characters.');
  }
  const username = typeof input.username === 'string' ? input.username.trim() : '';
  if (!/^[a-zA-Z0-9._-]{2,40}$/.test(username)) {
    throw new Error(
      'Customer username must be 2-40 characters (letters, numbers, dot, underscore, or dash).'
    );
  }
  if (getCustomerByUsername(username)) {
    throw new Error(`Customer username "${username}" already exists.`);
  }
  const passcode = typeof input.passcode === 'string' ? input.passcode.trim() : '';
  if (passcode.length < 4 || passcode.length > 64) {
    throw new Error('Customer passcode must be between 4 and 64 characters.');
  }

  const allowedRouterIds = validateAllowedRouterIds(input.allowedRouterIds, validRouterIds);
  const expiryPreset = validateExpiryPreset(input.expiryPreset);
  const expiresAt = computeExpiryDate(expiryPreset, input.customExpiresAt);
  const { salt, hash } = hashPasscode(passcode);
  const now = new Date().toISOString();

  const created: StoredCustomerAccount = {
    id: crypto.randomUUID(),
    displayName,
    username,
    passcodeSalt: salt,
    passcodeHash: hash,
    allowedRouterIds,
    expiryPreset,
    expiresAt,
    disabled: Boolean(input.disabled),
    notes: typeof input.notes === 'string' ? input.notes.trim().slice(0, 200) : '',
    createdAt: now,
    updatedAt: now,
  };

  memoryCustomers.push(created);
  saveStore();
  return toPublicCustomer(created);
}

export function updateCustomer(
  id: string,
  input: CustomerInput,
  validRouterIds: Set<string>
): PublicCustomerAccount {
  initStore();
  const index = memoryCustomers.findIndex((c) => c.id === id);
  if (index === -1) {
    throw new Error('Customer not found.');
  }
  const existing = memoryCustomers[index];

  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
  if (!displayName || displayName.length > 80) {
    throw new Error('Customer name must be between 1 and 80 characters.');
  }
  const username = typeof input.username === 'string' ? input.username.trim() : '';
  if (!/^[a-zA-Z0-9._-]{2,40}$/.test(username)) {
    throw new Error(
      'Customer username must be 2-40 characters (letters, numbers, dot, underscore, or dash).'
    );
  }
  const conflict = getCustomerByUsername(username);
  if (conflict && conflict.id !== id) {
    throw new Error(`Customer username "${username}" already exists.`);
  }

  const incomingPasscode = typeof input.passcode === 'string' ? input.passcode.trim() : '';
  let passcodeSalt = existing.passcodeSalt;
  let passcodeHash = existing.passcodeHash;
  if (incomingPasscode.length > 0) {
    if (incomingPasscode.length < 4 || incomingPasscode.length > 64) {
      throw new Error('Customer passcode must be between 4 and 64 characters.');
    }
    const nextHash = hashPasscode(incomingPasscode);
    passcodeSalt = nextHash.salt;
    passcodeHash = nextHash.hash;
  }

  const allowedRouterIds = validateAllowedRouterIds(input.allowedRouterIds, validRouterIds);
  const expiryPreset = validateExpiryPreset(input.expiryPreset);

  let expiresAt = existing.expiresAt;
  if (
    expiryPreset !== existing.expiryPreset ||
    expiryPreset === 'custom' ||
    input.customExpiresAt !== undefined
  ) {
    expiresAt = computeExpiryDate(expiryPreset, input.customExpiresAt);
  }

  const updated: StoredCustomerAccount = {
    ...existing,
    displayName,
    username,
    passcodeSalt,
    passcodeHash,
    allowedRouterIds,
    expiryPreset,
    expiresAt,
    disabled: input.disabled !== undefined ? Boolean(input.disabled) : existing.disabled,
    notes: typeof input.notes === 'string' ? input.notes.trim().slice(0, 200) : existing.notes,
    updatedAt: new Date().toISOString(),
  };

  memoryCustomers[index] = updated;
  saveStore();
  return toPublicCustomer(updated);
}

export function renewCustomerExpiry(
  id: string,
  preset: '1_month' | '1_year'
): PublicCustomerAccount {
  initStore();
  const index = memoryCustomers.findIndex((c) => c.id === id);
  if (index === -1) {
    throw new Error('Customer not found.');
  }
  const existing = memoryCustomers[index];
  const now = new Date();
  const currentExp = existing.expiresAt ? new Date(existing.expiresAt) : null;
  const base = currentExp && currentExp.getTime() > now.getTime() ? currentExp : now;
  const nextExpiry = computeExpiryDate(preset, undefined, base);

  const updated: StoredCustomerAccount = {
    ...existing,
    expiryPreset: preset,
    expiresAt: nextExpiry,
    disabled: false,
    updatedAt: new Date().toISOString(),
  };
  memoryCustomers[index] = updated;
  saveStore();
  return toPublicCustomer(updated);
}

export function removeRouterFromAllCustomers(routerId: string): void {
  initStore();
  let changed = false;
  memoryCustomers = memoryCustomers.map((c) => {
    if (!c.allowedRouterIds.includes(routerId)) {
      return c;
    }
    changed = true;
    return {
      ...c,
      allowedRouterIds: c.allowedRouterIds.filter((id) => id !== routerId),
      updatedAt: new Date().toISOString(),
    };
  });
  if (changed) {
    saveStore();
  }
}

export function deleteCustomer(id: string): boolean {
  initStore();
  const before = memoryCustomers.length;
  memoryCustomers = memoryCustomers.filter((c) => c.id !== id);
  if (memoryCustomers.length === before) {
    return false;
  }
  saveStore();
  return true;
}
