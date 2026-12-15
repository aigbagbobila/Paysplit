import { Inject, Injectable } from '@nestjs/common';
import { ENV } from '../../config/env.module';
import type { Env } from '../../config/env';
import { parseRetryAfterMs, ProviderRateLimiter } from './rate-limiter';

export const HEPAID_CLIENT = Symbol('HEPAID_CLIENT');

export type HepaidMode = 'Test' | 'Live';
export type HepaidVirtualAccountStatus = 'Pending' | 'Active' | 'Deallocated' | 'Failed';

export interface HepaidVirtualAccountNumber {
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
}

export interface HepaidVirtualAccount {
  id: string;
  reference: string;
  mode: HepaidMode;
  status: HepaidVirtualAccountStatus;
  currency: string;
  accountName: string;
  accounts: HepaidVirtualAccountNumber[];
  gateway: string | null;
  failureReason: string | null;
}

export interface CreateVirtualAccountInput {
  reference: string;
  customer: { email: string; name?: string | null; externalId?: string | null };
  accountName?: string;
  currency: 'NGN';
  identity: { type: 'Bvn' | 'Nin'; number: string };
  metadata?: Record<string, string>;
}

export interface HepaidBalance {
  currency: string;
  mode: HepaidMode;
  /** Spendable now, minor units. */
  available: number;
  /** Payouts requested but not confirmed, already deducted from available. */
  inTransit: number;
}

export interface HepaidBank {
  code: string;
  name: string;
  logoUrl: string | null;
}

export interface ResolvedBankAccount {
  bankCode: string;
  accountNumber: string;
  accountName: string;
  bankName: string | null;
}

export interface HepaidTransferRecipient {
  bankCode: string;
  accountNumber: string;
  accountName: string;
}

export type HepaidTransferStatus = 'Pending' | 'Processing' | 'Succeeded' | 'Failed' | 'Reversed';

export interface HepaidTransfer {
  id: string;
  reference: string;
  status: HepaidTransferStatus;
  amount: number;
  fee: number;
  currency: string;
  recipient: HepaidTransferRecipient;
  failureReason: string | null;
}

export interface CreateTransferInput {
  reference: string;
  amount: number;
  currency: 'NGN';
  recipient: HepaidTransferRecipient;
  narration?: string;
  metadata?: Record<string, string>;
}

export interface HepaidTransaction {
  id: string;
  reference: string;
  status: string;
  amount: number;
  amountPaid: number;
  fee: number;
  currency: string;
  paidAt: string | null;
}

export interface PagedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalCount: number;
}

interface Envelope<T> {
  success: boolean;
  data: T | null;
  error: { code?: string; message?: string } | null;
}

export class HepaidError extends Error {
  constructor(
    readonly code: string,
    readonly httpStatus: number,
    message: string,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = 'HepaidError';
  }

  get isRetryable(): boolean {
    return this.httpStatus === 0 || this.httpStatus === 429 || this.httpStatus >= 500;
  }
}

export interface HepaidClient {
  createVirtualAccount(
    input: CreateVirtualAccountInput,
    idempotencyKey: string,
  ): Promise<HepaidVirtualAccount>;
  getVirtualAccount(reference: string): Promise<HepaidVirtualAccount>;
  listCredits(
    reference: string,
    page: number,
    pageSize: number,
  ): Promise<PagedResult<HepaidTransaction>>;
  getBalances(): Promise<HepaidBalance[]>;
  listBanks(currency: 'NGN'): Promise<HepaidBank[]>;
  resolveBankAccount(input: {
    currency: 'NGN';
    bankCode: string;
    accountNumber: string;
  }): Promise<ResolvedBankAccount>;
  createTransfer(input: CreateTransferInput, idempotencyKey: string): Promise<HepaidTransfer>;
  getTransfer(reference: string): Promise<HepaidTransfer>;
}

@Injectable()
export class HttpHepaidClient implements HepaidClient {
  private readonly baseUrl: string;
  private readonly limiter: ProviderRateLimiter;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.baseUrl = env.HEPAID_BASE_URL.replace(/\/+$/, '');
    this.limiter = new ProviderRateLimiter({
      ratePerMinute: env.HEPAID_RATE_LIMIT_PER_MIN ?? 240,
      maxConcurrency: env.HEPAID_MAX_CONCURRENCY ?? 4,
    });
  }

  createVirtualAccount(
    input: CreateVirtualAccountInput,
    idempotencyKey: string,
  ): Promise<HepaidVirtualAccount> {
    return this.request<HepaidVirtualAccount>('/virtual-accounts', {
      method: 'POST',
      body: input,
      idempotencyKey,
    });
  }

  getVirtualAccount(reference: string): Promise<HepaidVirtualAccount> {
    return this.request<HepaidVirtualAccount>(`/virtual-accounts/${encodeURIComponent(reference)}`);
  }

  listCredits(
    reference: string,
    page: number,
    pageSize: number,
  ): Promise<PagedResult<HepaidTransaction>> {
    const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    return this.request<PagedResult<HepaidTransaction>>(
      `/virtual-accounts/${encodeURIComponent(reference)}/transactions?${query.toString()}`,
    );
  }

  getBalances(): Promise<HepaidBalance[]> {
    return this.request<HepaidBalance[]>('/balances');
  }

  listBanks(currency: 'NGN'): Promise<HepaidBank[]> {
    return this.request<HepaidBank[]>(`/banks?currency=${encodeURIComponent(currency)}`);
  }

  resolveBankAccount(input: {
    currency: 'NGN';
    bankCode: string;
    accountNumber: string;
  }): Promise<ResolvedBankAccount> {
    const query = new URLSearchParams({
      currency: input.currency,
      bankCode: input.bankCode,
      accountNumber: input.accountNumber,
    });
    return this.request<ResolvedBankAccount>(`/banks/resolve?${query.toString()}`);
  }

  createTransfer(input: CreateTransferInput, idempotencyKey: string): Promise<HepaidTransfer> {
    return this.request<HepaidTransfer>('/transfers', {
      method: 'POST',
      body: input,
      idempotencyKey,
    });
  }

  getTransfer(reference: string): Promise<HepaidTransfer> {
    return this.request<HepaidTransfer>(`/transfers/${encodeURIComponent(reference)}`);
  }

  private async request<T>(
    path: string,
    options: { method?: 'GET' | 'POST'; body?: unknown; idempotencyKey?: string } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.env.HEPAID_SECRET_KEY}`,
      Accept: 'application/json',
    };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

    const release = await this.limiter.acquire();
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method: options.method ?? 'GET',
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new HepaidError('network_error', 0, 'HePaid could not be reached');
    } finally {
      release();
    }

    if (response.status === 429) {
      const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after')) ?? 60_000;
      this.limiter.penalize(retryAfterMs);
      throw new HepaidError('rate_limited', 429, 'HePaid rate limit reached', retryAfterMs);
    }

    let envelope: Envelope<T> | null = null;
    try {
      envelope = (await response.json()) as Envelope<T>;
    } catch {
      envelope = null;
    }

    if (!response.ok || !envelope?.success) {
      const code = envelope?.error?.code ?? `http_${response.status}`;
      throw new HepaidError(
        code,
        response.status,
        envelope?.error?.message ?? 'HePaid request failed',
      );
    }

    if (envelope.data === null || envelope.data === undefined) {
      throw new HepaidError('invalid_response', response.status, 'HePaid returned no data');
    }

    return envelope.data;
  }
}
