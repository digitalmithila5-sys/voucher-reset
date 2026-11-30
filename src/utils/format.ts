import type { CustomerExpiryPreset, RouterProtocol } from '../types/console.ts';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, exp);
  const decimals = exp === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(decimals)} ${units[exp]}`;
}

export function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return iso;
  }
  return d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatDateShort(iso: string | null): string {
  if (!iso) return 'Never expires';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString([], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function formatExpiryPresetLabel(preset: CustomerExpiryPreset): string {
  if (preset === '1_month') return '1 Month';
  if (preset === '3_months') return '3 Months';
  if (preset === '6_months') return '6 Months';
  if (preset === '1_year') return '1 Year';
  if (preset === 'custom') return 'Custom Date';
  return 'No Expiry';
}

export function formatProtocolLabel(protocol: RouterProtocol): string {
  if (protocol === 'api') return 'RouterOS API';
  if (protocol === 'api-ssl') return 'API-SSL';
  if (protocol === 'rest-http') return 'v7 REST HTTP';
  return 'v7 REST HTTPS';
}
