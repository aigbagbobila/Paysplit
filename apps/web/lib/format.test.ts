import { describe, expect, it } from 'vitest';
import {
  bpsFromPercentInput,
  formatKobo,
  koboToNairaInput,
  maskAccount,
  parseNairaToKobo,
  percentFromBps,
} from './format';

describe('formatKobo', () => {
  it('formats integer kobo as Naira with thousands separators', () => {
    expect(formatKobo('60000000')).toBe('₦600,000');
    expect(formatKobo('123456789')).toBe('₦1,234,567.89');
  });

  it('shows decimals only when kobo are non-zero by default', () => {
    expect(formatKobo('10000')).toBe('₦100');
    expect(formatKobo('10050')).toBe('₦100.50');
    expect(formatKobo('10000', { decimals: true })).toBe('₦100.00');
  });

  it('keeps precision for large values beyond Number safe integer', () => {
    expect(formatKobo('900719925474099301')).toBe('₦9,007,199,254,740,993.01');
  });

  it('handles zero and negatives', () => {
    expect(formatKobo(null)).toBe('₦0');
    expect(formatKobo('-2550')).toBe('-₦25.50');
  });

  it('accepts bigint input', () => {
    expect(formatKobo(60_000_000n)).toBe('₦600,000');
  });
});

describe('parseNairaToKobo', () => {
  it('parses whole and decimal Naira into integer kobo strings', () => {
    expect(parseNairaToKobo('1,500.50')).toBe('150050');
    expect(parseNairaToKobo('₦250')).toBe('25000');
    expect(parseNairaToKobo('0.01')).toBe('1');
  });

  it('rejects more than 2 decimals and non-numeric text', () => {
    expect(parseNairaToKobo('10.001')).toBeNull();
    expect(parseNairaToKobo('ten')).toBeNull();
    expect(parseNairaToKobo('-5')).toBeNull();
    expect(parseNairaToKobo('')).toBeNull();
  });

  it('round-trips with koboToNairaInput', () => {
    expect(koboToNairaInput(parseNairaToKobo('50000'))).toBe('50000');
    expect(koboToNairaInput(parseNairaToKobo('120.5'))).toBe('120.50');
  });
});

describe('percentage helpers', () => {
  it('converts percent text to basis points', () => {
    expect(bpsFromPercentInput('10')).toBe(1000);
    expect(bpsFromPercentInput('12.5%')).toBe(1250);
    expect(bpsFromPercentInput('abc')).toBeNull();
  });

  it('formats basis points as percent', () => {
    expect(percentFromBps(1000)).toBe('10%');
    expect(percentFromBps(1250)).toBe('12.5%');
    expect(percentFromBps(null)).toBe('—');
  });
});

describe('maskAccount', () => {
  it('shows only the last four digits', () => {
    expect(maskAccount('0123456789')).toBe('••••••6789');
    expect(maskAccount(null)).toBe('••••••');
  });
});
