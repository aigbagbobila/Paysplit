import { describe, expect, it } from 'vitest';
import {
  balanceOf,
  buildJournal,
  collectionAccountCode,
  LedgerError,
  payInJournal,
  PROVIDER_BALANCE,
  PROVIDER_FEE_EXPENSE,
  reversalJournal,
  savingsAccountCode,
  savingsAllocationJournal,
  totals,
  transferFailedJournal,
  transferInitiatedJournal,
  transferReversedJournal,
  type Posting,
} from './postings';

const at = new Date('2026-12-10T09:00:00Z');
const collection = collectionAccountCode('user_1');
const savings = savingsAccountCode('user_1', 'wallet_1');

function netByAccount(postings: readonly Posting[]): Map<string, bigint> {
  const result = new Map<string, bigint>();
  for (const posting of postings) {
    const signed = posting.direction === 'DEBIT' ? posting.amountKobo : -posting.amountKobo;
    result.set(posting.accountCode, (result.get(posting.accountCode) ?? 0n) + signed);
  }
  return result;
}

describe('payInJournal', () => {
  it('credits the user gross and books the inbound fee', () => {
    const journal = payInJournal({
      reference: 'payin:1',
      payInId: '1',
      occurredAt: at,
      grossKobo: 60_000_000n,
      providerFeeKobo: 1_200_000n,
      netKobo: 58_800_000n,
      collectionAccountCode: collection,
      currency: 'NGN',
    });

    expect(totals(journal.postings)).toEqual({ debits: 60_000_000n, credits: 60_000_000n });
    expect(netByAccount(journal.postings).get(PROVIDER_BALANCE)).toBe(58_800_000n);
    expect(netByAccount(journal.postings).get(PROVIDER_FEE_EXPENSE)).toBe(1_200_000n);
    expect(netByAccount(journal.postings).get(collection)).toBe(-60_000_000n);
  });

  it('omits a zero fee line', () => {
    const journal = payInJournal({
      reference: 'payin:2',
      payInId: '2',
      occurredAt: at,
      grossKobo: 500_000n,
      providerFeeKobo: 0n,
      netKobo: 500_000n,
      collectionAccountCode: collection,
      currency: 'NGN',
    });
    expect(journal.postings).toHaveLength(2);
  });

  it('rejects a net + fee that does not equal gross', () => {
    expect(() =>
      payInJournal({
        reference: 'payin:3',
        payInId: '3',
        occurredAt: at,
        grossKobo: 100n,
        providerFeeKobo: 1n,
        netKobo: 100n,
        collectionAccountCode: collection,
        currency: 'NGN',
      }),
    ).toThrow(LedgerError);
  });
});

describe('savingsAllocationJournal', () => {
  it('moves kobo from collection to savings without touching the provider', () => {
    const journal = savingsAllocationJournal({
      reference: 'splititem:run1:rule4',
      splitRunId: 'run1',
      occurredAt: at,
      amountKobo: 20_000_000n,
      collectionAccountCode: collection,
      savingsAccountCode: savings,
      currency: 'NGN',
    });
    expect(totals(journal.postings)).toEqual({ debits: 20_000_000n, credits: 20_000_000n });
    expect(netByAccount(journal.postings).get(savings)).toBe(-20_000_000n);
    expect(netByAccount(journal.postings).get(collection)).toBe(20_000_000n);
  });
});

describe('transfer journals', () => {
  const initiated = () =>
    transferInitiatedJournal({
      reference: 'splititem:run1:rule2',
      splitRunId: 'run1',
      ruleId: 'rule2',
      occurredAt: at,
      amountKobo: 10_000_000n,
      providerFeeKobo: 250_000n,
      collectionAccountCode: collection,
      currency: 'NGN',
    });

  it('debits principal + fee from the provider balance at initiation', () => {
    const journal = initiated();
    expect(totals(journal.postings)).toEqual({ debits: 10_250_000n, credits: 10_250_000n });
    const net = netByAccount(journal.postings);
    expect(net.get(collection)).toBe(-10_000_000n);
    expect(net.get(PROVIDER_FEE_EXPENSE)).toBe(250_000n);
    expect(net.get(PROVIDER_BALANCE)).toBe(-10_250_000n);
  });

  it('returns principal and fee on terminal failure', () => {
    const failed = transferFailedJournal({
      reference: 'splititem:run1:rule2:failed',
      splitRunId: 'run1',
      ruleId: 'rule2',
      occurredAt: at,
      amountKobo: 10_000_000n,
      providerFeeKobo: 250_000n,
      collectionAccountCode: collection,
      currency: 'NGN',
    });
    const combined = netByAccount([...initiated().postings, ...failed.postings]);
    for (const account of [collection, PROVIDER_BALANCE, PROVIDER_FEE_EXPENSE]) {
      expect(combined.get(account)).toBe(0n);
    }
    expect(balanceOf('LIABILITY', [...initiated().postings, ...failed.postings])).toBe(0n);
  });

  it('returns only the principal on a bank reversal, keeping the fee spent', () => {
    const reversed = transferReversedJournal({
      reference: 'splititem:run1:rule2:reversed',
      splitRunId: 'run1',
      ruleId: 'rule2',
      occurredAt: at,
      amountKobo: 10_000_000n,
      providerFeeKobo: 250_000n,
      collectionAccountCode: collection,
      currency: 'NGN',
    });
    const combined = netByAccount([...initiated().postings, ...reversed.postings]);
    expect(combined.get(collection)).toBe(0n);
    expect(combined.get(PROVIDER_BALANCE)).toBe(-250_000n);
    expect(combined.get(PROVIDER_FEE_EXPENSE)).toBe(250_000n);
  });
});

describe('buildJournal guards', () => {
  const base = {
    kind: 'PAY_IN' as const,
    reference: 'x',
    occurredAt: at,
    currency: 'NGN' as const,
    postings: [
      { accountCode: 'a', direction: 'DEBIT' as const, amountKobo: 100n, currency: 'NGN' as const },
      { accountCode: 'b', direction: 'CREDIT' as const, amountKobo: 100n, currency: 'NGN' as const },
    ],
  };

  it('accepts a balanced entry', () => {
    expect(() => buildJournal(base)).not.toThrow();
  });

  it('rejects an unbalanced entry', () => {
    expect(() =>
      buildJournal({ ...base, postings: [base.postings[0]!, { ...base.postings[1]!, amountKobo: 99n }] }),
    ).toThrow(LedgerError);
  });

  it('rejects zero, negative and mixed-currency postings', () => {
    expect(() =>
      buildJournal({ ...base, postings: [base.postings[0]!, { ...base.postings[1]!, amountKobo: 0n }] }),
    ).toThrow(LedgerError);
    expect(() =>
      buildJournal({
        ...base,
        postings: [base.postings[0]!, { ...base.postings[1]!, currency: 'USD' as never }],
      }),
    ).toThrow(LedgerError);
  });

  it('rejects a one-sided entry and a blank reference', () => {
    expect(() => buildJournal({ ...base, postings: [base.postings[0]!] })).toThrow(LedgerError);
    expect(() => buildJournal({ ...base, reference: '   ' })).toThrow(LedgerError);
  });

  it('reverses with a mirrored entry that nets to zero', () => {
    const original = buildJournal(base);
    const reversal = reversalJournal(original, 'x:reversal', at);
    const net = netByAccount([...original.postings, ...reversal.postings]);
    expect(net.get('a')).toBe(0n);
    expect(net.get('b')).toBe(0n);
  });
});
