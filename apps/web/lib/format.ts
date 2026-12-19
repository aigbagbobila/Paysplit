export type KoboInput = string | bigint | number | null | undefined;

function koboString(value: KoboInput): string {
  if (value === null || value === undefined) return '0';
  return typeof value === 'bigint' ? value.toString() : String(value);
}

/** Format integer kobo as Naira without losing precision. */
export function formatKobo(value: KoboInput, options: { decimals?: boolean } = {}): string {
  const raw = koboString(value).trim();
  const negative = raw.startsWith('-');
  const digits = (negative ? raw.slice(1) : raw).replace(/[^\d]/g, '') || '0';
  const padded = digits.padStart(3, '0');
  const whole = BigInt(padded.slice(0, -2)).toLocaleString('en-NG');
  const kobo = padded.slice(-2);
  const showDecimals = options.decimals ?? kobo !== '00';
  return `${negative ? '-' : ''}₦${whole}${showDecimals ? `.${kobo}` : ''}`;
}

export function formatNumberKobo(value: KoboInput): string {
  const raw = koboString(value).trim();
  const negative = raw.startsWith('-');
  const digits = (negative ? raw.slice(1) : raw).replace(/[^\d]/g, '') || '0';
  const padded = digits.padStart(3, '0');
  const whole = BigInt(padded.slice(0, -2)).toLocaleString('en-NG');
  const kobo = padded.slice(-2);
  return `${negative ? '-' : ''}${whole}${kobo === '00' ? '' : `.${kobo}`}`;
}

/** Parse a Naira input (e.g. "1,500.50") into integer kobo. Returns null if invalid. */
export function parseNairaToKobo(input: string): string | null {
  const cleaned = input.replace(/[₦,\s]/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole = '0', fraction = ''] = cleaned.split('.');
  const kobo = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return kobo.toString();
}

export function koboToNairaInput(value: KoboInput): string {
  const raw = koboString(value);
  if (!/^-?\d+$/.test(raw)) return '';
  const negative = raw.startsWith('-');
  const digits = (negative ? raw.slice(1) : raw).padStart(3, '0');
  const whole = digits.slice(0, -2);
  const kobo = digits.slice(-2);
  return `${negative ? '-' : ''}${whole}${kobo === '00' ? '' : `.${kobo}`}`;
}

export function formatDate(
  value: string | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' },
): string {
  if (!value) return '—';
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-NG', options).format(date);
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function formatShortDate(value: string | Date | null | undefined): string {
  return formatDate(value, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatDayMonth(value: string | Date | null | undefined): string {
  return formatDate(value, { day: 'numeric', month: 'short' });
}

export function relativeTime(value: string | Date | null | undefined): string {
  if (!value) return '';
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '';
  const diff = Date.now() - date.getTime();
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatShortDate(date);
}

export function percentFromBps(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return '—';
  const value = bps / 100;
  return `${Number.isInteger(value) ? value : value.toFixed(1)}%`;
}

export function bpsFromPercentInput(input: string): number | null {
  const cleaned = input.replace(/[%,\s]/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole = '0', fraction = ''] = cleaned.split('.');
  return Number(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')));
}

export function percentInputFromBps(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return '';
  const value = bps / 100;
  return Number.isInteger(value) ? String(value) : String(value);
}

export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PS';
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function maskAccount(accountNumber: string | null | undefined): string {
  if (!accountNumber) return '••••••';
  return `••••••${accountNumber.slice(-4)}`;
}

export function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(' ');
}

export function statusLabel(status: string | null | undefined): string {
  if (!status) return 'Unknown';
  return titleCase(status);
}

export function statusTone(
  status: string | null | undefined,
): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  switch ((status ?? '').toUpperCase()) {
    case 'SUCCEEDED':
    case 'COMPLETED':
    case 'VERIFIED':
    case 'RECEIVED':
    case 'ACTIVE':
    case 'SPLIT_TRIGGERED':
      return 'success';
    case 'PROCESSING':
    case 'PENDING':
    case 'PARTIALLY_COMPLETED':
      return 'warning';
    case 'FAILED':
    case 'REVERSED':
    case 'IGNORED':
      return 'danger';
    case 'MANUAL_REVIEW':
      return 'info';
    default:
      return 'neutral';
  }
}

const CATEGORY_BY_RULE: Array<{ match: RegExp; category: string }> = [
  { match: /rent|bill|house/i, category: 'Bills' },
  { match: /trip|travel|vacation|holiday/i, category: 'Savings' },
  { match: /emergency|buffer/i, category: 'Emergency' },
  { match: /food|drink|restaurant/i, category: 'Food & Drinks' },
  { match: /mother|family|support/i, category: 'Family Support' },
  { match: /invest|wealth|stock/i, category: 'Investment' },
];

export function categoryForTransaction(input: {
  type: string;
  description?: string;
  status?: string;
}): string {
  if (input.type === 'PAY_IN') return 'Salary';
  const text = input.description ?? '';
  return CATEGORY_BY_RULE.find((entry) => entry.match.test(text))?.category ?? 'Transfer';
}

export function greetingForNow(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good Morning';
  if (hour < 17) return 'Good Afternoon';
  return 'Good Evening';
}

export function buildQueries(
  params: Record<string, string | number | boolean | null | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export const WALLET_ACCENTS = [
  {
    name: 'Green',
    bg: 'bg-[#EAF8EF]',
    card: 'border-[#CDEFD9] bg-gradient-to-r from-[#E6F8EC] to-[#F8FDF9]',
    icon: 'bg-[#13A452]',
    text: 'text-[#0B6B35]',
  },
  {
    name: 'Orange',
    bg: 'bg-[#FFF1EB]',
    card: 'border-[#FFD6CC] bg-gradient-to-r from-[#FFECE8] to-[#FFF9F7]',
    icon: 'bg-[#F05A28]',
    text: 'text-[#A5360D]',
  },
  {
    name: 'Purple',
    bg: 'bg-[#F3EEFF]',
    card: 'border-[#DDD2FF] bg-gradient-to-r from-[#F1ECFF] to-[#FAF8FF]',
    icon: 'bg-[#7848F5]',
    text: 'text-[#4B28A8]',
  },
  {
    name: 'Blue',
    bg: 'bg-[#EAF5FF]',
    card: 'border-[#CBE5FF] bg-gradient-to-r from-[#E8F4FF] to-[#F6FBFF]',
    icon: 'bg-[#2F9BEF]',
    text: 'text-[#155A94]',
  },
] as const;

export function walletAccent(index: number): (typeof WALLET_ACCENTS)[number] {
  return WALLET_ACCENTS[index % WALLET_ACCENTS.length] ?? WALLET_ACCENTS[0];
}
