import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

const CONNECT_ATTEMPTS = 5;
const CONNECT_BASE_DELAY_MS = 500;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface ConnectRetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  onRetry?: (attempt: number, delayMs: number) => void;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Retries the initial connection with exponential backoff. Neon suspends idle
 * computes; the first connection after a suspend can fail or time out while the
 * compute wakes. The attempt count and delay are bounded so a bad URL or
 * credential still fails fast.
 */
export async function connectWithRetry(
  connect: () => Promise<void>,
  options: ConnectRetryOptions = {},
): Promise<void> {
  const attempts = options.attempts ?? CONNECT_ATTEMPTS;
  const baseDelayMs = options.baseDelayMs ?? CONNECT_BASE_DELAY_MS;
  const sleep = options.sleep ?? defaultSleep;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await connect();
      return;
    } catch (error) {
      if (attempt >= attempts) throw error;
      const delayMs = baseDelayMs * 2 ** (attempt - 1);
      options.onRetry?.(attempt, delayMs);
      await sleep(delayMs);
    }
  }
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit(): Promise<void> {
    await connectWithRetry(() => this.$connect(), {
      onRetry: (attempt, delayMs) =>
        this.logger.warn(`Database connection failed (attempt ${attempt}); retrying in ${delayMs}ms`),
    });
    this.logger.log('Connected to Postgres');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
