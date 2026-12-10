/**
 * Salary day runs at 09:00 Africa/Lagos. Lagos is UTC+1 year-round (no DST),
 * so the stored UTC instant is 08:00.
 */
export const SCHEDULE_HOUR_UTC = 8;

export function nextRunAt(dayOfMonth: number, now: Date): Date {
  if (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 28) {
    throw new RangeError('dayOfMonth must be between 1 and 28');
  }

  const thisMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), dayOfMonth, SCHEDULE_HOUR_UTC, 0, 0, 0),
  );
  if (thisMonth.getTime() > now.getTime()) return thisMonth;

  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, dayOfMonth, SCHEDULE_HOUR_UTC, 0, 0, 0),
  );
}

