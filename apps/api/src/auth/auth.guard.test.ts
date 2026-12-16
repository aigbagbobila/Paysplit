import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthGuard } from './auth.guard';
import type { AuthenticatedUser, TokenVerifier, UserResolver } from './auth.types';

const user: AuthenticatedUser = {
  id: 'user_1',
  clerkUserId: 'clerk_1',
  email: 'ada@example.com',
  fullName: 'Ada Obi',
};

function contextWith(request: Record<string, unknown>): ExecutionContext {
  return {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({}),
      getNext: () => undefined,
    }),
  } as unknown as ExecutionContext;
}

describe('AuthGuard', () => {
  let verify: ReturnType<typeof vi.fn>;
  let findOrProvision: ReturnType<typeof vi.fn>;
  let isPublic: ReturnType<typeof vi.fn>;
  let guard: AuthGuard;

  beforeEach(() => {
    verify = vi.fn();
    findOrProvision = vi.fn();
    isPublic = vi.fn().mockReturnValue(false);
    const reflector = { getAllAndOverride: isPublic } as unknown as Reflector;
    guard = new AuthGuard(reflector, { verify } as unknown as TokenVerifier, {
      findOrProvision,
    } as unknown as UserResolver);
  });

  it('skips token checks on public routes', async () => {
    isPublic.mockReturnValue(true);
    await expect(guard.canActivate(contextWith({ headers: {} }))).resolves.toBe(true);
    expect(verify).not.toHaveBeenCalled();
  });

  it('rejects a request without a bearer token', async () => {
    await expect(guard.canActivate(contextWith({ headers: {} }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(verify).not.toHaveBeenCalled();
  });

  it('rejects a malformed authorization header', async () => {
    await expect(
      guard.canActivate(contextWith({ headers: { authorization: 'Basic abc' } })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('attaches the provisioned user on a valid token', async () => {
    verify.mockResolvedValue({ subject: 'clerk_1', sessionId: 'sess_1' });
    findOrProvision.mockResolvedValue(user);

    const request: Record<string, unknown> = {
      headers: { authorization: 'Bearer token_abc' },
    };

    await expect(guard.canActivate(contextWith(request))).resolves.toBe(true);
    expect(verify).toHaveBeenCalledWith('token_abc');
    expect(findOrProvision).toHaveBeenCalledWith('clerk_1');
    expect(request.user).toEqual(user);
    expect(request.auth).toEqual({ sessionId: 'sess_1' });
  });

  it('propagates an invalid session from the verifier', async () => {
    verify.mockRejectedValue(new UnauthorizedException('Invalid or expired session'));
    await expect(
      guard.canActivate(contextWith({ headers: { authorization: 'Bearer nope' } })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(findOrProvision).not.toHaveBeenCalled();
  });

  describe('dev-token bridge in production', () => {
    const previousEnv = process.env.NODE_ENV;

    afterEach(() => {
      process.env.NODE_ENV = previousEnv;
    });

    it('rejects dev tokens when NODE_ENV=production without calling the verifier', async () => {
      process.env.NODE_ENV = 'production';
      await expect(
        guard.canActivate(contextWith({ headers: { authorization: 'Bearer dev_local_user_1' } })),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(verify).not.toHaveBeenCalled();
      expect(findOrProvision).not.toHaveBeenCalled();
    });

    it('still accepts a regular token in production', async () => {
      process.env.NODE_ENV = 'production';
      verify.mockResolvedValue({ subject: 'clerk_1', sessionId: 'sess_1' });
      findOrProvision.mockResolvedValue(user);
      await expect(
        guard.canActivate(contextWith({ headers: { authorization: 'Bearer clerk.jwt.token' } })),
      ).resolves.toBe(true);
      expect(verify).toHaveBeenCalledWith('clerk.jwt.token');
    });

    it('passes a dev token to the verifier outside production (verifier then rejects it)', async () => {
      process.env.NODE_ENV = 'development';
      verify.mockRejectedValue(new UnauthorizedException('Invalid or expired session'));
      await expect(
        guard.canActivate(contextWith({ headers: { authorization: 'Bearer dev_local_user_1' } })),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(verify).toHaveBeenCalledWith('dev_local_user_1');
    });
  });
});
