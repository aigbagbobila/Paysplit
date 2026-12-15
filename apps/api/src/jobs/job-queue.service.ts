import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface ClaimedJob {
  id: string;
  queue: string;
  payload: unknown;
  attempts: number;
  maxAttempts: number;
  runAt: Date;
}

interface RawJobRow {
  id: string;
  queue: string;
  payload: unknown;
  attempts: number | string | { toString(): string };
  maxAttempts: number | string | { toString(): string };
  runAt: Date | string;
}

function toNumber(value: RawJobRow['attempts']): number {
  if (typeof value === 'number') return value;
  return Number(value.toString());
}

const BACKOFF_BASE_MS = 30_000;
const BACKOFF_CAP_MS = 10 * 60_000;

/** Exponential backoff for failed jobs: 30s, 60s, 120s… capped at 10 minutes. */
export function jobBackoffMs(attempts: number): number {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** exponent);
}

/**
 * Durable Postgres-backed job queue.
 *
 * Jobs live in the `jobs` table and are claimed with
 * `SELECT … FOR UPDATE SKIP LOCKED`, so multiple API instances can run workers
 * without Redis or double-processing. Failed jobs retry with exponential
 * backoff until `maxAttempts`.
 */
@Injectable()
export class JobQueueService {
  private readonly logger = new Logger(JobQueueService.name);

  constructor(private readonly prisma: PrismaService) {}

  async enqueue(
    queue: string,
    payload: Record<string, unknown>,
    options: { runAt?: Date; maxAttempts?: number } = {},
  ): Promise<string> {
    const job = await this.prisma.job.create({
      data: {
        queue,
        payload: payload as Prisma.InputJsonValue,
        runAt: options.runAt ?? new Date(),
        maxAttempts: options.maxAttempts ?? 5,
      },
      select: { id: true },
    });
    return job.id;
  }

  async claim(queue: string, limit = 10, now: Date = new Date()): Promise<ClaimedJob[]> {
    const rows = await this.prisma.$queryRaw<RawJobRow[]>(Prisma.sql`
      UPDATE "jobs"
      SET "status" = 'PROCESSING', "locked_at" = ${now}, "attempts" = "attempts" + 1,
          "updated_at" = ${now}
      WHERE "id" IN (
        SELECT "id" FROM "jobs"
        WHERE "queue" = ${queue}
          AND "status" = 'PENDING'
          AND "run_at" <= ${now}
        ORDER BY "run_at" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT ${limit}
      )
      RETURNING "id", "queue", "payload", "attempts",
                "max_attempts" AS "maxAttempts", "run_at" AS "runAt"
    `);
    return rows.map((row) => ({
      id: row.id,
      queue: row.queue,
      payload: row.payload,
      attempts: toNumber(row.attempts),
      maxAttempts: toNumber(row.maxAttempts),
      runAt: row.runAt instanceof Date ? row.runAt : new Date(row.runAt),
    }));
  }

  async complete(jobId: string): Promise<void> {
    await this.prisma.job.update({
      where: { id: jobId },
      data: { status: 'DONE', lastError: null },
    });
  }

  async fail(job: ClaimedJob, error: unknown): Promise<void> {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
    const now = new Date();
    if (job.attempts >= job.maxAttempts) {
      await this.prisma.job.update({
        where: { id: job.id },
        data: { status: 'FAILED', lastError: message },
      });
      this.logger.warn(`Job ${job.queue}#${job.id} exhausted ${job.maxAttempts} attempts`);
      return;
    }
    await this.prisma.job.update({
      where: { id: job.id },
      data: {
        status: 'PENDING',
        lastError: message,
        runAt: new Date(now.getTime() + jobBackoffMs(job.attempts)),
      },
    });
  }

  /** Returns jobs stranded in PROCESSING by a crashed worker back to the queue. */
  async recoverStuck(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - 5 * 60_000);
    const result = await this.prisma.job.updateMany({
      where: { status: 'PROCESSING', lockedAt: { lt: cutoff } },
      data: { status: 'PENDING', runAt: now, lockedAt: null },
    });
    return result.count;
  }

  /** Deletes finished jobs, expired rate-limit/idempotency rows and old webhook payloads. */
  async cleanup(
    now: Date = new Date(),
    retention: { jobDays?: number; webhookDays?: number } = {},
  ): Promise<{ jobs: number; rateLimits: number; webhookEvents: number; idempotencyKeys: number }> {
    const jobCutoff = new Date(now.getTime() - (retention.jobDays ?? 7) * 86_400_000);
    const webhookCutoff = new Date(
      now.getTime() - (retention.webhookDays ?? 30) * 86_400_000,
    );
    const [jobs, rateLimits, webhookEvents, idempotencyKeys] = await Promise.all([
      this.prisma.job.deleteMany({
        where: {
          status: { in: ['DONE', 'FAILED'] },
          updatedAt: { lt: jobCutoff },
        },
      }),
      this.prisma.rateLimitCounter.deleteMany({ where: { expiresAt: { lt: now } } }),
      this.prisma.webhookEvent.deleteMany({
        where: {
          status: { in: ['PROCESSED', 'FAILED'] },
          receivedAt: { lt: webhookCutoff },
        },
      }),
      this.prisma.idempotencyKey.deleteMany({ where: { expiresAt: { lt: now } } }),
    ]);
    return {
      jobs: jobs.count,
      rateLimits: rateLimits.count,
      webhookEvents: webhookEvents.count,
      idempotencyKeys: idempotencyKeys.count,
    };
  }
}
