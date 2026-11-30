import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, Loader2, X } from 'lucide-react';

interface AdminPasswordModalProps {
  open: boolean;
  adminToken: string;
  envPasscodeActive: boolean;
  onClose: () => void;
  onChanged: (nextToken: string, expiresAt?: string) => void;
  onAuthExpired: () => void;
}

export function AdminPasswordModal({
  open,
  adminToken,
  envPasscodeActive,
  onClose,
  onChanged,
  onAuthExpired,
}: AdminPasswordModalProps) {
  const [currentPasscode, setCurrentPasscode] = useState('');
  const [newPasscode, setNewPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCurrentPasscode('');
    setNewPasscode('');
    setConfirmPasscode('');
    setShowCurrent(false);
    setShowNew(false);
    setSaving(false);
    setError(null);
  }, [open]);

  if (!open) {
    return null;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (envPasscodeActive) {
      setError(
        'Admin passcode is currently controlled by the ADMIN_PASSCODE environment secret.'
      );
      return;
    }

    if (!currentPasscode) {
      setError('Enter your current Admin password.');
      return;
    }
    if (newPasscode.trim().length < 6) {
      setError('Choose a new password of at least 6 characters.');
      return;
    }
    if (newPasscode !== confirmPasscode) {
      setError('New password and confirmation do not match.');
      return;
    }
    if (newPasscode === currentPasscode) {
      setError('New password must be different from your current password.');
      return;
    }

    setSaving(true);
    try {
      const response = await fetch('/api/admin/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          currentPasscode,
          newPasscode,
        }),
      });

      if (response.status === 401) {
        onAuthExpired();
        return;
      }

      const data = (await response.json()) as {
        ok?: boolean;
        token?: string;
        expiresAt?: string;
        error?: string;
      };

      if (!response.ok || !data.token) {
        setError(data.error || 'Could not update Admin password.');
        return;
      }

      onChanged(data.token, data.expiresAt);
      onClose();
    } catch {
      setError('Network error while updating Admin password.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-password-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <KeyRound className="h-4 w-4 text-slate-700" />
            <h2 id="admin-password-modal-title" className="text-sm font-semibold text-slate-900">
              Change Admin Password
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {envPasscodeActive && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-relaxed text-amber-800">
              The <span className="font-mono font-semibold">ADMIN_PASSCODE</span> environment secret
              is active and overrides saved passwords. Update it in{' '}
              <span className="font-semibold">Settings &rarr; Secrets</span> to change it.
            </div>
          )}

          <div>
            <label
              htmlFor="admin-current-pass"
              className="mb-1.5 block text-xs font-medium text-slate-700"
            >
              Current Password
            </label>
            <div className="relative">
              <input
                id="admin-current-pass"
                type={showCurrent ? 'text' : 'password'}
                value={currentPasscode}
                onChange={(e) => setCurrentPasscode(e.target.value)}
                disabled={envPasscodeActive || saving}
                placeholder="Enter current password"
                autoComplete="current-password"
                autoFocus={!envPasscodeActive}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 pr-10 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
              />
              <button
                type="button"
                onClick={() => setShowCurrent((prev) => !prev)}
                className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-900"
                aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
              >
                {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="admin-new-pass"
              className="mb-1.5 block text-xs font-medium text-slate-700"
            >
              New Password (min 6 chars)
            </label>
            <div className="relative">
              <input
                id="admin-new-pass"
                type={showNew ? 'text' : 'password'}
                value={newPasscode}
                onChange={(e) => setNewPasscode(e.target.value)}
                disabled={envPasscodeActive || saving}
                placeholder="Enter new password"
                autoComplete="new-password"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 pr-10 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
              />
              <button
                type="button"
                onClick={() => setShowNew((prev) => !prev)}
                className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-900"
                aria-label={showNew ? 'Hide new password' : 'Show new password'}
              >
                {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="admin-confirm-pass"
              className="mb-1.5 block text-xs font-medium text-slate-700"
            >
              Confirm New Password
            </label>
            <input
              id="admin-confirm-pass"
              type={showNew ? 'text' : 'password'}
              value={confirmPasscode}
              onChange={(e) => setConfirmPasscode(e.target.value)}
              disabled={envPasscodeActive || saving}
              placeholder="Re-enter new password"
              autoComplete="new-password"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={envPasscodeActive || saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {saving ? 'Updating...' : 'Update Password'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
