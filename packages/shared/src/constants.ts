import type { Currency } from './money';

export const CURRENCY: Currency = 'NGN';

/** HePaid rejects transfers below 100 kobo (₦1). */
export const MIN_TRANSFER_KOBO = 100n;
/** HePaid caps a single transfer at 10,000,000,000 kobo (₦100m). */
export const MAX_TRANSFER_KOBO = 10_000_000_000n;

/** 100% expressed in basis points. */
export const MAX_PERCENT_BPS = 10_000;
export const BPS_DIVISOR = 10_000n;

export const SPLIT_CURRENCY: Currency = CURRENCY;
