import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import { HepaidError, HttpHepaidClient } from './hepaid.client';
import { parseRetryAfterMs, ProviderRateLimiter } from './rate-limiter';

function fakeClock() {
  let current = 0;
  return {
    now: () => current,
    sleep: async (ms: number) => {
      current += ms;
    },
    advance: (ms: number) => {
      current += ms;
    },
  };
}

describe('ProviderRateLimiter', () => {
  it('enforces burst tokens and refills over time', async () => {
    const clock = fakeClock();
    const limiter = new ProviderRateLimiter({
      ratePerMinute: 60,
      burst: 2,
      maxConcurrency: 10,
      now: clock.now,
      sleep: clock.sleep,
    });

    const r1 = await limiter.acquire();
    const r2 = await limiter.acquire();
    expect(r1).toBeTypeOf('function');
    expect(r2).toBeTypeOf('function');
    r1();
    r2();

    // The next token needs ~1 second at 60/min.
    let acquiredAt = -1;
    const waiting = limiter.acquire().then((release) => {
      acquiredAt = clock.now();
      release();
    });
    await waiting;
    expect(acquiredAt).toBeGreaterThanOrEqual(1000);
  });

  it('limits concurrency until a slot is released', async () => {
    const clock = fakeClock();
    const limiter = new ProviderRateLimiter({
      ratePerMinute: 600,
      burst: 10,
      maxConcurrency: 1,
      now: clock.now,
      sleep: clock.sleep,
    });

    const release = await limiter.acquire();
    let secondAcquired = false;
    const second = limiter.acquire().then((rel) => {
      secondAcquired = true;
      rel();
    });
    await Promise.resolve();
    expect(secondAcquired).toBe(false);
    release();
    await second;
    expect(secondAcquired).toBe(true);
  });

  it('pauses acquisitions after penalize (Retry-After)', async () => {
    const clock = fakeClock();
    const limiter = new ProviderRateLimiter({
      ratePerMinute: 600,
      burst: 10,
      maxConcurrency: 10,
      now: clock.now,
      sleep: clock.sleep,
    });
    limiter.penalize(5_000);
    let acquiredAt = -1;
    await limiter.acquire().then((release) => {
      acquiredAt = clock.now();
      release();
    });
    expect(acquiredAt).toBeGreaterThanOrEqual(5_000);
  });
});

describe('parseRetryAfterMs', () => {
  it('parses delay seconds and HTTP dates', () => {
    expect(parseRetryAfterMs('3')).toBe(3_000);
    expect(parseRetryAfterMs('1.5')).toBe(1_500);
    expect(
      parseRetryAfterMs('Wed, 21 Oct 2015 07:28:00 GMT', Date.parse('2015-10-21T07:27:00Z')),
    ).toBe(60_000);
    expect(parseRetryAfterMs('nonsense')).toBeNull();
    expect(parseRetryAfterMs(null)).toBeNull();
  });
});

describe('HttpHepaidClient rate limiting', () => {
  const fetchMock = vi.fn();
  const env = {
    HEPAID_BASE_URL: 'https://hepaid-test.example.com/v1',
    HEPAID_SECRET_KEY: 'hp_test_sk_abcdef',
    HEPAID_RATE_LIMIT_PER_MIN: 300,
    HEPAID_MAX_CONCURRENCY: 4,
  } as Env;

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('maps 429 plus Retry-After to rate_limited and records cooldown', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset().mockResolvedValue(
      new Response(JSON.stringify({ success: false, error: { code: 'rate_limited' } }), {
        status: 429,
        headers: { 'Retry-After': '2' },
      }),
    );
    const client = new HttpHepaidClient(env);
    await expect(client.getBalances()).rejects.toMatchObject({
      code: 'rate_limited',
      httpStatus: 429,
      retryAfterMs: 2_000,
    });
    await expect(client.getBalances()).rejects.toBeInstanceOf(HepaidError);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer hp_test_sk_abcdef');
  });
});
