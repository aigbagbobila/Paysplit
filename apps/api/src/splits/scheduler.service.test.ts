import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service';
import type { SplitEngineService } from './engine.service';
import { SchedulerService } from './scheduler.service';

describe('SchedulerService.tick', () => {
  const findSchedules = vi.fn();
  const findPayIns = vi.fn();
  const update = vi.fn();
  const runForPayIn = vi.fn();
  let scheduler: SchedulerService;

  beforeEach(() => {
    findSchedules.mockReset();
    findPayIns.mockReset().mockResolvedValue([]);
    update.mockReset().mockResolvedValue({});
    runForPayIn.mockReset();

    scheduler = new SchedulerService(
      {
        paySchedule: { findMany: findSchedules, update },
        payIn: { findMany: findPayIns },
      } as unknown as PrismaService,
      { runForPayIn } as unknown as SplitEngineService,
    );
  });

  it('catches up an unsplit pay-in once and advances the schedule', async () => {
    findSchedules.mockResolvedValue([
      {
        id: 'sched_1',
        userId: 'user_1',
        dayOfMonth: 25,
        nextRunAt: new Date('2026-12-25T08:00:00Z'),
      },
    ]);
    findPayIns.mockResolvedValue([{ id: 'payin_1' }]);
    runForPayIn.mockResolvedValue({ id: 'run_1' });

    const result = await scheduler.tick(new Date('2026-12-25T09:00:00Z'));

    expect(findPayIns).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user_1', status: 'RECEIVED' },
      }),
    );
    expect(runForPayIn).toHaveBeenCalledWith('payin_1');
    expect(update).toHaveBeenCalledWith({
      where: { id: 'sched_1' },
      data: { nextRunAt: new Date('2027-01-25T08:00:00Z') },
    });
    expect(result).toEqual({ processed: 1, runs: 1, skipped: 0 });
  });

  it('never splits again when the salary pay-in was already split by the webhook', async () => {
    findSchedules.mockResolvedValue([
      {
        id: 'sched_2',
        userId: 'user_2',
        dayOfMonth: 5,
        nextRunAt: new Date('2026-11-05T08:00:00Z'),
      },
    ]);
    // The webhook path already marked the pay-in SPLIT_TRIGGERED, so there is
    // nothing left in the RECEIVED queue.
    findPayIns.mockResolvedValue([]);

    const result = await scheduler.tick(new Date('2026-12-10T00:00:00Z'));

    expect(runForPayIn).not.toHaveBeenCalled();
    expect(result).toEqual({ processed: 1, runs: 0, skipped: 1 });
    // The missed November and December cycles are skipped, not replayed.
    expect(update.mock.calls[0]?.[0]?.data.nextRunAt.toISOString()).toBe(
      '2027-01-05T08:00:00.000Z',
    );
  });

  it('does nothing when no schedule is due', async () => {
    findSchedules.mockResolvedValue([]);
    await expect(scheduler.tick()).resolves.toEqual({ processed: 0, runs: 0, skipped: 0 });
    expect(findPayIns).not.toHaveBeenCalled();
    expect(runForPayIn).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});
