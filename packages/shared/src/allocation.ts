import { BPS_DIVISOR, MAX_PERCENT_BPS, MIN_TRANSFER_KOBO } from './constants';

export type DestinationType = 'BENEFICIARY' | 'SAVINGS';
export type RuleKind = 'FIXED' | 'PERCENT';

export interface FixedSplitRule {
  id: string;
  priority: number;
  kind: 'FIXED';
  fixedAmountKobo: bigint;
  destinationType: DestinationType;
  enabled?: boolean;
}

export interface PercentSplitRule {
  id: string;
  priority: number;
  kind: 'PERCENT';
  /** Basis points of the gross pay-in. 10% = 1000, 100% = 10000. */
  percentBps: number;
  destinationType: DestinationType;
  enabled?: boolean;
}

export type AllocationRule = FixedSplitRule | PercentSplitRule;

export type ValidationIssueCode =
  | 'NO_RULES'
  | 'INVALID_PRIORITY'
  | 'DUPLICATE_PRIORITY'
  | 'PERCENT_TOTAL_EXCEEDS_100'
  | 'INVALID_PERCENT'
  | 'FIXED_BELOW_MINIMUM'
  | 'INVALID_AMOUNT';

export interface ValidationIssue {
  code: ValidationIssueCode;
  message: string;
  ruleId?: string;
}

export class SplitAllocationError extends Error {
  constructor(
    message: string,
    readonly issues: ValidationIssue[],
  ) {
    super(message);
    this.name = 'SplitAllocationError';
  }
}

export type AllocationLineStatus = 'FUNDED' | 'PARTIAL' | 'SKIPPED';
export type SkipReason = 'BELOW_MINIMUM' | 'INSUFFICIENT_FUNDS' | 'ZERO_AMOUNT';

export interface AllocationLine {
  ruleId: string;
  priority: number;
  kind: RuleKind;
  destinationType: DestinationType;
  /** What the rule asked for before the funding cap. */
  requestedKobo: bigint;
  /** What will actually be sent / moved. Zero when skipped. */
  amountKobo: bigint;
  status: AllocationLineStatus;
  skipReason?: SkipReason;
}

export type AllocationWarningCode = 'OVER_ALLOCATED' | 'UNDER_ALLOCATED' | 'ROUNDING_ADJUSTED';

export interface AllocationWarning {
  code: AllocationWarningCode;
  message: string;
}

export interface AllocationResult {
  grossKobo: bigint;
  requestedKobo: bigint;
  allocatedKobo: bigint;
  /** Stays in the collection account. Always gross - allocated. */
  remainderKobo: bigint;
  lines: AllocationLine[];
  warnings: AllocationWarning[];
}

function enabledRules(rules: readonly AllocationRule[]): AllocationRule[] {
  return rules.filter((rule) => rule.enabled !== false);
}

function sortByPriority(a: AllocationRule, b: AllocationRule): number {
  return a.priority - b.priority;
}

/**
 * Rules are valid when percentages are of gross and total <= 100%, fixed
 * amounts respect the provider minimum, and priorities are unique.
 */
export function validateSplitRules(rules: readonly AllocationRule[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const active = enabledRules(rules);

  if (active.length === 0) {
    issues.push({ code: 'NO_RULES', message: 'Add at least one destination rule.' });
    return issues;
  }

  const seenPriorities = new Map<number, string>();
  let percentTotal = 0;

  for (const rule of active) {
    if (!Number.isInteger(rule.priority) || rule.priority < 1) {
      issues.push({
        code: 'INVALID_PRIORITY',
        ruleId: rule.id,
        message: 'Priority must be a positive integer.',
      });
    }
    const clash = seenPriorities.get(rule.priority);
    if (clash) {
      issues.push({
        code: 'DUPLICATE_PRIORITY',
        ruleId: rule.id,
        message: `Priority ${rule.priority} is already used by rule ${clash}.`,
      });
    } else {
      seenPriorities.set(rule.priority, rule.id);
    }

    if (rule.kind === 'FIXED') {
      if (rule.fixedAmountKobo < MIN_TRANSFER_KOBO) {
        issues.push({
          code: 'FIXED_BELOW_MINIMUM',
          ruleId: rule.id,
          message: `Fixed amounts must be at least ${MIN_TRANSFER_KOBO.toString()} kobo (₦1).`,
        });
      }
    } else {
      const bps = rule.percentBps;
      if (!Number.isInteger(bps) || bps <= 0 || bps > MAX_PERCENT_BPS) {
        issues.push({
          code: 'INVALID_PERCENT',
          ruleId: rule.id,
          message: 'Percentage must be between 0.01% and 100%.',
        });
      } else {
        percentTotal += bps;
      }
    }
  }

  if (percentTotal > MAX_PERCENT_BPS) {
    issues.push({
      code: 'PERCENT_TOTAL_EXCEEDS_100',
      message: 'Percentages cannot add up to more than 100% of the salary.',
    });
  }

  return issues;
}

/**
 * Percentages are of the GROSS pay-in. Percentage kobo are floored and the
 * kobo lost to flooring are handed out by largest remainder (tie-break:
 * lower priority) without pushing any rule more than 1 kobo above its exact
 * share. Fixed amounts are exact.
 *
 * Funding then happens strictly by priority: a full item, then at most one
 * partial item if the remaining balance still covers the provider minimum,
 * then skipped items. Anything unspent stays in the collection account.
 */
export function allocate(
  grossKobo: bigint,
  rules: readonly AllocationRule[],
  availableKobo: bigint = grossKobo,
): AllocationResult {
  if (grossKobo <= 0n) {
    throw new SplitAllocationError('Gross pay-in must be positive.', [
      { code: 'INVALID_AMOUNT', message: 'Gross pay-in must be greater than zero.' },
    ]);
  }
  if (availableKobo < 0n) {
    throw new SplitAllocationError('Available balance cannot be negative.', [
      { code: 'INVALID_AMOUNT', message: 'Available balance cannot be negative.' },
    ]);
  }

  const issues = validateSplitRules(rules);
  if (issues.length > 0) {
    throw new SplitAllocationError('Split rules are invalid.', issues);
  }

  const active = enabledRules(rules).slice().sort(sortByPriority);
  const percentRules = active.filter((rule): rule is PercentSplitRule => rule.kind === 'PERCENT');
  const percentTotal = percentRules.reduce((total, rule) => total + BigInt(rule.percentBps), 0n);

  const requested = new Map<string, bigint>();
  let fixedTotal = 0n;
  for (const rule of active) {
    if (rule.kind === 'FIXED') {
      requested.set(rule.id, rule.fixedAmountKobo);
      fixedTotal += rule.fixedAmountKobo;
    }
  }

  // Percentage pool of the gross amount: floor(gross * totalBps / 10000).
  const percentPool = (grossKobo * percentTotal) / BPS_DIVISOR;
  let flooredTotal = 0n;
  const remainders: Array<{ ruleId: string; remainder: bigint; priority: number }> = [];

  for (const rule of percentRules) {
    const exact = grossKobo * BigInt(rule.percentBps);
    const base = exact / BPS_DIVISOR;
    const remainder = exact % BPS_DIVISOR;
    requested.set(rule.id, base);
    flooredTotal += base;
    remainders.push({ ruleId: rule.id, remainder, priority: rule.priority });
  }

  // Hand out the kobo lost to flooring. Each rule receives at most one kobo,
  // so no amount can end up more than 1 kobo above its exact share.
  let distributable = percentPool - flooredTotal;
  remainders.sort((a, b) => {
    if (a.remainder === b.remainder) return a.priority - b.priority;
    return a.remainder > b.remainder ? -1 : 1;
  });

  let adjusted = false;
  for (const candidate of remainders) {
    if (distributable <= 0n) break;
    if (candidate.remainder <= 0n) continue;
    requested.set(candidate.ruleId, (requested.get(candidate.ruleId) ?? 0n) + 1n);
    distributable -= 1n;
    adjusted = true;
  }

  const requestedTotal = fixedTotal + percentPool;
  const spendable = availableKobo < grossKobo ? availableKobo : grossKobo;

  let remaining = spendable;
  let allocated = 0n;
  const lines: AllocationLine[] = [];

  for (const rule of active) {
    const wanted = requested.get(rule.id) ?? 0n;
    const base = {
      ruleId: rule.id,
      priority: rule.priority,
      kind: rule.kind,
      destinationType: rule.destinationType,
      requestedKobo: wanted,
    };

    if (wanted <= 0n) {
      lines.push({ ...base, amountKobo: 0n, status: 'SKIPPED', skipReason: 'ZERO_AMOUNT' });
      continue;
    }
    if (wanted < MIN_TRANSFER_KOBO) {
      // A tiny percentage can floor below the provider minimum: leave it in the
      // collection account rather than asking HePaid to send ₦0.50.
      lines.push({ ...base, amountKobo: 0n, status: 'SKIPPED', skipReason: 'BELOW_MINIMUM' });
      continue;
    }
    if (remaining >= wanted) {
      lines.push({ ...base, amountKobo: wanted, status: 'FUNDED' });
      remaining -= wanted;
      allocated += wanted;
      continue;
    }
    if (remaining >= MIN_TRANSFER_KOBO) {
      lines.push({ ...base, amountKobo: remaining, status: 'PARTIAL' });
      allocated += remaining;
      remaining = 0n;
      continue;
    }
    lines.push({ ...base, amountKobo: 0n, status: 'SKIPPED', skipReason: 'INSUFFICIENT_FUNDS' });
  }

  const warnings: AllocationWarning[] = [];
  if (requestedTotal > grossKobo) {
    warnings.push({
      code: 'OVER_ALLOCATED',
      message: 'Rules ask for more than this pay-in; lower priorities will be skipped or trimmed.',
    });
  } else if (requestedTotal < grossKobo) {
    warnings.push({
      code: 'UNDER_ALLOCATED',
      message: 'Some of the pay-in is not assigned to any rule and stays in your collection account.',
    });
  }
  if (adjusted) {
    warnings.push({
      code: 'ROUNDING_ADJUSTED',
      message: 'A few kobo were rounded so the percentages add up exactly.',
    });
  }

  return {
    grossKobo,
    requestedKobo: requestedTotal,
    allocatedKobo: allocated,
    remainderKobo: grossKobo - allocated,
    lines,
    warnings,
  };
}
