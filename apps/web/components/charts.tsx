'use client';

import type { Dashboard } from '@paysplit/api-client';
import { formatDayMonth, formatKobo, percentFromBps } from '@/lib/format';

export function SalaryFlowChart({ dashboard }: { dashboard: Dashboard }) {
  const payIns = [...dashboard.recentPayIns].reverse().slice(-6);
  const max = payIns.reduce((current, payIn) => Math.max(current, Number(payIn.grossKobo)), 1);
  const outflow = Number(dashboard.cashFlow.lastSalary?.outflowKobo ?? '0');

  const points = payIns.length
    ? payIns.map((payIn, index) => {
        const gross = Number(payIn.grossKobo);
        const outflowForPoint = index === payIns.length - 1 ? outflow : 0;
        return {
          label: formatDayMonth(payIn.occurredAt),
          gross,
          outflow: Math.min(gross, outflowForPoint),
          height: Math.max(8, Math.round((gross / max) * 100)),
          outflowHeight: Math.min(
            100,
            Math.round(((index === payIns.length - 1 ? Math.min(gross, outflow) : 0) / max) * 100),
          ),
        };
      })
    : [40, 62, 48, 74, 55, 82].map((height, index) => ({
        label: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'][index] ?? '',
        gross: 0,
        outflow: 0,
        height,
        outflowHeight: height * 0.35,
      }));

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500">Cash Flow</p>
          <p className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            {formatKobo(dashboard.cashFlow.last30Days.inflowKobo)}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400">
            Inflow last 30 days · Net {formatKobo(dashboard.cashFlow.last30Days.netKobo)}
          </p>
        </div>
        <div className="flex items-center gap-4 text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#2F9BEF]" /> Salary in
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#0B1B29]" /> Allocated out
          </span>
        </div>
      </div>

      <div className="relative mt-6 h-44">
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
          {[0, 1, 2, 3].map((line) => (
            <span key={line} className="block border-t border-dashed border-slate-100" />
          ))}
        </div>
        <div className="relative flex h-full items-end gap-2.5 sm:gap-4">
          {points.map((point, index) => {
            const isLatest = index === points.length - 1;
            return (
              <div key={`${point.label}-${String(index)}`} className="group flex h-full flex-1 flex-col justify-end">
                <div className="relative flex h-full items-end justify-center">
                  <div
                    className="relative w-full max-w-[54px] overflow-hidden rounded-t-lg transition-all"
                    style={{ height: `${String(point.height)}%` }}
                    title={`${point.label}: ${formatKobo(point.gross)}`}
                  >
                    <div
                      className={
                        isLatest
                          ? 'absolute inset-0 bg-gradient-to-t from-[#1E8BDD] to-[#5AB5F7]'
                          : 'absolute inset-0 bg-[#DCEEFF] group-hover:bg-[#C5E4FF]'
                      }
                    />
                    {point.outflowHeight > 0 ? (
                      <div
                        className="absolute inset-x-0 bottom-0 bg-[#0B1B29]"
                        style={{ height: `${String(Math.min(100, (point.outflowHeight / point.height) * 100))}%` }}
                      />
                    ) : null}
                  </div>
                </div>
                <span className="mt-2 truncate text-center text-[10px] text-slate-400">{point.label}</span>
              </div>
            );
          })}
        </div>
      </div>
      {dashboard.cashFlow.last90Days ? (
        <p className="mt-4 text-[11px] text-slate-400">
          90-day inflow {formatKobo(dashboard.cashFlow.last90Days.inflowKobo)} · outflow{' '}
          {formatKobo(dashboard.cashFlow.last90Days.outflowKobo)}
        </p>
      ) : null}
    </div>
  );
}

const DONUT_COLORS = ['#0B1B29', '#2F9BEF', '#13A452', '#F05A28', '#7848F5', '#94A3B8'];

export function PartitionDonut({ dashboard }: { dashboard: Dashboard }) {
  const distribution = dashboard.salaryDistribution;
  if (!distribution) {
    return (
      <div className="flex h-[260px] flex-col items-center justify-center text-center">
        <div className="h-28 w-28 rounded-full border-[12px] border-slate-100" />
        <p className="mt-4 text-xs text-slate-400">Your partition appears after the first salary split.</p>
      </div>
    );
  }

  const segments = [
    ...distribution.items.map((item, index) => ({
      label: item.label || item.ruleName,
      bps: item.shareBps,
      color: DONUT_COLORS[(index + 1) % DONUT_COLORS.length] ?? '#2F9BEF',
    })),
    { label: 'Left in collection', bps: distribution.remainderBps, color: DONUT_COLORS[0] },
  ].filter((segment) => segment.bps > 0);

  const circumference = 2 * Math.PI * 42;
  let offset = 0;

  return (
    <div>
      <div className="flex flex-col items-center">
        <div className="relative h-40 w-40">
          <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" role="img" aria-label="Salary partition">
            <circle cx="50" cy="50" r="42" fill="none" stroke="#EEF2F7" strokeWidth="11" />
            {segments.map((segment) => {
              const length = (Math.min(10_000, segment.bps) / 10_000) * circumference;
              const dash = `${String(length)} ${String(circumference - length)}`;
              const currentOffset = offset;
              offset += length;
              return (
                <circle
                  key={segment.label}
                  cx="50"
                  cy="50"
                  r="42"
                  fill="none"
                  stroke={segment.color}
                  strokeWidth="11"
                  strokeDasharray={dash}
                  strokeDashoffset={-currentOffset}
                  strokeLinecap="butt"
                />
              );
            })}
          </svg>
          <div className="absolute inset-0 grid place-items-center text-center">
            <div>
              <p className="text-[10px] text-slate-400">Total salary</p>
              <p className="text-base font-semibold text-slate-900">{formatKobo(distribution.grossKobo)}</p>
              <p className="text-[10px] text-slate-400">{formatDayMonth(distribution.occurredAt)}</p>
            </div>
          </div>
        </div>
        <div className="mt-4 w-full space-y-2">
          {segments.slice(0, 4).map((segment) => (
            <div key={segment.label} className="flex items-center justify-between gap-3 text-xs">
              <span className="flex min-w-0 items-center gap-2 text-slate-600">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: segment.color }} />
                <span className="truncate">{segment.label}</span>
              </span>
              <span className="font-medium text-slate-800">{percentFromBps(segment.bps)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
