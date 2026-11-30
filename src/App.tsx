import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { AdminPasswordModal } from './components/AdminPasswordModal.tsx';
import { CustomerFormModal } from './components/CustomerFormModal.tsx';
import {
  ActionLogTable,
  ActiveSessionsTable,
  CookiesTable,
  HostsTable,
  VouchersTable,
} from './components/HotspotTables.tsx';
import { RouterFormModal } from './components/RouterFormModal.tsx';
import { VoucherInspectorDrawer } from './components/VoucherInspectorDrawer.tsx';
import type {
  ActionLogEntry,
  ActiveSession,
  AuthSessionState,
  CustomerRouterOption,
  HotspotCookie,
  HotspotVoucher,
  PublicCustomerAccount,
  PublicRouterConfig,
  RouterSnapshot,
  VoucherActionResult,
} from './types/console.ts';
import {
  formatBytes,
  formatDateShort,
  formatExpiryPresetLabel,
  formatProtocolLabel,
} from './utils/format.ts';

type AdminSection = 'quick-reset' | 'routers' | 'customers' | 'directory';
type DirectoryTab = 'vouchers' | 'active' | 'cookies' | 'hosts' | 'logs';
type VoucherFilter = 'all' | 'online' | 'bound' | 'disabled';
type QuickActionType = 'search' | 'reset' | 'disable' | 'enable';
type LoginTab = 'customer' | 'admin';

interface QuickFeedback {
  type: 'success' | 'error';
  message: string;
  latencyMs?: number;
}

export default function App() {
  const [authToken, setAuthToken] = useState<string>('');
  const [authState, setAuthState] = useState<AuthSessionState>({
    authenticated: false,
    role: null,
    setupRequired: false,
    envPasscodeActive: false,
    persistenceMode: 'memory-only',
  });
  const [bootLoading, setBootLoading] = useState(true);

  // Login Screen state
  const [loginTab, setLoginTab] = useState<LoginTab>('customer');
  const [customerUsername, setCustomerUsername] = useState('');
  const [customerPasscode, setCustomerPasscode] = useState('');
  const [adminPasscode, setAdminPasscode] = useState('');
  const [adminConfirmPasscode, setAdminConfirmPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Router & Customer inventories
  const [customerRouters, setCustomerRouters] = useState<CustomerRouterOption[]>([]);
  const [adminRouters, setAdminRouters] = useState<PublicRouterConfig[]>([]);
  const [customers, setCustomers] = useState<PublicCustomerAccount[]>([]);
  const [selectedRouterId, setSelectedRouterId] = useState<string>('');

  // Admin navigation
  const [adminSection, setAdminSection] = useState<AdminSection>('quick-reset');

  // Quick Reset state
  const [voucherInput, setVoucherInput] = useState('');
  const [quickBusy, setQuickBusy] = useState<QuickActionType | null>(null);
  const [quickFeedback, setQuickFeedback] = useState<QuickFeedback | null>(null);
  const [inspectedVoucher, setInspectedVoucher] = useState<HotspotVoucher | null>(null);

  // Directory state (Admin only)
  const [snapshot, setSnapshot] = useState<RouterSnapshot | null>(null);
  const [loadingSnapshot, setLoadingSnapshot] = useState(false);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [directoryTab, setDirectoryTab] = useState<DirectoryTab>('vouchers');
  const [searchQuery, setSearchQuery] = useState('');
  const [profileFilter, setProfileFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<VoucherFilter>('all');
  const [selectedVoucherId, setSelectedVoucherId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [drawerBusyAction, setDrawerBusyAction] = useState<string | null>(null);
  const [adminBanner, setAdminBanner] = useState<QuickFeedback | null>(null);

  const [actionLogs, setActionLogs] = useState<ActionLogEntry[]>([]);

  // Modals (Admin only)
  const [routerModalOpen, setRouterModalOpen] = useState(false);
  const [editingRouter, setEditingRouter] = useState<PublicRouterConfig | null>(null);
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<PublicCustomerAccount | null>(null);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);

  const isAdmin = authState.authenticated && authState.role === 'admin' && Boolean(authToken);
  const isAuthenticated = authState.authenticated && Boolean(authToken);

  const routerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of adminRouters) map.set(r.id, r.name);
    for (const r of customerRouters) map.set(r.id, r.name);
    return map;
  }, [adminRouters, customerRouters]);

  const selectedRouterName = useMemo(
    () => customerRouters.find((r) => r.id === selectedRouterId)?.name ?? '',
    [customerRouters, selectedRouterId]
  );

  const selectedAdminRouter = useMemo(
    () => adminRouters.find((r) => r.id === selectedRouterId) ?? null,
    [adminRouters, selectedRouterId]
  );

  const selectedDirectoryVoucher = useMemo(
    () => snapshot?.vouchers.find((v) => v.id === selectedVoucherId) ?? null,
    [snapshot, selectedVoucherId]
  );

  const loadAuthenticatedWorkspace = useCallback(
    async (token: string, role: 'admin' | 'customer') => {
      const headers = { Authorization: `Bearer ${token}` };
      const routersListRes = await fetch('/api/customer/routers', { headers });
      if (routersListRes.ok) {
        const data = (await routersListRes.json()) as { routers: CustomerRouterOption[] };
        setCustomerRouters(data.routers);
        setSelectedRouterId((prev) => {
          if (prev && data.routers.some((r) => r.id === prev)) return prev;
          return data.routers[0]?.id ?? '';
        });
      }

      if (role === 'admin') {
        const [fullRoutersRes, customersRes] = await Promise.all([
          fetch('/api/routers', { headers }),
          fetch('/api/customers', { headers }),
        ]);
        if (fullRoutersRes.ok) {
          const fullData = (await fullRoutersRes.json()) as { routers: PublicRouterConfig[] };
          setAdminRouters(fullData.routers);
        }
        if (customersRes.ok) {
          const custData = (await customersRes.json()) as { customers: PublicCustomerAccount[] };
          setCustomers(custData.customers);
        }
      }
    },
    []
  );

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const res = await fetch('/api/auth/status');
        if (res.ok && active) {
          const data = (await res.json()) as AuthSessionState;
          setAuthState(data);
          if (data.setupRequired) {
            setLoginTab('admin');
          }
        }
      } catch {
        // Keep defaults
      } finally {
        if (active) setBootLoading(false);
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, []);

  const loadSnapshot = useCallback(
    async (routerId: string) => {
      if (!routerId || !authToken) return;
      setLoadingSnapshot(true);
      setSnapshotError(null);
      try {
        const res = await fetch(`/api/routers/${encodeURIComponent(routerId)}/snapshot`, {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        const data = (await res.json()) as RouterSnapshot & { error?: string };
        if (!res.ok) {
          setSnapshotError(data.error || 'Failed to connect to MikroTik router.');
          setSnapshot(null);
          return;
        }
        setSnapshot(data);
        setSelectedVoucherId((prev) =>
          prev && data.vouchers.some((v) => v.id === prev) ? prev : null
        );
      } catch {
        setSnapshotError('Unable to reach server to query RouterOS API.');
        setSnapshot(null);
      } finally {
        setLoadingSnapshot(false);
      }
    },
    [authToken]
  );

  useEffect(() => {
    setSnapshot(null);
    setSnapshotError(null);
    setSelectedVoucherId(null);
    setInspectedVoucher(null);
    setQuickFeedback(null);
    if (isAdmin && adminSection === 'directory' && selectedRouterId) {
      void loadSnapshot(selectedRouterId);
    }
  }, [selectedRouterId, adminSection, isAdmin, loadSnapshot]);

  function appendLog(entry: Omit<ActionLogEntry, 'id' | 'timestamp'>) {
    setActionLogs((prev) => [
      {
        ...entry,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toISOString(),
      },
      ...prev.slice(0, 99),
    ]);
  }

  async function handleLoginSubmit(e: FormEvent) {
    e.preventDefault();
    setLoginError(null);

    if (loginTab === 'customer') {
      if (!customerUsername.trim() || !customerPasscode) {
        setLoginError('Enter both username and passcode.');
        return;
      }
      setLoginBusy(true);
      try {
        const res = await fetch('/api/customer/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: customerUsername.trim(),
            passcode: customerPasscode,
          }),
        });
        const data = (await res.json()) as {
          token?: string;
          expiresAt?: string;
          customer?: PublicCustomerAccount;
          error?: string;
        };
        if (!res.ok || !data.token || !data.customer) {
          setLoginError(data.error || 'Login failed.');
          return;
        }
        setAuthToken(data.token);
        setAuthState((prev) => ({
          ...prev,
          authenticated: true,
          role: 'customer',
          expiresAt: data.expiresAt,
          customer: data.customer,
        }));
        setCustomerPasscode('');
        await loadAuthenticatedWorkspace(data.token, 'customer');
      } catch {
        setLoginError('Unable to reach server.');
      } finally {
        setLoginBusy(false);
      }
      return;
    }

    // Admin setup or login
    if (authState.setupRequired) {
      if (adminPasscode.trim().length < 6) {
        setLoginError('Choose an Admin passcode of at least 6 characters.');
        return;
      }
      if (adminPasscode !== adminConfirmPasscode) {
        setLoginError('Passcodes do not match.');
        return;
      }
    } else if (!adminPasscode) {
      setLoginError('Enter the Admin passcode.');
      return;
    }

    setLoginBusy(true);
    try {
      const endpoint = authState.setupRequired ? '/api/admin/setup' : '/api/admin/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: adminPasscode }),
      });
      const data = (await res.json()) as {
        token?: string;
        expiresAt?: string;
        persistenceMode?: 'encrypted-file' | 'memory-only';
        error?: string;
      };
      if (!res.ok || !data.token) {
        setLoginError(data.error || 'Admin authentication failed.');
        return;
      }
      setAuthToken(data.token);
      setAuthState((prev) => ({
        ...prev,
        authenticated: true,
        role: 'admin',
        setupRequired: false,
        expiresAt: data.expiresAt,
        persistenceMode: data.persistenceMode ?? prev.persistenceMode,
        customer: undefined,
      }));
      setAdminPasscode('');
      setAdminConfirmPasscode('');
      await loadAuthenticatedWorkspace(data.token, 'admin');
    } catch {
      setLoginError('Unable to reach server.');
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleLogout() {
    if (authToken) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}` },
        });
      } catch {
        // Ignore
      }
    }
    setAuthToken('');
    setAuthState((prev) => ({
      ...prev,
      authenticated: false,
      role: null,
      expiresAt: undefined,
      customer: undefined,
    }));
    setCustomerRouters([]);
    setAdminRouters([]);
    setCustomers([]);
    setSelectedRouterId('');
    setSnapshot(null);
    setInspectedVoucher(null);
    setQuickFeedback(null);
    setAdminBanner(null);
    setActionLogs([]);
    setAdminSection('quick-reset');
  }

  async function runQuickAction(action: QuickActionType) {
    if (!selectedRouterId) {
      setQuickFeedback({ type: 'error', message: 'Select a router first.' });
      return;
    }
    const cleanCode = voucherInput.trim();
    if (!cleanCode) {
      setQuickFeedback({ type: 'error', message: 'Enter a voucher code.' });
      return;
    }

    setQuickBusy(action);
    setQuickFeedback(null);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 20000);

    try {
      const res = await fetch(
        `/api/routers/${encodeURIComponent(selectedRouterId)}/voucher/${action}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ voucherCode: cleanCode }),
          signal: controller.signal,
        }
      );

      if (res.status === 401) {
        await handleLogout();
        setLoginError('Your session expired. Please sign in again.');
        return;
      }

      const data = (await res.json()) as {
        voucher?: HotspotVoucher;
        result?: VoucherActionResult;
        latencyMs?: number;
        error?: string;
      };

      if (!res.ok || !data.voucher) {
        const msg = data.error || `Could not complete ${action} request.`;
        setQuickFeedback({ type: 'error', message: msg });
        if (action !== 'search') {
          appendLog({
            routerId: selectedRouterId,
            routerName: selectedRouterName || 'Router',
            action:
              action === 'reset'
                ? 'One-Click Reset'
                : action === 'disable'
                  ? 'Disable Voucher'
                  : 'Enable Voucher',
            target: cleanCode,
            details: msg,
            status: 'error',
          });
        }
        return;
      }

      setInspectedVoucher(data.voucher);

      if (action === 'search') {
        const stateText = data.voucher.disabled
          ? 'Disabled'
          : data.voucher.isOnline
            ? `Online (${data.voucher.activeSessions.length} active)`
            : data.voucher.macAddress
              ? `MAC Bound (${data.voucher.macAddress})`
              : 'Ready';
        setQuickFeedback({
          type: 'success',
          message: `Found voucher ${data.voucher.name} · Profile ${data.voucher.profile} · ${stateText}`,
          latencyMs: data.latencyMs,
        });
      } else if (data.result) {
        const summary = data.result.details.join(' · ');
        setQuickFeedback({
          type: 'success',
          message: `${data.result.action} completed for ${data.voucher.name}: ${summary}`,
          latencyMs: data.latencyMs,
        });
        appendLog({
          routerId: selectedRouterId,
          routerName: selectedRouterName || 'Router',
          action: data.result.action,
          target: data.voucher.name,
          details: summary,
          status: 'success',
        });
      }
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === 'AbortError';
      setQuickFeedback({
        type: 'error',
        message: aborted
          ? 'Router request timed out after 20s. Check router IP, port, and firewall access.'
          : 'Network error while communicating with RouterOS backend.',
      });
    } finally {
      window.clearTimeout(timeoutId);
      setQuickBusy(null);
    }
  }

  function handleQuickFormSubmit(e: FormEvent) {
    e.preventDefault();
    void runQuickAction('search');
  }

  async function handleRenewCustomer(customerId: string, preset: '1_month' | '1_year') {
    setAdminBanner(null);
    try {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerId)}/renew`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ preset }),
      });
      const data = (await res.json()) as { customer?: PublicCustomerAccount; error?: string };
      if (!res.ok || !data.customer) {
        setAdminBanner({ type: 'error', message: data.error || 'Failed to renew customer.' });
        return;
      }
      setCustomers((prev) => prev.map((c) => (c.id === data.customer!.id ? data.customer! : c)));
      setAdminBanner({
        type: 'success',
        message: `Extended ${data.customer.displayName} until ${formatDateShort(data.customer.expiresAt)}.`,
      });
    } catch {
      setAdminBanner({ type: 'error', message: 'Network error while renewing customer.' });
    }
  }

  async function runDirectoryVoucherAction(
    voucher: HotspotVoucher,
    action: 'reset' | 'disable' | 'enable'
  ) {
    if (!selectedAdminRouter) return;
    setBusyKey(`${action === 'reset' ? 'reset' : 'toggle'}:${voucher.id}`);
    setDrawerBusyAction(action);
    setAdminBanner(null);

    try {
      const res = await fetch(
        `/api/routers/${encodeURIComponent(selectedAdminRouter.id)}/voucher/${action}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ voucherCode: voucher.name }),
        }
      );
      const data = (await res.json()) as {
        result?: VoucherActionResult;
        latencyMs?: number;
        error?: string;
      };
      if (!res.ok || !data.result) {
        const msg = data.error || `Failed to ${action} voucher.`;
        setAdminBanner({ type: 'error', message: msg });
        appendLog({
          routerId: selectedAdminRouter.id,
          routerName: selectedAdminRouter.name,
          action: action === 'reset' ? 'One-Click Reset' : action === 'disable' ? 'Disable' : 'Enable',
          target: voucher.name,
          details: msg,
          status: 'error',
        });
        return;
      }

      const summary = data.result.details.join(' · ');
      setAdminBanner({
        type: 'success',
        message: `${voucher.name}: ${summary}`,
        latencyMs: data.latencyMs,
      });
      appendLog({
        routerId: selectedAdminRouter.id,
        routerName: selectedAdminRouter.name,
        action: data.result.action,
        target: voucher.name,
        details: summary,
        status: 'success',
      });
      await loadSnapshot(selectedAdminRouter.id);
    } catch {
      setAdminBanner({ type: 'error', message: 'Network error during router command.' });
    } finally {
      setBusyKey(null);
      setDrawerBusyAction(null);
    }
  }

  async function handleRemoveActiveSession(session: ActiveSession) {
    if (!selectedAdminRouter) return;
    setBusyKey(`active:${session.id}`);
    setAdminBanner(null);
    try {
      const res = await fetch(
        `/api/routers/${encodeURIComponent(selectedAdminRouter.id)}/active/${encodeURIComponent(session.id)}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${authToken}` } }
      );
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setAdminBanner({ type: 'error', message: data.error || 'Failed to disconnect session.' });
        return;
      }
      setAdminBanner({
        type: 'success',
        message: `Disconnected active session for ${session.user} (${session.address}).`,
      });
      await loadSnapshot(selectedAdminRouter.id);
    } catch {
      setAdminBanner({ type: 'error', message: 'Network error while disconnecting session.' });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRemoveCookie(cookie: HotspotCookie) {
    if (!selectedAdminRouter) return;
    setBusyKey(`cookie-row:${cookie.id}`);
    setAdminBanner(null);
    try {
      const res = await fetch(
        `/api/routers/${encodeURIComponent(selectedAdminRouter.id)}/cookies/${encodeURIComponent(cookie.id)}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${authToken}` } }
      );
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setAdminBanner({ type: 'error', message: data.error || 'Failed to remove cookie.' });
        return;
      }
      setAdminBanner({
        type: 'success',
        message: `Removed cookie for ${cookie.user} (${cookie.macAddress}).`,
      });
      await loadSnapshot(selectedAdminRouter.id);
    } catch {
      setAdminBanner({ type: 'error', message: 'Network error while removing cookie.' });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRemoveHost(hostId: string, macAddress: string) {
    if (!selectedAdminRouter) return;
    setBusyKey(`host:${hostId}`);
    setDrawerBusyAction('remove-host');
    setAdminBanner(null);
    try {
      const res = await fetch(
        `/api/routers/${encodeURIComponent(selectedAdminRouter.id)}/hosts/${encodeURIComponent(hostId)}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${authToken}` } }
      );
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setAdminBanner({ type: 'error', message: data.error || 'Failed to remove host entry.' });
        return;
      }
      setAdminBanner({ type: 'success', message: `Removed Hotspot host entry ${macAddress}.` });
      await loadSnapshot(selectedAdminRouter.id);
    } catch {
      setAdminBanner({ type: 'error', message: 'Network error while removing host entry.' });
    } finally {
      setBusyKey(null);
      setDrawerBusyAction(null);
    }
  }

  const filteredVouchers = useMemo(() => {
    if (!snapshot) return [];
    const q = searchQuery.trim().toLowerCase();
    return snapshot.vouchers.filter((v) => {
      if (profileFilter !== 'all' && v.profile !== profileFilter) return false;
      if (statusFilter === 'online' && !v.isOnline) return false;
      if (statusFilter === 'bound' && !v.macAddress) return false;
      if (statusFilter === 'disabled' && !v.disabled) return false;
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        v.macAddress.toLowerCase().includes(q) ||
        v.profile.toLowerCase().includes(q) ||
        v.comment.toLowerCase().includes(q) ||
        v.activeSessions.some(
          (s) => s.address.toLowerCase().includes(q) || s.macAddress.toLowerCase().includes(q)
        )
      );
    });
  }, [snapshot, searchQuery, profileFilter, statusFilter]);

  const filteredActive = useMemo(() => {
    if (!snapshot) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return snapshot.activeSessions;
    return snapshot.activeSessions.filter(
      (s) =>
        s.user.toLowerCase().includes(q) ||
        s.address.toLowerCase().includes(q) ||
        s.macAddress.toLowerCase().includes(q)
    );
  }, [snapshot, searchQuery]);

  const filteredCookies = useMemo(() => {
    if (!snapshot) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return snapshot.cookies;
    return snapshot.cookies.filter(
      (c) =>
        c.user.toLowerCase().includes(q) ||
        c.macAddress.toLowerCase().includes(q) ||
        c.domain.toLowerCase().includes(q)
    );
  }, [snapshot, searchQuery]);

  const filteredHosts = useMemo(() => {
    if (!snapshot) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return snapshot.hosts;
    return snapshot.hosts.filter(
      (h) =>
        h.macAddress.toLowerCase().includes(q) ||
        h.address.toLowerCase().includes(q) ||
        h.toAddress.toLowerCase().includes(q)
    );
  }, [snapshot, searchQuery]);

  if (bootLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading console...
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="flex min-h-screen flex-col justify-center bg-slate-50 px-4 py-10 text-slate-900">
        <div className="mx-auto w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-6 text-center">
            <h1 className="text-lg font-bold tracking-tight text-slate-900">
              MikroTik Voucher Console
            </h1>
            <p className="mt-1 text-xs text-slate-500">
              Sign in as a Customer to reset vouchers, or as Admin to manage routers and customers.
            </p>
          </div>

          <div className="mb-5 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setLoginTab('customer');
                setLoginError(null);
              }}
              className={`rounded-md py-2 text-xs font-semibold transition-colors ${
                loginTab === 'customer'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Customer Login
            </button>
            <button
              type="button"
              onClick={() => {
                setLoginTab('admin');
                setLoginError(null);
              }}
              className={`rounded-md py-2 text-xs font-semibold transition-colors ${
                loginTab === 'admin'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {authState.setupRequired ? 'Setup Admin' : 'Admin Login'}
            </button>
          </div>

          <form onSubmit={handleLoginSubmit} className="space-y-4">
            {loginTab === 'customer' ? (
              <>
                <div>
                  <label
                    htmlFor="login-cust-user"
                    className="mb-1.5 block text-xs font-medium text-slate-700"
                  >
                    Customer Username
                  </label>
                  <input
                    id="login-cust-user"
                    type="text"
                    value={customerUsername}
                    onChange={(e) => setCustomerUsername(e.target.value)}
                    placeholder="Enter username"
                    autoFocus
                    autoComplete="username"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="login-cust-pass"
                    className="mb-1.5 block text-xs font-medium text-slate-700"
                  >
                    Passcode
                  </label>
                  <div className="relative">
                    <input
                      id="login-cust-pass"
                      type={showPasscode ? 'text' : 'password'}
                      value={customerPasscode}
                      onChange={(e) => setCustomerPasscode(e.target.value)}
                      placeholder="Enter passcode"
                      autoComplete="current-password"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2.5 pr-10 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasscode((p) => !p)}
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-900"
                      aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                    >
                      {showPasscode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                {authState.setupRequired && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs leading-relaxed text-slate-600">
                    No <span className="font-mono font-medium">ADMIN_PASSCODE</span> secret is set.
                    Create your Admin passcode now to unlock adding routers and customers.
                  </div>
                )}

                <div>
                  <label
                    htmlFor="login-admin-pass"
                    className="mb-1.5 block text-xs font-medium text-slate-700"
                  >
                    {authState.setupRequired ? 'New Admin Passcode (min 6 chars)' : 'Admin Passcode'}
                  </label>
                  <div className="relative">
                    <input
                      id="login-admin-pass"
                      type={showPasscode ? 'text' : 'password'}
                      value={adminPasscode}
                      onChange={(e) => setAdminPasscode(e.target.value)}
                      placeholder="Enter Admin passcode"
                      autoFocus
                      autoComplete={authState.setupRequired ? 'new-password' : 'current-password'}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2.5 pr-10 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasscode((p) => !p)}
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-900"
                      aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                    >
                      {showPasscode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {authState.setupRequired && (
                  <div>
                    <label
                      htmlFor="login-admin-confirm"
                      className="mb-1.5 block text-xs font-medium text-slate-700"
                    >
                      Confirm Admin Passcode
                    </label>
                    <input
                      id="login-admin-confirm"
                      type={showPasscode ? 'text' : 'password'}
                      value={adminConfirmPasscode}
                      onChange={(e) => setAdminConfirmPasscode(e.target.value)}
                      placeholder="Re-enter passcode"
                      autoComplete="new-password"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                )}
              </>
            )}

            {loginError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                {loginError}
              </div>
            )}

            <button
              type="submit"
              disabled={loginBusy}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {loginBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : loginTab === 'admin' && authState.setupRequired ? (
                <ShieldCheck className="h-4 w-4" />
              ) : (
                <KeyRound className="h-4 w-4" />
              )}
              {loginBusy
                ? 'Signing in...'
                : loginTab === 'customer'
                  ? 'Sign In'
                  : authState.setupRequired
                    ? 'Claim Admin Passcode'
                    : 'Admin Sign In'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-6 px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              MikroTik Voucher Console
            </span>
            {!isAdmin && authState.customer && (
              <span className="hidden truncate text-xs text-slate-500 sm:inline">
                {authState.customer.displayName} ·{' '}
                {authState.customer.expiresAt
                  ? `Expires ${formatDateShort(authState.customer.expiresAt)}`
                  : 'No Expiry'}
              </span>
            )}
          </div>

          {isAdmin && (
            <nav className="flex items-center gap-5 overflow-x-auto text-xs font-medium text-slate-600">
              {(
                [
                  { id: 'quick-reset', label: 'Quick Reset' },
                  { id: 'routers', label: `Routers (${adminRouters.length})` },
                  { id: 'customers', label: `Customers (${customers.length})` },
                  { id: 'directory', label: 'Directory' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAdminSection(tab.id)}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                    adminSection === tab.id
                      ? 'border-b-2 border-slate-900 font-semibold text-slate-900'
                      : 'hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
          )}

          <div className="flex items-center gap-2 shrink-0">
            {isAdmin && (
              <button
                type="button"
                onClick={() => setPasswordModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <KeyRound className="h-3.5 w-3.5" />
                Change Password
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {adminBanner && (
          <div
            className={`mb-5 flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-xs font-medium ${
              adminBanner.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            <span>{adminBanner.message}</span>
            <button
              type="button"
              onClick={() => setAdminBanner(null)}
              className="shrink-0 opacity-70 hover:opacity-100"
              aria-label="Dismiss message"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {(!isAdmin || adminSection === 'quick-reset') && (
          <>
            {customerRouters.length === 0 ? (
              <div className="mx-auto max-w-xl rounded-xl border border-slate-200 bg-white p-8 text-center">
                <h2 className="text-base font-semibold text-slate-900">No Routers Available</h2>
                <p className="mt-2 text-xs leading-relaxed text-slate-600">
                  {isAdmin
                    ? 'Add a MikroTik Hotspot router first to start searching and resetting vouchers.'
                    : 'No routers are currently assigned to your account. Contact your administrator.'}
                </p>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingRouter(null);
                      setRouterModalOpen(true);
                    }}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add First Router
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
                <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
                  <div className="mb-5 flex items-center justify-between gap-2">
                    <div>
                      <h1 className="text-base font-semibold text-slate-900">Voucher Reset Tool</h1>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Select router, enter voucher code, and apply action.
                      </p>
                    </div>
                  </div>

                  <form onSubmit={handleQuickFormSubmit} className="space-y-4">
                    <div>
                      <label
                        htmlFor="quick-router-select"
                        className="mb-1.5 block text-xs font-medium text-slate-700"
                      >
                        Router
                      </label>
                      <select
                        id="quick-router-select"
                        value={selectedRouterId}
                        onChange={(e) => setSelectedRouterId(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-sm font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
                      >
                        {customerRouters.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="quick-voucher-code"
                        className="mb-1.5 block text-xs font-medium text-slate-700"
                      >
                        Voucher Code
                      </label>
                      <input
                        id="quick-voucher-code"
                        type="text"
                        value={voucherInput}
                        onChange={(e) => setVoucherInput(e.target.value)}
                        placeholder="Enter voucher code (e.g. dec225449)"
                        autoComplete="off"
                        spellCheck={false}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 font-mono text-base font-medium text-slate-900 placeholder:font-sans placeholder:text-sm placeholder:font-normal placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <button
                        type="submit"
                        disabled={quickBusy !== null}
                        className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                      >
                        {quickBusy === 'search' && <Loader2 className="h-4 w-4 animate-spin" />}
                        Search
                      </button>

                      <button
                        type="button"
                        disabled={quickBusy !== null}
                        onClick={() => void runQuickAction('reset')}
                        className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50 whitespace-nowrap"
                      >
                        {quickBusy === 'reset' && <Loader2 className="h-4 w-4 animate-spin" />}
                        Reset
                      </button>

                      <button
                        type="button"
                        disabled={quickBusy !== null}
                        onClick={() => void runQuickAction('disable')}
                        className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-amber-600 disabled:opacity-50 whitespace-nowrap"
                      >
                        {quickBusy === 'disable' && <Loader2 className="h-4 w-4 animate-spin" />}
                        Disable
                      </button>

                      <button
                        type="button"
                        disabled={quickBusy !== null}
                        onClick={() => void runQuickAction('enable')}
                        className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
                      >
                        {quickBusy === 'enable' && <Loader2 className="h-4 w-4 animate-spin" />}
                        Enable
                      </button>
                    </div>
                  </form>

                  {quickFeedback && (
                    <div
                      className={`mt-4 flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
                        quickFeedback.type === 'success'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'border-rose-200 bg-rose-50 text-rose-700'
                      }`}
                    >
                      {quickFeedback.type === 'success' ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                      ) : (
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="font-medium break-words">{quickFeedback.message}</div>
                        {quickFeedback.latencyMs !== undefined && (
                          <div className="mt-0.5 font-mono text-[11px] tabular-nums opacity-80">
                            Completed in {quickFeedback.latencyMs} ms
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </section>

                <section className="lg:col-span-7">
                  <div className="rounded-xl border border-slate-200 bg-white">
                    <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
                      <h2 className="text-sm font-semibold text-slate-900">Voucher Status</h2>
                      {inspectedVoucher && (
                        <span
                          className={`text-xs font-semibold ${
                            inspectedVoucher.disabled
                              ? 'text-rose-700'
                              : inspectedVoucher.isOnline
                                ? 'text-emerald-700'
                                : inspectedVoucher.macAddress
                                  ? 'text-amber-700'
                                  : 'text-slate-600'
                          }`}
                        >
                          {inspectedVoucher.disabled
                            ? 'Disabled'
                            : inspectedVoucher.isOnline
                              ? `Online (${inspectedVoucher.activeSessions.length})`
                              : inspectedVoucher.macAddress
                                ? 'MAC Bound'
                                : 'Ready'}
                        </span>
                      )}
                    </div>

                    {!inspectedVoucher ? (
                      <div className="px-5 py-10 text-center text-xs text-slate-500">
                        Enter a voucher code and click{' '}
                        <span className="font-semibold text-slate-700">Search</span> or{' '}
                        <span className="font-semibold text-slate-700">Reset</span> to inspect its
                        status on <span className="font-semibold text-slate-700">{selectedRouterName}</span>.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-200">
                        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 px-5 py-4 text-xs sm:grid-cols-3">
                          <div>
                            <dt className="text-slate-500">Voucher Code</dt>
                            <dd className="mt-0.5 font-mono text-sm font-semibold text-slate-900">
                              {inspectedVoucher.name}
                            </dd>
                          </div>

                          <div>
                            <dt className="text-slate-500">Profile</dt>
                            <dd className="mt-0.5 font-medium text-slate-900">
                              {inspectedVoucher.profile}
                            </dd>
                          </div>

                          <div>
                            <dt className="text-slate-500">Bound MAC</dt>
                            <dd className="mt-0.5 font-mono text-slate-900">
                              {inspectedVoucher.macAddress || (
                                <span className="text-slate-400">Unbound</span>
                              )}
                            </dd>
                          </div>

                          <div>
                            <dt className="text-slate-500">Uptime / Limit</dt>
                            <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                              {inspectedVoucher.uptime || '0s'}
                              {inspectedVoucher.limitUptime
                                ? ` / ${inspectedVoucher.limitUptime}`
                                : ''}
                            </dd>
                          </div>

                          <div>
                            <dt className="text-slate-500">Data Used</dt>
                            <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                              {formatBytes(inspectedVoucher.bytesIn + inspectedVoucher.bytesOut)}
                              {inspectedVoucher.limitBytesTotal > 0
                                ? ` / ${formatBytes(inspectedVoucher.limitBytesTotal)}`
                                : ''}
                            </dd>
                          </div>

                          <div>
                            <dt className="text-slate-500">Active / Cookies</dt>
                            <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                              {inspectedVoucher.activeSessions.length} active ·{' '}
                              {inspectedVoucher.cookies.length} cookies
                            </dd>
                          </div>

                          <div className="col-span-2 sm:col-span-3">
                            <dt className="text-slate-500">Comment</dt>
                            <dd className="mt-0.5 break-words text-slate-900">
                              {inspectedVoucher.comment || (
                                <span className="text-slate-400">No comment</span>
                              )}
                            </dd>
                          </div>
                        </dl>

                        {inspectedVoucher.activeSessions.length > 0 && (
                          <div className="px-5 py-3.5">
                            <div className="mb-2 text-xs font-semibold text-slate-700">
                              Active Sessions
                            </div>
                            <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                              {inspectedVoucher.activeSessions.map((s) => (
                                <div
                                  key={s.id}
                                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs font-mono tabular-nums"
                                >
                                  <span className="text-slate-900">
                                    {s.address} · {s.macAddress}
                                  </span>
                                  <span className="text-slate-500">
                                    Up {s.uptime} · {formatBytes(s.bytesOut)} down
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </section>
              </div>
            )}
          </>
        )}

        {isAdmin && adminSection === 'routers' && (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div>
                <h1 className="text-base font-semibold text-slate-900">MikroTik Routers</h1>
                <p className="mt-0.5 text-xs text-slate-500">
                  Customers only see router names; host IPs and credentials remain hidden on the
                  server.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingRouter(null);
                  setRouterModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Router
              </button>
            </div>

            {adminRouters.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-slate-500">
                No routers configured yet. Click &ldquo;Add Router&rdquo; to connect a MikroTik
                Hotspot gateway.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-5 py-2.5 font-semibold">Router Name</th>
                      <th className="px-5 py-2.5 font-semibold">Site</th>
                      <th className="px-5 py-2.5 font-semibold">Host : Port</th>
                      <th className="px-5 py-2.5 font-semibold">Transport</th>
                      <th className="px-5 py-2.5 font-semibold">API User</th>
                      <th className="px-5 py-2.5 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {adminRouters.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="px-5 py-3 font-semibold text-slate-900">{r.name}</td>
                        <td className="px-5 py-3 text-slate-600">{r.siteLabel || '—'}</td>
                        <td className="px-5 py-3 font-mono tabular-nums text-slate-700">
                          {r.host}:{r.port}
                        </td>
                        <td className="px-5 py-3 text-slate-700">
                          {formatProtocolLabel(r.protocol)}
                        </td>
                        <td className="px-5 py-3 font-mono text-slate-700">{r.username}</td>
                        <td className="px-5 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRouter(r);
                              setRouterModalOpen(true);
                            }}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Pencil className="h-3 w-3" />
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {isAdmin && adminSection === 'customers' && (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div>
                <h1 className="text-base font-semibold text-slate-900">Customer Access</h1>
                <p className="mt-0.5 text-xs text-slate-500">
                  Assign specific routers and set 1-month, 1-year, or custom expiry dates for each
                  customer.
                </p>
              </div>
              <button
                type="button"
                disabled={adminRouters.length === 0}
                onClick={() => {
                  setEditingCustomer(null);
                  setCustomerModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Create Customer
              </button>
            </div>

            {customers.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-slate-500">
                {adminRouters.length === 0
                  ? 'Add a router first, then create customer accounts with assigned router access.'
                  : 'No customers created yet. Click "Create Customer" to grant scoped voucher-reset access.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-5 py-2.5 font-semibold">Customer</th>
                      <th className="px-5 py-2.5 font-semibold">Username</th>
                      <th className="px-5 py-2.5 font-semibold">Allowed Routers</th>
                      <th className="px-5 py-2.5 font-semibold">Plan / Expiry</th>
                      <th className="px-5 py-2.5 font-semibold">Status</th>
                      <th className="px-5 py-2.5 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {customers.map((c) => {
                      const expired = Boolean(
                        c.expiresAt && new Date(c.expiresAt).getTime() <= Date.now()
                      );
                      const statusLabel = c.disabled
                        ? 'Suspended'
                        : expired
                          ? 'Expired'
                          : 'Active';
                      const statusColor = c.disabled
                        ? 'text-amber-700'
                        : expired
                          ? 'text-rose-700'
                          : 'text-emerald-700';

                      const routerNames = c.allowedRouterIds
                        .map((id) => routerNameMap.get(id) || 'Unknown')
                        .join(', ');

                      return (
                        <tr key={c.id} className="hover:bg-slate-50">
                          <td className="px-5 py-3">
                            <div className="font-semibold text-slate-900">{c.displayName}</div>
                            {c.notes && <div className="text-[11px] text-slate-500">{c.notes}</div>}
                          </td>
                          <td className="px-5 py-3 font-mono text-slate-800">{c.username}</td>
                          <td className="px-5 py-3 text-slate-700">
                            {routerNames || <span className="text-rose-700">None assigned</span>}
                          </td>
                          <td className="px-5 py-3 font-mono tabular-nums text-slate-700">
                            <div>{formatDateShort(c.expiresAt)}</div>
                            <div className="font-sans text-[11px] text-slate-500">
                              {formatExpiryPresetLabel(c.expiryPreset)}
                            </div>
                          </td>
                          <td className={`px-5 py-3 font-semibold ${statusColor}`}>
                            {statusLabel}
                          </td>
                          <td className="px-5 py-3 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleRenewCustomer(c.id, '1_month')}
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                              >
                                +1 Month
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRenewCustomer(c.id, '1_year')}
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                              >
                                +1 Year
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCustomer(c);
                                  setCustomerModalOpen(true);
                                }}
                                className="inline-flex items-center gap-1 rounded border border-slate-900 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                              >
                                <Pencil className="h-3 w-3" />
                                Edit
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {isAdmin && adminSection === 'directory' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <select
                  aria-label="Select router"
                  value={selectedRouterId}
                  onChange={(e) => setSelectedRouterId(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
                >
                  {adminRouters.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>

              {selectedAdminRouter && (
                <button
                  type="button"
                  disabled={loadingSnapshot}
                  onClick={() => void loadSnapshot(selectedAdminRouter.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingSnapshot ? 'animate-spin' : ''}`} />
                  {loadingSnapshot ? 'Syncing...' : 'Refresh'}
                </button>
              )}
            </div>

            {snapshotError && selectedAdminRouter && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-5 py-4">
                <div className="flex items-start gap-2.5 text-xs text-rose-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <div className="font-semibold">Unable to reach {selectedAdminRouter.name}</div>
                    <div className="mt-0.5 font-mono text-rose-700">{snapshotError}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void loadSnapshot(selectedAdminRouter.id)}
                  className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-800"
                >
                  Retry
                </button>
              </div>
            )}

            <div className="flex overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="min-w-0 flex-1">
                <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1">
                    {(
                      [
                        { id: 'vouchers', label: `Vouchers (${snapshot?.vouchers.length ?? 0})` },
                        { id: 'active', label: `Active (${snapshot?.activeSessions.length ?? 0})` },
                        { id: 'cookies', label: `Cookies (${snapshot?.cookies.length ?? 0})` },
                        { id: 'hosts', label: `Hosts (${snapshot?.hosts.length ?? 0})` },
                        { id: 'logs', label: `Action Log (${actionLogs.length})` },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setDirectoryTab(tab.id)}
                        className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          directoryTab === tab.id
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  {directoryTab !== 'logs' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative min-w-[200px] flex-1 sm:flex-initial">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <input
                          type="search"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search voucher, MAC, IP..."
                          className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                        />
                      </div>

                      {directoryTab === 'vouchers' && (
                        <>
                          <select
                            aria-label="Filter by profile"
                            value={profileFilter}
                            onChange={(e) => setProfileFilter(e.target.value)}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-slate-900 focus:outline-none"
                          >
                            <option value="all">All Profiles</option>
                            {snapshot?.profiles.map((p) => (
                              <option key={p.id || p.name} value={p.name}>
                                {p.name}
                              </option>
                            ))}
                          </select>

                          <select
                            aria-label="Filter by status"
                            value={statusFilter}
                            onChange={(e) => setStatusFilter(e.target.value as VoucherFilter)}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-slate-900 focus:outline-none"
                          >
                            <option value="all">All States</option>
                            <option value="online">Online Now</option>
                            <option value="bound">MAC Bound</option>
                            <option value="disabled">Disabled</option>
                          </select>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {loadingSnapshot && !snapshot ? (
                  <div className="divide-y divide-slate-200 p-4">
                    {Array.from({ length: 6 }).map((_, idx) => (
                      <div key={idx} className="flex items-center justify-between py-3">
                        <div className="h-4 w-36 animate-pulse rounded bg-slate-200" />
                        <div className="h-4 w-24 animate-pulse rounded bg-slate-100" />
                        <div className="h-4 w-32 animate-pulse rounded bg-slate-100" />
                        <div className="h-4 w-20 animate-pulse rounded bg-slate-200" />
                      </div>
                    ))}
                  </div>
                ) : directoryTab === 'vouchers' ? (
                  <VouchersTable
                    vouchers={filteredVouchers}
                    selectedVoucherId={selectedVoucherId}
                    busyKey={busyKey}
                    onSelectVoucher={(v) => setSelectedVoucherId(v.id)}
                    onOneClickReset={(v) => void runDirectoryVoucherAction(v, 'reset')}
                    onToggleDisabled={(v) =>
                      void runDirectoryVoucherAction(v, v.disabled ? 'enable' : 'disable')
                    }
                  />
                ) : directoryTab === 'active' ? (
                  <ActiveSessionsTable
                    sessions={filteredActive}
                    busyKey={busyKey}
                    onDisconnectSession={(s) => void handleRemoveActiveSession(s)}
                  />
                ) : directoryTab === 'cookies' ? (
                  <CookiesTable
                    cookies={filteredCookies}
                    busyKey={busyKey}
                    onRemoveCookie={(c) => void handleRemoveCookie(c)}
                  />
                ) : directoryTab === 'hosts' ? (
                  <HostsTable
                    hosts={filteredHosts}
                    busyKey={busyKey}
                    onRemoveHost={(h) => void handleRemoveHost(h.id, h.macAddress)}
                  />
                ) : (
                  <ActionLogTable logs={actionLogs} onClearLogs={() => setActionLogs([])} />
                )}
              </div>

              {selectedDirectoryVoucher && (
                <VoucherInspectorDrawer
                  voucher={selectedDirectoryVoucher}
                  busyAction={drawerBusyAction}
                  onClose={() => setSelectedVoucherId(null)}
                  onOneClickReset={(v) => void runDirectoryVoucherAction(v, 'reset')}
                  onDisable={(v) => void runDirectoryVoucherAction(v, 'disable')}
                  onEnable={(v) => void runDirectoryVoucherAction(v, 'enable')}
                  onRemoveHost={(hostId, macAddress) => void handleRemoveHost(hostId, macAddress)}
                />
              )}
            </div>
          </div>
        )}
      </main>

      {isAdmin && (
        <>
          <RouterFormModal
            open={routerModalOpen}
            router={editingRouter}
            adminToken={authToken}
            onClose={() => setRouterModalOpen(false)}
            onAuthExpired={() => {
              setRouterModalOpen(false);
              void handleLogout();
            }}
            onSaved={(saved, isNew) => {
              setAdminRouters((prev) =>
                isNew ? [...prev, saved] : prev.map((r) => (r.id === saved.id ? saved : r))
              );
              setCustomerRouters((prev) =>
                isNew
                  ? [...prev, { id: saved.id, name: saved.name, siteLabel: saved.siteLabel }]
                  : prev.map((r) =>
                      r.id === saved.id
                        ? { id: saved.id, name: saved.name, siteLabel: saved.siteLabel }
                        : r
                    )
              );
              setSelectedRouterId(saved.id);
              setAdminBanner({
                type: 'success',
                message: isNew
                  ? `Added router "${saved.name}".`
                  : `Updated router "${saved.name}".`,
              });
            }}
            onDeleted={(deletedId) => {
              setAdminRouters((prev) => prev.filter((r) => r.id !== deletedId));
              setCustomerRouters((prev) => {
                const next = prev.filter((r) => r.id !== deletedId);
                if (selectedRouterId === deletedId) {
                  setSelectedRouterId(next[0]?.id ?? '');
                }
                return next;
              });
              setCustomers((prev) =>
                prev.map((c) => ({
                  ...c,
                  allowedRouterIds: c.allowedRouterIds.filter((id) => id !== deletedId),
                }))
              );
              setAdminBanner({ type: 'success', message: 'Router removed from inventory.' });
            }}
          />

          <CustomerFormModal
            open={customerModalOpen}
            customer={editingCustomer}
            routers={adminRouters}
            adminToken={authToken}
            onClose={() => setCustomerModalOpen(false)}
            onAuthExpired={() => {
              setCustomerModalOpen(false);
              void handleLogout();
            }}
            onSaved={(saved, isNew) => {
              setCustomers((prev) =>
                isNew ? [...prev, saved] : prev.map((c) => (c.id === saved.id ? saved : c))
              );
              setAdminBanner({
                type: 'success',
                message: isNew
                  ? `Created customer "${saved.displayName}" (${formatDateShort(saved.expiresAt)}).`
                  : `Updated customer "${saved.displayName}".`,
              });
            }}
            onDeleted={(deletedId) => {
              setCustomers((prev) => prev.filter((c) => c.id !== deletedId));
              setAdminBanner({ type: 'success', message: 'Customer deleted.' });
            }}
          />

          <AdminPasswordModal
            open={passwordModalOpen}
            adminToken={authToken}
            envPasscodeActive={authState.envPasscodeActive}
            onClose={() => setPasswordModalOpen(false)}
            onAuthExpired={() => {
              setPasswordModalOpen(false);
              void handleLogout();
            }}
            onChanged={(nextToken, expiresAt) => {
              setAuthToken(nextToken);
              setAuthState((prev) => ({
                ...prev,
                ...(expiresAt ? { expiresAt } : {}),
              }));
              setAdminBanner({
                type: 'success',
                message: 'Admin password updated. Previous admin sessions have been signed out.',
              });
            }}
          />
        </>
      )}
    </div>
  );
}
