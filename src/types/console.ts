export type RouterProtocol = 'api' | 'api-ssl' | 'rest-https' | 'rest-http';

export type CustomerExpiryPreset = '1_month' | '3_months' | '6_months' | '1_year' | 'custom' | 'never';

export interface PublicRouterConfig {
  id: string;
  name: string;
  siteLabel: string;
  host: string;
  port: number;
  protocol: RouterProtocol;
  username: string;
  tlsInsecure: boolean;
  hotspotServer: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerRouterOption {
  id: string;
  name: string;
  siteLabel: string;
}

export interface RouterInput {
  name: string;
  siteLabel?: string;
  host: string;
  port: number;
  protocol: RouterProtocol;
  username: string;
  password?: string;
  tlsInsecure?: boolean;
  hotspotServer?: string;
}

export interface PublicCustomerAccount {
  id: string;
  displayName: string;
  username: string;
  allowedRouterIds: string[];
  expiryPreset: CustomerExpiryPreset;
  expiresAt: string | null;
  disabled: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerInput {
  displayName: string;
  username: string;
  passcode?: string;
  allowedRouterIds: string[];
  expiryPreset: CustomerExpiryPreset;
  customExpiresAt?: string | null;
  disabled?: boolean;
  notes?: string;
}

export interface AuthSessionState {
  authenticated: boolean;
  role: 'admin' | 'customer' | null;
  setupRequired: boolean;
  envPasscodeActive: boolean;
  persistenceMode: 'encrypted-file' | 'memory-only';
  expiresAt?: string;
  customer?: PublicCustomerAccount;
}

export interface RouterTestResult {
  ok: boolean;
  identity: string;
  version: string;
  boardName: string;
  uptime: string;
  hotspotCount: number;
  latencyMs: number;
}

export interface RouterSystemInfo {
  identity: string;
  version: string;
  boardName: string;
  architecture: string;
  uptime: string;
  cpuLoad: number;
  freeMemoryBytes: number;
  totalMemoryBytes: number;
}

export interface HotspotServerInfo {
  id: string;
  name: string;
  interfaceName: string;
  addressPool: string;
  profile: string;
  disabled: boolean;
}

export interface VoucherProfile {
  id: string;
  name: string;
  rateLimit: string;
  sharedUsers: string;
  sessionTimeout: string;
  idleTimeout: string;
  macCookieTimeout: string;
}

export interface ActiveSession {
  id: string;
  server: string;
  user: string;
  address: string;
  macAddress: string;
  loginBy: string;
  uptime: string;
  sessionTimeLeft: string;
  idleTime: string;
  bytesIn: number;
  bytesOut: number;
}

export interface HotspotCookie {
  id: string;
  user: string;
  macAddress: string;
  domain: string;
  expiresIn: string;
}

export interface HotspotHost {
  id: string;
  macAddress: string;
  address: string;
  toAddress: string;
  server: string;
  uptime: string;
  idleTime: string;
  authorized: boolean;
  bypassed: boolean;
  comment: string;
}

export interface HotspotVoucher {
  id: string;
  name: string;
  password: string;
  profile: string;
  server: string;
  macAddress: string;
  uptime: string;
  limitUptime: string;
  bytesIn: number;
  bytesOut: number;
  limitBytesTotal: number;
  comment: string;
  disabled: boolean;
  isOnline: boolean;
  activeSessions: ActiveSession[];
  cookies: HotspotCookie[];
  hosts: HotspotHost[];
}

export interface RouterSnapshot {
  routerId: string;
  fetchedAt: string;
  latencyMs: number;
  system: RouterSystemInfo;
  servers: HotspotServerInfo[];
  profiles: VoucherProfile[];
  vouchers: HotspotVoucher[];
  activeSessions: ActiveSession[];
  cookies: HotspotCookie[];
  hosts: HotspotHost[];
}

export interface VoucherActionResult {
  ok: boolean;
  action: string;
  voucherName: string;
  details: string[];
  executedAt: string;
}

export interface ActionLogEntry {
  id: string;
  routerId: string;
  routerName: string;
  action: string;
  target: string;
  details: string;
  status: 'success' | 'error';
  timestamp: string;
}
