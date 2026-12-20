import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  allocate,
  SplitAllocationError,
  validateSplitRules,
  type AllocationRule,
  type PercentSplitRule,
} from './allocation';

const fixed = (
  id: string,
  priority: number,
  fixedAmountKobo: bigint,
  destinationType: 'BENEFICIARY' | 'SAVINGS' = 'BENEFICIARY',
): AllocationRule => ({
  id,
  priority,
  kind: 'FIXED',
  fixedAmountKobo,
  destinationType,
});

const percent = (
  id: string,
  priority: number,
  percentBps: number,
  destinationType: 'BENEFICIARY' | 'SAVINGS' = 'BENEFICIARY',
): PercentSplitRule => ({ id, priority, kind: 'PERCENT', percentBps, destinationType });

describe('validateSplitRules', () => {
  it('accepts a normal salary plan', () => {
    expect(
      validateSplitRules([
        percent('x', 1, 1000),
        fixed('mum', 2, 10_000_000n),
        fixed('bro', 3, 5_000_000n),
        percent('savings', 4, 2000, 'SAVINGS'),
      ]),
    ).toEqual([]);
  });

  it('rejects an empty plan', () => {
    expect(validateSplitRules([]).map((i) => i.code)).toContain('NO_RULES');
  });

  it('rejects percentages over 100%', () => {
    const codes = validateSplitRules([percent('a', 1, 6000), percent('b', 2, 5000)]).map(
      (i) => i.code,
    );
    expect(codes).toContain('PERCENT_TOTAL_EXCEEDS_100');
  });

  it('rejects fixed amounts below the provider minimum', () => {
    const codes = validateSplitRules([fixed('a', 1, 99n)]).map((i) => i.code);
    expect(codes).toContain('FIXED_BELOW_MINIMUM');
  });

  it('rejects duplicate priorities', () => {
    const codes = validateSplitRules([fixed('a', 1, 100n), fixed('b', 1, 100n)]).map(
      (i) => i.code,
    );
    expect(codes).toContain('DUPLICATE_PRIORITY');
  });

  it('ignores disabled rules', () => {
    expect(
      validateSplitRules([{ ...percent('a', 1, 10000), enabled: false }, fixed('b', 2, 100n)]),
    ).toEqual([]);
  });
});

describe('allocate', () => {
  it('matches the worked example from the brief', () => {
    // ₦600,000 salary: 10% to X, ₦100,000 to Mother, ₦50,000 to Brother, ₦200,000 savings.
    const result = allocate(60_000_000n, [
      percent('x', 1, 1000),
      fixed('mother', 2, 10_000_000n),
      fixed('brother', 3, 5_000_000n),
      fixed('savings', 4, 20_000_000n, 'SAVINGS'),
    ]);

    expect(result.lines.map((l) => l.amountKobo)).toEqual([
      6_000_000n,
      10_000_000n,
      5_000_000n,
      20_000_000n,
    ]);
    expect(result.allocatedKobo).toBe(41_000_000n);
    expect(result.remainderKobo).toBe(19_000_000n);
    expect(result.lines.every((l) => l.status === 'FUNDED')).toBe(true);
  });

  it('allocates rounding kobo by largest remainder then priority', () => {
    // 50/50 of ₦1,010.01 cannot split evenly: the extra kobo goes to the
    // higher priority. Both shares stay above the ₦1 provider minimum.
    const result = allocate(101_001n, [percent('first', 1, 5000), percent('second', 2, 5000)]);
    expect(result.lines.map((l) => l.amountKobo)).toEqual([50_501n, 50_500n]);
    expect(result.remainderKobo).toBe(0n);
  });

  it('leaves the whole pay-in untouched when every share is below ₦1', () => {
    const result = allocate(101n, [percent('first', 1, 5000), percent('second', 2, 5000)]);
    expect(result.lines.map((l) => l.amountKobo)).toEqual([0n, 0n]);
    expect(result.lines.every((l) => l.skipReason === 'BELOW_MINIMUM')).toBe(true);
    expect(result.remainderKobo).toBe(101n);
  });

  it('breaks equal remainders by priority', () => {
    const result = allocate(1_001n, [
      percent('low', 2, 3333),
      percent('high', 1, 3333),
      percent('mid', 3, 3333),
    ]);
    const byId = new Map(result.lines.map((l) => [l.ruleId, l.amountKobo]));
    // Only one kobo is distributable (pool 1000, floors 999) and it goes to
    // the highest priority among equal remainders.
    expect(byId.get('high')).toBe(334n);
    expect(byId.get('low')).toBe(333n);
    expect(byId.get('mid')).toBe(333n);
    expect(result.remainderKobo).toBe(1n);
  });

  it('keeps the unallocated remainder when percentages do not add to 100%', () => {
    const result = allocate(10_000n, [percent('tithe', 1, 1000)]);
    expect(result.allocatedKobo).toBe(1_000n);
    expect(result.remainderKobo).toBe(9_000n);
    expect(result.warnings.map((w) => w.code)).toContain('UNDER_ALLOCATED');
  });

  it('pays full rules by priority and skips the rest when the pay-in is short', () => {
    const result = allocate(3_000n, [fixed('a', 1, 2_000n), fixed('b', 2, 2_000n)]);
    expect(result.lines[0]).toMatchObject({ ruleId: 'a', amountKobo: 2_000n, status: 'FUNDED' });
    expect(result.lines[1]).toMatchObject({
      ruleId: 'b',
      amountKobo: 0n,
      status: 'SKIPPED',
      skipReason: 'INSUFFICIENT_FUNDS',
    });
    expect(result.allocatedKobo).toBe(2_000n);
    expect(result.remainderKobo).toBe(1_000n);
    expect(result.warnings.map((w) => w.code)).toContain('OVER_ALLOCATED');
  });

  it('skips a rule the balance cannot cover instead of deducting part of it', () => {
    const result = allocate(10_000n, [
      fixed('rent', 1, 5_000n),
      fixed('school', 2, 8_000n),
    ]);
    expect(result.lines[0]).toMatchObject({ ruleId: 'rent', amountKobo: 5_000n, status: 'FUNDED' });
    expect(result.lines[1]).toMatchObject({
      ruleId: 'school',
      requestedKobo: 8_000n,
      amountKobo: 0n,
      status: 'SKIPPED',
      skipReason: 'INSUFFICIENT_FUNDS',
    });
    expect(result.allocatedKobo).toBe(5_000n);
    expect(result.remainderKobo).toBe(5_000n);
  });

  it('deducts nothing when the first rule is out of reach', () => {
    const result = allocate(10_000n, [fixed('rent', 1, 15_000n), percent('mum', 2, 1000)]);
    expect(result.lines.map((line) => line.status)).toEqual(['SKIPPED', 'SKIPPED']);
    expect(result.lines.every((line) => line.skipReason === 'INSUFFICIENT_FUNDS')).toBe(true);
    expect(result.allocatedKobo).toBe(0n);
    expect(result.remainderKobo).toBe(10_000n);
  });

  it('skips a rule that is below the provider minimum', () => {
    const result = allocate(150n, [fixed('a', 1, 100n), fixed('b', 2, 100n)]);
    expect(result.lines[0]).toMatchObject({ amountKobo: 100n, status: 'FUNDED' });
    expect(result.lines[1]).toMatchObject({
      amountKobo: 0n,
      status: 'SKIPPED',
      skipReason: 'INSUFFICIENT_FUNDS',
    });
    expect(result.remainderKobo).toBe(50n);
  });

  it('skips a percentage that floors below ₦1', () => {
    const result = allocate(10_000n, [percent('dust', 1, 1)]);
    expect(result.lines[0]).toMatchObject({
      amountKobo: 0n,
      status: 'SKIPPED',
      skipReason: 'BELOW_MINIMUM',
    });
    expect(result.remainderKobo).toBe(10_000n);
  });

  it('keeps paying lower rules after a dust percentage was skipped', () => {
    const result = allocate(10_000n, [percent('dust', 1, 1), fixed('rent', 2, 5_000n)]);
    expect(result.lines[0]).toMatchObject({ status: 'SKIPPED', skipReason: 'BELOW_MINIMUM' });
    expect(result.lines[1]).toMatchObject({ status: 'FUNDED', amountKobo: 5_000n });
    expect(result.allocatedKobo).toBe(5_000n);
  });

  it('never spends more than the available balance', () => {
    const result = allocate(10_000n, [fixed('a', 1, 6_000n), fixed('b', 2, 6_000n)], 7_000n);
    expect(result.allocatedKobo).toBe(6_000n);
    expect(result.lines[1]?.status).toBe('SKIPPED');
    expect(result.remainderKobo).toBe(4_000n);

    const tooSmall = allocate(10_000n, [fixed('a', 1, 6_000n)], 4_000n);
    expect(tooSmall.allocatedKobo).toBe(0n);
    expect(tooSmall.remainderKobo).toBe(10_000n);
  });

  it('rejects invalid rules', () => {
    expect(() => allocate(1_000n, [])).toThrow(SplitAllocationError);
    expect(() => allocate(0n, [fixed('a', 1, 100n)])).toThrow(SplitAllocationError);
    expect(() => allocate(-1n, [fixed('a', 1, 100n)])).toThrow(SplitAllocationError);
  });
});

describe('allocation invariants (property)', () => {
  const ruleSpec = fc.array(
    fc.oneof(
      fc.record({
        kind: fc.constant('FIXED' as const),
        amount: fc.bigInt({ min: 100n, max: 5_000_000n }),
        destination: fc.constantFrom('BENEFICIARY' as const, 'SAVINGS' as const),
      }),
      fc.record({
        kind: fc.constant('PERCENT' as const),
        bps: fc.integer({ min: 1, max: 1600 }),
        destination: fc.constantFrom('BENEFICIARY' as const, 'SAVINGS' as const),
      }),
    ),
    { minLength: 1, maxLength: 6 },
  );

  const scenario = fc.record({
    gross: fc.bigInt({ min: 1n, max: 100_000_000n }),
    specs: ruleSpec,
  });

  it('sum(parts) + remainder == gross, and no rule overspends', () => {
    fc.assert(
      fc.property(scenario, ({ gross, specs }) => {
        const rules: AllocationRule[] = specs.map((spec, index): AllocationRule =>
          spec.kind === 'FIXED'
            ? {
                id: `r${index}`,
                priority: index + 1,
                kind: 'FIXED',
                fixedAmountKobo: spec.amount,
                destinationType: spec.destination,
              }
            : {
                id: `r${index}`,
                priority: index + 1,
                kind: 'PERCENT',
                percentBps: spec.bps,
                destinationType: spec.destination,
              },
        );

        const result = allocate(gross, rules);
        const lineTotal = result.lines.reduce((total, line) => total + line.amountKobo, 0n);

        expect(result.allocatedKobo).toBe(lineTotal);
        expect(result.allocatedKobo + result.remainderKobo).toBe(gross);
        expect(result.remainderKobo >= 0n).toBe(true);
        expect(result.allocatedKobo <= gross).toBe(true);

        let halted = false;
        for (const line of result.lines) {
          expect(line.requestedKobo >= 0n).toBe(true);
          if (halted) {
            // Once the balance cannot cover a rule, no later rule may receive money.
            expect(line.status).toBe('SKIPPED');
            expect(line.skipReason).toBe('INSUFFICIENT_FUNDS');
            expect(line.amountKobo).toBe(0n);
            continue;
          }
          if (line.status === 'FUNDED') {
            // Rules are paid exactly or not at all.
            expect(line.amountKobo).toBe(line.requestedKobo);
            expect(line.amountKobo >= 100n).toBe(true);
            continue;
          }
          expect(line.amountKobo).toBe(0n);
          expect(['ZERO_AMOUNT', 'BELOW_MINIMUM', 'INSUFFICIENT_FUNDS']).toContain(
            line.skipReason,
          );
          if (line.skipReason === 'INSUFFICIENT_FUNDS') halted = true;
        }

        for (const line of result.lines) {
          if (line.kind !== 'PERCENT') continue;
          const rule = rules.find((r) => r.id === line.ruleId) as PercentSplitRule;
          // Never more than 1 kobo above the exact share.
          expect(line.amountKobo * 10_000n <= gross * BigInt(rule.percentBps) + 10_000n).toBe(
            true,
          );
        }
      }),
      { numRuns: 500 },
    );
  });
});
