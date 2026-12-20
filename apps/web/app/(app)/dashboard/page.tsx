'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  Bell,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  Download,
  Play,
  Plus,
  Plane,
  Wallet,
} from 'lucide-react';
import type { Transaction } from '@paysplit/api-client';
import { useApi, useAuthState } from '@/components/providers';
import { useDownload } from '@/lib/download';
import { useToast } from '@/components/toast';
import {
  formatDate,
  formatDayMonth,
  formatKobo,
  formatShortDate,
  greetingForNow,
  percentFromBps,
  walletAccent,
} from '@/lib/format';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  PillTabs,
  Skeleton,
} from '@/components/ui';
import { PageHeader } from '@/components/page-header';
import { PartitionDonut, SalaryFlowChart } from '@/components/charts';
import { TransactionDrawer } from '@/components/transaction-drawer';
import { TransactionTable } from '@/components/transaction-table';
import { SimulateSalaryButton } from '@/components/simulate-salary-button';
import { cn } from '@/lib/utils';

type ActivityFilter = 'all' | 'wallet' | 'beneficiary';

const WALLET_GLYPHS = [Plane, Activity, Briefcase, Wallet];

function StatCard({
  label,
  value,
  footer,
  valueClassName,
}: {
  label: string;
  value: string;
  footer: React.ReactNode;
  valueClassName?: string;
}) {
  return (
    <Card className="card-shadow border-slate-200/70 bg-gradient-to-b from-[#F3F9FF] to-white p-5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-slate-600">{label}</p>
        <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-300" />
      </div>
      <p className={cn('mt-2 text-[25px] font-semibold tracking-tight text-slate-900', valueClassName)}>
        {value}
      </p>
      <div className="mt-2 text-[11px] text-slate-600">{footer}</div>
    </Card>
  );
}

export default function DashboardPage() {
  const api = useApi();
  const download = useDownload();
  const { toast } = useToast();
  const { isSignedIn } = useAuthState();
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [noticeIndex, setNoticeIndex] = useState(0);
  const [selectedTransaction, setSelectedTransaction] = useState<string | null>(null);

  const dashboardQuery = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.getDashboard(),
    enabled: isSignedIn,
    refetchInterval: 30_000,
  });
  const profileQuery = useQuery({
    queryKey: ['profile'],
    queryFn: () => api.getProfile(),
    enabled: isSignedIn,
  });
  const checklistQuery = useQuery({
    queryKey: ['checklist'],
    queryFn: () => api.getChecklist(),
    enabled: isSignedIn,
  });
  const transactionsQuery = useQuery({
    queryKey: ['transactions', 'dashboard'],
    queryFn: () => api.listTransactions({ limit: 10 }),
    enabled: isSignedIn,
  });
  const notificationsQuery = useQuery({
    queryKey: ['notifications', 'dashboard'],
    queryFn: () => api.listNotifications(5),
    enabled: isSignedIn,
  });

  const dashboard = dashboardQuery.data;
  const profile = profileQuery.data;
  const transactions = transactionsQuery.data?.items ?? [];

  const filteredTransactions = useMemo(() => {
    const list = transactions.slice(0, 8);
    if (filter === 'all') return list;
    if (filter === 'wallet') {
      return list.filter((item) => item.type === 'SAVINGS_ALLOCATION' || item.destination?.type === 'WALLET');
    }
    return list.filter((item) => item.destination?.type === 'BENEFICIARY');
  }, [transactions, filter]);

  const notices = (notificationsQuery.data?.items ?? []).slice(0, 3);
  const activeNotice = notices.length > 0 ? notices[noticeIndex % notices.length] : undefined;

  async function exportStatement() {
    try {
      await download('/statements/transactions.csv', 'paysplit-statement.csv');
      toast({ title: 'Statement downloaded', variant: 'success' });
    } catch (error) {
      toast({
        title: 'Could not export statement',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'error',
      });
    }
  }

  if (!isSignedIn) return null;
  if (dashboardQuery.isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-44 w-full rounded-2xl" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-32 w-full rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-80 w-full rounded-2xl" />
      </div>
    );
  }
  if (dashboardQuery.isError || !dashboard) {
    return (
      <ErrorState
        title="Could not load your dashboard"
        error={dashboardQuery.error ?? new Error('Dashboard unavailable')}
        onRetry={() => void dashboardQuery.refetch()}
      />
    );
  }

  const firstName =
    profile?.fullName?.trim().split(/\s+/)[0] ||
    profile?.email?.split('@')[0]?.trim() ||
    'there';
  const collection = dashboard.collection;
  const checklist = checklistQuery.data;
  const pendingChecklist = checklist?.items.filter((item) => !item.complete) ?? [];
  const latestRun = dashboard.recentRuns[0];
  const allocationTotal = dashboard.salaryDistribution
    ? dashboard.salaryDistribution.items.reduce((sum, item) => sum + BigInt(item.amountKobo), 0n).toString()
    : (latestRun?.allocatedKobo ?? '0');
  const activeRules = latestRun?.items.length ?? (dashboard.salaryDistribution ? dashboard.salaryDistribution.items.length : 0);
  const targetWallets = dashboard.savings.wallets.filter((wallet) => wallet.targetKobo).length;

  return (
    <div>
      <PageHeader title="Dashboard" />

      <section className="relative left-1/2 w-screen -translate-x-1/2 overflow-hidden bg-gradient-to-br from-[#07161F] via-[#0C2131] to-[#143A56] text-white">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 -top-28 h-72 w-72 rounded-full bg-[#2F9BEF]/25 blur-3xl"
        />
        <div className="relative mx-auto w-full max-w-[1280px] px-4 pb-9 pt-7 sm:px-6 lg:px-8">
          {activeNotice ? (
            <div className="mx-auto mb-8 max-w-[540px] rounded-2xl border border-white/10 bg-white/[0.07] px-5 py-4 backdrop-blur">
              <div className="flex items-center justify-between gap-3">
                <p className="inline-flex items-center gap-1.5 text-[11px] font-medium text-white/60">
                  <Bell aria-hidden="true" className="h-3.5 w-3.5 text-[#5CB6F5]" /> Notification
                </p>
                {notices.length > 1 ? (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="Previous notification"
                      onClick={() => setNoticeIndex((index) => (index - 1 + notices.length) % notices.length)}
                      className="rounded-md p-1 text-white/50 transition hover:bg-white/10 hover:text-white"
                    >
                      <ChevronLeft aria-hidden="true" className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Next notification"
                      onClick={() => setNoticeIndex((index) => (index + 1) % notices.length)}
                      className="rounded-md p-1 text-white/50 transition hover:bg-white/10 hover:text-white"
                    >
                      <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : null}
              </div>
              <p className="mt-1.5 text-sm font-semibold leading-snug text-white">{activeNotice.title}</p>
              <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-white/70">{activeNotice.body}</p>
              {notices.length > 1 ? (
                <div className="mt-3 flex justify-center gap-1.5" aria-hidden="true">
                  {notices.map((notice, index) => (
                    <span
                      key={notice.id}
                      className={cn(
                        'h-1 rounded-full transition-all',
                        index === noticeIndex % notices.length ? 'w-4 bg-[#2F9BEF]' : 'w-2 bg-white/20',
                      )}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-[28px] font-semibold tracking-[-0.02em] sm:text-[34px]">
                {greetingForNow()}, {firstName}!
              </h2>
              <p className="mt-1 text-xs text-white/55">
                {formatDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SimulateSalaryButton dark defaultAmountKobo={profile?.expectedSalaryKobo ?? null} />
              <button
                type="button"
                onClick={() => void exportStatement()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/20 bg-white/5 px-3.5 text-xs font-medium text-white/90 transition hover:bg-white/10"
              >
                Export <Download aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
              <Link
                href="/destinations?new=wallet"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#155A94] px-3.5 text-xs font-semibold text-white transition hover:bg-[#114A7A]"
              >
                <Plus aria-hidden="true" className="h-3.5 w-3.5" /> Create Wallet
              </Link>
              <Link
                href="/split-rules"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0E7A3D] px-3.5 text-xs font-semibold text-white transition hover:bg-[#0B6532]"
              >
                <Play aria-hidden="true" className="h-3.5 w-3.5 fill-current" /> Run Split Now
              </Link>
            </div>
          </div>

          {pendingChecklist.length > 0 ? (
            <div className="mt-5 flex flex-col gap-3 rounded-xl border border-white/10 bg-white/[0.06] p-4 backdrop-blur sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-white">Finish setting up your salary plan</p>
                <p className="mt-0.5 text-xs text-white/60">
                  {pendingChecklist.length} step{pendingChecklist.length === 1 ? '' : 's'} left:{' '}
                  {pendingChecklist
                    .slice(0, 3)
                    .map((item) => item.label)
                    .join(', ')}
                  {pendingChecklist.length > 3 ? '…' : ''}
                </p>
              </div>
              <Link
                href="/onboarding"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-white px-3.5 text-xs font-semibold text-slate-900 transition hover:bg-slate-100"
              >
                Continue setup <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : null}
        </div>
      </section>

      <section aria-label="Account overview" className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Salary Account Balance"
          value={formatKobo(collection?.balanceKobo ?? '0')}
          footer={
            collection ? (
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-mono text-[10px]">{collection.maskedAccountNumber}</span>
                <span>{collection.bankName}</span>
                <Link href="/profile" className="font-medium text-[#155A94] hover:underline">
                  View Account Details
                </Link>
              </span>
            ) : (
              <Link href="/onboarding" className="font-medium text-[#155A94] hover:underline">
                Set up your collection account →
              </Link>
            )
          }
        />

        <StatCard
          label="Split Allocation"
          value={formatKobo(allocationTotal)}
          footer={
            <span className="flex items-center justify-between gap-2">
              <span>
                {activeRules} {activeRules === 1 ? 'split' : 'splits'} running
              </span>
              {dashboard.salaryDistribution ? (
                <span className="font-semibold text-emerald-700">
                  {percentFromBps(10_000 - dashboard.salaryDistribution.remainderBps)} of Salary
                </span>
              ) : null}
            </span>
          }
        />

        <StatCard
          label="Total in Wallets"
          value={formatKobo(dashboard.totalWalletBalanceKobo)}
          footer={
            <span className="flex items-center justify-between gap-2">
              <span>Active wallets</span>
              <span className="font-medium text-slate-700">{targetWallets} Target wallets</span>
            </span>
          }
        />

        <StatCard
          label="Expected Next Split Run"
          value={dashboard.nextExpectedSplitDate ? formatShortDate(dashboard.nextExpectedSplitDate) : 'Not scheduled'}
          valueClassName="text-[22px]"
          footer={
            dashboard.schedule?.enabled ? (
              <span className="flex items-center justify-between gap-2">
                <span>Fund Status:</span>
                <Badge tone="success">Ready</Badge>
              </span>
            ) : (
              <Link href="/split-rules#schedule" className="font-medium text-[#155A94] hover:underline">
                Set a payday schedule →
              </Link>
            )
          }
        />
      </section>

      <section className="mt-6 grid gap-5 xl:grid-cols-[1.65fr_1fr]">
        <Card className="p-5 sm:p-6">
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Salary Allocation & Split Cash Flow</h2>
              <p className="mt-0.5 text-xs text-slate-600">Every inflow and its split, in one view.</p>
            </div>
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

      <section className="mt-6 grid gap-5 xl:grid-cols-[1.65fr_1fr]">
        <Card className="overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Recent Activity & Splits</h2>
              <p className="mt-0.5 text-xs text-slate-600">Latest money movements across your account.</p>
            </div>
            <PillTabs
              ariaLabel="Filter recent activity"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'All Transactions' },
                { value: 'wallet', label: 'Wallets' },
                { value: 'beneficiary', label: 'Beneficiaries' },
              ]}
            />
          </div>
          <TransactionTable
            items={filteredTransactions}
            loading={transactionsQuery.isLoading}
            onOpen={(transaction: Transaction) => setSelectedTransaction(transaction.id)}
            emptyTitle="No activity yet"
            emptyDescription="Your salary credits and automatic splits will appear here."
          />
          {transactions.length > 0 ? (
            <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-[11px] text-slate-600">
              <span>
                Showing {filteredTransactions.length} of {transactions.length} activity entries
              </span>
              <Link href="/transactions" className="inline-flex items-center gap-1 font-medium text-[#155A94] hover:underline">
                View Full Ledger <ArrowRight aria-hidden="true" className="h-3 w-3" />
              </Link>
            </div>
          ) : null}
        </Card>

        <div className="space-y-5">
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Wallets</h2>
              <Link
                href="/destinations"
                aria-label="View all wallets"
                className="rounded-md p-1 text-slate-400 transition hover:bg-slate-50 hover:text-slate-700"
              >
                <ChevronRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </div>
            {dashboard.savings.wallets.length === 0 ? (
              <div className="mt-3">
                <EmptyState
                  title="No wallets yet"
                  description="Create a savings, bills or goal wallet to start partitioning your salary."
                  action={
                    <Link href="/destinations" className="text-xs font-medium text-[#155A94] hover:underline">
                      Create a wallet →
                    </Link>
                  }
                />
              </div>
            ) : (
              <ul className="mt-4 space-y-3">
                {dashboard.savings.wallets.slice(0, 4).map((wallet, index) => {
                  const accent = walletAccent(index);
                  const Glyph = WALLET_GLYPHS[index % WALLET_GLYPHS.length] ?? Wallet;
                  return (
                    <li key={wallet.id}>
                      <Link
                        href={`/destinations/wallets/${wallet.id}`}
                        className={cn(
                          'flex items-center gap-3 rounded-xl border p-3 transition hover:brightness-[0.98]',
                          accent.card,
                        )}
                      >
                        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${accent.icon} text-white`}>
                          <Glyph aria-hidden="true" className="h-[18px] w-[18px]" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-semibold text-slate-900">{wallet.name}</span>
                          <span className="block text-[11px] text-slate-600">
                            {wallet.purpose || wallet.type}
                            {wallet.targetKobo ? ` · ${percentFromBps(wallet.progressBps)} of target` : ''}
                          </span>
                        </span>
                        <span className="whitespace-nowrap text-[13px] font-semibold text-slate-900">
                          {formatKobo(wallet.balanceKobo)}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Notifications</h2>
              <Link href="/notifications" className="text-[11px] font-medium text-[#155A94] hover:underline">
                View all
              </Link>
            </div>
            {notificationsQuery.isLoading ? (
              <div className="mt-3 space-y-2">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : (notificationsQuery.data?.items.length ?? 0) === 0 ? (
              <p className="mt-3 text-xs leading-relaxed text-slate-600">
                You&apos;re all caught up. Salary and split updates will show here.
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {notificationsQuery.data?.items.slice(0, 3).map((notification) => (
                  <li key={notification.id} className="rounded-xl border border-slate-100 p-3">
                    <div className="flex items-center gap-2">
                      {!notification.readAt ? (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#2F9BEF]" />
                      ) : null}
                      <p className="truncate text-xs font-medium text-slate-800">{notification.title}</p>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-slate-600">
                      {notification.body}
                    </p>
                    <p className="mt-1 text-[10px] text-slate-600">{formatDayMonth(notification.createdAt)}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </section>

      <TransactionDrawer transactionId={selectedTransaction} onClose={() => setSelectedTransaction(null)} />
    </div>
  );
}
