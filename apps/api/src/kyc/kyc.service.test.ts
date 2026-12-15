import { ConflictException, HttpException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../audit/audit.service';
import type { PrismaService } from '../prisma/prisma.service';
import { DojahError } from './dojah.client';
import type { DojahClient } from './dojah.client';
import { KycService } from './kyc.service';

const now = new Date('2026-12-10T10:00:00Z');

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'kyc_1',
    userId: 'user_1',
    provider: 'dojah',
    providerReference: 'kyc_ref_1',
    idType: 'BVN',
    idLast4: '2222',
    status: 'PENDING',
    selfieMatchScore: null,
    failureReason: null,
    submittedAt: now,
    decidedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const submission = {
  idType: 'BVN' as const,
  idNumber: '22222222222',
  selfieImage: 'AAAA',
};

describe('KycService', () => {
  const findUnique = vi.fn();
  const upsert = vi.fn();
  const update = vi.fn();
  const verify = vi.fn();
  const checkLiveness = vi.fn();
  const record = vi.fn();
  const provision = vi.fn();
  let service: KycService;

  beforeEach(() => {
    findUnique.mockReset();
    upsert.mockReset().mockResolvedValue(row());
    update.mockReset();
    verify.mockReset();
    checkLiveness.mockReset().mockResolvedValue({ live: true, probability: 98.2 });
    record.mockReset().mockResolvedValue(undefined);
    provision.mockReset().mockResolvedValue({});

    service = new KycService(
      { kycVerification: { findUnique, upsert, update } } as unknown as PrismaService,
      { verify, checkLiveness } as unknown as DojahClient,
      { record } as unknown as AuditService,
      { provision } as never,
      { notify: vi.fn().mockResolvedValue(undefined) } as never,
    );
  });

  it('lists supported Nigerian IDs and clearly marks international IDs unsupported', () => {
    const options = service.getOptions();
    expect(options.supported.map((item) => item.idType)).toEqual(['BVN', 'NIN']);
    expect(options.unsupported.map((item) => item.idType)).toEqual(['PASSPORT', 'DRIVERS_LICENCE']);
    expect(options.livenessRequired).toBe(true);
    expect(options.unsupported.every((item) => item.reason.length > 0)).toBe(true);
  });

  it('rejects an unsupported international ID before calling the provider', async () => {
    findUnique.mockResolvedValue(null);
    try {
      await service.submit('user_1', {
        idType: 'PASSPORT',
        idNumber: 'A1234567',
        selfieImage: 'AAAA',
      });
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(422);
    }
    expect(verify).not.toHaveBeenCalled();
    expect(checkLiveness).not.toHaveBeenCalled();
  });

  it('returns NOT_STARTED when the user has no KYC row', async () => {
    findUnique.mockResolvedValue(null);
    await expect(service.getStatus('user_1')).resolves.toMatchObject({
      status: 'NOT_STARTED',
      idType: null,
    });
  });

  it('marks a matched verification VERIFIED and persists only the last four digits', async () => {
    findUnique.mockResolvedValue(null);
    verify.mockResolvedValue({ matched: true, confidence: 97.2 });
    update.mockResolvedValue(row({ status: 'VERIFIED', selfieMatchScore: 97.2, decidedAt: now }));

    const result = await service.submit('user_1', submission);

    expect(result.status).toBe('VERIFIED');
    expect(verify).toHaveBeenCalledWith({
      idType: 'BVN',
      idNumber: '22222222222',
      selfieImageBase64: 'AAAA',
    });

    const upsertArgs = upsert.mock.calls[0]?.[0] as {
      create: Record<string, unknown>;
      update: Record<string, unknown>;
    };
    expect(upsertArgs.create.idLast4).toBe('2222');
    expect(JSON.stringify(upsertArgs)).not.toContain('22222222222');

    expect(update).toHaveBeenCalledWith({
      where: { userId: 'user_1' },
      data: expect.objectContaining({ status: 'VERIFIED', selfieMatchScore: 97.2 }),
    });
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ action: 'KYC_VERIFIED' }));
    expect(JSON.stringify(record.mock.calls)).not.toContain('22222222222');
    expect(provision).toHaveBeenCalledWith('user_1', {
      idType: 'BVN',
      idNumber: '22222222222',
    });
  });

  it('does not provision an account when verification fails', async () => {
    findUnique.mockResolvedValue(null);
    verify.mockResolvedValue({ matched: false, confidence: 10 });
    update.mockResolvedValue(row({ status: 'FAILED', failureReason: 'SELFIE_MISMATCH' }));

    await service.submit('user_1', submission);
    expect(provision).not.toHaveBeenCalled();
  });

  it('fails KYC without an identity lookup when the liveness check rejects', async () => {
    findUnique.mockResolvedValue(null);
    checkLiveness.mockResolvedValue({ live: false, probability: 12.5 });
    update.mockResolvedValue(
      row({ status: 'FAILED', failureReason: 'LIVENESS_FAILED', livenessScore: 12.5 }),
    );

    const result = await service.submit('user_1', submission);

    expect(result.status).toBe('FAILED');
    expect(result.failureReason).toBe('LIVENESS_FAILED');
    expect(checkLiveness).toHaveBeenCalledWith({ selfieImageBase64: 'AAAA' });
    expect(verify).not.toHaveBeenCalled();
    expect(provision).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith({
      where: { userId: 'user_1' },
      data: expect.objectContaining({
        status: 'FAILED',
        failureReason: 'LIVENESS_FAILED',
        livenessScore: 12.5,
      }),
    });
  });

  it('requires both liveness and the ID/selfie match to become VERIFIED', async () => {
    findUnique.mockResolvedValue(null);
    checkLiveness.mockResolvedValue({ live: true, probability: 0.93 });
    verify.mockResolvedValue({ matched: true, confidence: 95.5 });
    update.mockResolvedValue(
      row({ status: 'VERIFIED', selfieMatchScore: 95.5, livenessScore: 93, decidedAt: now }),
    );

    const result = await service.submit('user_1', submission);
    expect(result.status).toBe('VERIFIED');
    expect(update).toHaveBeenCalledWith({
      where: { userId: 'user_1' },
      data: expect.objectContaining({ status: 'VERIFIED', livenessScore: 93 }),
    });
  });

  it('marks a selfie mismatch FAILED and keeps submitting the summary', async () => {
    findUnique.mockResolvedValue(null);
    verify.mockResolvedValue({ matched: false, confidence: 11.5 });
    update.mockResolvedValue(
      row({ status: 'FAILED', failureReason: 'SELFIE_MISMATCH', decidedAt: now }),
    );

    const result = await service.submit('user_1', submission);
    expect(result.status).toBe('FAILED');
    expect(result.failureReason).toBe('SELFIE_MISMATCH');
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ action: 'KYC_FAILED' }));
  });

  it('refuses to resubmit when already VERIFIED', async () => {
    findUnique.mockResolvedValue(row({ status: 'VERIFIED' }));
    await expect(service.submit('user_1', submission)).rejects.toBeInstanceOf(ConflictException);
    expect(verify).not.toHaveBeenCalled();
  });

  it('records FAILED and maps provider rejection to 422', async () => {
    findUnique.mockResolvedValue(null);
    verify.mockRejectedValue(new DojahError('PROVIDER_REJECTED', 'bad details'));
    update.mockResolvedValue(row({ status: 'FAILED', failureReason: 'PROVIDER_REJECTED' }));

    try {
      await service.submit('user_1', submission);
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(422);
    }

    expect(update).toHaveBeenCalledWith({
      where: { userId: 'user_1' },
      data: expect.objectContaining({ status: 'FAILED', failureReason: 'PROVIDER_REJECTED' }),
    });
  });

  it('maps a Dojah rate limit to 429 and keeps the failure recorded', async () => {
    findUnique.mockResolvedValue(null);
    verify.mockRejectedValue(new DojahError('RATE_LIMITED', 'slow down'));
    update.mockResolvedValue(row({ status: 'FAILED', failureReason: 'RATE_LIMITED' }));

    try {
      await service.submit('user_1', submission);
      expect.unreachable('should have thrown');
    } catch (error) {
      expect((error as HttpException).getStatus()).toBe(429);
    }
  });
});
