import { describe, expect, it } from 'vitest';
import { Money, MoneyError, formatKobo } from './money';

describe('Money', () => {
  it('parses naira amounts into exact kobo', () => {
    expect(Money.parse('600,000').minor).toBe(60_000_000n);
    expect(Money.parse('₦1,234.5').minor).toBe(123_450n);
    expect(Money.parse('0.01').minor).toBe(1n);
    expect(Money.parse('  12 345.67 ').minor).toBe(1_234_567n);
    expect(Money.parse('-5.00').minor).toBe(-500n);
  });

  it('rejects more than two decimal places and junk', () => {
    expect(() => Money.parse('1.234')).toThrow(MoneyError);
    expect(() => Money.parse('abc')).toThrow(MoneyError);
    expect(() => Money.parse('1..2')).toThrow(MoneyError);
  });

  it('refuses unsafe numbers for minor units', () => {
    expect(() => Money.fromMinor(1.5)).toThrow(MoneyError);
    expect(() => Money.fromMinor(Number.MAX_SAFE_INTEGER + 1)).toThrow(MoneyError);
    expect(Money.fromMinor('9007199254740993').minor).toBe(9_007_199_254_740_993n);
  });

  it('keeps precision beyond Number.MAX_SAFE_INTEGER', () => {
    const big = Money.fromMinor('9007199254740993');
    expect(big.add(Money.fromMinor(1n)).minor).toBe(9_007_199_254_740_994n);
  });

  it('adds and subtracts only same-currency money', () => {
    const a = Money.fromMinor(1_000n);
    const b = Money.fromMinor(250n);
    expect(a.add(b).minor).toBe(1_250n);
    expect(a.subtract(b).minor).toBe(750n);
    expect(a.isZero).toBe(false);
    expect(Money.zero().isZero).toBe(true);
    expect(a.isNegative).toBe(false);
  });

  it('formats kobo for display', () => {
    expect(formatKobo(60_000_000n)).toBe('₦600,000.00');
    expect(formatKobo(5n)).toBe('₦0.05');
    expect(formatKobo(-123_456n)).toBe('-₦1,234.56');
    expect(formatKobo(0n)).toBe('₦0.00');
  });

  it('serialises minor units as strings', () => {
    expect(JSON.parse(JSON.stringify(Money.fromMinor(600_000n)))).toEqual({
      amount: '600000',
      currency: 'NGN',
    });
  });
});
