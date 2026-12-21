import { describe, expect, it } from 'vitest';
import {
  fromServer,
  parseDestinationKey,
  destinationKey,
  toDraft,
  toDrafts,
  ordinal,
  validateRule,
  type RuleForm,
} from './rule-builder';

function baseRule(overrides: Partial<RuleForm> = {}): RuleForm {
  return {
    key: 'k1',
    name: 'Rent',
    kind: 'FIXED',
    amount: '50000',
    percent: '',
    destinationKey: destinationKey('SAVINGS', 'wallet-1'),
    enabled: true,
    ...overrides,
  };
}

describe('split rule builder', () => {
  it('parses valid destination keys and rejects malformed ones', () => {
    expect(parseDestinationKey('BENEFICIARY:abc')).toEqual({ type: 'BENEFICIARY', id: 'abc' });
    expect(parseDestinationKey('SAVINGS:w1')).toEqual({ type: 'SAVINGS', id: 'w1' });
    expect(parseDestinationKey('OTHER:x')).toBeNull();
    expect(parseDestinationKey('SAVINGS:')).toBeNull();
    expect(parseDestinationKey('')).toBeNull();
  });

  it('validates a fixed rule in Naira with the ₦1 minimum', () => {
    expect(validateRule(baseRule())).toEqual({});
    expect(validateRule(baseRule({ name: '   ' })).name).toBeDefined();
    expect(validateRule(baseRule({ amount: '' })).amount).toBeDefined();
    expect(validateRule(baseRule({ amount: '0.50' })).amount).toBe('The smallest fixed amount is ₦1.');
    expect(validateRule(baseRule({ amount: '1.234' })).amount).toBeDefined();
    expect(validateRule(baseRule({ destinationKey: '' })).destination).toBeDefined();
  });

  it('validates a percentage rule between 0.01% and 100%', () => {
    expect(validateRule(baseRule({ kind: 'PERCENT', amount: '', percent: '10' }))).toEqual({});
    expect(validateRule(baseRule({ kind: 'PERCENT', amount: '', percent: '' })).percent).toBeDefined();
    expect(validateRule(baseRule({ kind: 'PERCENT', amount: '', percent: '0' })).percent).toBeDefined();
    expect(validateRule(baseRule({ kind: 'PERCENT', amount: '', percent: '100.01' })).percent).toBe(
      'A percentage cannot be more than 100%.',
    );
  });

  it('converts a fixed rule form into an API draft with integer kobo', () => {
    expect(toDraft(baseRule())).toEqual({
      name: 'Rent',
      kind: 'FIXED',
      destinationType: 'SAVINGS',
      enabled: true,
      savingsWalletId: 'wallet-1',
      fixedAmountKobo: '5000000',
    });
  });

  it('converts a percentage rule form into a beneficiary draft with basis points', () => {
    const draft = toDraft(
      baseRule({
        name: ' Brother ',
        kind: 'PERCENT',
        amount: '',
        percent: '7.5',
        destinationKey: destinationKey('BENEFICIARY', 'ben-1'),
      }),
    );
    expect(draft).toEqual({
      name: 'Brother',
      kind: 'PERCENT',
      destinationType: 'BENEFICIARY',
      enabled: true,
      beneficiaryId: 'ben-1',
      percentBps: 750,
    });
  });

  it('converts a whole form into drafts and allows an empty rule set', () => {
    expect(toDrafts([])).toEqual([]);
    const drafts = toDrafts([
      baseRule(),
      baseRule({ key: 'k2', kind: 'PERCENT', amount: '', percent: '10' }),
    ]);
    expect(drafts).toHaveLength(2);
    expect(toDrafts([baseRule({ amount: '' })])).toBeNull();
    expect(
      toDrafts([
        baseRule({ key: 'k1', kind: 'PERCENT', amount: '', percent: '60' }),
        baseRule({ key: 'k2', kind: 'PERCENT', amount: '', percent: '50' }),
      ]),
    ).toBeNull();
    expect(
      toDrafts([
        baseRule({ key: 'k1', kind: 'PERCENT', amount: '', percent: '60', enabled: false }),
        baseRule({ key: 'k2', kind: 'PERCENT', amount: '', percent: '50' }),
      ]),
    ).toHaveLength(2);
  });

  it('returns null drafts for invalid form values', () => {
    expect(toDraft(baseRule({ destinationKey: '' }))).toBeNull();
    expect(toDraft(baseRule({ amount: 'bad' }))).toBeNull();
    expect(toDraft(baseRule({ kind: 'PERCENT', amount: '', percent: 'bad' }))).toBeNull();
  });

  it('maps server rules back into forms without float math', () => {
    const forms = fromServer([
      {
        id: 'r1',
        name: 'Savings 10%',
        kind: 'PERCENT',
        fixedAmountKobo: null,
        percentBps: 1000,
        destinationType: 'SAVINGS',
        enabled: true,
        priority: 1,
        savingsWallet: { id: 'w1', name: 'Rent' },
        beneficiary: null,
      } as never,
      {
        id: 'r2',
        name: 'Mother',
        kind: 'FIXED',
        fixedAmountKobo: '10000000',
        percentBps: null,
        destinationType: 'BENEFICIARY',
        enabled: false,
        priority: 2,
        savingsWallet: null,
        beneficiary: { id: 'b1', label: 'Mother', maskedAccountNumber: '••••••1234' },
      } as never,
    ]);
    expect(forms[0]).toMatchObject({
      key: 'r1',
      percent: '10',
      destinationKey: 'SAVINGS:w1',
      amount: '',
    });
    expect(forms[1]).toMatchObject({
      key: 'r2',
      amount: '100000',
      destinationKey: 'BENEFICIARY:b1',
      percent: '',
      enabled: false,
    });
  });

  it('formats day ordinals', () => {
    expect(ordinal(1)).toBe('st');
    expect(ordinal(2)).toBe('nd');
    expect(ordinal(3)).toBe('rd');
    expect(ordinal(11)).toBe('th');
    expect(ordinal(22)).toBe('nd');
  });
});
