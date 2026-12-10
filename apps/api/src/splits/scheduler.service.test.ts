import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service';
import type { SplitEngineService } from './engine.service';
import { SchedulerService } from './scheduler.service';

describe('SchedulerService.tick', () => {
  const findMany = vi.fn();
  const update = vi.fn();
  const runScheduled = vi.fn();
  let scheduler: SchedulerService;

  beforeEach(() => {
    findMany.mockReset();
    update.mockReset().mockResolvedValue({});
    runScheduled.mockReset();

    scheduler = new SchedulerService(
      { paySchedule: { findMany, update } } as unknown as PrismaService,
      { runScheduled } as unknown as SplitEngineService,
    );
  });

  it('runs a due schedule once and advances it a month', async () => {
    findMany.mockResolvedValue([
      {
        id: 'sched_1',
        userId: 'user_1',
        dayOfMonth: 25,
        nextRunAt: new Date('2026-12-25T08:00:00Z'),
      },
    ]);
    runScheduled.mockResolvedValue({ id: 'run_1' });

    const result = await scheduler.tick(new Date('2026-12-25T09:00:00Z'));

    expect(runScheduled).toHaveBeenCalledWith(
      'user_1',
      'sched_1',
      new Date('2026-12-25T08:00:00Z'),
    );
    expect(update).toHaveBeenCalledWith({
      where: { id: 'sched_1' },
      data: { nextRunAt: new Date('2027-01-25T08:00:00Z') },
    });
    expect(result).toEqual({ processed: 1, runs: 1, skipped: 0 });
  });

  it('advances even when there is nothing to split', async () => {
    findMany.mockResolvedValue([
      {
        id: 'sched_2',
        userId: 'user_2',
        dayOfMonth: 5,
        nextRunAt: new Date('2026-11-05T08:00:00Z'),
      },
    ]);
    runScheduled.mockResolvedValue(null);

    const result = await scheduler.tick(new Date('2026-12-10T00:00:00Z'));

    expect(result).toEqual({ processed: 1, runs: 0, skipped: 1 });
    // The missed November and December cycles are skipped, not replayed.
    expect(update.mock.calls[0]?.[0]?.data.nextRunAt.toISOString()).toBe(
      '2027-01-05T08:00:00.000Z',
    );
  });

  it('does nothing when no schedule is due', async () => {
    findMany.mockResolvedValue([]);
    await expect(scheduler.tick()).resolves.toEqual({ processed: 0, runs: 0, skipped: 0 });
    expect(runScheduled).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});
