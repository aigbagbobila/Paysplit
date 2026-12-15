import { Injectable } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

interface ThrottlerStorageRecord {
  totalHits: number;
  timeToExpire: number;
  isBlocked: boolean;
  timeToBlockExpire: number;
}

interface CounterRow {
  total_hits: unknown;
  expires_at: Date | string;
  blocked_until: Date | string | null;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/**
 * Postgres-backed throttler storage so rate limits survive restarts and are
 * shared across multiple API instances. Expired rows are removed lazily by
 * the cleanup worker (and naturally reset on the next increment).
 */
@Injectable()
export class PostgresThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly prisma: PrismaService) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const composite = `${throttlerName}:${key}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttl);
    const rows = await this.prisma.$queryRaw<CounterRow[]>(Prisma.sql`
      INSERT INTO "rate_limit_counters" ("key", "total_hits", "expires_at")
      VALUES (${composite}, 1, ${expiresAt})
      ON CONFLICT ("key") DO UPDATE SET
        "total_hits" = CASE
          WHEN "rate_limit_counters"."expires_at" <= ${now} THEN 1
          ELSE "rate_limit_counters"."total_hits" + 1
        END,
        "expires_at" = CASE
          WHEN "rate_limit_counters"."expires_at" <= ${now} THEN ${expiresAt}
          ELSE "rate_limit_counters"."expires_at"
        END,
        "blocked_until" = CASE
          WHEN "rate_limit_counters"."blocked_until" IS NOT NULL
               AND "rate_limit_counters"."blocked_until" <= ${now} THEN NULL
          ELSE "rate_limit_counters"."blocked_until"
        END
      RETURNING "total_hits", "expires_at", "blocked_until"
    `);

    const row = rows[0];
    if (!row) {
      return { totalHits: 1, timeToExpire: Math.ceil(ttl / 1000), isBlocked: false, timeToBlockExpire: 0 };
    }

    const totalHits = Number(String(row.total_hits));
    const windowExpires = toDate(row.expires_at);
    let blockedUntil = row.blocked_until ? toDate(row.blocked_until) : null;
    let isBlocked = blockedUntil !== null && blockedUntil.getTime() > now.getTime();

    if (!isBlocked && totalHits > limit && blockDuration > 0) {
      blockedUntil = new Date(now.getTime() + blockDuration);
      await this.prisma.rateLimitCounter.update({
        where: { key: composite },
        data: { blockedUntil },
      });
      isBlocked = true;
    }

    const timeToExpire = Math.max(
      1,
      Math.ceil((windowExpires.getTime() - now.getTime()) / 1000),
    );
    const timeToBlockExpire = isBlocked && blockedUntil
      ? Math.max(1, Math.ceil((blockedUntil.getTime() - now.getTime()) / 1000))
      : totalHits > limit
        ? timeToExpire
        : 0;

    return {
      totalHits,
      timeToExpire,
      isBlocked: isBlocked || totalHits > limit,
      timeToBlockExpire,
    };
  }
}
