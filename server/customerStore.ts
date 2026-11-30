import crypto from 'node:crypto';
import type {
  CustomerExpiryPreset,
  CustomerInput,
  PublicCustomerAccount,
} from '../src/types/console.ts';
import { createEncryptedListStore } from './persistence.ts';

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

const store = createEncryptedListStore<StoredCustomerAccount>('customers', KEY_DERIVATION_SALT);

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
  return store.read().map(toPublicCustomer);
}

export function getCustomerById(id: string): StoredCustomerAccount | undefined {
  return store.read().find((c) => c.id === id);
}

export function getCustomerByUsername(username: string): StoredCustomerAccount | undefined {
  const normalized = username.trim().toLowerCase();
  return store.read().find((c) => c.username.toLowerCase() === normalized);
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

export async function createCustomer(
  input: CustomerInput,
  validRouterIds: Set<string>
): Promise<PublicCustomerAccount> {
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

  await store.write([...store.read(), created]);
  return toPublicCustomer(created);
}

export async function updateCustomer(
  id: string,
  input: CustomerInput,
  validRouterIds: Set<string>
): Promise<PublicCustomerAccount> {
  const customers = store.read();
  const index = customers.findIndex((c) => c.id === id);
  if (index === -1) {
    throw new Error('Customer not found.');
  }
  const existing = customers[index];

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

  const next = [...customers];
  next[index] = updated;
  await store.write(next);
  return toPublicCustomer(updated);
}

export async function renewCustomerExpiry(
  id: string,
  preset: '1_month' | '1_year'
): Promise<PublicCustomerAccount> {
  const customers = store.read();
  const index = customers.findIndex((c) => c.id === id);
  if (index === -1) {
    throw new Error('Customer not found.');
  }
  const existing = customers[index];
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
  const next = [...customers];
  next[index] = updated;
  await store.write(next);
  return toPublicCustomer(updated);
}

export async function removeRouterFromAllCustomers(routerId: string): Promise<void> {
  let changed = false;
  const next = store.read().map((c) => {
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
    await store.write(next);
  }
}

export async function deleteCustomer(id: string): Promise<boolean> {
  const customers = store.read();
  const next = customers.filter((c) => c.id !== id);
  if (next.length === customers.length) {
    return false;
  }
  await store.write(next);
  return true;
}
