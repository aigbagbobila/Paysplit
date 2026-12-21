import { ApiError, type DestinationType, type RuleDraft, type RuleKind, type SplitRule } from '@paysplit/api-client';
import {
  bpsFromPercentInput,
  formatKobo,
  koboToNairaInput,
  parseNairaToKobo,
  percentFromBps,
  percentInputFromBps,
} from '@/lib/format';

export const MIN_FIXED_KOBO = 100n;
export const MAX_PERCENT_BPS = 10_000;
export const MAX_RULES = 20;

export interface RuleForm {
  key: string;
  name: string;
  kind: RuleKind;
  /** Naira text for FIXED rules. */
  amount: string;
  /** Percent text for PERCENT rules (up to 2 decimals). */
  percent: string;
  /** `${DestinationType}:${id}` or empty. */
  destinationKey: string;
  enabled: boolean;
}

export interface RuleErrors {
  name?: string;
  amount?: string;
  percent?: string;
  destination?: string;
}

export function makeKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `rule-${String(Date.now())}-${Math.random().toString(36).slice(2)}`;
}

export function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `web-${crypto.randomUUID()}`;
  }
  return `web-${String(Date.now())}-${Math.random().toString(36).slice(2)}`;
}

export function destinationKey(type: DestinationType, id: string): string {
  return `${type}:${id}`;
}

export function parseDestinationKey(key: string): { type: DestinationType; id: string } | null {
  const separator = key.indexOf(':');
  if (separator <= 0) return null;
  const type = key.slice(0, separator);
  const id = key.slice(separator + 1);
  if (!id) return null;
  if (type !== 'SAVINGS' && type !== 'BENEFICIARY') return null;
  return { type, id };
}

export function fromServer(rules: SplitRule[]): RuleForm[] {
  return rules.map((rule) => ({
    key: rule.id,
    name: rule.name,
    kind: rule.kind,
    amount:
      rule.kind === 'FIXED' && rule.fixedAmountKobo !== null
        ? koboToNairaInput(rule.fixedAmountKobo)
        : '',
    percent:
      rule.kind === 'PERCENT' && rule.percentBps !== null
        ? percentInputFromBps(rule.percentBps)
        : '',
    destinationKey:
      rule.destinationType === 'SAVINGS' && rule.savingsWallet
        ? destinationKey('SAVINGS', rule.savingsWallet.id)
        : rule.destinationType === 'BENEFICIARY' && rule.beneficiary
          ? destinationKey('BENEFICIARY', rule.beneficiary.id)
          : '',
    enabled: rule.enabled,
  }));
}

export function emptyRule(): RuleForm {
  return {
    key: makeKey(),
    name: '',
    kind: 'PERCENT',
    amount: '',
    percent: '',
    destinationKey: '',
    enabled: true,
  };
}

export function validateRule(rule: RuleForm): RuleErrors {
  const errors: RuleErrors = {};
  const name = rule.name.trim();
  if (!name) errors.name = 'Give this rule a name.';
  else if (name.length > 60) errors.name = 'Keep the name under 60 characters.';

  if (!parseDestinationKey(rule.destinationKey)) {
    errors.destination = 'Choose a wallet or recipient.';
  }

  if (rule.kind === 'FIXED') {
    if (!rule.amount.trim()) {
      errors.amount = 'Enter an amount in Naira.';
    } else {
      const kobo = parseNairaToKobo(rule.amount);
      if (kobo === null) {
        errors.amount = 'Enter a Naira amount with at most 2 decimals.';
      } else if (BigInt(kobo) < MIN_FIXED_KOBO) {
        errors.amount = 'The smallest fixed amount is ₦1.';
      }
    }
  } else if (!rule.percent.trim()) {
    errors.percent = 'Enter a percentage.';
  } else {
    const bps = bpsFromPercentInput(rule.percent);
    if (bps === null || bps < 1) {
      errors.percent = 'Enter a percentage between 0.01 and 100.';
    } else if (bps > MAX_PERCENT_BPS) {
      errors.percent = 'A percentage cannot be more than 100%.';
    }
  }

  return errors;
}

export function toDraft(rule: RuleForm): RuleDraft | null {
  const destination = parseDestinationKey(rule.destinationKey);
  if (!destination) return null;
  const base = {
    name: rule.name.trim(),
    kind: rule.kind,
    destinationType: destination.type,
    enabled: rule.enabled,
    ...(destination.type === 'SAVINGS'
      ? { savingsWalletId: destination.id }
      : { beneficiaryId: destination.id }),
  };
  if (rule.kind === 'FIXED') {
    const kobo = parseNairaToKobo(rule.amount);
    if (kobo === null) return null;
    return { ...base, fixedAmountKobo: kobo };
  }
  const bps = bpsFromPercentInput(rule.percent);
  if (bps === null) return null;
  return { ...base, percentBps: bps };
}

export function toDrafts(rules: readonly RuleForm[]): RuleDraft[] | null {
  if (rules.length > MAX_RULES) return null;
  let percentTotalBps = 0;
  const drafts: RuleDraft[] = [];
  for (const rule of rules) {
    if (Object.keys(validateRule(rule)).length > 0) return null;
    if (rule.kind === 'PERCENT' && rule.enabled) {
      percentTotalBps += bpsFromPercentInput(rule.percent) ?? 0;
    }
    const draft = toDraft(rule);
    if (!draft) return null;
    drafts.push(draft);
  }
  if (percentTotalBps > MAX_PERCENT_BPS) return null;
  return drafts;
}

export function ordinal(day: number): string {
  if (day === 1 || day === 21) return 'st';
  if (day === 2 || day === 22) return 'nd';
  if (day === 3 || day === 23) return 'rd';
  return 'th';
}

export function describeRule(rule: SplitRule): string {
  const share =
    rule.kind === 'FIXED'
      ? formatKobo(rule.fixedAmountKobo ?? '0')
      : percentFromBps(rule.percentBps);
  const target =
    rule.destinationType === 'SAVINGS'
      ? (rule.savingsWallet?.name ?? 'Wallet')
      : rule.beneficiary
        ? `${rule.beneficiary.label} (${rule.beneficiary.maskedAccountNumber})`
        : 'Recipient';
  return `${share} → ${target}`;
}

export function apiErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Please try again.';
}
