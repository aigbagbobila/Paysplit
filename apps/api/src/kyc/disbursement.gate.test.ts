import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service';
import { KycDisbursementGate } from './disbursement.gate';

describe('KycDisbursementGate', () => {
  const findUnique = vi.fn();
  let gate: KycDisbursementGate;

  beforeEach(() => {
    findUnique.mockReset();
    gate = new KycDisbursementGate({
      kycVerification: { findUnique },
    } as unknown as PrismaService);
  });

  it.each([
    ['no KYC row', null],
    ['PENDING', { status: 'PENDING' }],
    ['FAILED', { status: 'FAILED' }],
    ['NOT_STARTED', { status: 'NOT_STARTED' }],
  ])('blocks disbursement for %s', async (_label, row) => {
    findUnique.mockResolvedValue(row);
    await expect(gate.assertCanDisburse('user_1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(gate.isVerified('user_1')).resolves.toBe(false);
  });

  it('allows a VERIFIED user', async () => {
    findUnique.mockResolvedValue({ status: 'VERIFIED' });
    await expect(gate.assertCanDisburse('user_1')).resolves.toBeUndefined();
    await expect(gate.isVerified('user_1')).resolves.toBe(true);
    expect(findUnique).toHaveBeenCalledWith({
      where: { userId: 'user_1' },
      select: { status: true },
    });
  });

  it('returns a KYC_REQUIRED error code', async () => {
    findUnique.mockResolvedValue(null);
    try {
      await gate.assertCanDisburse('user_1');
      expect.unreachable('should have thrown');
    } catch (error) {
      expect((error as ForbiddenException).getResponse()).toMatchObject({
        code: 'KYC_REQUIRED',
      });
    }
  });
});
