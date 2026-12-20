import { ServiceUnavailableException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../config/env';
import { HttpClerkDirectory } from './clerk-user-directory';

const env = {
  CLERK_API_URL: 'https://api.clerk.com',
  CLERK_SECRET_KEY: 'sk_test_123',
} as unknown as Env;

describe('HttpClerkDirectory', () => {
  const fetchMock = vi.fn();
  let directory: HttpClerkDirectory;

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    directory = new HttpClerkDirectory(env);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the primary email and full name', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          first_name: 'Ada',
          last_name: 'Obi',
          primary_email_address_id: 'email_2',
          email_addresses: [
            { id: 'email_1', email_address: 'old@example.com' },
            { id: 'email_2', email_address: 'Ada@Example.com' },
          ],
        }),
        { status: 200 },
      ),
    );

    await expect(directory.getProfile('clerk_1')).resolves.toEqual({
      email: 'ada@example.com',
      fullName: 'Ada Obi',
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/v1/users/clerk_1');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk_test_123');
  });

  it('falls back to the first email and its local part when no name is set', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          email_addresses: [{ id: 'email_1', email_address: 'solo@example.com' }],
        }),
        { status: 200 },
      ),
    );
    await expect(directory.getProfile('clerk_1')).resolves.toEqual({
      email: 'solo@example.com',
      fullName: 'solo',
    });
  });

  it('uses the Clerk username when first and last name are empty', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          first_name: null,
          last_name: null,
          username: 'aigbagbobila',
          email_addresses: [{ id: 'email_1', email_address: 'aigbagbobila34@example.com' }],
        }),
        { status: 200 },
      ),
    );
    await expect(directory.getProfile('clerk_1')).resolves.toEqual({
      email: 'aigbagbobila34@example.com',
      fullName: 'aigbagbobila',
    });
  });

  it('prefers first and last name over username', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          first_name: 'Ada',
          last_name: 'Obi',
          username: 'adaobi',
          email_addresses: [{ id: 'email_1', email_address: 'ada@example.com' }],
        }),
        { status: 200 },
      ),
    );
    await expect(directory.getProfile('clerk_1')).resolves.toEqual({
      email: 'ada@example.com',
      fullName: 'Ada Obi',
    });
  });

  it('fails closed when Clerk is unavailable', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 500 }));
    await expect(directory.getProfile('clerk_1')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('rejects a profile without an email', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ email_addresses: [] }), { status: 200 }),
    );
    await expect(directory.getProfile('clerk_1')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
