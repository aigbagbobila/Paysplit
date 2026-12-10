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
   * Catch-up scheduler: every enabled schedule whose nextRunAt is due runs once
   * for its most recent cycle, then advances to the next month. Missing several
   * months does not produce a burst of runs.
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
      const run = await this.engine.runScheduled(schedule.userId, schedule.id, schedule.nextRunAt);
      if (run) runs += 1;
      else skipped += 1;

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
