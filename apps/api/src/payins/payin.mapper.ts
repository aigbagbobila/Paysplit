export class PayInMappingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PayInMappingError';
  }
}

export interface MappedCredit {
  virtualAccountReference: string;
  providerTransactionId: string;
  providerReference: string;
  grossKobo: number;
  providerFeeKobo: number;
  netKobo: number;
  currency: 'NGN';
  senderName: string | null;
  senderAccountLast4: string | null;
  senderBankCode: string | null;
  occurredAt: Date;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new PayInMappingError(`${field} is missing`);
  }
  return value;
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function kobo(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new PayInMappingError(`${field} must be an integer amount`);
  }
  return value;
}

/**
 * Input is the `data` object of a `virtual_account.credited` webhook.
 * Only the fields we persist are read; the provider's raw payload is never
 * trusted beyond these checks.
 */
export function mapVirtualAccountCredit(data: unknown): MappedCredit {
  if (!isRecord(data)) throw new PayInMappingError('data is missing');

  const transaction = data.transaction;
  const virtualAccount = data.virtualAccount;
  if (!isRecord(transaction)) throw new PayInMappingError('transaction is missing');
  if (!isRecord(virtualAccount)) throw new PayInMappingError('virtualAccount is missing');

  const providerTransactionId = requiredString(transaction.id, 'transaction.id');
  const virtualAccountReference = requiredString(virtualAccount.reference, 'virtualAccount.reference');
  const grossKobo = kobo(transaction.amountPaid, 'transaction.amountPaid');
  const providerFeeKobo = kobo(transaction.fee ?? 0, 'transaction.fee');

  if (grossKobo <= 0) throw new PayInMappingError('amountPaid must be positive');
  if (providerFeeKobo < 0) throw new PayInMappingError('fee cannot be negative');
  if (providerFeeKobo > grossKobo) throw new PayInMappingError('fee cannot exceed the amount paid');

  const currency = transaction.currency;
  if (currency !== 'NGN') throw new PayInMappingError('unsupported currency');

  const sender = isRecord(transaction.sender) ? transaction.sender : null;
  const senderAccountNumber = sender ? optionalString(sender.accountNumber) : null;

  const paidAt = optionalString(transaction.paidAt);
  const occurredAt = paidAt ? new Date(paidAt) : new Date();
  if (Number.isNaN(occurredAt.getTime())) {
    throw new PayInMappingError('paidAt is invalid');
  }

  return {
    virtualAccountReference,
    providerTransactionId,
    providerReference: optionalString(transaction.reference) ?? providerTransactionId,
    grossKobo,
    providerFeeKobo,
    netKobo: grossKobo - providerFeeKobo,
    currency: 'NGN',
    senderName: sender ? optionalString(sender.accountName) : null,
    senderAccountLast4: senderAccountNumber ? senderAccountNumber.slice(-4) : null,
    senderBankCode: sender ? optionalString(sender.bankCode) : null,
    occurredAt,
  };
}
