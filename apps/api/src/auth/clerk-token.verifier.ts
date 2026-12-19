import { Inject, Injectable } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { ENV } from '../config/env.module';
import type { Env } from '../config/env';
import { AuthenticationFailure, type ClerkClaims, type TokenVerifier } from './auth.types';

function verificationFailure(error: unknown): { reasonCode: string; diagnosticCode: string } {
  const joseError = error as { code?: unknown; claim?: unknown };
  const joseCode = typeof joseError?.code === 'string' ? joseError.code : 'UNKNOWN_JOSE_ERROR';
  const claim = typeof joseError?.claim === 'string' ? joseError.claim : undefined;
  let reasonCode: string;
  if (joseCode === 'ERR_JWT_EXPIRED') reasonCode = 'AUTH_TOKEN_EXPIRED';
  else if (joseCode === 'ERR_JWT_CLAIM_VALIDATION_FAILED') {
    reasonCode = claim === 'iss' ? 'AUTH_ISSUER_MISMATCH' : 'AUTH_CLAIM_INVALID';
  } else if (joseCode === 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED') {
    reasonCode = 'AUTH_SIGNATURE_INVALID';
  } else if (joseCode === 'ERR_JWKS_NO_MATCHING_KEY') reasonCode = 'AUTH_JWKS_KEY_NOT_FOUND';
  else if (joseCode === 'ERR_JWKS_TIMEOUT' || joseCode === 'ERR_JWKS_FETCH') {
    reasonCode = 'AUTH_JWKS_UNAVAILABLE';
  } else if (joseCode === 'ERR_JWT_INVALID' || joseCode === 'ERR_JWS_INVALID') {
    reasonCode = 'AUTH_TOKEN_MALFORMED';
  } else {
    reasonCode = 'AUTH_TOKEN_VERIFICATION_FAILED';
  }
  return { reasonCode, diagnosticCode: claim ? `${joseCode}:${claim}` : joseCode };
}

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
        // Clerk's default session token does not require `aud`; only enforce
        // audience if this application deliberately adds one to its token.
      })) as { payload: Record<string, unknown> });
    } catch (error) {
      const failure = verificationFailure(error);
      throw new AuthenticationFailure(failure.reasonCode, failure.diagnosticCode);
    }

    const subject = payload.sub;
    if (typeof subject !== 'string' || subject.length === 0) {
      throw new AuthenticationFailure('AUTH_SUBJECT_MISSING');
    }

    const authorizedParties = this.env.CLERK_AUTHORIZED_PARTIES;
    if (authorizedParties.length > 0) {
      const azp = typeof payload.azp === 'string' ? payload.azp : undefined;
      if (!azp || !authorizedParties.includes(azp)) {
        throw new AuthenticationFailure(azp ? 'AUTH_PARTY_NOT_ALLOWED' : 'AUTH_PARTY_MISSING');
      }
    }

    const sessionId = typeof payload.sid === 'string' ? payload.sid : undefined;
    return { subject, sessionId };
  }
}
