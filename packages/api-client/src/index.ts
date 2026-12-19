import type { ApiPath } from './generated';

export type Kobo = string;
export type WalletType = 'SAVINGS' | 'BILLS' | 'GOAL';
export type RuleKind = 'FIXED' | 'PERCENT';
export type DestinationType = 'BENEFICIARY' | 'SAVINGS';

export interface Profile {
  email: string;
  fullName: string | null;
  phone: string | null;
  employerName: string | null;
  expectedSalaryKobo: Kobo | null;
  expectedPayday: number | null;
  verificationCountry: string | null;
  verificationLocation: string | null;
  onboardingStatus: string;
  onboardingStep: 'IDENTITY' | 'FINANCIAL_SETUP' | 'COMPLETE';
  progress: { completed: number; total: number; percentBps: number };
}

export interface ChecklistItem {
  key: string;
  label: string;
  complete: boolean;
  detail: string;
}

export interface OnboardingChecklist {
  items: ChecklistItem[];
  completed: number;
  total: number;
  percentBps: number;
  onboardingStep: Profile['onboardingStep'];
  canDisburse: boolean;
  disbursementNotice: string;
}

export interface KycOptions {
  supported: Array<{ idType: 'BVN' | 'NIN'; label: string; country: string }>;
  unsupported: Array<{ idType: 'PASSPORT' | 'DRIVERS_LICENCE'; label: string; reason: string }>;
  livenessRequired: true;
}

export interface KycSummary {
  status: 'NOT_STARTED' | 'PENDING' | 'VERIFIED' | 'FAILED';
  idType: 'BVN' | 'NIN' | null;
  idLast4: string | null;
  failureReason: string | null;
  submittedAt: string | null;
  decidedAt: string | null;
}

export interface CollectionAccount {
  status: string;
  providerReference: string;
  accountName: string;
  bankName: string;
  bankCode: string;
  accountNumber: string;
  balanceKobo: Kobo;
  provisionedAt: string | null;
}

export interface PayIn {
  id: string;
  providerReference: string;
  providerTransactionId: string;
  grossKobo: Kobo;
  providerFeeKobo: Kobo;
  netKobo: Kobo;
  currency: 'NGN';
  senderName: string | null;
  senderAccountLast4: string | null;
  senderBankCode: string | null;
  source: string;
  status: string;
  occurredAt: string;
  splitRunId?: string | null;
}

export interface Wallet {
  id: string;
  name: string;
  type: WalletType;
  purpose: string | null;
  targetKobo: Kobo | null;
  balanceKobo: Kobo;
  progressBps: number | null;
  createdAt: string;
}

export interface Beneficiary {
  id: string;
  label: string;
  bankCode: string;
  bankName: string;
  maskedAccountNumber: string;
  resolvedAccountName: string;
  status: string;
}

export interface SplitRule {
  id: string;
  name: string;
  kind: RuleKind;
  fixedAmountKobo: Kobo | null;
  percentBps: number | null;
  destinationType: DestinationType;
  priority: number;
  enabled: boolean;
  beneficiary: {
    id: string;
    label: string;
    resolvedAccountName: string;
    bankName: string;
    maskedAccountNumber: string;
  } | null;
  savingsWallet: { id: string; name: string } | null;
}

export interface RuleDraft {
  name: string;
  kind: RuleKind;
  fixedAmountKobo?: Kobo;
  percentBps?: number;
  destinationType: DestinationType;
  beneficiaryId?: string;
  savingsWalletId?: string;
  enabled?: boolean;
}

export interface PreviewLine {
  ruleId: string;
  ruleName: string;
  priority: number;
  kind: RuleKind;
  destinationType: DestinationType;
  destination:
    | {
        type: 'BENEFICIARY';
        id: string;
        label: string;
        bankName: string;
        maskedAccountNumber: string;
      }
    | { type: 'SAVINGS'; id: string; name: string };
  requestedKobo: Kobo;
  amountKobo: Kobo;
  status: 'FUNDED' | 'PARTIAL' | 'SKIPPED';
  skipReason?: string;
}

export interface Preview {
  grossKobo: Kobo;
  requestedKobo: Kobo;
  allocatedKobo: Kobo;
  remainderKobo: Kobo;
  lines: PreviewLine[];
  warnings: Array<{ code: string; message: string }>;
}

export interface Schedule {
  dayOfMonth: number;
  enabled: boolean;
  nextRunAt: string;
  timezone: string;
}

export interface SplitRun {
  id: string;
  status: string;
  grossKobo: Kobo;
  allocatedKobo: Kobo;
  remainderKobo: Kobo;
  triggeredBy: string;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  items: Array<{
    id: string;
    ruleId: string;
    ruleName: string;
    priority: number;
    destinationType: DestinationType;
    requestedKobo: Kobo;
    amountKobo: Kobo;
    status: string;
    skipReason: string | null;
    beneficiary: {
      id: string;
      label: string;
      bankCode: string;
      bankName: string;
      maskedAccountNumber: string;
      resolvedAccountName: string;
    } | null;
    savingsWallet: { id: string; name: string } | null;
    transfer: {
      id: string;
      status: string;
      providerReference: string;
      failureReason: string | null;
    } | null;
  }>;
}

export interface Transaction {
  id: string;
  type: 'PAY_IN' | 'TRANSFER' | 'SAVINGS_ALLOCATION';
  direction: 'CREDIT' | 'DEBIT';
  status: string;
  amountKobo: Kobo;
  occurredAt: string;
  description: string;
  providerReference: string | null;
  destination: {
    type: 'COLLECTION' | 'BENEFICIARY' | 'WALLET';
    id: string | null;
    name: string;
    maskedAccountNumber?: string;
  } | null;
  payInId: string | null;
  transferId: string | null;
  splitRunId: string | null;
  splitRunItemId: string | null;
}

export interface TransactionDetail {
  transaction: Transaction;
  timeline: Array<{ status: string; at: string; note?: string }>;
  ledgerEntries: Array<{
    id: string;
    kind: string;
    reference: string;
    occurredAt: string;
    metadata: unknown;
    lines: Array<{
      accountCode: string;
      direction: string;
      amountKobo: Kobo;
      currency: string;
    }>;
  }>;
}

export interface TransactionFeed {
  items: Transaction[];
  nextCursor: string | null;
}

export interface Dashboard {
  collection: {
    status: string;
    accountName: string;
    bankName: string;
    maskedAccountNumber: string;
    balanceKobo: Kobo;
  } | null;
  savings: { totalKobo: Kobo; wallets: Wallet[] };
  totalWalletBalanceKobo: Kobo;
  schedule: Schedule | null;
  nextExpectedSplitDate: string | null;
  salary: {
    employerName: string | null;
    expectedSalaryKobo: Kobo | null;
    expectedPayday: number | null;
    lastPayInId: string | null;
    lastSalaryKobo: Kobo | null;
    lastSalaryOccurredAt: string | null;
  } | null;
  salaryDistribution: {
    payInId: string;
    occurredAt: string;
    grossKobo: Kobo;
    items: Array<{
      destinationType: string;
      destinationId: string | null;
      ruleName: string;
      label: string;
      amountKobo: Kobo;
      shareBps: number;
    }>;
    remainderKobo: Kobo;
    remainderBps: number;
  } | null;
  cashFlow: {
    last30Days: { inflowKobo: Kobo; outflowKobo: Kobo; netKobo: Kobo };
    last90Days: { inflowKobo: Kobo; outflowKobo: Kobo; netKobo: Kobo };
    lastSalary: {
      payInId: string;
      occurredAt: string;
      grossKobo: Kobo;
      netKobo: Kobo;
      outflowKobo: Kobo;
    } | null;
  };
  recentRuns: SplitRun[];
  recentPayIns: Array<{
    id: string;
    providerReference: string;
    grossKobo: Kobo;
    providerFeeKobo: Kobo;
    netKobo: Kobo;
    senderName: string | null;
    senderAccountLast4: string | null;
    senderBankCode: string | null;
    source: string;
    status: string;
    occurredAt: string;
  }>;
}

export interface Notification {
  id: string;
  type: string;
  title: string;
  body: string;
  metadata: unknown;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationFeed {
  items: Notification[];
  unread: number;
}

export interface NotificationPreferences {
  splitCompleted: boolean;
  transferFailed: boolean;
  kycResult: boolean;
  payInReceived: boolean;
  ruleChanged: boolean;
  emailEnabled: boolean;
}

export interface Settings {
  email: string;
  fullName: string | null;
  phone: string | null;
  onboardingStatus: string;
}

export interface Bank {
  code: string;
  name: string;
  logoUrl: string | null;
}

export interface PayInReceipt {
  receiptNumber: string;
  issuedAt: string;
  payIn: {
    id: string;
    providerReference: string;
    grossKobo: Kobo;
    providerFeeKobo: Kobo;
    netKobo: Kobo;
    currency: 'NGN';
    senderName: string | null;
    senderAccountLast4: string | null;
    status: string;
    occurredAt: string;
  };
  splitRun: { id: string; status: string; allocatedKobo: Kobo; remainderKobo: Kobo } | null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly body: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  getToken: () => string | null | Promise<string | null>;
  fetchImpl?: typeof fetch;
}

export interface ApiClient {
  getProfile(): Promise<Profile>;
  updateProfile(input: Partial<Profile> & { expectedSalaryKobo?: Kobo | null }): Promise<Profile>;
  getChecklist(): Promise<OnboardingChecklist>;
  getKycOptions(): Promise<KycOptions>;
  getKycStatus(): Promise<KycSummary>;
  submitKyc(input: {
    idType: 'BVN' | 'NIN' | 'PASSPORT' | 'DRIVERS_LICENCE';
    idNumber: string;
    selfieImage: string;
  }): Promise<KycSummary>;
  getCollection(): Promise<CollectionAccount | null>;
  provisionCollection(input: {
    idType: 'BVN' | 'NIN';
    idNumber: string;
  }): Promise<CollectionAccount>;
  listWallets(): Promise<Wallet[]>;
  createWallet(input: {
    name: string;
    type?: WalletType;
    purpose?: string | null;
    targetKobo?: Kobo | null;
  }): Promise<Wallet>;
  updateWallet(
    id: string,
    input: { name?: string; type?: WalletType; purpose?: string | null; targetKobo?: Kobo | null },
  ): Promise<Wallet>;
  archiveWallet(id: string): Promise<void>;
  listBanks(): Promise<Bank[]>;
  listBeneficiaries(): Promise<Beneficiary[]>;
  createBeneficiary(input: {
    bankCode: string;
    accountNumber: string;
    label?: string;
  }): Promise<Beneficiary>;
  updateBeneficiary(id: string, input: { label?: string }): Promise<Beneficiary>;
  archiveBeneficiary(id: string): Promise<void>;
  listRules(): Promise<SplitRule[]>;
  replaceRules(rules: RuleDraft[]): Promise<SplitRule[]>;
  previewRules(grossKobo: Kobo, rules: RuleDraft[]): Promise<Preview>;
  getSchedule(): Promise<Schedule | null>;
  putSchedule(input: { dayOfMonth: number; enabled?: boolean }): Promise<Schedule>;
  runSplit(idempotencyKey: string): Promise<SplitRun>;
  listRuns(): Promise<SplitRun[]>;
  getRun(id: string): Promise<SplitRun>;
  listTransactions(query?: {
    type?: Transaction['type'];
    status?: string;
    from?: string;
    to?: string;
    destinationType?: 'WALLET' | 'BENEFICIARY';
    destinationId?: string;
    cursor?: string;
    limit?: number;
  }): Promise<TransactionFeed>;
  getTransaction(id: string): Promise<TransactionDetail>;
  getDashboard(): Promise<Dashboard>;
  listNotifications(limit?: number): Promise<NotificationFeed>;
  markNotificationRead(id: string): Promise<void>;
  markAllNotificationsRead(): Promise<void>;
  getNotificationPreferences(): Promise<NotificationPreferences>;
  updateNotificationPreferences(
    input: Partial<NotificationPreferences>,
  ): Promise<NotificationPreferences>;
  getSettings(): Promise<Settings>;
  updateSettings(input: { fullName?: string | null; phone?: string | null }): Promise<Settings>;
  getSandboxStatus(): Promise<{ enabled: boolean; demoOnly: true }>;
  simulateSalary(grossKobo: Kobo): Promise<{
    simulated: true;
    demoOnly: true;
    providerFundsMoved: false;
    payInId: string | null;
    duplicate: boolean;
    ignored: boolean;
    message: string;
  }>;
  listPayIns(limit?: number): Promise<PayIn[]>;
  getPayInReceipt(id: string): Promise<PayInReceipt>;
  getTransfer(id: string): Promise<unknown>;
  refreshTransfer(id: string): Promise<unknown>;
  statementUrl(format: 'csv' | 'pdf', from?: string, to?: string): string;
  receiptUrl(kind: 'pay-in' | 'transfer', id: string): string;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = await options.getToken();
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');
    if (init.body !== undefined) headers.set('Content-Type', 'application/json');
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const url = `${baseUrl}${path}`;
    let response: Response;
    try {
      response = await fetchImpl(url, { ...init, headers });
    } catch (error) {
      console.error('API request failed', { url, method: init.method ?? 'GET', error });
      throw new Error(
        `Network error: could not reach ${url} (${error instanceof Error ? error.message : 'Failed to fetch'})`,
      );
    }
    const text = await response.text();
    const body = text ? (JSON.parse(text) as unknown) : null;
    if (!response.ok) {
      console.error('API request failed', { url, status: response.status, statusText: response.statusText });
      const error = body as { code?: string; message?: string } | null;
      const detail = error?.message ?? response.statusText ?? 'Request failed';
      throw new ApiError(
        response.status,
        error?.code ?? `http_${response.status}`,
        `${response.status} ${detail}`.trim(),
        body,
      );
    }
    return body as T;
  }

  const json = (method: string, body?: unknown): RequestInit => ({
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  return {
    getProfile: () => request('/profile'),
    updateProfile: (input) => request('/profile', json('PATCH', input)),
    getChecklist: () => request('/onboarding/checklist'),
    getKycOptions: () => request('/kyc/options'),
    getKycStatus: () => request('/kyc/verifications/me'),
    submitKyc: (input) => request('/kyc/verifications', json('POST', input)),
    getCollection: () => request('/accounts/collection'),
    provisionCollection: (input) => request('/accounts/collection', json('POST', input)),
    listWallets: () => request('/accounts/savings'),
    createWallet: (input) => request('/accounts/savings', json('POST', input)),
    updateWallet: (id, input) =>
      request(`/accounts/savings/${encodeURIComponent(id)}`, json('PATCH', input)),
    archiveWallet: (id) => request(`/accounts/savings/${encodeURIComponent(id)}`, json('DELETE')),
    listBanks: () => request('/banks'),
    listBeneficiaries: () => request('/beneficiaries'),
    createBeneficiary: (input) => request('/beneficiaries', json('POST', input)),
    updateBeneficiary: (id, input) =>
      request(`/beneficiaries/${encodeURIComponent(id)}`, json('PATCH', input)),
    archiveBeneficiary: (id) => request(`/beneficiaries/${encodeURIComponent(id)}`, json('DELETE')),
    listRules: () => request('/split-rules'),
    replaceRules: (rules) => request('/split-rules', json('PUT', { rules })),
    previewRules: (grossKobo, rules) =>
      request('/split-rules/preview', json('POST', { grossKobo, rules })),
    getSchedule: () => request('/split-schedule'),
    putSchedule: (input) => request('/split-schedule', json('PUT', input)),
    runSplit: (idempotencyKey) =>
      request('/splits/run', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
    listRuns: () => request('/splits/runs'),
    getRun: (id) => request(`/splits/runs/${encodeURIComponent(id)}`),
    listTransactions: (query = {}) => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) params.set(key, String(value));
      }
      const suffix = params.toString();
      return request(`/transactions${suffix ? `?${suffix}` : ''}`);
    },
    getTransaction: (id) => request(`/transactions/${encodeURIComponent(id)}`),
    getDashboard: () => request('/dashboard'),
    listNotifications: (limit = 50) => request(`/notifications?limit=${String(limit)}`),
    markNotificationRead: (id) =>
      request(`/notifications/${encodeURIComponent(id)}/read`, json('POST')),
    markAllNotificationsRead: () => request('/notifications/read-all', json('POST')),
    getNotificationPreferences: () => request('/notifications/preferences'),
    updateNotificationPreferences: (input) =>
      request('/notifications/preferences', json('PUT', input)),
    getSettings: () => request('/settings'),
    updateSettings: (input) => request('/settings', json('PATCH', input)),
    getSandboxStatus: () => request('/sandbox/status'),
    simulateSalary: (grossKobo) =>
      request('/sandbox/pay-ins/simulate', json('POST', { grossKobo })),
    listPayIns: (limit = 20) => request(`/pay-ins?limit=${String(limit)}`),
    getPayInReceipt: (id) => request(`/pay-ins/${encodeURIComponent(id)}/receipt`),
    getTransfer: (id) => request(`/transfers/${encodeURIComponent(id)}`),
    refreshTransfer: (id) => request(`/transfers/${encodeURIComponent(id)}/refresh`, json('POST')),
    statementUrl: (format, from, to) => {
      const params = new URLSearchParams();
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      const suffix = params.toString();
      return `${baseUrl}/statements/transactions.${format}${suffix ? `?${suffix}` : ''}`;
    },
    receiptUrl: (kind, id) =>
      `${baseUrl}/${kind === 'pay-in' ? 'pay-ins' : 'transfers'}/${encodeURIComponent(id)}/receipt.pdf`,
  };
}

export type { ApiPath };
