import { describe, expect, it } from 'vitest';
import { toCsv } from './csv';

describe('toCsv', () => {
  it('renders a header and one row per transaction with kobo as an integer', () => {
    const csv = toCsv([
      {
        date: new Date('2026-12-10T09:00:00Z'),
        type: 'PAY_IN',
        direction: 'CREDIT',
        reference: 'va-1',
        description: 'Salary from ADA OBI',
        amountKobo: 60_000_000n,
        status: 'RECEIVED',
      },
    ]);

    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('date,type,direction,reference,description,amount_kobo,status');
    expect(lines[1]).toContain('"2026-12-10T09:00:00.000Z"');
    expect(lines[1]).toContain('"60000000"');
    expect(lines[1]).toContain('"Salary from ADA OBI"');
  });

  it('escapes quotes and neutralises formula injection', () => {
    const csv = toCsv([
      {
        date: new Date('2026-12-10T09:00:00Z'),
        type: 'TRANSFER',
        direction: 'DEBIT',
        reference: 'ps_tr_1',
        description: '=HYPERLINK("http://evil")',
        amountKobo: 100n,
        status: 'SUCCEEDED',
      },
    ]);

    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
  });
});
