import { nextRunAt } from './schedule';

describe('nextRunAt', () => {
  it('uses the current month when the day is still ahead', () => {
    const now = new Date('2026-12-10T12:00:00Z');
    expect(nextRunAt(25, now).toISOString()).toBe('2026-12-25T08:00:00.000Z');
  });

  it('rolls to next month once this month’s run has passed', () => {
    const now = new Date('2026-12-28T08:00:01Z');
    expect(nextRunAt(25, now).toISOString()).toBe('2027-01-25T08:00:00.000Z');
  });

  it('rolls across a year boundary', () => {
    const now = new Date('2026-12-29T09:00:00Z');
    expect(nextRunAt(5, now).toISOString()).toBe('2027-01-05T08:00:00.000Z');
  });

  it('rejects days that do not exist in every month', () => {
    expect(() => nextRunAt(29, new Date())).toThrow(RangeError);
    expect(() => nextRunAt(0, new Date())).toThrow(RangeError);
  });
});
