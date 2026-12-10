import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { ENV } from '../config/env.module';
import type { Env } from '../config/env';
import type { ClerkClaims, TokenVerifier } from './auth.types';

@Injectable()
export class JoseClerkTokenVerifier implements TokenVerifier {
  private readonly jwks: ReturnType<typeof createRemoteJWKSet>;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.jwks = createRemoteJWKSet(new URL(env.CLERK_JWKS_URL), {
      timeoutDuration: 5_000,
      cooldownDuration: 30_000,
    });
  }

  async verify(token: string): Promise<ClerkClaims> {
    let payload: Record<string, unknown>;
    try {
      ({ payload } = (await jwtVerify(token, this.jwks, {
        issuer: this.env.CLERK_ISSUER,
        clockTolerance: 5,
      })) as { payload: Record<string, unknown> });
    } catch {
      throw new UnauthorizedException('Invalid or expired session');
    }

    const subject = payload.sub;
    if (typeof subject !== 'string' || subject.length === 0) {
      throw new UnauthorizedException('Invalid or expired session');
    }

    const authorizedParties = this.env.CLERK_AUTHORIZED_PARTIES;
    if (authorizedParties.length > 0) {
      const azp = typeof payload.azp === 'string' ? payload.azp : undefined;
      if (!azp || !authorizedParties.includes(azp)) {
        throw new UnauthorizedException('Invalid or expired session');
      }
    }

    const sessionId = typeof payload.sid === 'string' ? payload.sid : undefined;
    return { subject, sessionId };
  }
}
