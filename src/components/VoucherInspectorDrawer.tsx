import { useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Eye,
  EyeOff,
  Laptop,
  Loader2,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { HotspotVoucher } from '../types/console.ts';
import { formatBytes } from '../utils/format.ts';

interface VoucherInspectorDrawerProps {
  voucher: HotspotVoucher | null;
  busyAction: string | null;
  onClose: () => void;
  onOneClickReset: (voucher: HotspotVoucher) => void;
  onDisable: (voucher: HotspotVoucher) => void;
  onEnable: (voucher: HotspotVoucher) => void;
  onRemoveHost: (hostId: string, macAddress: string) => void;
}

export function VoucherInspectorDrawer({
  voucher,
  busyAction,
  onClose,
  onOneClickReset,
  onDisable,
  onEnable,
  onRemoveHost,
}: VoucherInspectorDrawerProps) {
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    setShowPassword(false);
  }, [voucher?.id]);

  if (!voucher) {
    return null;
  }

  const totalBytes = voucher.bytesIn + voucher.bytesOut;
  const isBusy = busyAction !== null;

  return (
    <aside
      className="flex h-full w-full flex-col border-l border-slate-200 bg-white lg:w-[400px] lg:shrink-0"
      aria-label="Voucher Inspector"
    >
      <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>Profile {voucher.profile}</span>
            <span aria-hidden="true">·</span>
            <span>Server {voucher.server || 'all'}</span>
          </div>
          <h3 className="mt-1 truncate font-mono text-lg font-semibold text-slate-900">
            {voucher.name}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          aria-label="Close voucher inspector"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 divide-y divide-slate-200 overflow-y-auto">
        <section className="space-y-3 px-5 py-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">Voucher Details</span>
            <span
              className={`text-xs font-semibold ${
                voucher.disabled
                  ? 'text-rose-700'
                  : voucher.isOnline
                    ? 'text-emerald-700'
                    : voucher.macAddress
                      ? 'text-amber-700'
                      : 'text-slate-600'
              }`}
            >
              {voucher.disabled
                ? 'Disabled'
                : voucher.isOnline
                  ? 'Online Session'
                  : voucher.macAddress
                    ? 'MAC Bound'
                    : 'Ready'}
            </span>
          </div>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
            <div>
              <dt className="text-slate-500">Password</dt>
              <dd className="mt-0.5 flex items-center gap-1.5 font-mono text-slate-900">
                <span>{showPassword ? voucher.password || '(none)' : '••••••••'}</span>
                {voucher.password && (
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="text-slate-500 hover:text-slate-900"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                )}
              </dd>
            </div>

            <div>
              <dt className="text-slate-500">Bound MAC</dt>
              <dd className="mt-0.5 font-mono text-slate-900">
                {voucher.macAddress || <span className="text-slate-400">Unbound</span>}
              </dd>
            </div>

            <div>
              <dt className="text-slate-500">Uptime / Limit</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                {voucher.uptime || '0s'}
                {voucher.limitUptime ? ` / ${voucher.limitUptime}` : ''}
              </dd>
            </div>

            <div>
              <dt className="text-slate-500">Total Data / Limit</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                {formatBytes(totalBytes)}
                {voucher.limitBytesTotal > 0 ? ` / ${formatBytes(voucher.limitBytesTotal)}` : ''}
              </dd>
            </div>
          </dl>

          {voucher.comment && (
            <div className="pt-1 text-xs text-slate-600">
              <span className="font-medium text-slate-700">Comment:</span> {voucher.comment}
            </div>
          )}
        </section>

        <section className="space-y-2.5 px-5 py-4">
          <div className="text-xs font-semibold text-slate-700">One-Click Actions</div>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onOneClickReset(voucher)}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap"
          >
            {busyAction === 'reset' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RotateCcw className="h-3.5 w-3.5" />
            )}
            {busyAction === 'reset' ? 'Resetting...' : 'Reset (Session + Cookies + MAC + Counters)'}
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isBusy || voucher.disabled}
              onClick={() => onDisable(voucher)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
            >
              <Ban className="h-3.5 w-3.5" />
              Disable
            </button>

            <button
              type="button"
              disabled={isBusy || !voucher.disabled}
              onClick={() => onEnable(voucher)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Enable
            </button>
          </div>
        </section>

        <section className="space-y-2.5 px-5 py-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">Active Sessions</span>
            <span className="font-mono tabular-nums text-slate-500">
              {voucher.activeSessions.length}
            </span>
          </div>
          {voucher.activeSessions.length === 0 ? (
            <p className="text-xs text-slate-500">No active Hotspot sessions for this voucher.</p>
          ) : (
            <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
              {voucher.activeSessions.map((s) => (
                <div key={s.id} className="space-y-1 p-3 text-xs">
                  <div className="flex items-center justify-between font-mono text-slate-900">
                    <span>{s.address}</span>
                    <span>{s.macAddress}</span>
                  </div>
                  <div className="flex items-center justify-between text-slate-500 font-mono tabular-nums">
                    <span>Uptime {s.uptime}</span>
                    <span>Left {s.sessionTimeLeft || 'unlimited'}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-2.5 px-5 py-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">Saved MAC Cookies</span>
            <span className="font-mono tabular-nums text-slate-500">{voucher.cookies.length}</span>
          </div>
          {voucher.cookies.length === 0 ? (
            <p className="text-xs text-slate-500">No MAC-cookie tokens cached on the router.</p>
          ) : (
            <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
              {voucher.cookies.map((c) => (
                <div key={c.id} className="flex items-center justify-between p-3 text-xs">
                  <div>
                    <div className="font-mono text-slate-900">{c.macAddress}</div>
                    <div className="text-slate-500">
                      {c.domain || 'default'} · Expires in {c.expiresIn || 'n/a'}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-2.5 px-5 py-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">Hotspot Host Table</span>
            <span className="font-mono tabular-nums text-slate-500">{voucher.hosts.length}</span>
          </div>
          {voucher.hosts.length === 0 ? (
            <p className="text-xs text-slate-500">No matching host entries.</p>
          ) : (
            <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
              {voucher.hosts.map((h) => (
                <div key={h.id} className="flex items-center justify-between gap-2 p-3 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-mono text-slate-900">
                      <Laptop className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                      <span>{h.macAddress}</span>
                    </div>
                    <div className="mt-0.5 font-mono text-slate-500">
                      {h.address} → {h.toAddress}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onRemoveHost(h.id, h.macAddress)}
                    className="rounded-md border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-50 hover:text-rose-700"
                    title="Remove host entry"
                    aria-label={`Remove host ${h.macAddress}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
