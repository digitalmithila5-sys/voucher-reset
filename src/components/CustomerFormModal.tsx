import { useEffect, useState, type FormEvent } from 'react';
import { Trash2, UserPlus, X } from 'lucide-react';
import type {
  CustomerExpiryPreset,
  PublicCustomerAccount,
  PublicRouterConfig,
} from '../types/console.ts';

interface CustomerFormModalProps {
  open: boolean;
  customer: PublicCustomerAccount | null;
  routers: PublicRouterConfig[];
  adminToken: string;
  onClose: () => void;
  onSaved: (customer: PublicCustomerAccount, isNew: boolean) => void;
  onDeleted: (customerId: string) => void;
  onAuthExpired: () => void;
}

const EXPIRY_OPTIONS: { id: CustomerExpiryPreset; label: string }[] = [
  { id: '1_month', label: '1 Month' },
  { id: '3_months', label: '3 Months' },
  { id: '6_months', label: '6 Months' },
  { id: '1_year', label: '1 Year' },
  { id: 'custom', label: 'Custom Date' },
  { id: 'never', label: 'No Expiry' },
];

export function CustomerFormModal({
  open,
  customer,
  routers,
  adminToken,
  onClose,
  onSaved,
  onDeleted,
  onAuthExpired,
}: CustomerFormModalProps) {
  const isEditing = Boolean(customer);
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [passcode, setPasscode] = useState('');
  const [allowedRouterIds, setAllowedRouterIds] = useState<string[]>([]);
  const [expiryPreset, setExpiryPreset] = useState<CustomerExpiryPreset>('1_month');
  const [customExpiresAt, setCustomExpiresAt] = useState('');
  const [disabled, setDisabled] = useState(false);
  const [notes, setNotes] = useState('');

  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setConfirmDelete(false);
    if (customer) {
      setDisplayName(customer.displayName);
      setUsername(customer.username);
      setPasscode('');
      setAllowedRouterIds(customer.allowedRouterIds);
      setExpiryPreset(customer.expiryPreset);
      setCustomExpiresAt(customer.expiresAt ? customer.expiresAt.slice(0, 10) : '');
      setDisabled(customer.disabled);
      setNotes(customer.notes);
    } else {
      setDisplayName('');
      setUsername('');
      setPasscode('');
      setAllowedRouterIds(routers[0] ? [routers[0].id] : []);
      setExpiryPreset('1_month');
      setCustomExpiresAt('');
      setDisabled(false);
      setNotes('');
    }
  }, [open, customer, routers]);

  if (!open) {
    return null;
  }

  function toggleRouterSelection(routerId: string) {
    setAllowedRouterIds((prev) =>
      prev.includes(routerId) ? prev.filter((id) => id !== routerId) : [...prev, routerId]
    );
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (allowedRouterIds.length === 0) {
      setError('Select at least one router for this customer.');
      return;
    }

    setSaving(true);
    try {
      const url = customer ? `/api/customers/${encodeURIComponent(customer.id)}` : '/api/customers';
      const method = customer ? 'PUT' : 'POST';
      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          displayName: displayName.trim(),
          username: username.trim(),
          passcode: passcode.trim(),
          allowedRouterIds,
          expiryPreset,
          customExpiresAt: expiryPreset === 'custom' ? customExpiresAt : undefined,
          disabled,
          notes: notes.trim(),
        }),
      });
      if (response.status === 401) {
        onAuthExpired();
        return;
      }
      const data = (await response.json()) as { customer?: PublicCustomerAccount; error?: string };
      if (!response.ok || !data.customer) {
        setError(data.error || 'Unable to save customer.');
        return;
      }
      onSaved(data.customer, !customer);
      onClose();
    } catch {
      setError('Network error while saving customer.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!customer) return;
    setError(null);
    setDeleting(true);
    try {
      const response = await fetch(`/api/customers/${encodeURIComponent(customer.id)}`, {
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
        setError(data.error || 'Failed to delete customer.');
        return;
      }
      onDeleted(customer.id);
      onClose();
    } catch {
      setError('Network error while deleting customer.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customer-modal-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <UserPlus className="h-5 w-5 text-slate-900" aria-hidden="true" />
            <h2 id="customer-modal-title" className="text-base font-semibold text-slate-900">
              {isEditing ? 'Edit Customer Access' : 'Create Customer'}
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

        <form onSubmit={handleSave} className="max-h-[85vh] space-y-4 overflow-y-auto p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="customer-display-name"
                className="mb-1.5 block text-xs font-medium text-slate-700"
              >
                Customer Name
              </label>
              <input
                id="customer-display-name"
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Hotel Reception"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="customer-username"
                className="mb-1.5 block text-xs font-medium text-slate-700"
              >
                Login Username
              </label>
              <input
                id="customer-username"
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="hotel39"
                autoComplete="off"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="customer-passcode"
              className="mb-1.5 block text-xs font-medium text-slate-700"
            >
              {isEditing ? 'New Passcode (leave blank to keep current)' : 'Passcode (min 4 characters)'}
            </label>
            <input
              id="customer-passcode"
              type="text"
              required={!isEditing}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder={isEditing ? 'Unchanged' : 'Enter customer passcode'}
              autoComplete="off"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700">
                Allowed Routers (Customer sees names only)
              </span>
              {routers.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setAllowedRouterIds(
                      allowedRouterIds.length === routers.length ? [] : routers.map((r) => r.id)
                    )
                  }
                  className="text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  {allowedRouterIds.length === routers.length ? 'Clear All' : 'Select All'}
                </button>
              )}
            </div>

            {routers.length === 0 ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Add at least one router first before assigning customer access.
              </div>
            ) : (
              <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2.5 sm:grid-cols-2">
                {routers.map((r) => {
                  const checked = allowedRouterIds.includes(r.id);
                  return (
                    <label
                      key={r.id}
                      className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors ${
                        checked
                          ? 'border-slate-900 bg-slate-50 font-medium text-slate-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleRouterSelection(r.id)}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                      />
                      <span className="truncate">{r.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-700">
              Access Expiry Mode
            </span>
            <div className="grid grid-cols-3 gap-2">
              {EXPIRY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setExpiryPreset(opt.id)}
                  className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                    expiryPreset === opt.id
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {expiryPreset === 'custom' && (
              <div className="mt-2.5">
                <label
                  htmlFor="customer-custom-expiry"
                  className="mb-1 block text-xs text-slate-600"
                >
                  Expiry Date
                </label>
                <input
                  id="customer-custom-expiry"
                  type="date"
                  required
                  value={customExpiresAt}
                  onChange={(e) => setCustomExpiresAt(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="customer-notes" className="mb-1.5 block text-xs font-medium text-slate-700">
                Notes (optional)
              </label>
              <input
                id="customer-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Front desk staff"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={disabled}
                  onChange={(e) => setDisabled(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                />
                Suspend customer access
              </label>
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
            <div>
              {isEditing && !confirmDelete && (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              )}
              {isEditing && confirmDelete && (
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deleting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {deleting ? 'Deleting...' : 'Confirm Delete'}
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || deleting || routers.length === 0}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                {saving ? 'Saving...' : isEditing ? 'Save Customer' : 'Create Customer'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
