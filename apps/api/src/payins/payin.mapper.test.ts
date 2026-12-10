import { describe, expect, it } from 'vitest';
import { mapVirtualAccountCredit, PayInMappingError } from './payin.mapper';

const event = {
  transaction: {
    id: 'txn_1',
    reference: 'va-MNFY-1',
    status: 'Succeeded',
    amountPaid: 60_000_000,
    fee: 1_200_000,
    currency: 'NGN',
    paidAt: '2026-12-10T09:00:00+00:00',
    sender: {
      accountName: 'BOLA ADE',
      accountNumber: '0123456789',
      bankCode: '057',
    },
  },
  virtualAccount: { reference: 'ps_col_user_1' },
};

describe('mapVirtualAccountCredit', () => {
  it('normalises amounts, sender and reference', () => {
    const mapped = mapVirtualAccountCredit(event);
    expect(mapped).toMatchObject({
      virtualAccountReference: 'ps_col_user_1',
      providerTransactionId: 'txn_1',
      providerReference: 'va-MNFY-1',
      grossKobo: 60_000_000,
      providerFeeKobo: 1_200_000,
      netKobo: 58_800_000,
      currency: 'NGN',
      senderName: 'BOLA ADE',
      senderAccountLast4: '6789',
      senderBankCode: '057',
    });
    expect(mapped.occurredAt.toISOString()).toBe('2026-12-10T09:00:00.000Z');
  });

  it('defaults a missing fee to zero', () => {
    const mapped = mapVirtualAccountCredit({
      ...event,
      transaction: { ...event.transaction, fee: undefined },
    });
    expect(mapped.providerFeeKobo).toBe(0);
    expect(mapped.netKobo).toBe(60_000_000);
  });

  it('rejects missing ids and bad amounts', () => {
    expect(() =>
      mapVirtualAccountCredit({
        ...event,
        transaction: { ...event.transaction, id: '' },
      }),
    ).toThrow(PayInMappingError);

    expect(() =>
      mapVirtualAccountCredit({
        ...event,
        transaction: { ...event.transaction, amountPaid: 100.5 },
      }),
    ).toThrow(PayInMappingError);

    expect(() =>
      mapVirtualAccountCredit({
        ...event,
        transaction: { ...event.transaction, fee: 70_000_000 },
      }),
    ).toThrow(PayInMappingError);
  });

  it('rejects unknown currencies and malformed payloads', () => {
    expect(() =>
      mapVirtualAccountCredit({
        ...event,
        transaction: { ...event.transaction, currency: 'USD' },
      }),
    ).toThrow(PayInMappingError);

    expect(() => mapVirtualAccountCredit(null)).toThrow(PayInMappingError);
    expect(() => mapVirtualAccountCredit({})).toThrow(PayInMappingError);
    expect(() =>
      mapVirtualAccountCredit({ ...event, virtualAccount: undefined }),
    ).toThrow(PayInMappingError);
  });
});
