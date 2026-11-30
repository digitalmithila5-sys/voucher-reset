import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import type {
  ActiveSession,
  HotspotCookie,
  HotspotHost,
  HotspotServerInfo,
  HotspotVoucher,
  RouterSnapshot,
  RouterSystemInfo,
  RouterTestResult,
  VoucherActionResult,
  VoucherProfile,
} from '../src/types/console.ts';
import type { StoredRouterConfig } from './routerStore.ts';

type RawRow = Record<string, string>;

const DEFAULT_TIMEOUT_MS = 8500;

function encodeWordLength(len: number): Buffer {
  if (len < 0x80) {
    return Buffer.from([len]);
  }
  if (len < 0x4000) {
    const val = len | 0x8000;
    return Buffer.from([(val >> 8) & 0xff, val & 0xff]);
  }
  if (len < 0x200000) {
    const val = len | 0xc00000;
    return Buffer.from([(val >> 16) & 0xff, (val >> 8) & 0xff, val & 0xff]);
  }
  if (len < 0x10000000) {
    const val = (len | 0xe0000000) >>> 0;
    return Buffer.from([(val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff]);
  }
  const buf = Buffer.allocUnsafe(5);
  buf[0] = 0xf0;
  buf.writeUInt32BE(len >>> 0, 1);
  return buf;
}

function encodeSentence(words: string[]): Buffer {
  const parts: Buffer[] = [];
  for (const word of words) {
    const payload = Buffer.from(word, 'utf8');
    parts.push(encodeWordLength(payload.length), payload);
  }
  parts.push(Buffer.from([0x00]));
  return Buffer.concat(parts);
}

class RouterOsBinaryClient {
  private socket: net.Socket | tls.TLSSocket | null = null;
  private buffer: Buffer = Buffer.alloc(0);
  private pendingSentences: string[][] = [];
  private waiter: {
    resolve: (sentence: string[]) => void;
    reject: (err: Error) => void;
  } | null = null;
  private closedError: Error | null = null;
  private commandQueue: Promise<unknown> = Promise.resolve();

  async connect(router: StoredRouterConfig, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        if (err) {
          this.destroy();
          reject(err);
        } else {
          resolve();
        }
      };

      const socket =
        router.protocol === 'api-ssl'
          ? tls.connect({
              host: router.host,
              port: router.port,
              rejectUnauthorized: !router.tlsInsecure,
              servername: net.isIP(router.host) === 0 ? router.host : undefined,
            })
          : net.createConnection({
              host: router.host,
              port: router.port,
            });

      this.socket = socket;
      socket.setTimeout(timeoutMs);

      const onConnect = () => done();
      if (router.protocol === 'api-ssl') {
        socket.once('secureConnect', onConnect);
      } else {
        socket.once('connect', onConnect);
      }

      socket.on('data', (chunk: Buffer) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        this.parseIncoming();
      });

      socket.on('timeout', () => {
        const err = new Error(`Connection timed out after ${timeoutMs}ms (${router.host}:${router.port}).`);
        this.failWaiter(err);
        this.destroy();
        done(err);
      });

      socket.on('error', (err: Error) => {
        this.failWaiter(err);
        this.destroy();
        done(err);
      });

      socket.on('close', () => {
        const err = this.closedError ?? new Error('RouterOS API socket closed unexpectedly.');
        this.failWaiter(err);
        done(err);
      });
    });

    await this.login(router.username, router.password);
  }

  private failWaiter(err: Error): void {
    this.closedError = err;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.reject(err);
    }
  }

  private parseIncoming(): void {
    while (true) {
      const sentence = this.tryReadSentence();
      if (!sentence) {
        break;
      }
      if (this.waiter) {
        const w = this.waiter;
        this.waiter = null;
        w.resolve(sentence);
      } else {
        this.pendingSentences.push(sentence);
      }
    }
  }

  private tryReadSentence(): string[] | null {
    let offset = 0;
    const words: string[] = [];

    while (true) {
      if (offset >= this.buffer.length) {
        return null;
      }
      const first = this.buffer[offset];
      let lengthByteCount = 1;
      let wordLen = 0;

      if ((first & 0x80) === 0x00) {
        wordLen = first;
      } else if ((first & 0xc0) === 0x80) {
        if (offset + 2 > this.buffer.length) return null;
        lengthByteCount = 2;
        wordLen = ((first & 0x3f) << 8) | this.buffer[offset + 1];
      } else if ((first & 0xe0) === 0xc0) {
        if (offset + 3 > this.buffer.length) return null;
        lengthByteCount = 3;
        wordLen = ((first & 0x1f) << 16) | (this.buffer[offset + 1] << 8) | this.buffer[offset + 2];
      } else if ((first & 0xf0) === 0xe0) {
        if (offset + 4 > this.buffer.length) return null;
        lengthByteCount = 4;
        wordLen =
          (((first & 0x0f) << 24) |
            (this.buffer[offset + 1] << 16) |
            (this.buffer[offset + 2] << 8) |
            this.buffer[offset + 3]) >>>
          0;
      } else if (first === 0xf0) {
        if (offset + 5 > this.buffer.length) return null;
        lengthByteCount = 5;
        wordLen = this.buffer.readUInt32BE(offset + 1);
      } else {
        throw new Error(`Invalid RouterOS API word length prefix: 0x${first.toString(16)}`);
      }

      offset += lengthByteCount;
      if (wordLen === 0) {
        this.buffer = this.buffer.subarray(offset);
        return words;
      }
      if (offset + wordLen > this.buffer.length) {
        return null;
      }
      words.push(this.buffer.subarray(offset, offset + wordLen).toString('utf8'));
      offset += wordLen;
    }
  }

  private readSentence(): Promise<string[]> {
    const queued = this.pendingSentences.shift();
    if (queued) {
      return Promise.resolve(queued);
    }
    if (this.closedError) {
      return Promise.reject(this.closedError);
    }
    return new Promise<string[]>((resolve, reject) => {
      this.waiter = { resolve, reject };
    });
  }

  command(words: string[]): Promise<RawRow[]> {
    const run = this.commandQueue.then(() => this.runSingleCommand(words));
    this.commandQueue = run.catch(() => undefined);
    return run;
  }

  private async runSingleCommand(words: string[]): Promise<RawRow[]> {
    if (!this.socket || this.socket.destroyed) {
      throw new Error('RouterOS socket is not connected.');
    }
    this.socket.write(encodeSentence(words));

    const rows: RawRow[] = [];
    let trapMessage: string | null = null;

    while (true) {
      const sentence = await this.readSentence();
      const reply = sentence[0];
      if (!reply) {
        continue;
      }
      const attrs: RawRow = {};
      for (let i = 1; i < sentence.length; i += 1) {
        const w = sentence[i];
        if (w.startsWith('=')) {
          const eqIdx = w.indexOf('=', 1);
          if (eqIdx !== -1) {
            const key = w.slice(1, eqIdx);
            const val = w.slice(eqIdx + 1);
            attrs[key] = val;
          }
        }
      }

      if (reply === '!re') {
        rows.push(attrs);
      } else if (reply === '!trap') {
        trapMessage = attrs.message || 'RouterOS rejected the command (!trap).';
      } else if (reply === '!fatal') {
        throw new Error(attrs.message || 'RouterOS fatal error.');
      } else if (reply === '!done') {
        if (trapMessage) {
          throw new Error(trapMessage);
        }
        if (Object.keys(attrs).length > 0 && rows.length === 0) {
          rows.push(attrs);
        }
        return rows;
      }
    }
  }

  private async login(username: string, password: string): Promise<void> {
    const res = await this.command(['/login', `=name=${username}`, `=password=${password}`]);
    const challenge = res[0]?.ret;
    if (challenge) {
      const challengeBuf = Buffer.from(challenge, 'hex');
      const md5 = crypto
        .createHash('md5')
        .update(Buffer.concat([Buffer.from([0]), Buffer.from(password, 'utf8'), challengeBuf]))
        .digest('hex');
      await this.command(['/login', `=name=${username}`, `=response=00${md5}`]);
    }
  }

  async close(): Promise<void> {
    if (this.socket && !this.socket.destroyed) {
      try {
        this.socket.write(encodeSentence(['/quit']));
      } catch {
        // Ignore socket write errors during teardown.
      }
    }
    this.destroy();
  }

  destroy(): void {
    if (this.socket && !this.socket.destroyed) {
      this.socket.destroy();
    }
    this.socket = null;
  }
}

async function restRequest<T>(
  router: StoredRouterConfig,
  method: 'GET' | 'POST' | 'DELETE' | 'PATCH',
  apiPath: string,
  body?: Record<string, unknown>,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<T> {
  const payload = body ? JSON.stringify(body) : undefined;
  const authHeader = `Basic ${Buffer.from(`${router.username}:${router.password}`, 'utf8').toString('base64')}`;
  const isHttps = router.protocol === 'rest-https';

  return new Promise<T>((resolve, reject) => {
    const onResponse = (res: http.IncomingMessage) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          let msg = `RouterOS REST error (${status})`;
          try {
            const parsed = JSON.parse(text) as { detail?: string; message?: string; error?: number };
            if (parsed.detail || parsed.message) {
              msg = `${msg}: ${parsed.detail || parsed.message}`;
            }
          } catch {
            if (text.trim()) {
              msg = `${msg}: ${text.trim().slice(0, 160)}`;
            }
          }
          reject(new Error(msg));
          return;
        }
        if (!text.trim()) {
          resolve([] as unknown as T);
          return;
        }
        try {
          resolve(JSON.parse(text) as T);
        } catch {
          reject(new Error('Invalid JSON response from RouterOS REST API.'));
        }
      });
    };

    const headers: Record<string, string | number> = {
      Authorization: authHeader,
      Accept: 'application/json',
      ...(payload
        ? {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          }
        : {}),
    };

    const req = isHttps
      ? https.request(
          {
            host: router.host,
            port: router.port,
            path: `/rest${apiPath}`,
            method,
            timeout: timeoutMs,
            rejectUnauthorized: !router.tlsInsecure,
            servername: net.isIP(router.host) === 0 ? router.host : undefined,
            headers,
          },
          onResponse
        )
      : http.request(
          {
            host: router.host,
            port: router.port,
            path: `/rest${apiPath}`,
            method,
            timeout: timeoutMs,
            headers,
          },
          onResponse
        );

    req.on('timeout', () => {
      req.destroy(new Error(`REST request timed out after ${timeoutMs}ms (${router.host}:${router.port}).`));
    });
    req.on('error', (err) => reject(err));
    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

function toNumber(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function toBool(val: unknown): boolean {
  return val === true || val === 'true' || val === 'yes';
}

function mapRawRow(row: Record<string, unknown>): RawRow {
  const out: RawRow = {};
  for (const [k, v] of Object.entries(row)) {
    if (v !== undefined && v !== null) {
      out[k] = String(v);
    }
  }
  return out;
}

async function withRouterSession<T>(
  router: StoredRouterConfig,
  fn: (
    exec: (
      pathCmd: string,
      params?: Record<string, string>,
      query?: Record<string, string>
    ) => Promise<RawRow[]>
  ) => Promise<T>
): Promise<T> {
  if (router.protocol === 'rest-https' || router.protocol === 'rest-http') {
    const exec = async (
      pathCmd: string,
      params?: Record<string, string>,
      query?: Record<string, string>
    ): Promise<RawRow[]> => {
      if (pathCmd.endsWith('/print')) {
        let restPath = pathCmd.slice(0, -'/print'.length);
        if (query && Object.keys(query).length > 0) {
          const qs = new URLSearchParams(query).toString();
          restPath = `${restPath}?${qs}`;
        }
        const data = await restRequest<unknown>(router, 'GET', restPath);
        if (Array.isArray(data)) {
          return data.map((item) => mapRawRow((item ?? {}) as Record<string, unknown>));
        }
        if (data && typeof data === 'object') {
          return [mapRawRow(data as Record<string, unknown>)];
        }
        return [];
      }
      const data = await restRequest<unknown>(router, 'POST', pathCmd, params ?? {});
      if (Array.isArray(data)) {
        return data.map((item) => mapRawRow((item ?? {}) as Record<string, unknown>));
      }
      if (data && typeof data === 'object') {
        return [mapRawRow(data as Record<string, unknown>)];
      }
      return [];
    };
    return fn(exec);
  }

  const client = new RouterOsBinaryClient();
  try {
    await client.connect(router);
    const exec = async (
      pathCmd: string,
      params?: Record<string, string>,
      query?: Record<string, string>
    ): Promise<RawRow[]> => {
      const words = [pathCmd];
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          words.push(`=${k}=${v}`);
        }
      }
      if (query) {
        for (const [k, v] of Object.entries(query)) {
          words.push(`?=${k}=${v}`);
        }
      }
      return client.command(words);
    };
    return await fn(exec);
  } finally {
    await client.close();
  }
}

export async function testRouterConnection(router: StoredRouterConfig): Promise<RouterTestResult> {
  const started = Date.now();
  return withRouterSession(router, async (exec) => {
    const identityRows = await exec('/system/identity/print');
    const resourceRows = await exec('/system/resource/print');
    const hotspotRows = await exec('/ip/hotspot/print');
    const identity = identityRows[0]?.name || router.name;
    const resource = resourceRows[0] ?? {};
    return {
      ok: true,
      identity,
      version: resource.version || 'Unknown',
      boardName: resource['board-name'] || 'MikroTik',
      uptime: resource.uptime || '0s',
      hotspotCount: hotspotRows.length,
      latencyMs: Date.now() - started,
    };
  });
}

export async function fetchRouterSnapshot(router: StoredRouterConfig): Promise<RouterSnapshot> {
  const started = Date.now();
  return withRouterSession(router, async (exec) => {
    const identityRows = await exec('/system/identity/print');
    const resourceRows = await exec('/system/resource/print');
    const serverRows = await exec('/ip/hotspot/print');
    const profileRows = await exec('/ip/hotspot/user/profile/print');
    const userRows = await exec('/ip/hotspot/user/print');
    const activeRows = await exec('/ip/hotspot/active/print');
    const cookieRows = await exec('/ip/hotspot/cookie/print');
    const hostRows = await exec('/ip/hotspot/host/print');

    const res = resourceRows[0] ?? {};
    const system: RouterSystemInfo = {
      identity: identityRows[0]?.name || router.name,
      version: res.version || 'Unknown',
      boardName: res['board-name'] || 'MikroTik',
      architecture: res['architecture-name'] || '',
      uptime: res.uptime || '0s',
      cpuLoad: toNumber(res['cpu-load']),
      freeMemoryBytes: toNumber(res['free-memory']),
      totalMemoryBytes: toNumber(res['total-memory']),
    };

    const servers: HotspotServerInfo[] = serverRows.map((row) => ({
      id: row['.id'] || '',
      name: row.name || '',
      interfaceName: row.interface || '',
      addressPool: row['address-pool'] || '',
      profile: row.profile || '',
      disabled: toBool(row.disabled),
    }));

    const profiles: VoucherProfile[] = profileRows.map((row) => ({
      id: row['.id'] || '',
      name: row.name || 'default',
      rateLimit: row['rate-limit'] || '',
      sharedUsers: row['shared-users'] || '1',
      sessionTimeout: row['session-timeout'] || '',
      idleTimeout: row['idle-timeout'] || '',
      macCookieTimeout: row['mac-cookie-timeout'] || '',
    }));

    const activeSessions: ActiveSession[] = activeRows.map((row) => ({
      id: row['.id'] || '',
      server: row.server || '',
      user: row.user || '',
      address: row.address || '',
      macAddress: row['mac-address'] || '',
      loginBy: row['login-by'] || '',
      uptime: row.uptime || '0s',
      sessionTimeLeft: row['session-time-left'] || '',
      idleTime: row['idle-time'] || '',
      bytesIn: toNumber(row['bytes-in']),
      bytesOut: toNumber(row['bytes-out']),
    }));

    const cookies: HotspotCookie[] = cookieRows.map((row) => ({
      id: row['.id'] || '',
      user: row.user || '',
      macAddress: row['mac-address'] || '',
      domain: row.domain || '',
      expiresIn: row['expires-in'] || '',
    }));

    const hosts: HotspotHost[] = hostRows.map((row) => ({
      id: row['.id'] || '',
      macAddress: row['mac-address'] || '',
      address: row.address || '',
      toAddress: row['to-address'] || '',
      server: row.server || '',
      uptime: row.uptime || '0s',
      idleTime: row['idle-time'] || '',
      authorized: toBool(row.authorized),
      bypassed: toBool(row.bypassed),
      comment: row.comment || '',
    }));

    const vouchers: HotspotVoucher[] = userRows.map((row) => {
      const name = row.name || '';
      const boundMac = (row['mac-address'] || '').toUpperCase();
      const matchingActive = activeSessions.filter((s) => s.user === name);
      const activeMacs = new Set(matchingActive.map((s) => s.macAddress.toUpperCase()).filter(Boolean));
      const matchingCookies = cookies.filter(
        (c) => c.user === name || (boundMac && c.macAddress.toUpperCase() === boundMac)
      );
      const matchingHosts = hosts.filter((h) => {
        const hostMac = h.macAddress.toUpperCase();
        return (boundMac && hostMac === boundMac) || activeMacs.has(hostMac);
      });

      return {
        id: row['.id'] || '',
        name,
        password: row.password || '',
        profile: row.profile || 'default',
        server: row.server || 'all',
        macAddress: row['mac-address'] || '',
        uptime: row.uptime || '0s',
        limitUptime: row['limit-uptime'] || '',
        bytesIn: toNumber(row['bytes-in']),
        bytesOut: toNumber(row['bytes-out']),
        limitBytesTotal: toNumber(row['limit-bytes-total']),
        comment: row.comment || '',
        disabled: toBool(row.disabled),
        isOnline: matchingActive.length > 0,
        activeSessions: matchingActive,
        cookies: matchingCookies,
        hosts: matchingHosts,
      };
    });

    return {
      routerId: router.id,
      fetchedAt: new Date().toISOString(),
      latencyMs: Date.now() - started,
      system,
      servers,
      profiles,
      vouchers,
      activeSessions,
      cookies,
      hosts,
    };
  });
}

async function unsetMacBinding(
  exec: (pathCmd: string, params?: Record<string, string>) => Promise<RawRow[]>,
  userId: string
): Promise<void> {
  try {
    await exec('/ip/hotspot/user/unset', { '.id': userId, 'value-name': 'mac-address' });
  } catch {
    await exec('/ip/hotspot/user/set', { '.id': userId, 'mac-address': '00:00:00:00:00:00' });
  }
}

export async function resetVoucherMacBinding(
  router: StoredRouterConfig,
  userId: string
): Promise<VoucherActionResult> {
  return withRouterSession(router, async (exec) => {
    const users = await exec('/ip/hotspot/user/print');
    const target = users.find((u) => u['.id'] === userId);
    if (!target) {
      throw new Error('Voucher user ID was not found on this router.');
    }
    const previousMac = target['mac-address'] || 'none';
    await unsetMacBinding(exec, userId);
    return {
      ok: true,
      action: 'Reset MAC Binding',
      voucherName: target.name || userId,
      details: [`Cleared MAC binding (was ${previousMac}).`],
      executedAt: new Date().toISOString(),
    };
  });
}

export async function clearVoucherCookies(
  router: StoredRouterConfig,
  userId: string
): Promise<VoucherActionResult> {
  return withRouterSession(router, async (exec) => {
    const users = await exec('/ip/hotspot/user/print');
    const target = users.find((u) => u['.id'] === userId);
    if (!target) {
      throw new Error('Voucher user ID was not found on this router.');
    }
    const voucherName = target.name || '';
    const boundMac = (target['mac-address'] || '').toUpperCase();
    const cookies = await exec('/ip/hotspot/cookie/print');
    const matching = cookies.filter(
      (c) => c.user === voucherName || (boundMac && (c['mac-address'] || '').toUpperCase() === boundMac)
    );
    for (const c of matching) {
      if (c['.id']) {
        await exec('/ip/hotspot/cookie/remove', { '.id': c['.id'] });
      }
    }
    return {
      ok: true,
      action: 'Clear Cookies',
      voucherName: voucherName || userId,
      details: [
        matching.length > 0
          ? `Removed ${matching.length} Hotspot cookie entry(s).`
          : 'No matching Hotspot cookies were present.',
      ],
      executedAt: new Date().toISOString(),
    };
  });
}

export async function resetVoucherUsageCounters(
  router: StoredRouterConfig,
  userId: string
): Promise<VoucherActionResult> {
  return withRouterSession(router, async (exec) => {
    const users = await exec('/ip/hotspot/user/print');
    const target = users.find((u) => u['.id'] === userId);
    if (!target) {
      throw new Error('Voucher user ID was not found on this router.');
    }
    await exec('/ip/hotspot/user/reset-counters', { '.id': userId });
    return {
      ok: true,
      action: 'Reset Usage Counters',
      voucherName: target.name || userId,
      details: ['Reset uptime, byte, and packet counters to zero.'],
      executedAt: new Date().toISOString(),
    };
  });
}

export async function disconnectVoucherSessions(
  router: StoredRouterConfig,
  userId: string
): Promise<VoucherActionResult> {
  return withRouterSession(router, async (exec) => {
    const users = await exec('/ip/hotspot/user/print');
    const target = users.find((u) => u['.id'] === userId);
    if (!target) {
      throw new Error('Voucher user ID was not found on this router.');
    }
    const voucherName = target.name || '';
    const activeRows = await exec('/ip/hotspot/active/print');
    const matching = activeRows.filter((s) => s.user === voucherName);
    for (const s of matching) {
      if (s['.id']) {
        await exec('/ip/hotspot/active/remove', { '.id': s['.id'] });
      }
    }
    return {
      ok: true,
      action: 'Disconnect Active Sessions',
      voucherName: voucherName || userId,
      details: [
        matching.length > 0
          ? `Disconnected ${matching.length} active Hotspot session(s).`
          : 'No active Hotspot sessions were found for this voucher.',
      ],
      executedAt: new Date().toISOString(),
    };
  });
}

export async function fullResetVoucher(
  router: StoredRouterConfig,
  userId: string,
  options: { resetCounters?: boolean }
): Promise<VoucherActionResult> {
  return withRouterSession(router, async (exec) => {
    const users = await exec('/ip/hotspot/user/print');
    const target = users.find((u) => u['.id'] === userId);
    if (!target) {
      throw new Error('Voucher user ID was not found on this router.');
    }
    const voucherName = target.name || '';
    const boundMac = (target['mac-address'] || '').toUpperCase();
    const details: string[] = [];

    const activeRows = await exec('/ip/hotspot/active/print');
    const matchingActive = activeRows.filter((s) => s.user === voucherName);
    for (const s of matchingActive) {
      if (s['.id']) {
        await exec('/ip/hotspot/active/remove', { '.id': s['.id'] });
      }
    }
    details.push(`Disconnected ${matchingActive.length} active session(s).`);

    const cookieRows = await exec('/ip/hotspot/cookie/print');
    const matchingCookies = cookieRows.filter(
      (c) => c.user === voucherName || (boundMac && (c['mac-address'] || '').toUpperCase() === boundMac)
    );
    for (const c of matchingCookies) {
      if (c['.id']) {
        await exec('/ip/hotspot/cookie/remove', { '.id': c['.id'] });
      }
    }
    details.push(`Removed ${matchingCookies.length} cookie(s).`);

    if (boundMac) {
      await unsetMacBinding(exec, userId);
      details.push(`Cleared bound MAC ${boundMac}.`);
    } else {
      details.push('No MAC address was bound.');
    }

    if (options.resetCounters) {
      await exec('/ip/hotspot/user/reset-counters', { '.id': userId });
      details.push('Reset uptime and byte usage counters.');
    }

    return {
      ok: true,
      action: options.resetCounters ? 'Full Reset (with Counters)' : 'Full Session & MAC Reset',
      voucherName: voucherName || userId,
      details,
      executedAt: new Date().toISOString(),
    };
  });
}

export async function setVoucherDisabledState(
  router: StoredRouterConfig,
  userId: string,
  disabled: boolean
): Promise<VoucherActionResult> {
  return withRouterSession(router, async (exec) => {
    const users = await exec('/ip/hotspot/user/print');
    const target = users.find((u) => u['.id'] === userId);
    if (!target) {
      throw new Error('Voucher user ID was not found on this router.');
    }
    await exec('/ip/hotspot/user/set', { '.id': userId, disabled: disabled ? 'yes' : 'no' });
    return {
      ok: true,
      action: disabled ? 'Disable Voucher' : 'Enable Voucher',
      voucherName: target.name || userId,
      details: [disabled ? 'Voucher marked as disabled.' : 'Voucher re-enabled.'],
      executedAt: new Date().toISOString(),
    };
  });
}

export async function removeActiveSessionById(router: StoredRouterConfig, sessionId: string): Promise<void> {
  await withRouterSession(router, async (exec) => {
    await exec('/ip/hotspot/active/remove', { '.id': sessionId });
  });
}

export async function removeCookieById(router: StoredRouterConfig, cookieId: string): Promise<void> {
  await withRouterSession(router, async (exec) => {
    await exec('/ip/hotspot/cookie/remove', { '.id': cookieId });
  });
}

export async function removeHostById(router: StoredRouterConfig, hostId: string): Promise<void> {
  await withRouterSession(router, async (exec) => {
    await exec('/ip/hotspot/host/remove', { '.id': hostId });
  });
}

function getRowId(row: RawRow): string {
  return row['.id'] || row.id || '';
}

async function execWithIdFallback(
  exec: (
    pathCmd: string,
    params?: Record<string, string>,
    query?: Record<string, string>
  ) => Promise<RawRow[]>,
  pathCmd: string,
  id: string,
  extraParams?: Record<string, string>
): Promise<void> {
  try {
    await exec(pathCmd, { '.id': id, ...extraParams });
  } catch {
    await exec(pathCmd, { numbers: id, ...extraParams });
  }
}

async function fetchSingleVoucherRecord(
  exec: (
    pathCmd: string,
    params?: Record<string, string>,
    query?: Record<string, string>
  ) => Promise<RawRow[]>,
  voucherCode: string
): Promise<{ row: RawRow; userId: string; voucher: HotspotVoucher }> {
  const cleanCode = voucherCode.trim();
  let userRows = await exec('/ip/hotspot/user/print', undefined, { name: cleanCode });
  let target: RawRow | undefined =
    userRows.find((u) => (u.name || '') === cleanCode) ?? userRows[0];

  if (!target) {
    // Fallback to full list with case-insensitive match for RouterOS versions with strict query filters
    userRows = await exec('/ip/hotspot/user/print');
    const lowerCode = cleanCode.toLowerCase();
    target =
      userRows.find((u) => (u.name || '') === cleanCode) ??
      userRows.find((u) => (u.name || '').toLowerCase() === lowerCode);
  }

  if (!target) {
    throw new Error(`Voucher "${cleanCode}" was not found on this router.`);
  }
  const userId = getRowId(target);
  if (!userId) {
    throw new Error(`Voucher "${cleanCode}" did not return an internal RouterOS ID.`);
  }

  const name = target.name || cleanCode;
  const boundMac = (target['mac-address'] || '').toUpperCase();

  const activeRows = await exec('/ip/hotspot/active/print', undefined, { user: name });
  const cookieRows = await exec('/ip/hotspot/cookie/print');
  const hostRows: RawRow[] = [];

  const activeSessions: ActiveSession[] = activeRows
    .filter((row) => (row.user || '') === name)
    .map((row) => ({
      id: getRowId(row),
      server: row.server || '',
      user: row.user || '',
      address: row.address || '',
      macAddress: row['mac-address'] || '',
      loginBy: row['login-by'] || '',
      uptime: row.uptime || '0s',
      sessionTimeLeft: row['session-time-left'] || '',
      idleTime: row['idle-time'] || '',
      bytesIn: toNumber(row['bytes-in']),
      bytesOut: toNumber(row['bytes-out']),
    }));

  const activeMacs = new Set(activeSessions.map((s) => s.macAddress.toUpperCase()).filter(Boolean));

  const cookies: HotspotCookie[] = cookieRows
    .filter(
      (row) =>
        (row.user || '') === name ||
        (boundMac !== '' && (row['mac-address'] || '').toUpperCase() === boundMac) ||
        activeMacs.has((row['mac-address'] || '').toUpperCase())
    )
    .map((row) => ({
      id: getRowId(row),
      user: row.user || '',
      macAddress: row['mac-address'] || '',
      domain: row.domain || '',
      expiresIn: row['expires-in'] || '',
    }));

  const hosts: HotspotHost[] = hostRows
    .filter((row) => {
      const hostMac = (row['mac-address'] || '').toUpperCase();
      return (boundMac !== '' && hostMac === boundMac) || activeMacs.has(hostMac);
    })
    .map((row) => ({
      id: getRowId(row),
      macAddress: row['mac-address'] || '',
      address: row.address || '',
      toAddress: row['to-address'] || '',
      server: row.server || '',
      uptime: row.uptime || '0s',
      idleTime: row['idle-time'] || '',
      authorized: toBool(row.authorized),
      bypassed: toBool(row.bypassed),
      comment: row.comment || '',
    }));

  const voucher: HotspotVoucher = {
    id: userId,
    name,
    password: target.password || '',
    profile: target.profile || 'default',
    server: target.server || 'all',
    macAddress: target['mac-address'] || '',
    uptime: target.uptime || '0s',
    limitUptime: target['limit-uptime'] || '',
    bytesIn: toNumber(target['bytes-in']),
    bytesOut: toNumber(target['bytes-out']),
    limitBytesTotal: toNumber(target['limit-bytes-total']),
    comment: target.comment || '',
    disabled: toBool(target.disabled),
    isOnline: activeSessions.length > 0,
    activeSessions,
    cookies,
    hosts,
  };

  return { row: target, userId, voucher };
}

export async function searchVoucherByName(
  router: StoredRouterConfig,
  voucherCode: string
): Promise<{ voucher: HotspotVoucher; latencyMs: number }> {
  const started = Date.now();
  return withRouterSession(router, async (exec) => {
    const { voucher } = await fetchSingleVoucherRecord(exec, voucherCode);
    return {
      voucher,
      latencyMs: Date.now() - started,
    };
  });
}

export async function oneClickResetVoucherByName(
  router: StoredRouterConfig,
  voucherCode: string
): Promise<{ result: VoucherActionResult; voucher: HotspotVoucher; latencyMs: number }> {
  const started = Date.now();
  return withRouterSession(router, async (exec) => {
    const { userId, voucher: initial } = await fetchSingleVoucherRecord(exec, voucherCode);
    const details: string[] = [];

    for (const session of initial.activeSessions) {
      if (session.id) {
        await execWithIdFallback(exec, '/ip/hotspot/active/remove', session.id);
      }
    }
    details.push(`Active sessions cleared: ${initial.activeSessions.length}`);

    for (const cookie of initial.cookies) {
      if (cookie.id) {
        await execWithIdFallback(exec, '/ip/hotspot/cookie/remove', cookie.id);
      }
    }
    details.push(`MAC cookies cleared: ${initial.cookies.length}`);

    if (initial.macAddress) {
      try {
        await execWithIdFallback(exec, '/ip/hotspot/user/unset', userId, {
          'value-name': 'mac-address',
        });
      } catch {
        await execWithIdFallback(exec, '/ip/hotspot/user/set', userId, {
          'mac-address': '00:00:00:00:00:00',
        });
      }
      details.push(`MAC binding cleared (${initial.macAddress})`);
    } else {
      details.push('MAC binding: none');
    }

    await execWithIdFallback(exec, '/ip/hotspot/user/reset-counters', userId);
    details.push('Usage counters reset');

    const { voucher: updated } = await fetchSingleVoucherRecord(exec, initial.name);

    return {
      result: {
        ok: true,
        action: 'One-Click Reset',
        voucherName: initial.name,
        details,
        executedAt: new Date().toISOString(),
      },
      voucher: updated,
      latencyMs: Date.now() - started,
    };
  });
}

export async function setVoucherDisabledByName(
  router: StoredRouterConfig,
  voucherCode: string,
  disabled: boolean
): Promise<{ result: VoucherActionResult; voucher: HotspotVoucher; latencyMs: number }> {
  const started = Date.now();
  return withRouterSession(router, async (exec) => {
    const { userId, voucher: initial } = await fetchSingleVoucherRecord(exec, voucherCode);
    await execWithIdFallback(exec, '/ip/hotspot/user/set', userId, {
      disabled: disabled ? 'yes' : 'no',
    });

    const details: string[] = [disabled ? 'Voucher disabled.' : 'Voucher enabled.'];

    if (disabled && initial.activeSessions.length > 0) {
      for (const session of initial.activeSessions) {
        if (session.id) {
          await execWithIdFallback(exec, '/ip/hotspot/active/remove', session.id);
        }
      }
      details.push(`Disconnected ${initial.activeSessions.length} active session(s).`);
    }

    const { voucher: updated } = await fetchSingleVoucherRecord(exec, initial.name);

    return {
      result: {
        ok: true,
        action: disabled ? 'Disable Voucher' : 'Enable Voucher',
        voucherName: initial.name,
        details,
        executedAt: new Date().toISOString(),
      },
      voucher: updated,
      latencyMs: Date.now() - started,
    };
  });
}

