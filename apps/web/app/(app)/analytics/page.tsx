'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Download } from 'lucide-react';
import { useApi, useAuthState } from '@/components/providers';
import { useDownload } from '@/lib/download';
import { useToast } from '@/components/toast';
import { PageHeader } from '@/components/page-header';
import { Badge, Button, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui';
import { PartitionDonut, SalaryFlowChart } from '@/components/charts';
import {
  formatDateTime,
  formatKobo,
  percentFromBps,
  statusLabel,
  statusTone,
  titleCase,
} from '@/lib/format';
import { cn } from '@/lib/utils';

function MetricCard({
  label,
  value,
  left,
  right,
  rightTone = 'emerald',
}: {
  label: string;
  value: string;
  left: string;
  right: string;
  rightTone?: 'emerald' | 'slate';
}) {
  return (
    <Card className="card-shadow border-slate-200/70 bg-gradient-to-b from-[#F3F9FF] to-white p-5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-slate-600">{label}</p>
        <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-300" />
      </div>
      <p className="mt-2 text-[25px] font-semibold tracking-tight text-slate-900">{value}</p>
      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-600">
        <span>{left}</span>
        <span className={cn('font-semibold', rightTone === 'emerald' ? 'text-emerald-700' : 'text-slate-700')}>
          {right}
        </span>
      </div>
    </Card>
  );
}

function ratioBps(part: bigint, whole: bigint): number | null {
  if (whole <= 0n) return null;
  return Number((part * 10_000n) / whole);
}

export default function AnalyticsPage() {
  const api = useApi();
  const download = useDownload();
  const { toast } = useToast();
  const { isSignedIn } = useAuthState();
  const [exporting, setExporting] = useState(false);

  const dashboardQuery = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.getDashboard(),
    enabled: isSignedIn,
  });
  const runsQuery = useQuery({
    queryKey: ['split-runs'],
    queryFn: () => api.listRuns(),
    enabled: isSignedIn,
  });

  const runs = runsQuery.data ?? [];
  const metrics = useMemo(() => {
    const dashboard = dashboardQuery.data;
    const payIns = dashboard?.recentPayIns ?? [];
    const inflow = payIns.reduce((sum, payIn) => sum + BigInt(payIn.grossKobo), 0n);
    const settled = payIns.filter((payIn) =>
      ['RECEIVED', 'COMPLETED', 'SPLIT_TRIGGERED'].includes(payIn.status.toUpperCase()),
    ).length;
    const distributed = runs.reduce((sum, run) => sum + BigInt(run.allocatedKobo), 0n);
    let totalItems = 0;
    let fundedItems = 0;
    let failedItems = 0;
    let skippedItems = 0;
    for (const run of runs) {
      for (const item of run.items) {
        totalItems += 1;
        const status = item.status.toUpperCase();
        if (status === 'SKIPPED') skippedItems += 1;
        else if (status === 'FAILED' || item.transfer?.status === 'FAILED') failedItems += 1;
        else if (item.transfer && item.transfer.status !== 'SUCCEEDED') continue;
        else fundedItems += 1;
      }
    }
    const wallets = dashboard?.savings.wallets ?? [];
    const targeted = wallets.filter((wallet) => wallet.targetKobo);
    const met = targeted.filter((wallet) => (wallet.progressBps ?? 0) >= 10_000).length;
    return {
      inflow,
      payInCount: payIns.length,
      settled,
      settledBps: payIns.length ? Math.round((settled / payIns.length) * 10_000) : null,
      distributed,
      distributedBps: ratioBps(distributed, inflow),
      totalItems,
      fundedItems,
      failedItems,
      skippedItems,
      successBps: totalItems ? Math.round((fundedItems / totalItems) * 10_000) : null,
      targeted: targeted.length,
      met,
      metBps: targeted.length ? Math.round((met / targeted.length) * 10_000) : null,
    };
  }, [dashboardQuery.data, runs]);

  async function exportStatement() {
    setExporting(true);
    try {
      await download('/statements/transactions.csv', 'paysplit-statement.csv');
      toast({ title: 'Statement downloaded', variant: 'success' });
    } catch (error) {
      toast({
        title: 'Could not export statement',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'error',
      });
    } finally {
      setExporting(false);
    }
  }

  if (!isSignedIn) return null;

  if (dashboardQuery.isLoading || runsQuery.isLoading) {
    return (
      <div className="space-y-5">
        <PageHeader title="Analytics" crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Analytics' }]} />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-32 w-full rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-80 w-full rounded-2xl" />
      </div>
    );
  }

  if (dashboardQuery.isError || runsQuery.isError || !dashboardQuery.data) {
    return (
      <div>
        <PageHeader title="Analytics" crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Analytics' }]} />
        <ErrorState
          title="Could not load your analytics"
          error={dashboardQuery.error ?? runsQuery.error ?? new Error('Analytics unavailable')}
          onRetry={() => {
            void dashboardQuery.refetch();
            void runsQuery.refetch();
          }}
        />
      </div>
    );
  }

  const dashboard = dashboardQuery.data;

  return (
    <div>
      <PageHeader
        title="Analytics"
        crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Analytics' }]}
        description="How much has landed, where it went and how reliably your rules execute."
        action={
          <Button variant="outline" loading={exporting} onClick={() => void exportStatement()}>
            <Download aria-hidden="true" className="h-4 w-4" /> Export
          </Button>
        }
      />

      <section aria-label="Analytics overview" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Total Confirmed Inflow"
          value={formatKobo(metrics.inflow)}
          left={`From ${String(metrics.payInCount)} incoming payment${metrics.payInCount === 1 ? '' : 's'}`}
          right={metrics.settledBps !== null ? `${percentFromBps(metrics.settledBps)} Settled` : 'No pay-ins yet'}
        />
        <MetricCard
          label="Total Funds Distributed"
          value={formatKobo(metrics.distributed)}
          left="Automated across all rules"
          right={metrics.distributedBps !== null ? `${percentFromBps(metrics.distributedBps)} ratio` : 'No ratio yet'}
        />
        <MetricCard
          label="Rule Execution Success"
          value={metrics.successBps !== null ? percentFromBps(metrics.successBps) : '—'}
          left={`${String(metrics.skippedItems)} condition skip${metrics.skippedItems === 1 ? '' : 's'}`}
          right={`${String(metrics.fundedItems)} Settled`}
        />
        <MetricCard
          label="Monthly Target Attainment"
          value={metrics.metBps !== null ? percentFromBps(metrics.metBps) : '—'}
          left={`${String(metrics.targeted)} targeted wallet${metrics.targeted === 1 ? '' : 's'}`}
          right={`${String(metrics.met)} of ${String(metrics.targeted)} Met`}
        />
      </section>

      <section className="mt-6 grid gap-5 xl:grid-cols-[1.65fr_1fr]">
        <Card className="p-5 sm:p-6">
          <div className="mb-5">
            <h2 className="text-sm font-semibold text-slate-900">Salary Allocation & Split Cash Flow</h2>
            <p className="mt-0.5 text-xs text-slate-600">Every inflow and its split, in one view.</p>
          </div>
          <SalaryFlowChart dashboard={dashboard} />
        </Card>
        <Card className="p-5 sm:p-6">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Salary Partition</h2>
            <Link href="/split-rules" className="text-[11px] font-medium text-[#155A94] hover:underline">
              See rules →
            </Link>
          </div>
          <PartitionDonut dashboard={dashboard} />
        </Card>
      </section>

      <Card className="mt-6 overflow-hidden">
        <div className="flex flex-col gap-2 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Split run history</h2>
            <p className="mt-0.5 text-xs text-slate-600">Each automatic or manual run, with what was allocated.</p>
          </div>
          <Link href="/split-rules" className="text-[11px] font-medium text-[#155A94] hover:underline">
            Manage split rules →
          </Link>
        </div>
        {runs.length === 0 ? (
          <div className="p-4 sm:p-6">
            <EmptyState
              title="No split runs yet"
              description="When your salary lands, every split run will be recorded here."
              action={
                <Link href="/split-rules" className="text-xs font-medium text-[#155A94] hover:underline">
                  Review your split rules →
                </Link>
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto scrollbar-thin">
            <table className="w-full min-w-[760px] border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-600">
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3">Triggered by</th>
                  <th className="px-5 py-3">Items</th>
                  <th className="px-5 py-3 text-right">Gross</th>
                  <th className="px-5 py-3 text-right">Allocated</th>
                  <th className="px-5 py-3 text-right">Remainder</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {runs.slice(0, 12).map((run) => {
                  const failed = run.items.filter(
                    (item) => item.status === 'FAILED' || item.transfer?.status === 'FAILED',
                  ).length;
                  return (
                    <tr key={run.id} className="border-b border-slate-100/80 text-xs text-slate-700 last:border-0">
                      <td className="whitespace-nowrap px-5 py-3.5">{formatDateTime(run.startedAt ?? run.createdAt)}</td>
                      <td className="px-5 py-3.5">{titleCase(run.triggeredBy)}</td>
                      <td className="px-5 py-3.5">
                        {run.items.length} item{run.items.length === 1 ? '' : 's'}
                        {failed > 0 ? <span className="ml-1.5 text-rose-600">· {failed} failed</span> : null}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right tabular-nums">{formatKobo(run.grossKobo)}</td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right font-semibold tabular-nums text-slate-900">
                        {formatKobo(run.allocatedKobo)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right tabular-nums">
                        {formatKobo(run.remainderKobo)}
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge tone={statusTone(run.status)}>{statusLabel(run.status)}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
