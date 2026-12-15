import type { Currency } from '@paysplit/shared';

/**
 * Double-entry postings. A journal entry is valid only when total debits equal
 * total credits in one currency, every amount is a positive integer and there
 * are at least two lines. The database enforces the same rule again at COMMIT
 * (see prisma/migrations/*_ledger_invariants).
 */

export type LedgerDirection = 'DEBIT' | 'CREDIT';
export type LedgerAccountType = 'ASSET' | 'LIABILITY' | 'EXPENSE' | 'EQUITY';

export const PROVIDER_BALANCE = 'provider_balance';
export const PROVIDER_FEE_EXPENSE = 'provider_fee_expense';
export const PLATFORM_EQUITY = 'platform_equity';

export const collectionAccountCode = (userId: string): string => `user:${userId}:collection`;
export const savingsAccountCode = (userId: string, walletId: string): string =>
  `user:${userId}:savings:${walletId}`;

export const payInReference = (payInId: string): string => `payin:${payInId}`;
export const splitItemReference = (splitRunId: string, ruleId: string): string =>
  `splititem:${splitRunId}:${ruleId}`;

export type JournalKind =
  | 'PAY_IN'
  | 'SAVINGS_ALLOCATION'
  | 'TRANSFER_INITIATED'
  | 'TRANSFER_FAILED'
  | 'TRANSFER_REVERSED'
  | 'FEE_ADJUSTMENT'
  | 'REVERSAL';

export interface Posting {
  accountCode: string;
  direction: LedgerDirection;
  amountKobo: bigint;
  currency: Currency;
}

export interface JournalDraft {
  kind: JournalKind;
  /** Unique per journal entry; re-posting the same reference is a no-op. */
  reference: string;
  occurredAt: Date;
  currency: Currency;
  postings: Posting[];
  metadata?: Record<string, string>;
}

export type LedgerErrorCode =
  | 'UNBALANCED'
  | 'MIXED_CURRENCY'
  | 'NON_POSITIVE_AMOUNT'
  | 'TOO_FEW_POSTINGS'
  | 'MISSING_REFERENCE'
  | 'INVALID_FEE'
  | 'INVALID_AMOUNT';

export class LedgerError extends Error {
  constructor(
    readonly code: LedgerErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'LedgerError';
  }
}

export function totals(postings: readonly Posting[]): { debits: bigint; credits: bigint } {
  let debits = 0n;
  let credits = 0n;
  for (const posting of postings) {
    if (posting.direction === 'DEBIT') debits += posting.amountKobo;
    else credits += posting.amountKobo;
  }
  return { debits, credits };
}

export function buildJournal(draft: JournalDraft): JournalDraft {
  if (!draft.reference.trim()) {
    throw new LedgerError('MISSING_REFERENCE', 'Journal entry needs a unique reference.');
  }
  if (draft.postings.length < 2) {
    throw new LedgerError('TOO_FEW_POSTINGS', 'A journal entry needs at least two postings.');
  }

  const currency = draft.postings[0]?.currency;
  for (const posting of draft.postings) {
    if (posting.amountKobo <= 0n) {
      throw new LedgerError(
        'NON_POSITIVE_AMOUNT',
        `Posting amounts must be positive (${posting.accountCode}).`,
      );
    }
    if (posting.currency !== currency) {
      throw new LedgerError('MIXED_CURRENCY', 'All postings in an entry must share a currency.');
    }
    if (!posting.accountCode.trim()) {
      throw new LedgerError('MISSING_REFERENCE', 'Every posting needs an account code.');
    }
  }

  const { debits, credits } = totals(draft.postings);
  if (debits !== credits) {
    throw new LedgerError(
      'UNBALANCED',
      `Journal entry ${draft.reference} is unbalanced: debits ${debits} vs credits ${credits}.`,
    );
  }

  return {
    ...draft,
    currency: currency as Currency,
    postings: draft.postings.map((posting) => ({ ...posting })),
  };
}

export interface PayInInput {
  reference: string;
  payInId: string;
  occurredAt: Date;
  grossKobo: bigint;
  providerFeeKobo: bigint;
  netKobo: bigint;
  collectionAccountCode: string;
  currency: Currency;
}

/**
 * HePaid credits the organisation balance with the pay-in net of its fee.
 * The user's collection liability is credited with the gross salary.
 */
export function payInJournal(input: PayInInput): JournalDraft {
  if (input.grossKobo <= 0n) {
    throw new LedgerError('INVALID_AMOUNT', 'Pay-in must be positive.');
  }
  if (input.providerFeeKobo < 0n) {
    throw new LedgerError('INVALID_FEE', 'Provider fee cannot be negative.');
  }
  if (input.netKobo < 0n || input.netKobo + input.providerFeeKobo !== input.grossKobo) {
    throw new LedgerError('INVALID_FEE', 'net + provider fee must equal gross.');
  }

  const postings: Posting[] = [];
  if (input.netKobo > 0n) {
    postings.push({
      accountCode: PROVIDER_BALANCE,
      direction: 'DEBIT',
      amountKobo: input.netKobo,
      currency: input.currency,
    });
  }
  if (input.providerFeeKobo > 0n) {
    postings.push({
      accountCode: PROVIDER_FEE_EXPENSE,
      direction: 'DEBIT',
      amountKobo: input.providerFeeKobo,
      currency: input.currency,
    });
  }
  postings.push({
    accountCode: input.collectionAccountCode,
    direction: 'CREDIT',
    amountKobo: input.grossKobo,
    currency: input.currency,
  });

  return buildJournal({
    kind: 'PAY_IN',
    reference: input.reference,
    occurredAt: input.occurredAt,
    currency: input.currency,
    postings,
    metadata: { payInId: input.payInId },
  });
}

export interface SavingsAllocationInput {
  reference: string;
  splitRunId: string;
  occurredAt: Date;
  amountKobo: bigint;
  collectionAccountCode: string;
  savingsAccountCode: string;
  currency: Currency;
}

export function savingsAllocationJournal(input: SavingsAllocationInput): JournalDraft {
  if (input.amountKobo <= 0n) {
    throw new LedgerError('INVALID_AMOUNT', 'Savings allocation must be positive.');
  }
  const postings: Posting[] = [
    {
      accountCode: input.collectionAccountCode,
      direction: 'DEBIT',
      amountKobo: input.amountKobo,
      currency: input.currency,
    },
    {
      accountCode: input.savingsAccountCode,
      direction: 'CREDIT',
      amountKobo: input.amountKobo,
      currency: input.currency,
    },
  ];
  return buildJournal({
    kind: 'SAVINGS_ALLOCATION',
    reference: input.reference,
    occurredAt: input.occurredAt,
    currency: input.currency,
    postings,
    metadata: { splitRunId: input.splitRunId },
  });
}

export interface TransferPostingInput {
  reference: string;
  splitRunId: string;
  ruleId: string;
  occurredAt: Date;
  amountKobo: bigint;
  providerFeeKobo: bigint;
  collectionAccountCode: string;
  currency: Currency;
}

/**
 * Posting at initiation mirrors HePaid: the principal leaves the user's
 * collection balance and the amount plus fee leave the provider balance.
 */
export function transferInitiatedJournal(input: TransferPostingInput): JournalDraft {
  if (input.amountKobo <= 0n) {
    throw new LedgerError('INVALID_AMOUNT', 'Transfer amount must be positive.');
  }
  if (input.providerFeeKobo < 0n) {
    throw new LedgerError('INVALID_FEE', 'Provider fee cannot be negative.');
  }

  const postings: Posting[] = [
    {
      accountCode: input.collectionAccountCode,
      direction: 'DEBIT',
      amountKobo: input.amountKobo,
      currency: input.currency,
    },
  ];
  if (input.providerFeeKobo > 0n) {
    postings.push({
      accountCode: PROVIDER_FEE_EXPENSE,
      direction: 'DEBIT',
      amountKobo: input.providerFeeKobo,
      currency: input.currency,
    });
  }
  postings.push({
    accountCode: PROVIDER_BALANCE,
    direction: 'CREDIT',
    amountKobo: input.amountKobo + input.providerFeeKobo,
    currency: input.currency,
  });

  return buildJournal({
    kind: 'TRANSFER_INITIATED',
    reference: input.reference,
    occurredAt: input.occurredAt,
    currency: input.currency,
    postings,
    metadata: { splitRunId: input.splitRunId, ruleId: input.ruleId },
  });
}

/** Terminal failure: principal and fee both come back to us. */
export function transferFailedJournal(input: TransferPostingInput): JournalDraft {
  if (input.amountKobo <= 0n) {
    throw new LedgerError('INVALID_AMOUNT', 'Transfer amount must be positive.');
  }
  if (input.providerFeeKobo < 0n) {
    throw new LedgerError('INVALID_FEE', 'Provider fee cannot be negative.');
  }

  const postings: Posting[] = [
    {
      accountCode: PROVIDER_BALANCE,
      direction: 'DEBIT',
      amountKobo: input.amountKobo + input.providerFeeKobo,
      currency: input.currency,
    },
    {
      accountCode: input.collectionAccountCode,
      direction: 'CREDIT',
      amountKobo: input.amountKobo,
      currency: input.currency,
    },
  ];
  if (input.providerFeeKobo > 0n) {
    postings.push({
      accountCode: PROVIDER_FEE_EXPENSE,
      direction: 'CREDIT',
      amountKobo: input.providerFeeKobo,
      currency: input.currency,
    });
  }

  return buildJournal({
    kind: 'TRANSFER_FAILED',
    reference: input.reference,
    occurredAt: input.occurredAt,
    currency: input.currency,
    postings,
    metadata: { splitRunId: input.splitRunId, ruleId: input.ruleId },
  });
}

/** Bank return: principal comes back, the fee stays spent. */
export function transferReversedJournal(input: TransferPostingInput): JournalDraft {
  if (input.amountKobo <= 0n) {
    throw new LedgerError('INVALID_AMOUNT', 'Transfer amount must be positive.');
  }
  const postings: Posting[] = [
    {
      accountCode: PROVIDER_BALANCE,
      direction: 'DEBIT',
      amountKobo: input.amountKobo,
      currency: input.currency,
    },
    {
      accountCode: input.collectionAccountCode,
      direction: 'CREDIT',
      amountKobo: input.amountKobo,
      currency: input.currency,
    },
  ];

  return buildJournal({
    kind: 'TRANSFER_REVERSED',
    reference: input.reference,
    occurredAt: input.occurredAt,
    currency: input.currency,
    postings,
    metadata: { splitRunId: input.splitRunId, ruleId: input.ruleId },
  });
}

/**
 * Actual provider fee differed from the estimate recorded at initiation.
 * Positive delta (actual > estimate): extra fee expense, less provider balance.
 * Negative delta: refund the over-estimate back to provider balance.
 */
export function feeAdjustmentJournal(input: {
  reference: string;
  occurredAt: Date;
  providerFeeDeltaKobo: bigint;
  transferId: string;
  currency: Currency;
}): JournalDraft {
  if (input.providerFeeDeltaKobo === 0n) {
    throw new LedgerError('INVALID_FEE', 'Fee adjustment must be non-zero.');
  }
  const absolute = input.providerFeeDeltaKobo < 0n ? -input.providerFeeDeltaKobo : input.providerFeeDeltaKobo;
  const feeIsHigher = input.providerFeeDeltaKobo > 0n;
  const postings: Posting[] = [
    {
      accountCode: feeIsHigher ? PROVIDER_FEE_EXPENSE : PROVIDER_BALANCE,
      direction: 'DEBIT',
      amountKobo: absolute,
      currency: input.currency,
    },
    {
      accountCode: feeIsHigher ? PROVIDER_BALANCE : PROVIDER_FEE_EXPENSE,
      direction: 'CREDIT',
      amountKobo: absolute,
      currency: input.currency,
    },
  ];
  return buildJournal({
    kind: 'FEE_ADJUSTMENT',
    reference: input.reference,
    occurredAt: input.occurredAt,
    currency: input.currency,
    postings,
    metadata: { transferId: input.transferId },
  });
}

/** Corrections are always a mirrored entry, never an edit. */
export function reversalJournal(
  original: JournalDraft,
  reference: string,
  occurredAt: Date,
): JournalDraft {
  return buildJournal({
    kind: 'REVERSAL',
    reference,
    occurredAt,
    currency: original.currency,
    postings: original.postings.map((posting) => ({
      ...posting,
      direction: posting.direction === 'DEBIT' ? 'CREDIT' : 'DEBIT',
    })),
    metadata: { reverses: original.reference },
  });
}

export function balanceOf(type: LedgerAccountType, postings: readonly Posting[]): bigint {
  const { debits, credits } = totals(postings);
  return type === 'ASSET' || type === 'EXPENSE' ? debits - credits : credits - debits;
}
