export class TransferMappingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransferMappingError';
  }
}

export type MappedTransferStatus = 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'REVERSED';

export interface MappedTransferEvent {
  reference: string;
  providerTransferId: string | null;
  status: MappedTransferStatus;
  rawStatus: string;
  feeKobo: number | null;
  failureReason: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

export function mapProviderStatus(raw: unknown): MappedTransferStatus {
  switch (raw) {
    case 'Succeeded':
    case 'succeeded':
    case 'SUCCEEDED':
      return 'SUCCEEDED';
    case 'Failed':
    case 'failed':
    case 'FAILED':
      return 'FAILED';
    case 'Reversed':
    case 'reversed':
    case 'REVERSED':
      return 'REVERSED';
    case 'Pending':
    case 'Processing':
    case 'pending':
    case 'processing':
    case 'PENDING':
    case 'PROCESSING':
      return 'PROCESSING';
    default:
      throw new TransferMappingError('unknown transfer status');
  }
}

function statusFromType(type: string): MappedTransferStatus | null {
  if (type.endsWith('transfer.succeeded')) return 'SUCCEEDED';
  if (type.endsWith('transfer.failed')) return 'FAILED';
  if (type.endsWith('transfer.reversed')) return 'REVERSED';
  return null;
}

/**
 * Accepts either `{ transfer: {...} }` or a bare transfer object. Only the
 * fields we persist are read.
 */
export function mapTransferEvent(type: string, data: unknown): MappedTransferEvent {
  if (!isRecord(data)) throw new TransferMappingError('data is missing');
  const transfer = isRecord(data.transfer) ? data.transfer : data;

  const reference = optionalString(transfer.reference);
  if (!reference) throw new TransferMappingError('transfer.reference is missing');

  const rawStatus = optionalString(transfer.status);
  const fallback = statusFromType(type);
  if (!rawStatus && !fallback) throw new TransferMappingError('transfer.status is missing');
  const status = rawStatus ? mapProviderStatus(rawStatus) : (fallback as MappedTransferStatus);

  const fee = transfer.fee;
  if (fee !== undefined && fee !== null) {
    if (typeof fee !== 'number' || !Number.isSafeInteger(fee) || fee < 0) {
      throw new TransferMappingError('transfer.fee must be a non-negative integer');
    }
  }

  return {
    reference,
    providerTransferId: optionalString(transfer.id),
    status,
    rawStatus: rawStatus ?? status,
    feeKobo: typeof fee === 'number' ? fee : null,
    failureReason: optionalString(transfer.failureReason) ?? optionalString(transfer.failure_reason),
  };
}
