import { describe, expect, it } from 'vitest';
import { EnvValidationError, loadEnv } from './env';

const baseEnv = {
  NODE_ENV: 'test',
  WEB_ORIGIN: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/paysplit',
  CLERK_SECRET_KEY: 'sk_test_abcdefghij',
  CLERK_JWKS_URL: 'https://example.clerk.accounts.dev/.well-known/jwks.json',
  CLERK_ISSUER: 'https://example.clerk.accounts.dev',
  HEPAID_BASE_URL: 'https://hepaid-test.example.com/v1',
  HEPAID_SECRET_KEY: 'hp_test_sk_abcdef',
  HEPAID_WEBHOOK_SECRET: 'whsec_abcdef',
  DOJAH_BASE_URL: 'https://sandbox.dojah.io',
  DOJAH_APP_ID: 'app_id',
  DOJAH_SECRET_KEY: 'dojah_secret',
  SMTP_HOST: 'smtp.example.com',
  SMTP_USER: 'user',
  SMTP_PASS: 'pass',
  SMTP_FROM: 'PaySplit <no-reply@example.com>',
  INTERNAL_TICK_SECRET: 'a-very-long-internal-secret',
} as NodeJS.ProcessEnv;

describe('loadEnv', () => {
  it('accepts a complete test environment and applies defaults', () => {
    const env = loadEnv(baseEnv);
    expect(env.API_PORT).toBe(3001);
    expect(env.HEPAID_FEE_ESTIMATE_KOBO).toBe(5_000n);
    expect(env.ENABLE_SANDBOX_SIMULATION).toBe(false);
    expect(env.DOJAH_MATCH_THRESHOLD).toBe(80);
    expect(env.CLERK_AUTHORIZED_PARTIES).toEqual([]);
    expect(Object.isFrozen(env)).toBe(true);
  });

  it('parses the sandbox flag and fee estimate', () => {
    const env = loadEnv({
      ...baseEnv,
      ENABLE_SANDBOX_SIMULATION: 'true',
      HEPAID_FEE_ESTIMATE_KOBO: '2500',
      CLERK_AUTHORIZED_PARTIES: 'http://localhost:3000, https://paysplit.vercel.app',
    });
    expect(env.ENABLE_SANDBOX_SIMULATION).toBe(true);
    expect(env.HEPAID_FEE_ESTIMATE_KOBO).toBe(2_500n);
    expect(env.CLERK_AUTHORIZED_PARTIES).toEqual([
      'http://localhost:3000',
      'https://paysplit.vercel.app',
    ]);
  });

  it('lists missing variables without echoing values', () => {
    const { DATABASE_URL: _omit, ...withoutDb } = baseEnv;
    try {
      loadEnv(withoutDb as NodeJS.ProcessEnv);
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      const issues = (error as EnvValidationError).issues;
      expect(issues.map((i) => i.path)).toContain('DATABASE_URL');
      expect(JSON.stringify(issues)).not.toContain('dojah_secret');
    }
  });

  it('refuses non-postgres databases and live payment keys', () => {
    expect(() => loadEnv({ ...baseEnv, DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      EnvValidationError,
    );
    try {
      loadEnv({ ...baseEnv, HEPAID_SECRET_KEY: 'hp_live_sk_abcdef' });
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(JSON.stringify((error as EnvValidationError).issues)).toContain('HEPAID_SECRET_KEY');
    }
  });

  it('allows the simulator flag in production and requires a direct DB URL', () => {
    try {
      loadEnv({ ...baseEnv, NODE_ENV: 'production', ENABLE_SANDBOX_SIMULATION: 'true' });
      expect.unreachable('should have thrown');
    } catch (error) {
      const paths = (error as EnvValidationError).issues.map((i) => i.path);
      expect(paths).not.toContain('ENABLE_SANDBOX_SIMULATION');
      expect(paths).toContain('DIRECT_DATABASE_URL');
    }
    const env = loadEnv({
      ...baseEnv,
      NODE_ENV: 'production',
      ENABLE_SANDBOX_SIMULATION: 'true',
      DIRECT_DATABASE_URL: baseEnv.DATABASE_URL,
    });
    expect(env.ENABLE_SANDBOX_SIMULATION).toBe(true);
  });
});
