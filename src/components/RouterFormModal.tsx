import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, Server, Trash2, X } from 'lucide-react';
import type { PublicRouterConfig, RouterProtocol, RouterTestResult } from '../types/console.ts';

interface RouterFormModalProps {
  open: boolean;
  router: PublicRouterConfig | null;
  adminToken: string;
  onClose: () => void;
  onSaved: (router: PublicRouterConfig, isNew: boolean) => void;
  onDeleted: (routerId: string) => void;
  onAuthExpired: () => void;
}

const DEFAULT_PORTS: Record<RouterProtocol, number> = {
  api: 8728,
  'api-ssl': 8729,
  'rest-https': 443,
  'rest-http': 80,
};

export function RouterFormModal({
  open,
  router,
  adminToken,
  onClose,
  onSaved,
  onDeleted,
  onAuthExpired,
}: RouterFormModalProps) {
  const isEditing = Boolean(router);
  const [name, setName] = useState('');
  const [siteLabel, setSiteLabel] = useState('');
  const [host, setHost] = useState('');
  const [protocol, setProtocol] = useState<RouterProtocol>('api');
  const [port, setPort] = useState('8728');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [tlsInsecure, setTlsInsecure] = useState(true);
  const [hotspotServer, setHotspotServer] = useState('');

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<RouterTestResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setTestResult(null);
    setConfirmDelete(false);
    if (router) {
      setName(router.name);
      setSiteLabel(router.siteLabel);
      setHost(router.host);
      setProtocol(router.protocol);
      setPort(String(router.port));
      setUsername(router.username);
      setPassword('');
      setTlsInsecure(router.tlsInsecure);
      setHotspotServer(router.hotspotServer);
    } else {
      setName('');
      setSiteLabel('');
      setHost('');
      setProtocol('api');
      setPort('8728');
      setUsername('admin');
      setPassword('');
      setTlsInsecure(true);
      setHotspotServer('');
    }
  }, [open, router]);

  if (!open) {
    return null;
  }

  function handleProtocolChange(nextProtocol: RouterProtocol) {
    const prevDefault = DEFAULT_PORTS[protocol];
    setProtocol(nextProtocol);
    if (Number(port) === prevDefault || !port.trim()) {
      setPort(String(DEFAULT_PORTS[nextProtocol]));
    }
  }

  function buildPayload() {
    return {
      ...(router ? { routerId: router.id } : {}),
      name: name.trim(),
      siteLabel: siteLabel.trim(),
      host: host.trim(),
      protocol,
      port: Number(port) || DEFAULT_PORTS[protocol],
      username: username.trim(),
      password,
      tlsInsecure,
      hotspotServer: hotspotServer.trim(),
    };
  }

  async function handleTestConnection() {
    setError(null);
    setTestResult(null);
    setTesting(true);
    try {
      const response = await fetch('/api/routers/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(buildPayload()),
      });
      if (response.status === 401) {
        onAuthExpired();
        return;
      }
      const data = (await response.json()) as RouterTestResult & { error?: string };
      if (!response.ok || !data.ok) {
        setError(data.error || 'Connection test failed.');
        return;
      }
      setTestResult(data);
    } catch {
      setError('Network error while testing router connection.');
    } finally {
      setTesting(false);
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const url = router ? `/api/routers/${encodeURIComponent(router.id)}` : '/api/routers';
      const method = router ? 'PUT' : 'POST';
      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(buildPayload()),
      });
      if (response.status === 401) {
        onAuthExpired();
        return;
      }
      const data = (await response.json()) as { router?: PublicRouterConfig; error?: string };
      if (!response.ok || !data.router) {
        setError(data.error || 'Unable to save router.');
        return;
      }
      onSaved(data.router, !router);
      onClose();
    } catch {
      setError('Network error while saving router configuration.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!router) return;
    setError(null);
    setDeleting(true);
    try {
      const response = await fetch(`/api/routers/${encodeURIComponent(router.id)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${adminToken}`,
        },
      });
      if (response.status === 401) {
        onAuthExpired();
        return;
      }
      if (!response.ok) {
        const data = (await response.json()) as { error?: string };
        setError(data.error || 'Failed to delete router.');
        return;
      }
      onDeleted(router.id);
      onClose();
    } catch {
      setError('Network error while deleting router.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="router-modal-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Server className="h-5 w-5 text-slate-900" aria-hidden="true" />
            <h2 id="router-modal-title" className="text-base font-semibold text-slate-900">
              {isEditing ? 'Edit MikroTik Router' : 'Add MikroTik Router'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4 p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="router-name" className="mb-1.5 block text-xs font-medium text-slate-700">
                Router Name
              </label>
              <input
                id="router-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="39"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="router-site" className="mb-1.5 block text-xs font-medium text-slate-700">
                Site / Location (optional)
              </label>
              <input
                id="router-site"
                type="text"
                value={siteLabel}
                onChange={(e) => setSiteLabel(e.target.value)}
                placeholder="Building A"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label htmlFor="router-host" className="mb-1.5 block text-xs font-medium text-slate-700">
                Host / IP Address
              </label>
              <input
                id="router-host"
                type="text"
                required
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="192.168.88.1"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="router-port" className="mb-1.5 block text-xs font-medium text-slate-700">
                Port
              </label>
              <input
                id="router-port"
                type="number"
                min={1}
                max={65535}
                required
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="router-protocol" className="mb-1.5 block text-xs font-medium text-slate-700">
                RouterOS Transport
              </label>
              <select
                id="router-protocol"
                value={protocol}
                onChange={(e) => handleProtocolChange(e.target.value as RouterProtocol)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                <option value="api">RouterOS API (8728)</option>
                <option value="api-ssl">RouterOS API-SSL (8729)</option>
                <option value="rest-https">RouterOS v7 REST HTTPS (443)</option>
                <option value="rest-http">RouterOS v7 REST HTTP (80)</option>
              </select>
            </div>

            <div>
              <label htmlFor="router-server" className="mb-1.5 block text-xs font-medium text-slate-700">
                Default Hotspot Server (optional)
              </label>
              <input
                id="router-server"
                type="text"
                value={hotspotServer}
                onChange={(e) => setHotspotServer(e.target.value)}
                placeholder="hotspot1"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="router-username" className="mb-1.5 block text-xs font-medium text-slate-700">
                API Username
              </label>
              <input
                id="router-username"
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="voucher-api"
                autoComplete="off"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="router-password" className="mb-1.5 block text-xs font-medium text-slate-700">
                {isEditing ? 'API Password (blank keeps current)' : 'API Password'}
              </label>
              <input
                id="router-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isEditing ? 'Unchanged' : 'Enter password'}
                autoComplete="new-password"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          {(protocol === 'api-ssl' || protocol === 'rest-https') && (
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={tlsInsecure}
                onChange={(e) => setTlsInsecure(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
              />
              Allow self-signed RouterOS TLS certificate
            </label>
          )}

          {testResult && (
            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
              <div className="space-y-0.5">
                <div className="font-semibold">
                  Connected to {testResult.identity} ({testResult.boardName})
                </div>
                <div className="font-mono tabular-nums text-emerald-700">
                  RouterOS {testResult.version} · Uptime {testResult.uptime} · {testResult.hotspotCount} hotspot server(s) · {testResult.latencyMs} ms
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={testing || saving || deleting}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {testing ? 'Testing...' : 'Test Connection'}
              </button>

              {isEditing && !confirmDelete && (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove
                </button>
              )}

              {isEditing && confirmDelete && (
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deleting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {deleting ? 'Removing...' : 'Confirm Remove'}
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || testing || deleting}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {saving ? 'Saving...' : isEditing ? 'Save Changes' : 'Add Router'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
