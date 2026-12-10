/**
 * Money is always integer minor units (kobo for NGN). Floats are never used,
 * stored or accepted. Serialised form keeps the integer as a string so it
 * survives JSON without precision loss.
 */

export const CURRENCIES = ['NGN'] as const;
export type Currency = (typeof CURRENCIES)[number];
export const DEFAULT_CURRENCY: Currency = 'NGN';

export type MoneyErrorCode = 'INVALID_AMOUNT' | 'INVALID_MINOR' | 'CURRENCY_MISMATCH' | 'INVALID_FACTOR';

export class MoneyError extends Error {
  constructor(
    readonly code: MoneyErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'MoneyError';
  }
}

export interface MoneyJSON {
  /** Integer minor units as a decimal string. */
  amount: string;
  currency: Currency;
}

function assertCurrency(currency: string): asserts currency is Currency {
  if (!(CURRENCIES as readonly string[]).includes(currency)) {
    throw new MoneyError('CURRENCY_MISMATCH', `Unsupported currency: ${currency}`);
  }
}

export class Money {
  private constructor(
    private readonly _minor: bigint,
    private readonly _currency: Currency,
  ) {}

  static fromMinor(
    value: bigint | number | string,
    currency: Currency = DEFAULT_CURRENCY,
  ): Money {
    assertCurrency(currency);
    let minor: bigint;
    if (typeof value === 'bigint') {
      minor = value;
    } else if (typeof value === 'number') {
      if (!Number.isSafeInteger(value)) {
        throw new MoneyError('INVALID_MINOR', 'Minor units must be a safe integer');
      }
      minor = BigInt(value);
    } else {
      if (!/^-?\d+$/.test(value.trim())) {
        throw new MoneyError('INVALID_MINOR', `Minor units must be an integer string, got "${value}"`);
      }
      minor = BigInt(value.trim());
    }
    return new Money(minor, currency);
  }

  /** Parse a human amount such as "600,000.50" into kobo. */
  static parse(value: string | number, currency: Currency = DEFAULT_CURRENCY): Money {
    assertCurrency(currency);
    const raw = typeof value === 'number' ? value.toString() : value;
    const cleaned = raw.replace(/[\s,_₦]/g, '');
    const match = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
    if (!match) {
      throw new MoneyError('INVALID_AMOUNT', `Cannot parse amount "${raw}" (max 2 decimal places)`);
    }
    const negative = match[1] === '-';
    const whole = BigInt(match[2] ?? '0');
    const fraction = BigInt((match[3] ?? '').padEnd(2, '0'));
    const minor = whole * 100n + fraction;
    return new Money(negative ? -minor : minor, currency);
  }

  static zero(currency: Currency = DEFAULT_CURRENCY): Money {
    return new Money(0n, currency);
  }

  get minor(): bigint {
    return this._minor;
  }

  get currency(): Currency {
    return this._currency;
  }

  get isZero(): boolean {
    return this._minor === 0n;
  }

  get isNegative(): boolean {
    return this._minor < 0n;
  }

  private assertSame(other: Money): void {
    if (other.currency !== this._currency) {
      throw new MoneyError('CURRENCY_MISMATCH', `Cannot combine ${this._currency} with ${other.currency}`);
    }
  }

  add(other: Money): Money {
    this.assertSame(other);
    return new Money(this._minor + other._minor, this._currency);
  }

  subtract(other: Money): Money {
    this.assertSame(other);
    return new Money(this._minor - other._minor, this._currency);
  }

  multiply(factor: bigint): Money {
    return new Money(this._minor * factor, this._currency);
  }

  equals(other: Money): boolean {
    return this._currency === other.currency && this._minor === other._minor;
  }

  compare(other: Money): -1 | 0 | 1 {
    this.assertSame(other);
    if (this._minor === other._minor) return 0;
    return this._minor < other._minor ? -1 : 1;
  }

  toJSON(): MoneyJSON {
    return { amount: this._minor.toString(), currency: this._currency };
  }

  /** e.g. "NGN 600000" — unambiguous, used in logs and tests. */
  toString(): string {
    return `${this._currency} ${this._minor.toString()}`;
  }

  /** Display only, e.g. "₦5,000.00". Never parse this back. */
  format(): string {
    return formatKobo(this._minor, this._currency);
  }
}

export function formatKobo(minor: bigint, currency: Currency = DEFAULT_CURRENCY): string {
  const negative = minor < 0n;
  const absolute = negative ? -minor : minor;
  const whole = (absolute / 100n).toString();
  const fraction = (absolute % 100n).toString().padStart(2, '0');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const symbol = currency === 'NGN' ? '₦' : '';
  return `${negative ? '-' : ''}${symbol}${grouped}.${fraction}`;
}

export function sumMinor(amounts: readonly bigint[]): bigint {
  return amounts.reduce((total, amount) => total + amount, 0n);
}
