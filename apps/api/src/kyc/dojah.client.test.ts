import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../config/env';
import { DojahError, HttpDojahClient } from './dojah.client';

const env = {
  DOJAH_BASE_URL: 'https://sandbox.dojah.io',
  DOJAH_APP_ID: 'app_123',
  DOJAH_SECRET_KEY: 'secret_123',
  DOJAH_MATCH_THRESHOLD: 80,
} as Env;

describe('HttpDojahClient', () => {
  const fetchMock = vi.fn();
  let client: HttpDojahClient;

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    client = new HttpDojahClient(env);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const input = {
    idType: 'BVN' as const,
    idNumber: '22222222222',
    selfieImageBase64: 'AAAA',
  };

  it('posts the identifier and selfie with raw auth headers', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          entity: { selfie_verification: { match: true, confidence_value: 99.4 } },
        }),
        { status: 200 },
      ),
    );

    const result = await client.verify(input);
    expect(result).toEqual({ matched: true, confidence: 99.4 });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://sandbox.dojah.io/api/v1/kyc/bvn/verify');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('secret_123');
    expect((init.headers as Record<string, string>).AppId).toBe('app_123');
    expect(JSON.parse(init.body as string)).toMatchObject({
      bvn: '22222222222',
      selfie_image: 'AAAA',
      threshold: 80,
    });
  });

  it('uses the nin endpoint for NIN', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ entity: { selfie_verification: { match: false, confidence_value: 12 } } }),
        { status: 200 },
      ),
    );

    const result = await client.verify({ ...input, idType: 'NIN', idNumber: '70123456789' });
    expect(result).toEqual({ matched: false, confidence: 12 });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/api/v1/kyc/nin/verify');
    expect(JSON.parse(init.body as string)).toMatchObject({ nin: '70123456789' });
  });

  it('maps 429 to RATE_LIMITED', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 429 }));
    await expect(client.verify(input)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('maps 4xx to PROVIDER_REJECTED and 5xx to PROVIDER_UNAVAILABLE', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 400 }));
    await expect(client.verify(input)).rejects.toMatchObject({ code: 'PROVIDER_REJECTED' });

    fetchMock.mockResolvedValueOnce(new Response('', { status: 503 }));
    await expect(client.verify(input)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });

  it('rejects malformed success responses', async () => {
    fetchMock.mockResolvedValue(new Response('not-json', { status: 200 }));
    await expect(client.verify(input)).rejects.toBeInstanceOf(DojahError);

    fetchMock.mockResolvedValue(new Response(JSON.stringify({ entity: {} }), { status: 200 }));
    await expect(client.verify(input)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('posts the selfie to the liveness endpoint and reads the documented fields', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          entity: {
            liveness: { liveness_check: true, liveness_probability: 88.7 },
            face: { face_detected: true },
          },
        }),
        { status: 200 },
      ),
    );

    const result = await client.checkLiveness({ selfieImageBase64: 'AAAA' });
    expect(result).toEqual({ live: true, probability: 88.7 });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://sandbox.dojah.io/api/v1/ml/liveness');
    expect(JSON.parse(init.body as string)).toEqual({ image: 'AAAA' });
    expect((init.headers as Record<string, string>).Authorization).toBe('secret_123');
  });

  it('treats a low liveness probability as not live', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          entity: { liveness: { liveness_probability: 0.14 } },
        }),
        { status: 200 },
      ),
    );

    await expect(client.checkLiveness({ selfieImageBase64: 'AAAA' })).resolves.toEqual({
      live: false,
      probability: 0.14,
    });
  });

  it('rejects a liveness response without a liveness object', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ entity: {} }), { status: 200 }),
    );
    await expect(client.checkLiveness({ selfieImageBase64: 'AAAA' })).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });

  it('maps network failures to PROVIDER_UNAVAILABLE', async () => {
    fetchMock.mockRejectedValue(new Error('boom'));
    await expect(client.verify(input)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });
});
