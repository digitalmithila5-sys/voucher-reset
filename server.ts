import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Request, Response } from 'express';
import type {
  AuthSessionState,
  CustomerInput,
  CustomerRouterOption,
  RouterInput,
} from './src/types/console.ts';
import {
  createCustomer,
  deleteCustomer,
  getCustomerById,
  getCustomerByUsername,
  isCustomerExpired,
  listPublicCustomers,
  removeRouterFromAllCustomers,
  renewCustomerExpiry,
  toPublicCustomer,
  updateCustomer,
  verifyCustomerPasscode,
} from './server/customerStore.ts';
import {
  clearVoucherCookies,
  disconnectVoucherSessions,
  fetchRouterSnapshot,
  fullResetVoucher,
  oneClickResetVoucherByName,
  removeActiveSessionById,
  removeCookieById,
  removeHostById,
  resetVoucherMacBinding,
  resetVoucherUsageCounters,
  searchVoucherByName,
  setVoucherDisabledByName,
  setVoucherDisabledState,
  testRouterConnection,
} from './server/routeros.ts';
import {
  createRouter,
  deleteRouter,
  getPersistenceMode,
  getRouterById,
  listPublicRouters,
  sanitizeRouterInput,
  updateRouter,
  type StoredRouterConfig,
} from './server/routerStore.ts';
import {
  changeAdminPasscode,
  checkLoginRateLimit,
  checkRouterAccess,
  claimFirstRunPasscode,
  clearLoginFailures,
  extractBearerToken,
  getEnvPasscode,
  isSetupRequired,
  issueAdminToken,
  issueCustomerToken,
  recordLoginFailure,
  requireAdmin,
  requireCustomerOrAdmin,
  revokeSessionToken,
  verifyPasscode,
  verifySessionToken,
} from './server/security.ts';

function validateRouterOsId(raw: unknown, label: string): string {
  if (typeof raw !== 'string') {
    throw new Error(`Invalid ${label}.`);
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64 || /[\r\n\0]/.test(trimmed)) {
    throw new Error(`Invalid ${label}.`);
  }
  return trimmed;
}

function validateVoucherCodeInput(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new Error('Enter a voucher code.');
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128 || /[\r\n\0]/.test(trimmed)) {
    throw new Error('Enter a valid voucher code.');
  }
  return trimmed;
}

function getClientKey(req: Request): string {
  const forwarded = req.header('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0]?.trim() || 'unknown';
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }
  return 'Unexpected server error.';
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  function buildAuthStatus(req: Request): AuthSessionState {
    const token = extractBearerToken(req);
    const verified = token ? verifySessionToken(token) : null;

    let authenticated = false;
    let role: 'admin' | 'customer' | null = null;
    let customerPublic: AuthSessionState['customer'] | undefined;

    if (verified?.role === 'admin') {
      authenticated = true;
      role = 'admin';
    } else if (verified?.role === 'customer' && verified.customerId) {
      const customer = getCustomerById(verified.customerId);
      if (customer && !customer.disabled && !isCustomerExpired(customer)) {
        authenticated = true;
        role = 'customer';
        customerPublic = toPublicCustomer(customer);
      }
    }

    return {
      authenticated,
      role,
      setupRequired: isSetupRequired(),
      envPasscodeActive: getEnvPasscode().length > 0,
      persistenceMode: getPersistenceMode(),
      ...(authenticated && verified ? { expiresAt: new Date(verified.exp).toISOString() } : {}),
      ...(customerPublic ? { customer: customerPublic } : {}),
    };
  }

  app.get('/api/auth/status', (req: Request, res: Response) => {
    res.json(buildAuthStatus(req));
  });

  app.get('/api/admin/status', (req: Request, res: Response) => {
    res.json(buildAuthStatus(req));
  });

  app.post('/api/admin/setup', (req: Request, res: Response) => {
    try {
      if (!isSetupRequired()) {
        res.status(409).json({
          error: 'Admin passcode is already configured.',
        });
        return;
      }
      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
      if (passcode.trim().length < 6) {
        res.status(400).json({ error: 'Choose an Admin passcode of at least 6 characters.' });
        return;
      }
      claimFirstRunPasscode(passcode);
      const issued = issueAdminToken();
      res.status(201).json({
        ...issued,
        role: 'admin',
        setupRequired: false,
        envPasscodeActive: false,
        persistenceMode: getPersistenceMode(),
      });
    } catch (err) {
      res.status(409).json({ error: errorMessage(err) });
    }
  });

  app.post('/api/admin/login', (req: Request, res: Response) => {
    const clientKey = getClientKey(req);
    const limit = checkLoginRateLimit(clientKey);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many failed login attempts. Try again in ${limit.retryAfterSec}s.`,
      });
      return;
    }

    if (isSetupRequired()) {
      res.status(409).json({
        error: 'Admin passcode has not been configured yet. Complete first-run setup first.',
      });
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    if (!passcode || !verifyPasscode(passcode)) {
      recordLoginFailure(clientKey);
      res.status(401).json({ error: 'Invalid Admin passcode.' });
      return;
    }

    clearLoginFailures(clientKey);
    const issued = issueAdminToken();
    res.json({
      ...issued,
      role: 'admin',
      setupRequired: false,
      envPasscodeActive: getEnvPasscode().length > 0,
      persistenceMode: getPersistenceMode(),
    });
  });

  app.post('/api/admin/change-password', requireAdmin, (req: Request, res: Response) => {
    const clientKey = getClientKey(req);
    const limit = checkLoginRateLimit(clientKey);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many incorrect password attempts. Try again in ${limit.retryAfterSec}s.`,
      });
      return;
    }

    if (getEnvPasscode().length > 0) {
      res.status(409).json({
        error:
          'Admin passcode is currently controlled by the ADMIN_PASSCODE environment secret. Update it in Settings -> Secrets.',
      });
      return;
    }

    const currentPasscode =
      typeof req.body?.currentPasscode === 'string' ? req.body.currentPasscode : '';
    const newPasscode = typeof req.body?.newPasscode === 'string' ? req.body.newPasscode : '';

    if (!currentPasscode || !newPasscode) {
      res.status(400).json({ error: 'Enter both your current passcode and a new passcode.' });
      return;
    }

    if (!verifyPasscode(currentPasscode)) {
      recordLoginFailure(clientKey);
      res.status(400).json({ error: 'Current Admin passcode is incorrect.' });
      return;
    }

    clearLoginFailures(clientKey);
    try {
      const issued = changeAdminPasscode(currentPasscode, newPasscode);
      const oldToken = extractBearerToken(req);
      if (oldToken) {
        revokeSessionToken(oldToken);
      }
      res.json({
        ok: true,
        ...issued,
      });
    } catch (err) {
      res.status(400).json({ error: errorMessage(err) });
    }
  });

  app.post('/api/customer/login', (req: Request, res: Response) => {
    const clientKey = getClientKey(req);
    const limit = checkLoginRateLimit(clientKey);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many failed login attempts. Try again in ${limit.retryAfterSec}s.`,
      });
      return;
    }

    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';

    if (!username || !passcode) {
      res.status(400).json({ error: 'Enter both username and passcode.' });
      return;
    }

    const customer = getCustomerByUsername(username);
    if (!customer || !verifyCustomerPasscode(customer, passcode)) {
      recordLoginFailure(clientKey);
      res.status(401).json({ error: 'Invalid customer username or passcode.' });
      return;
    }

    if (customer.disabled) {
      res.status(403).json({ error: 'This customer account has been suspended by Admin.' });
      return;
    }

    if (isCustomerExpired(customer)) {
      res.status(403).json({
        error: 'Your customer access has expired. Contact your administrator to renew.',
      });
      return;
    }

    clearLoginFailures(clientKey);
    const issued = issueCustomerToken(customer.id);
    res.json({
      ...issued,
      role: 'customer',
      customer: toPublicCustomer(customer),
    });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (token) {
      revokeSessionToken(token);
    }
    res.json({ ok: true });
  });

  app.post('/api/admin/logout', (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (token) {
      revokeSessionToken(token);
    }
    res.json({ ok: true });
  });

  // Safe router list for customers (Name + ID only, NEVER exposes IP/host/port/credentials)
  app.get('/api/customer/routers', requireCustomerOrAdmin, (_req: Request, res: Response) => {
    const allRouters = listPublicRouters();
    const auth = res.locals.auth as { role: 'admin' | 'customer' };
    const allowedSet =
      auth.role === 'customer'
        ? new Set((res.locals.customer as ReturnType<typeof getCustomerById>)?.allowedRouterIds ?? [])
        : null;

    const options: CustomerRouterOption[] = allRouters
      .filter((r) => (allowedSet ? allowedSet.has(r.id) : true))
      .map((r) => ({
        id: r.id,
        name: r.name,
        siteLabel: r.siteLabel,
      }));

    res.json({ routers: options });
  });

  // Admin-only full router inventory (never returns passwords)
  app.get('/api/routers', requireAdmin, (_req: Request, res: Response) => {
    res.json({
      routers: listPublicRouters(),
      persistenceMode: getPersistenceMode(),
    });
  });

  app.post('/api/routers/test', requireAdmin, async (req: Request, res: Response) => {
    try {
      const existingId = typeof req.body?.routerId === 'string' ? req.body.routerId.trim() : '';
      const existing = existingId ? getRouterById(existingId) : undefined;
      if (existingId && !existing) {
        res.status(404).json({ error: 'Referenced router was not found.' });
        return;
      }
      const sanitized = sanitizeRouterInput(req.body as RouterInput, existing);
      const tempRouter: StoredRouterConfig = {
        id: existing?.id ?? 'test',
        ...sanitized,
        createdAt: existing?.createdAt ?? new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const result = await testRouterConnection(tempRouter);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: errorMessage(err) });
    }
  });

  app.post('/api/routers', requireAdmin, (req: Request, res: Response) => {
    try {
      const created = createRouter(req.body as RouterInput);
      res.status(201).json({ router: created, persistenceMode: getPersistenceMode() });
    } catch (err) {
      res.status(400).json({ error: errorMessage(err) });
    }
  });

  app.put('/api/routers/:id', requireAdmin, (req: Request, res: Response) => {
    try {
      const id = validateRouterOsId(req.params.id, 'router ID');
      const updated = updateRouter(id, req.body as RouterInput);
      res.json({ router: updated, persistenceMode: getPersistenceMode() });
    } catch (err) {
      const msg = errorMessage(err);
      res.status(msg === 'Router not found.' ? 404 : 400).json({ error: msg });
    }
  });

  app.delete('/api/routers/:id', requireAdmin, (req: Request, res: Response) => {
    try {
      const id = validateRouterOsId(req.params.id, 'router ID');
      const removed = deleteRouter(id);
      if (!removed) {
        res.status(404).json({ error: 'Router not found.' });
        return;
      }
      removeRouterFromAllCustomers(id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: errorMessage(err) });
    }
  });

  // Admin-only customer management
  app.get('/api/customers', requireAdmin, (_req: Request, res: Response) => {
    res.json({
      customers: listPublicCustomers(),
      persistenceMode: getPersistenceMode(),
    });
  });

  app.post('/api/customers', requireAdmin, (req: Request, res: Response) => {
    try {
      const validRouterIds = new Set(listPublicRouters().map((r) => r.id));
      const created = createCustomer(req.body as CustomerInput, validRouterIds);
      res.status(201).json({ customer: created });
    } catch (err) {
      res.status(400).json({ error: errorMessage(err) });
    }
  });

  app.put('/api/customers/:id', requireAdmin, (req: Request, res: Response) => {
    try {
      const id = validateRouterOsId(req.params.id, 'customer ID');
      const validRouterIds = new Set(listPublicRouters().map((r) => r.id));
      const updated = updateCustomer(id, req.body as CustomerInput, validRouterIds);
      res.json({ customer: updated });
    } catch (err) {
      const msg = errorMessage(err);
      res.status(msg === 'Customer not found.' ? 404 : 400).json({ error: msg });
    }
  });

  app.post('/api/customers/:id/renew', requireAdmin, (req: Request, res: Response) => {
    try {
      const id = validateRouterOsId(req.params.id, 'customer ID');
      const preset = req.body?.preset;
      if (preset !== '1_month' && preset !== '1_year') {
        res.status(400).json({ error: 'Renew preset must be 1_month or 1_year.' });
        return;
      }
      const updated = renewCustomerExpiry(id, preset);
      res.json({ customer: updated });
    } catch (err) {
      const msg = errorMessage(err);
      res.status(msg === 'Customer not found.' ? 404 : 400).json({ error: msg });
    }
  });

  app.delete('/api/customers/:id', requireAdmin, (req: Request, res: Response) => {
    try {
      const id = validateRouterOsId(req.params.id, 'customer ID');
      const removed = deleteCustomer(id);
      if (!removed) {
        res.status(404).json({ error: 'Customer not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: errorMessage(err) });
    }
  });

  // Customer & Admin voucher tool routes (scoped to allowed routers for Customers)
  app.post(
    '/api/routers/:id/voucher/search',
    requireCustomerOrAdmin,
    async (req: Request, res: Response) => {
      try {
        const id = validateRouterOsId(req.params.id, 'router ID');
        const accessErr = checkRouterAccess(res, id);
        if (accessErr) {
          res.status(403).json({ error: accessErr });
          return;
        }
        const voucherCode = validateVoucherCodeInput(req.body?.voucherCode);
        const router = getRouterById(id);
        if (!router) {
          res.status(404).json({ error: 'Router not found.' });
          return;
        }
        const data = await searchVoucherByName(router, voucherCode);
        res.json(data);
      } catch (err) {
        const msg = errorMessage(err);
        const status = msg.includes('was not found') ? 404 : msg.includes('Enter a') ? 400 : 502;
        res.status(status).json({ error: msg });
      }
    }
  );

  app.post(
    '/api/routers/:id/voucher/reset',
    requireCustomerOrAdmin,
    async (req: Request, res: Response) => {
      try {
        const id = validateRouterOsId(req.params.id, 'router ID');
        const accessErr = checkRouterAccess(res, id);
        if (accessErr) {
          res.status(403).json({ error: accessErr });
          return;
        }
        const voucherCode = validateVoucherCodeInput(req.body?.voucherCode);
        const router = getRouterById(id);
        if (!router) {
          res.status(404).json({ error: 'Router not found.' });
          return;
        }
        const data = await oneClickResetVoucherByName(router, voucherCode);
        res.json(data);
      } catch (err) {
        const msg = errorMessage(err);
        const status = msg.includes('was not found') ? 404 : msg.includes('Enter a') ? 400 : 502;
        res.status(status).json({ error: msg });
      }
    }
  );

  app.post(
    '/api/routers/:id/voucher/disable',
    requireCustomerOrAdmin,
    async (req: Request, res: Response) => {
      try {
        const id = validateRouterOsId(req.params.id, 'router ID');
        const accessErr = checkRouterAccess(res, id);
        if (accessErr) {
          res.status(403).json({ error: accessErr });
          return;
        }
        const voucherCode = validateVoucherCodeInput(req.body?.voucherCode);
        const router = getRouterById(id);
        if (!router) {
          res.status(404).json({ error: 'Router not found.' });
          return;
        }
        const data = await setVoucherDisabledByName(router, voucherCode, true);
        res.json(data);
      } catch (err) {
        const msg = errorMessage(err);
        const status = msg.includes('was not found') ? 404 : msg.includes('Enter a') ? 400 : 502;
        res.status(status).json({ error: msg });
      }
    }
  );

  app.post(
    '/api/routers/:id/voucher/enable',
    requireCustomerOrAdmin,
    async (req: Request, res: Response) => {
      try {
        const id = validateRouterOsId(req.params.id, 'router ID');
        const accessErr = checkRouterAccess(res, id);
        if (accessErr) {
          res.status(403).json({ error: accessErr });
          return;
        }
        const voucherCode = validateVoucherCodeInput(req.body?.voucherCode);
        const router = getRouterById(id);
        if (!router) {
          res.status(404).json({ error: 'Router not found.' });
          return;
        }
        const data = await setVoucherDisabledByName(router, voucherCode, false);
        res.json(data);
      } catch (err) {
        const msg = errorMessage(err);
        const status = msg.includes('was not found') ? 404 : msg.includes('Enter a') ? 400 : 502;
        res.status(status).json({ error: msg });
      }
    }
  );

  // Admin-only full router directory & low-level session/cookie/host endpoints
  app.get('/api/routers/:id/snapshot', requireAdmin, async (req: Request, res: Response) => {
    try {
      const id = validateRouterOsId(req.params.id, 'router ID');
      const router = getRouterById(id);
      if (!router) {
        res.status(404).json({ error: 'Router not found.' });
        return;
      }
      const snapshot = await fetchRouterSnapshot(router);
      res.json(snapshot);
    } catch (err) {
      res.status(502).json({ error: errorMessage(err) });
    }
  });

  app.post(
    '/api/routers/:id/vouchers/:userId/reset-mac',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        const id = validateRouterOsId(req.params.id, 'router ID');
        const userId = validateRouterOsId(req.params.userId, 'voucher user ID');
        const router = getRouterById(id);
        if (!router) {
          res.status(404).json({ error: 'Router not found.' });
          return;
        }
        const result = await resetVoucherMacBinding(router, userId);
        res.json(result);
      } catch (err) {
        res.status(502).json({ error: errorMessage(err) });
      }
    }
  );

  app.post(
    '/api/routers/:id/vouchers/:userId/clear-cookies',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        const id = validateRouterOsId(req.params.id, 'router ID');
        const userId = validateRouterOsId(req.params.userId, 'voucher user ID');
        const router = getRouterById(id);
        if (!router) {
          res.status(404).json({ error: 'Router not found.' });
          return;
        }
        const result = await clearVoucherCookies(router, userId);
        res.json(result);
      } catch (err) {
        res.status(502).json({ error: errorMessage(err) });
      }
    }
  );

  app.post(
    '/api/routers/:id/vouchers/:userId/reset-counters',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        const id = validateRouterOsId(req.params.id, 'router ID');
        const userId = validateRouterOsId(req.params.userId, 'voucher user ID');
        const router = getRouterById(id);
        if (!router) {
          res.status(404).json({ error: 'Router not found.' });
          return;
        }
        const result = await resetVoucherUsageCounters(router, userId);
        res.json(result);
      } catch (err) {
        res.status(502).json({ error: errorMessage(err) });
      }
    }
  );

  app.post(
    '/api/routers/:id/vouchers/:userId/disconnect',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        const id = validateRouterOsId(req.params.id, 'router ID');
        const userId = validateRouterOsId(req.params.userId, 'voucher user ID');
        const router = getRouterById(id);
        if (!router) {
          res.status(404).json({ error: 'Router not found.' });
          return;
        }
        const result = await disconnectVoucherSessions(router, userId);
        res.json(result);
      } catch (err) {
        res.status(502).json({ error: errorMessage(err) });
      }
    }
  );

  app.post(
    '/api/routers/:id/vouchers/:userId/full-reset',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        const id = validateRouterOsId(req.params.id, 'router ID');
        const userId = validateRouterOsId(req.params.userId, 'voucher user ID');
        const router = getRouterById(id);
        if (!router) {
          res.status(404).json({ error: 'Router not found.' });
          return;
        }
        const resetCounters = Boolean(req.body?.resetCounters);
        const result = await fullResetVoucher(router, userId, { resetCounters });
        res.json(result);
      } catch (err) {
        res.status(502).json({ error: errorMessage(err) });
      }
    }
  );

  app.post(
    '/api/routers/:id/vouchers/:userId/toggle-disabled',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        const id = validateRouterOsId(req.params.id, 'router ID');
        const userId = validateRouterOsId(req.params.userId, 'voucher user ID');
        const router = getRouterById(id);
        if (!router) {
          res.status(404).json({ error: 'Router not found.' });
          return;
        }
        const disabled = Boolean(req.body?.disabled);
        const result = await setVoucherDisabledState(router, userId, disabled);
        res.json(result);
      } catch (err) {
        res.status(502).json({ error: errorMessage(err) });
      }
    }
  );

  app.delete(
    '/api/routers/:id/active/:sessionId',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        const id = validateRouterOsId(req.params.id, 'router ID');
        const sessionId = validateRouterOsId(req.params.sessionId, 'active session ID');
        const router = getRouterById(id);
        if (!router) {
          res.status(404).json({ error: 'Router not found.' });
          return;
        }
        await removeActiveSessionById(router, sessionId);
        res.json({ ok: true });
      } catch (err) {
        res.status(502).json({ error: errorMessage(err) });
      }
    }
  );

  app.delete(
    '/api/routers/:id/cookies/:cookieId',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        const id = validateRouterOsId(req.params.id, 'router ID');
        const cookieId = validateRouterOsId(req.params.cookieId, 'cookie ID');
        const router = getRouterById(id);
        if (!router) {
          res.status(404).json({ error: 'Router not found.' });
          return;
        }
        await removeCookieById(router, cookieId);
        res.json({ ok: true });
      } catch (err) {
        res.status(502).json({ error: errorMessage(err) });
      }
    }
  );

  app.delete(
    '/api/routers/:id/hosts/:hostId',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        const id = validateRouterOsId(req.params.id, 'router ID');
        const hostId = validateRouterOsId(req.params.hostId, 'host ID');
        const router = getRouterById(id);
        if (!router) {
          res.status(404).json({ error: 'Router not found.' });
          return;
        }
        await removeHostById(router, hostId);
        res.json({ ok: true });
      } catch (err) {
        res.status(502).json({ error: errorMessage(err) });
      }
    }
  );

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`MikroTik Voucher Console listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
