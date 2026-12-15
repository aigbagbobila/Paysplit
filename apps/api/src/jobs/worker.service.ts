import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ENV } from '../config/env.module';
import type { Env } from '../config/env';
import { SplitEngineService } from '../splits/engine.service';
import { SchedulerService } from '../splits/scheduler.service';
import { WebhookEventsService } from '../webhooks/webhook-events.service';
import { BalanceReconcilerService } from './balance-reconciler.service';
import { JobQueueService } from './job-queue.service';
import { PayInPollerService } from './payin-poller.service';
import { QUEUE_SPLIT_RUN, QUEUE_WEBHOOK_PROCESS } from './queues';
import { TransferReconcilerService } from './transfer-reconciler.service';

const TRANSFER_RECONCILE_MS = 30_000;
const PAYIN_POLL_MS = 60_000;
const BALANCE_RECONCILE_MS = 5 * 60_000;
const SCHEDULER_MS = 60_000;
const CLEANUP_MS = 60 * 60_000;

export interface WorkerTickResult {
  jobs: number;
  maintenance: Record<string, unknown>;
}

/**
 * Background worker for the Postgres job queue plus the periodic reliability
 * jobs. Runs inside the API process (Render free has no separate worker tier);
 * every task is idempotent and jobs are claimed with SKIP LOCKED, so a second
 * instance is safe. `POST /internal/tick` remains for the Render cron fallback.
 */
@Injectable()
export class WorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkerService.name);
  private timer: NodeJS.Timeout | null = null;
  private readonly lastRun = new Map<string, number>();
  private ticking = false;

  constructor(
    private readonly jobs: JobQueueService,
    private readonly webhooks: WebhookEventsService,
    private readonly engine: SplitEngineService,
    private readonly scheduler: SchedulerService,
    private readonly transferReconciler: TransferReconcilerService,
    private readonly payInPoller: PayInPollerService,
    private readonly balanceReconciler: BalanceReconcilerService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    if (!this.env.ENABLE_WORKERS || this.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      void this.tick().catch(() => this.logger.warn('Worker tick failed'));
    }, this.env.WORKER_INTERVAL_MS);
    this.timer.unref?.();
    this.logger.log(`Worker started (interval ${this.env.WORKER_INTERVAL_MS}ms)`);
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(now: Date = new Date()): Promise<WorkerTickResult> {
    if (this.ticking) return { jobs: 0, maintenance: { skipped: 'already_running' } };
    this.ticking = true;
    try {
      await this.jobs.recoverStuck(now);
      const processed = await this.drainJobs(now);
      const maintenance = await this.runMaintenance(now);
      // Pollers/schedulers may have enqueued split jobs.
      const afterMaintenance = await this.drainJobs(now);
      return { jobs: processed + afterMaintenance, maintenance };
    } finally {
      this.ticking = false;
    }
  }

  /** Processes due jobs in every queue until none are left (bounded rounds). */
  async drainJobs(now: Date = new Date(), maxRounds = 20): Promise<number> {
    let processed = 0;
    for (let round = 0; round < maxRounds; round += 1) {
      let roundCount = 0;
      for (const queue of [QUEUE_WEBHOOK_PROCESS, QUEUE_SPLIT_RUN]) {
        const claimed = await this.jobs.claim(queue, 10, now);
        for (const job of claimed) {
          try {
            const payload = (job.payload ?? {}) as Record<string, unknown>;
            if (queue === QUEUE_WEBHOOK_PROCESS) {
              const webhookEventId = payload.webhookEventId;
              if (typeof webhookEventId === 'string') {
                await this.webhooks.processEvent(webhookEventId);
              }
            } else if (queue === QUEUE_SPLIT_RUN) {
              const payInId = payload.payInId;
              if (typeof payInId === 'string') {
                await this.engine.runForPayIn(payInId);
              }
            }
            await this.jobs.complete(job.id);
          } catch (error) {
            await this.jobs.fail(job, error);
          }
          roundCount += 1;
          processed += 1;
        }
      }
      if (roundCount === 0) break;
    }
    return processed;
  }

  /** Periodic maintenance; `force` bypasses the in-memory cadence (tests). */
  async runMaintenance(
    now: Date = new Date(),
    options: { force?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    const ms = now.getTime();
    const due = (name: string, interval: number): boolean =>
      options.force === true || ms - (this.lastRun.get(name) ?? 0) >= interval;
    const results: Record<string, unknown> = {};

    const run = async (name: string, work: () => Promise<unknown>): Promise<void> => {
      if (!due(name, 0)) return;
      try {
        results[name] = await work();
        this.lastRun.set(name, ms);
      } catch {
        this.logger.warn(`Worker task ${name} failed`);
        results[name] = 'error';
      }
    };

    if (due('scheduler', SCHEDULER_MS)) {
      await run('scheduler', () => this.scheduler.tick(now));
      this.lastRun.set('scheduler', ms);
    }
    if (due('transfers', TRANSFER_RECONCILE_MS)) {
      try {
        results.transfers = await this.transferReconciler.reconcileDue(now);
        this.lastRun.set('transfers', ms);
      } catch {
        this.logger.warn('Worker task transfers failed');
        results.transfers = 'error';
      }
    }
    if (due('payins', PAYIN_POLL_MS)) {
      try {
        results.payins = await this.payInPoller.pollDue(now);
        this.lastRun.set('payins', ms);
      } catch {
        this.logger.warn('Worker task payins failed');
        results.payins = 'error';
      }
    }
    if (due('balance', BALANCE_RECONCILE_MS)) {
      try {
        const reconciled = await this.balanceReconciler.reconcile(now);
        results.balance = reconciled;
        this.lastRun.set('balance', ms);
      } catch {
        this.logger.warn('Worker task balance failed');
        results.balance = 'error';
      }
    }
    if (due('cleanup', CLEANUP_MS)) {
      try {
        results.cleanup = await this.jobs.cleanup(now, {
          jobDays: this.env.JOB_RETENTION_DAYS,
          webhookDays: this.env.WEBHOOK_EVENT_RETENTION_DAYS,
        });
        this.lastRun.set('cleanup', ms);
      } catch {
        this.logger.warn('Worker task cleanup failed');
        results.cleanup = 'error';
      }
    }

    return results;
  }
}
