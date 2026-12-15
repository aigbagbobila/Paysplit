import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SplitEngineService } from './engine.service';
import { nextRunAt } from './schedule';

export interface TickResult {
  processed: number;
  runs: number;
  skipped: number;
}

@Injectable()
export class SchedulerService {
  private readonly logger = new Logger(SchedulerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: SplitEngineService,
  ) {}

  /**
   * Catch-up scheduler. A pay-in is the only trigger for splitting salary
   * money: this tick never invents a run from the collection balance. For each
   * due schedule it looks for unsplit pay-ins (`status = RECEIVED`, i.e. the
   * webhook path did not complete) and runs them through the same
   * `payin:<payInId>` cycle key, which is unique in `split_runs`.
   *
   * A salary credit and a tick in the same cycle therefore produce exactly one
   * run, and missed cycles catch up with one pass instead of a burst.
   */
  async tick(now: Date = new Date()): Promise<TickResult> {
    const due = await this.prisma.paySchedule.findMany({
      where: { enabled: true, nextRunAt: { lte: now } },
      orderBy: { nextRunAt: 'asc' },
      take: 25,
      select: { id: true, userId: true, dayOfMonth: true, nextRunAt: true },
    });

    let runs = 0;
    let skipped = 0;
    for (const schedule of due) {
      const unsplit = await this.prisma.payIn.findMany({
        where: { userId: schedule.userId, status: 'RECEIVED' },
        orderBy: { occurredAt: 'asc' },
        take: 25,
        select: { id: true },
      });

      let scheduleRuns = 0;
      for (const payIn of unsplit) {
        try {
          const run = await this.engine.runForPayIn(payIn.id);
          if (run) {
            scheduleRuns += 1;
            runs += 1;
          }
        } catch {
          this.logger.warn('Scheduled catch-up for a pay-in failed; it stays unsplit');
        }
      }
      if (scheduleRuns === 0) skipped += 1;

      await this.prisma.paySchedule.update({
        where: { id: schedule.id },
        data: { nextRunAt: nextRunAt(schedule.dayOfMonth, now) },
      });
    }

    if (due.length > 0) {
      this.logger.log(`Tick processed ${due.length} schedules (${runs} runs, ${skipped} skipped)`);
    }
    return { processed: due.length, runs, skipped };
  }
}
