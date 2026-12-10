import { ForbiddenException, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { DisbursementGuard } from './disbursement.guard';
import type { DisbursementGate } from './disbursement.gate';

function contextWith(user?: { id: string }): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('DisbursementGuard', () => {
  it('rejects unauthenticated requests', async () => {
    const gate = { assertCanDisburse: vi.fn() } as unknown as DisbursementGate;
    const guard = new DisbursementGuard(gate);
    await expect(guard.canActivate(contextWith())).rejects.toBeInstanceOf(UnauthorizedException);
    expect(gate.assertCanDisburse).not.toHaveBeenCalled();
  });

  it('delegates to the KYC gate for the signed-in user', async () => {
    const assertCanDisburse = vi.fn().mockResolvedValue(undefined);
    const guard = new DisbursementGuard({ assertCanDisburse } as unknown as DisbursementGate);

    await expect(guard.canActivate(contextWith({ id: 'user_1' }))).resolves.toBe(true);
    expect(assertCanDisburse).toHaveBeenCalledWith('user_1');
  });

  it('propagates the KYC block', async () => {
    const assertCanDisburse = vi.fn().mockRejectedValue(new ForbiddenException('KYC_REQUIRED'));
    const guard = new DisbursementGuard({ assertCanDisburse } as unknown as DisbursementGate);

    await expect(guard.canActivate(contextWith({ id: 'user_1' }))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
