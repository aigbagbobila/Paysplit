import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT, type JWK, type KeyLike } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Env } from '../config/env';
import { AuthenticationFailure } from './auth.types';
import { clerkFrontendApiFromPublishableKey, JoseClerkTokenVerifier } from './clerk-token.verifier';

const WEB_ORIGIN = 'https://app.example.com';

function encodePublishableKey(host: string): string {
  return `pk_test_${Buffer.from(`${host}$`).toString('base64')}`;
}

function baseEnv(overrides: Partial<Env>): Env {
  return {
    CLERK_ISSUER: undefined,
    CLERK_JWKS_URL: undefined,
    CLERK_PUBLISHABLE_KEY: undefined,
    CLERK_AUTHORIZED_PARTIES: [],
    WEB_ORIGIN,
    ...overrides,
  } as unknown as Env;
}

describe('clerkFrontendApiFromPublishableKey', () => {
  it('decodes the frontend API host from a publishable key', () => {
    const key = encodePublishableKey('good-blowfish-3134.clerk.accounts.dev');
    expect(clerkFrontendApiFromPublishableKey(key)).toBe('good-blowfish-3134.clerk.accounts.dev');
  });

  it('rejects values that are not Clerk publishable keys', () => {
    expect(clerkFrontendApiFromPublishableKey(undefined)).toBeNull();
    expect(clerkFrontendApiFromPublishableKey('pk_test_replace_me')).toBeNull();
    expect(clerkFrontendApiFromPublishableKey('sk_test_123')).toBeNull();
  });
});

describe('JoseClerkTokenVerifier', () => {
  let server: Server;
  let baseUrl: string;
  let publicJwk: JWK;
  let privateKey: KeyLike;
  let jwksRequests = 0;

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256');
    privateKey = pair.privateKey;
    publicJwk = { ...(await exportJWK(pair.publicKey)), kid: 'kid_1', alg: 'RS256', use: 'sig' };

    server = createServer((request, response) => {
      if (request.url === '/broken/jwks.json') {
        response.writeHead(404, { 'content-type': 'text/html' });
        response.end('<html>not found</html>');
        return;
      }
      if (request.url === '/.well-known/jwks.json') {
        jwksRequests += 1;
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ keys: [publicJwk] }));
        return;
      }
      response.writeHead(404);
      response.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function sign(claims: Record<string, unknown> = {}): Promise<string> {
    return new SignJWT({ azp: WEB_ORIGIN, sid: 'sess_1', ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: 'kid_1' })
      .setSubject('user_1')
      .setIssuer(baseUrl)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
  }

  it('falls back to the issuer JWKS when CLERK_JWKS_URL is broken', async () => {
    const verifier = new JoseClerkTokenVerifier(
      baseEnv({ CLERK_JWKS_URL: `${baseUrl}/broken/jwks.json`, CLERK_ISSUER: baseUrl }),
    );
    await expect(verifier.verify(await sign())).resolves.toEqual({
      subject: 'user_1',
      sessionId: 'sess_1',
    });
  });

  it('derives the issuer and JWKS from the publishable key', async () => {
    const fetchStub = vi.fn(async () => new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchStub);
    try {
      const key = encodePublishableKey('good-blowfish-3134.clerk.accounts.dev');
      const verifier = new JoseClerkTokenVerifier(
        baseEnv({ CLERK_PUBLISHABLE_KEY: key, CLERK_ISSUER: baseUrl }),
      );
      const diagnostics = await verifier.diagnostics();
      expect(diagnostics.issuers).toContain('https://good-blowfish-3134.clerk.accounts.dev');
      expect(diagnostics.issuers).toContain(baseUrl);
      expect(diagnostics.jwks.map((entry) => entry.url)).toContain(
        'https://good-blowfish-3134.clerk.accounts.dev/.well-known/jwks.json',
      );
      expect(diagnostics.authorizedParties).toEqual([WEB_ORIGIN]);
      expect(diagnostics.ok).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reports AUTH_JWKS_UNAVAILABLE when no key set can be loaded', async () => {
    const verifier = new JoseClerkTokenVerifier(baseEnv({ CLERK_ISSUER: `${baseUrl}/missing` }));
    await expect(verifier.verify(await sign())).rejects.toMatchObject({
      reasonCode: 'AUTH_JWKS_UNAVAILABLE',
    });
  });

  it('rejects a token whose azp is not an authorized party', async () => {
    const verifier = new JoseClerkTokenVerifier(baseEnv({ CLERK_ISSUER: baseUrl }));
    const failure = await verifier.verify(await sign({ azp: 'https://evil.example.com' })).catch((e) => e);
    expect(failure).toBeInstanceOf(AuthenticationFailure);
    expect((failure as AuthenticationFailure).reasonCode).toBe('AUTH_PARTY_NOT_ALLOWED');
  });

  it('reports reachable key sets through diagnostics', async () => {
    const verifier = new JoseClerkTokenVerifier(
      baseEnv({ CLERK_JWKS_URL: `${baseUrl}/broken/jwks.json`, CLERK_ISSUER: baseUrl }),
    );
    const diagnostics = await verifier.diagnostics();
    expect(diagnostics.ok).toBe(true);
    expect(diagnostics.jwks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ url: `${baseUrl}/broken/jwks.json`, reachable: false }),
        expect.objectContaining({ url: `${baseUrl}/.well-known/jwks.json`, reachable: true, keys: 1 }),
      ]),
    );
    expect(jwksRequests).toBeGreaterThan(0);
  });
});
