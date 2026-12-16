import { describe, expect, it, vi } from 'vitest';
import { connectWithRetry } from './prisma.service';

describe('connectWithRetry', () => {
  it('retries with exponential backoff until the connection succeeds', async () => {
    const attempts = [new Error('P1001'), new Error('P1017'), undefined];
    const connect = vi.fn(async () => {
      const next = attempts.shift();
      if (next) throw next;
    });
    const delays: number[] = [];
    const retries: number[] = [];

    await connectWithRetry(connect, {
      attempts: 5,
      baseDelayMs: 100,
      sleep: async (ms) => {
        delays.push(ms);
      },
      onRetry: (attempt) => {
        retries.push(attempt);
      },
    });

    expect(connect).toHaveBeenCalledTimes(3);
    expect(delays).toEqual([100, 200]);
    expect(retries).toEqual([1, 2]);
  });

  it('stops after the configured number of attempts and rethrows the last error', async () => {
    const connect = vi.fn(async () => {
      throw new Error('still down');
    });
    const sleep = vi.fn(async () => undefined);

    await expect(connectWithRetry(connect, { attempts: 3, baseDelayMs: 1, sleep })).rejects.toThrow(
      'still down',
    );
    expect(connect).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('does not sleep when the first connection succeeds', async () => {
    const connect = vi.fn(async () => undefined);
    const sleep = vi.fn(async () => undefined);

    await connectWithRetry(connect, { sleep });

    expect(connect).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});
