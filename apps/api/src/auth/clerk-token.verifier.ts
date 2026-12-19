import { Inject, Injectable } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { ENV } from '../config/env.module';
import type { Env } from '../config/env';
import {
  AuthenticationFailure,
  type ClerkClaims,
  type ClerkDiagnostics,
  type JwksCandidateReport,
  type TokenVerifier,
} from './auth.types';

interface JwksCandidate {
  url: string;
  jwks: ReturnType<typeof createRemoteJWKSet>;
}

function normalizeOrigin(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

/**
 * Clerk publishable keys are `pk_test_`/`pk_live_` followed by base64 of
 * `<frontend-api-host>$`. Decoding it gives the instance host used by the web app.
 */
export function clerkFrontendApiFromPublishableKey(raw: string | undefined): string | null {
  if (!raw) return null;
  const match = /^pk_(?:test|live)_([A-Za-z0-9+/=_-]+)$/.exec(raw.trim());
  if (!match) return null;
  try {
    const normalized = (match[1] ?? '').replace(/-/g, '+').replace(/_/g, '/');
    const decoded = Buffer.from(normalized, 'base64').toString('utf8');
    const host = (decoded.split('$')[0] ?? '').trim().toLowerCase();
    return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(host)
      ? host
      : null;
  } catch {
    return null;
  }
}

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * True when the failure happened while loading the key set (bad URL, HTTP error,
 * timeout, network error) rather than while validating the token itself.
 */
function isJwksFailure(error: unknown): boolean {
  const code = errorCode(error);
  if (!code) return true;
  if (code === 'ERR_JWKS_NO_MATCHING_KEY') return false;
  if (code.startsWith('ERR_JWKS') || code === 'ERR_JOSE_GENERIC') return true;
  return !code.startsWith('ERR_J');
}

function mapValidationError(error: unknown): { reasonCode: string; diagnosticCode: string } {
  const code = errorCode(error) ?? 'UNKNOWN_JOSE_ERROR';
  const claim = (error as { claim?: unknown } | null)?.claim;
  const claimName = typeof claim === 'string' ? claim : undefined;
  let reasonCode: string;
  if (code === 'ERR_JWT_EXPIRED') reasonCode = 'AUTH_TOKEN_EXPIRED';
  else if (code === 'ERR_JWT_CLAIM_VALIDATION_FAILED') {
    reasonCode = claimName === 'iss' ? 'AUTH_ISSUER_MISMATCH' : 'AUTH_CLAIM_INVALID';
  } else if (code === 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED') {
    reasonCode = 'AUTH_SIGNATURE_INVALID';
  } else if (code === 'ERR_JWKS_NO_MATCHING_KEY') reasonCode = 'AUTH_JWKS_KEY_NOT_FOUND';
  else if (code === 'ERR_JWT_INVALID' || code === 'ERR_JWS_INVALID' || code === 'ERR_JWK_INVALID') {
    reasonCode = 'AUTH_TOKEN_MALFORMED';
  } else if (code === 'ERR_JOSE_ALG_NOT_ALLOWED') reasonCode = 'AUTH_ALGORITHM_NOT_ALLOWED';
  else reasonCode = 'AUTH_TOKEN_VERIFICATION_FAILED';
  return { reasonCode, diagnosticCode: claimName ? `${code}:${claimName}` : code };
}

/** Never include token bytes or secrets; jose messages only describe the failure. */
function describeError(error: unknown): string {
  const code = errorCode(error);
  const message = error instanceof Error ? error.message : String(error);
  return `${code ?? 'NETWORK_ERROR'}: ${message.slice(0, 140)}`;
}

@Injectable()
export class JoseClerkTokenVerifier implements TokenVerifier {
  private readonly issuers: string[];
  private readonly authorizedParties: string[];
  private readonly candidates: JwksCandidate[];
  private primary = 0;

  constructor(@Inject(ENV) private readonly env: Env) {
    const configuredIssuer = env.CLERK_ISSUER ? normalizeOrigin(env.CLERK_ISSUER) : '';
    const frontendApi = clerkFrontendApiFromPublishableKey(env.CLERK_PUBLISHABLE_KEY);
    const derivedIssuer = frontendApi ? `https://${frontendApi}` : null;

    const issuerSet = new Set<string>();
    if (configuredIssuer) issuerSet.add(configuredIssuer);
    if (derivedIssuer) issuerSet.add(derivedIssuer);
    this.issuers = [...issuerSet];

    // The web origin is always an accepted audience; CLERK_AUTHORIZED_PARTIES can add more.
    const partySet = new Set<string>([...env.CLERK_AUTHORIZED_PARTIES, normalizeOrigin(env.WEB_ORIGIN)]);
    this.authorizedParties = [...partySet];

    const urls: string[] = [];
    const push = (url: string | null | undefined): void => {
      const trimmed = url?.trim();
      if (trimmed && !urls.includes(trimmed)) urls.push(trimmed);
    };
    push(env.CLERK_JWKS_URL);
    if (derivedIssuer) push(`${derivedIssuer}/.well-known/jwks.json`);
    if (configuredIssuer) push(`${configuredIssuer}/.well-known/jwks.json`);

    this.candidates = urls
      .filter((url) => {
        try {
          const parsed = new URL(url);
          return parsed.protocol === 'https:' || parsed.protocol === 'http:';
        } catch {
          return false;
        }
      })
      .map((url) => ({
        url,
        jwks: createRemoteJWKSet(new URL(url), {
          timeoutDuration: 5_000,
          cooldownDuration: 30_000,
        }),
      }));

    if (this.issuers.length === 0 || this.candidates.length === 0) {
      throw new Error('Clerk auth misconfigured: set CLERK_ISSUER or CLERK_PUBLISHABLE_KEY');
    }
  }

  private claimsFromPayload(payload: Record<string, unknown>): ClerkClaims {
    const subject = payload.sub;
    if (typeof subject !== 'string' || subject.length === 0) {
      throw new AuthenticationFailure('AUTH_SUBJECT_MISSING');
    }

    if (this.authorizedParties.length > 0) {
      const azp = typeof payload.azp === 'string' ? normalizeOrigin(payload.azp) : undefined;
      if (!azp || !this.authorizedParties.includes(azp)) {
        throw new AuthenticationFailure(azp ? 'AUTH_PARTY_NOT_ALLOWED' : 'AUTH_PARTY_MISSING');
      }
    }

    const sessionId = typeof payload.sid === 'string' ? payload.sid : undefined;
    return { subject, sessionId };
  }

  async verify(token: string): Promise<ClerkClaims> {
    const order = [
      this.primary,
      ...this.candidates.map((_, index) => index).filter((index) => index !== this.primary),
    ];
    let validationError: unknown = null;
    let partyFailure: AuthenticationFailure | null = null;
    const jwksFailures: string[] = [];

    for (const index of order) {
      const candidate = this.candidates[index];
      if (!candidate) continue;
      try {
        const { payload } = (await jwtVerify(token, candidate.jwks, {
          issuer: this.issuers,
          clockTolerance: 5,
        })) as { payload: Record<string, unknown> };
        const claims = this.claimsFromPayload(payload);
        this.primary = index;
        return claims;
      } catch (error) {
        if (error instanceof AuthenticationFailure) {
          // Signature and issuer are valid; only the authorized-party check failed.
          partyFailure ??= error;
          continue;
        }
        if (isJwksFailure(error)) {
          jwksFailures.push(`${candidate.url}: ${describeError(error)}`);
          continue;
        }
        validationError ??= error;
      }
    }

    if (partyFailure) throw partyFailure;
    if (validationError) {
      const failure = mapValidationError(validationError);
      throw new AuthenticationFailure(failure.reasonCode, failure.diagnosticCode);
    }
    throw new AuthenticationFailure(
      'AUTH_JWKS_UNAVAILABLE',
      jwksFailures.join(' | ') || 'no JWKS candidates configured',
    );
  }

  /** Safe, public probe of the configured key-set endpoints. Never returns secrets. */
  async diagnostics(): Promise<ClerkDiagnostics> {
    const reports: JwksCandidateReport[] = [];
    for (const candidate of this.candidates) {
      try {
        const response = await fetch(candidate.url, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(5_000),
        });
        if (!response.ok) {
          reports.push({ url: candidate.url, reachable: false, error: `HTTP ${response.status}` });
          continue;
        }
        const body = (await response.json()) as { keys?: unknown };
        const keys = Array.isArray(body.keys) ? body.keys.length : 0;
        reports.push({ url: candidate.url, reachable: keys > 0, keys });
      } catch (error) {
        reports.push({ url: candidate.url, reachable: false, error: describeError(error) });
      }
    }
    return {
      ok: reports.some((report) => report.reachable),
      issuers: this.issuers,
      authorizedParties: this.authorizedParties,
      jwks: reports,
    };
  }
}
