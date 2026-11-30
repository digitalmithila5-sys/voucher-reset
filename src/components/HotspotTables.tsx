import type {
  ActionLogEntry,
  ActiveSession,
  HotspotCookie,
  HotspotHost,
  HotspotVoucher,
} from '../types/console.ts';
import { formatBytes, formatTimestamp } from '../utils/format.ts';

interface VouchersTableProps {
  vouchers: HotspotVoucher[];
  selectedVoucherId: string | null;
  busyKey: string | null;
  onSelectVoucher: (voucher: HotspotVoucher) => void;
  onOneClickReset: (voucher: HotspotVoucher) => void;
  onToggleDisabled: (voucher: HotspotVoucher) => void;
}

export function VouchersTable({
  vouchers,
  selectedVoucherId,
  busyKey,
  onSelectVoucher,
  onOneClickReset,
  onToggleDisabled,
}: VouchersTableProps) {
  if (vouchers.length === 0) {
    return (
      <div className="px-6 py-12 text-center text-sm text-slate-500">
        No Hotspot vouchers match the current search or filter criteria.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
            <th className="px-4 py-2.5 font-semibold">Voucher Code</th>
            <th className="px-4 py-2.5 font-semibold">Profile</th>
            <th className="px-4 py-2.5 font-semibold">Bound MAC</th>
            <th className="px-4 py-2.5 font-semibold text-right">Uptime</th>
            <th className="px-4 py-2.5 font-semibold text-right">Data Used</th>
            <th className="px-4 py-2.5 font-semibold">State</th>
            <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 bg-white">
          {vouchers.map((v) => {
            const isSelected = selectedVoucherId === v.id;
            const totalBytes = v.bytesIn + v.bytesOut;
            const stateLabel = v.disabled
              ? 'Disabled'
              : v.isOnline
                ? `Online (${v.activeSessions.length})`
                : v.cookies.length > 0
                  ? 'Cookie Cached'
                  : v.macAddress
                    ? 'MAC Bound'
                    : 'Ready';
            const stateColor = v.disabled
              ? 'text-rose-700'
              : v.isOnline
                ? 'text-emerald-700'
                : v.macAddress || v.cookies.length > 0
                  ? 'text-amber-700'
                  : 'text-slate-600';

            return (
              <tr
                key={v.id}
                onClick={() => onSelectVoucher(v)}
                className={`cursor-pointer transition-colors ${
                  isSelected ? 'bg-slate-100' : 'hover:bg-slate-50'
                }`}
              >
                <td className="px-4 py-2.5">
                  <div className="font-mono font-semibold text-slate-900">{v.name}</div>
                  {v.comment && (
                    <div className="max-w-[220px] truncate text-[11px] text-slate-500">
                      {v.comment}
                    </div>
                  )}
                </td>
                <td className="px-4 py-2.5 text-slate-700">{v.profile}</td>
                <td className="px-4 py-2.5 font-mono text-slate-700">
                  {v.macAddress || <span className="text-slate-400">—</span>}
                </td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                  {v.uptime || '0s'}
                  {v.limitUptime ? ` / ${v.limitUptime}` : ''}
                </td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                  {formatBytes(totalBytes)}
                  {v.limitBytesTotal > 0 ? ` / ${formatBytes(v.limitBytesTotal)}` : ''}
                </td>
                <td className={`px-4 py-2.5 font-medium whitespace-nowrap ${stateColor}`}>
                  {stateLabel}
                </td>
                <td
                  className="px-4 py-2.5 text-right"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="inline-flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      disabled={busyKey === `reset:${v.id}`}
                      onClick={() => onOneClickReset(v)}
                      className="rounded bg-red-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {busyKey === `reset:${v.id}` ? 'Resetting...' : 'Reset'}
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === `toggle:${v.id}`}
                      onClick={() => onToggleDisabled(v)}
                      className={`rounded px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-50 whitespace-nowrap shrink-0 ${
                        v.disabled
                          ? 'bg-emerald-600 hover:bg-emerald-700'
                          : 'bg-amber-500 hover:bg-amber-600'
                      }`}
                    >
                      {v.disabled ? 'Enable' : 'Disable'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectVoucher(v)}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      Inspect
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface ActiveSessionsTableProps {
  sessions: ActiveSession[];
  busyKey: string | null;
  onDisconnectSession: (session: ActiveSession) => void;
}

export function ActiveSessionsTable({
  sessions,
  busyKey,
  onDisconnectSession,
}: ActiveSessionsTableProps) {
  if (sessions.length === 0) {
    return (
      <div className="px-6 py-12 text-center text-sm text-slate-500">
        No active Hotspot sessions are currently connected on this router.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
            <th className="px-4 py-2.5 font-semibold">Voucher / User</th>
            <th className="px-4 py-2.5 font-semibold">IP Address</th>
            <th className="px-4 py-2.5 font-semibold">MAC Address</th>
            <th className="px-4 py-2.5 font-semibold">Login Method</th>
            <th className="px-4 py-2.5 font-semibold text-right">Uptime</th>
            <th className="px-4 py-2.5 font-semibold text-right">Time Left</th>
            <th className="px-4 py-2.5 font-semibold text-right">Traffic (RX / TX)</th>
            <th className="px-4 py-2.5 font-semibold text-right">Action</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 bg-white">
          {sessions.map((s) => (
            <tr key={s.id} className="hover:bg-slate-50">
              <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{s.user}</td>
              <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">{s.address}</td>
              <td className="px-4 py-2.5 font-mono text-slate-700">{s.macAddress}</td>
              <td className="px-4 py-2.5 text-slate-600">{s.loginBy || '—'}</td>
              <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                {s.uptime}
              </td>
              <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                {s.sessionTimeLeft || '—'}
              </td>
              <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                {formatBytes(s.bytesOut)} / {formatBytes(s.bytesIn)}
              </td>
              <td className="px-4 py-2.5 text-right">
                <button
                  type="button"
                  disabled={busyKey === `active:${s.id}`}
                  onClick={() => onDisconnectSession(s)}
                  className="rounded border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {busyKey === `active:${s.id}` ? 'Disconnecting...' : 'Disconnect'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface CookiesTableProps {
  cookies: HotspotCookie[];
  busyKey: string | null;
  onRemoveCookie: (cookie: HotspotCookie) => void;
}

export function CookiesTable({ cookies, busyKey, onRemoveCookie }: CookiesTableProps) {
  if (cookies.length === 0) {
    return (
      <div className="px-6 py-12 text-center text-sm text-slate-500">
        No Hotspot MAC cookies are stored on this router.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
            <th className="px-4 py-2.5 font-semibold">Voucher / User</th>
            <th className="px-4 py-2.5 font-semibold">MAC Address</th>
            <th className="px-4 py-2.5 font-semibold">Domain</th>
            <th className="px-4 py-2.5 font-semibold text-right">Expires In</th>
            <th className="px-4 py-2.5 font-semibold text-right">Action</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 bg-white">
          {cookies.map((c) => (
            <tr key={c.id} className="hover:bg-slate-50">
              <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{c.user}</td>
              <td className="px-4 py-2.5 font-mono text-slate-700">{c.macAddress}</td>
              <td className="px-4 py-2.5 text-slate-600">{c.domain || 'default'}</td>
              <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                {c.expiresIn || '—'}
              </td>
              <td className="px-4 py-2.5 text-right">
                <button
                  type="button"
                  disabled={busyKey === `cookie-row:${c.id}`}
                  onClick={() => onRemoveCookie(c)}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {busyKey === `cookie-row:${c.id}` ? 'Removing...' : 'Remove Cookie'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface HostsTableProps {
  hosts: HotspotHost[];
  busyKey: string | null;
  onRemoveHost: (host: HotspotHost) => void;
}

export function HostsTable({ hosts, busyKey, onRemoveHost }: HostsTableProps) {
  if (hosts.length === 0) {
    return (
      <div className="px-6 py-12 text-center text-sm text-slate-500">
        No Hotspot host table entries found on this router.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
            <th className="px-4 py-2.5 font-semibold">MAC Address</th>
            <th className="px-4 py-2.5 font-semibold">Client IP</th>
            <th className="px-4 py-2.5 font-semibold">Translated IP</th>
            <th className="px-4 py-2.5 font-semibold">Server</th>
            <th className="px-4 py-2.5 font-semibold">Status</th>
            <th className="px-4 py-2.5 font-semibold text-right">Idle Time</th>
            <th className="px-4 py-2.5 font-semibold text-right">Action</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 bg-white">
          {hosts.map((h) => {
            const statusText = h.bypassed
              ? 'Bypassed'
              : h.authorized
                ? 'Authorized'
                : 'Unauthenticated';
            const statusColor = h.authorized
              ? 'text-emerald-700'
              : h.bypassed
                ? 'text-amber-700'
                : 'text-slate-600';
            return (
              <tr key={h.id} className="hover:bg-slate-50">
                <td className="px-4 py-2.5 font-mono font-medium text-slate-900">
                  {h.macAddress}
                </td>
                <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">{h.address}</td>
                <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">
                  {h.toAddress}
                </td>
                <td className="px-4 py-2.5 text-slate-600">{h.server || '—'}</td>
                <td className={`px-4 py-2.5 font-medium ${statusColor}`}>{statusText}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                  {h.idleTime || '0s'}
                </td>
                <td className="px-4 py-2.5 text-right">
                  <button
                    type="button"
                    disabled={busyKey === `host:${h.id}`}
                    onClick={() => onRemoveHost(h)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {busyKey === `host:${h.id}` ? 'Removing...' : 'Remove Host'}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface ActionLogTableProps {
  logs: ActionLogEntry[];
  onClearLogs: () => void;
}

export function ActionLogTable({ logs, onClearLogs }: ActionLogTableProps) {
  if (logs.length === 0) {
    return (
      <div className="px-6 py-12 text-center text-sm text-slate-500">
        No voucher reset or session commands have been executed during this session yet.
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2">
        <span className="text-xs font-medium text-slate-600">
          Session command log ({logs.length})
        </span>
        <button
          type="button"
          onClick={onClearLogs}
          className="text-xs font-medium text-slate-600 hover:text-slate-900"
        >
          Clear Log
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <th className="px-4 py-2.5 font-semibold">Time</th>
              <th className="px-4 py-2.5 font-semibold">Router</th>
              <th className="px-4 py-2.5 font-semibold">Action</th>
              <th className="px-4 py-2.5 font-semibold">Target</th>
              <th className="px-4 py-2.5 font-semibold">Outcome</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 bg-white">
            {logs.map((entry) => (
              <tr key={entry.id} className="hover:bg-slate-50">
                <td className="px-4 py-2.5 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                  {formatTimestamp(entry.timestamp)}
                </td>
                <td className="px-4 py-2.5 font-medium text-slate-800 whitespace-nowrap">
                  {entry.routerName}
                </td>
                <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">{entry.action}</td>
                <td className="px-4 py-2.5 font-mono text-slate-900 whitespace-nowrap">
                  {entry.target}
                </td>
                <td
                  className={`px-4 py-2.5 ${
                    entry.status === 'success' ? 'text-slate-700' : 'text-rose-700 font-medium'
                  }`}
                >
                  {entry.details}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
