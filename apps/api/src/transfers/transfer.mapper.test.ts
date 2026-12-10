import { describe, expect, it } from 'vitest';
import { mapProviderStatus, mapTransferEvent, TransferMappingError } from './transfer.mapper';

describe('mapTransferEvent', () => {
  it('reads a nested transfer event', () => {
    const mapped = mapTransferEvent('transfer.succeeded', {
      transfer: {
        id: 'tr_1',
        reference: 'ps_tr_1',
        status: 'Succeeded',
        amount: 5_000_000,
        fee: 5_000,
        currency: 'NGN',
      },
    });

    expect(mapped).toEqual({
      reference: 'ps_tr_1',
      providerTransferId: 'tr_1',
      status: 'SUCCEEDED',
      rawStatus: 'Succeeded',
      feeKobo: 5_000,
      failureReason: null,
    });
  });

  it('falls back to the event type when status is absent', () => {
    const mapped = mapTransferEvent('transfer.reversed', { reference: 'ps_tr_1' });
    expect(mapped.status).toBe('REVERSED');
  });

  it('rejects a missing reference or unknown status', () => {
    expect(() => mapTransferEvent('transfer.succeeded', {})).toThrow(TransferMappingError);
    expect(() =>
      mapTransferEvent('transfer.succeeded', { reference: 'ps_tr_1', status: 'Weird' }),
    ).toThrow(TransferMappingError);
    expect(() =>
      mapTransferEvent('transfer.failed', { reference: 'ps_tr_1', fee: -1 }),
    ).toThrow(TransferMappingError);
  });
});

describe('mapProviderStatus', () => {
  it('normalises provider casing', () => {
    expect(mapProviderStatus('Processing')).toBe('PROCESSING');
    expect(mapProviderStatus('Failed')).toBe('FAILED');
    expect(() => mapProviderStatus('Queued')).toThrow(TransferMappingError);
  });
});
