'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  ArrowUpRight,
  Bell,
  Download,
  Plus,
  Split,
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

type ActivityFilter = 'all' | 'wallet' | 'beneficiary';

export default function DashboardPage() {
  const api = useApi();
  const download = useDownload();
  const { toast } = useToast();
  const { isSignedIn } = useAuthState();
  const [filter, setFilter] = useState<ActivityFilter>('all');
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

  const firstName = profile?.fullName?.trim().split(/\s+/)[0] || 'there';
  const collection = dashboard.collection;
  const checklist = checklistQuery.data;
  const pendingChecklist = checklist?.items.filter((item) => !item.complete) ?? [];
  const latestRun = dashboard.recentRuns[0];
  const allocationTotal = dashboard.salaryDistribution
    ? dashboard.salaryDistribution.items.reduce((sum, item) => sum + BigInt(item.amountKobo), 0n).toString()
    : (latestRun?.allocatedKobo ?? '0');
  const unread = notificationsQuery.data?.unread ?? 0;

  return (
    <div>
      <PageHeader title="Dashboard" />

      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#0A1A27] via-[#0D2233] to-[#12364F] px-5 pb-16 pt-6 text-white sm:px-7 sm:pb-20 sm:pt-7">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 -top-28 h-72 w-72 rounded-full bg-[#2F9BEF]/25 blur-3xl"
        />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[26px] font-medium tracking-[-0.025em] sm:text-[30px]">
              {greetingForNow()}, {firstName}
            </p>
            <p className="mt-1 text-xs text-white/50">
              {formatDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SimulateSalaryButton dark defaultAmountKobo={profile?.expectedSalaryKobo ?? null} />
            <button
              type="button"
              onClick={() => void exportStatement()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 text-xs font-medium text-white/90 transition hover:bg-white/10"
            >
              <Download aria-hidden="true" className="h-3.5 w-3.5" /> Export
            </button>
            <Link
              href="/split-rules"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F9BEF] px-3 text-xs font-medium text-white transition hover:bg-[#2188D8]"
            >
              <Plus aria-hidden="true" className="h-3.5 w-3.5" /> Create Rule
            </Link>
          </div>
        </div>

        {pendingChecklist.length > 0 ? (
          <div className="relative mt-5 flex flex-col gap-3 rounded-xl border border-white/10 bg-white/[0.06] p-4 backdrop-blur sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-white">Finish setting up your salary plan</p>
              <p className="mt-0.5 text-xs text-white/55">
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
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-white px-3 text-xs font-semibold text-slate-900 transition hover:bg-slate-100"
            >
              Continue setup <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          </div>
        ) : null}
      </section>

      <section aria-label="Account overview" className="-mt-10 grid gap-4 px-2 sm:grid-cols-2 sm:px-4 xl:grid-cols-4">
        <Card className="card-shadow p-5 sm:col-span-2 xl:col-span-1">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500">Unallocated Balance</p>
              <p className="mt-2 text-[26px] font-semibold tracking-tight text-slate-900">
                {formatKobo(collection?.balanceKobo ?? '0')}
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                {collection
                  ? `Direct deposit account · ${collection.bankName} ${collection.maskedAccountNumber}`
                  : 'No collection account yet'}
              </p>
            </div>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-sky-50 text-[#2F9BEF]">
              <Wallet aria-hidden="true" className="h-4 w-4" />
            </span>
          </div>
          {collection ? (
            <p className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-sky-50 px-2 py-1 text-[10px] font-medium text-[#2188D8]">
              {collection.accountName} <ArrowUpRight className="h-3 w-3" />
            </p>
          ) : (
            <Link href="/onboarding" className="mt-4 inline-flex text-[11px] font-medium text-[#2188D8] hover:underline">
              Set up your collection account →
            </Link>
          )}
        </Card>

        <Card className="p-5">
          <div className="flex items-start justify-between">
            <p className="text-xs font-medium text-slate-500">Split Allocation</p>
            <span className="grid h-7 w-7 place-items-center rounded-full bg-slate-50 text-slate-400">
              <Split aria-hidden="true" className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-2 text-[24px] font-semibold tracking-tight text-slate-900">
            {formatKobo(allocationTotal)}
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            {dashboard.salaryDistribution
              ? `${percentFromBps(
                  10_000 - dashboard.salaryDistribution.remainderBps,
                )} of last salary allocated`
              : 'No salary split yet'}
          </p>
        </Card>

        <Card className="p-5">
          <div className="flex items-start justify-between">
            <p className="text-xs font-medium text-slate-500">Total in Vaults</p>
            <span className="grid h-7 w-7 place-items-center rounded-full bg-slate-50 text-slate-400">
              <Wallet aria-hidden="true" className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-2 text-[24px] font-semibold tracking-tight text-slate-900">
            {formatKobo(dashboard.totalWalletBalanceKobo)}
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            {dashboard.savings.wallets.length} active wallet{dashboard.savings.wallets.length === 1 ? '' : 's'}
          </p>
        </Card>

        <Card className="p-5">
          <div className="flex items-start justify-between">
            <p className="text-xs font-medium text-slate-500">Next Split Run</p>
            <span className="grid h-7 w-7 place-items-center rounded-full bg-slate-50 text-slate-400">
              <Bell aria-hidden="true" className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-2 text-[20px] font-semibold tracking-tight text-slate-900">
            {dashboard.nextExpectedSplitDate ? formatShortDate(dashboard.nextExpectedSplitDate) : 'Not scheduled'}
          </p>
          <div className="mt-1">
            {dashboard.schedule?.enabled ? (
              <Badge tone="success">Active · day {dashboard.schedule.dayOfMonth}</Badge>
            ) : (
              <Link href="/split-rules#schedule" className="text-[11px] font-medium text-[#2188D8] hover:underline">
                Set a payday schedule →
              </Link>
            )}
          </div>
        </Card>
      </section>

      <section className="mt-6 grid gap-5 xl:grid-cols-[1.65fr_1fr]">
        <Card className="p-5 sm:p-6">
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Salary Allocation & Split Cash Flow</h2>
              <p className="mt-0.5 text-xs text-slate-400">Every inflow and its split, in one view.</p>
            </div>
          </div>
          <SalaryFlowChart dashboard={dashboard} />
        </Card>
        <Card className="p-5 sm:p-6">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Salary Partition</h2>
            <Link href="/split-rules" className="text-[11px] font-medium text-[#2188D8] hover:underline">
              Edit rules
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
              <p className="mt-0.5 text-xs text-slate-400">Latest money movements across your account.</p>
            </div>
            <div className="flex items-center gap-2">
              <PillTabs
                ariaLabel="Filter recent activity"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'wallet', label: 'Wallet' },
                  { value: 'beneficiary', label: 'Beneficiary' },
                ]}
              />
              <Link href="/transactions" className="text-[11px] font-medium text-[#2188D8] hover:underline">
                View all
              </Link>
            </div>
          </div>
          <TransactionTable
            items={filteredTransactions}
            loading={transactionsQuery.isLoading}
            onOpen={(transaction: Transaction) => setSelectedTransaction(transaction.id)}
            emptyTitle="No activity yet"
            emptyDescription="Your salary credits and automatic splits will appear here."
          />
        </Card>

        <div className="space-y-5">
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Destinations</h2>
              <Link href="/destinations" className="text-[11px] font-medium text-[#2188D8] hover:underline">
                Manage
              </Link>
            </div>
            {dashboard.savings.wallets.length === 0 ? (
              <div className="mt-3">
                <EmptyState
                  title="No wallets yet"
                  description="Create a savings, bills or goal wallet to start partitioning your salary."
                  action={
                    <Link href="/destinations" className="text-xs font-medium text-[#2188D8] hover:underline">
                      Create a wallet →
                    </Link>
                  }
                />
              </div>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {dashboard.savings.wallets.slice(0, 4).map((wallet, index) => {
                  const accent = walletAccent(index);
                  return (
                    <li key={wallet.id}>
                      <Link
                        href={`/destinations/wallets/${wallet.id}`}
                        className="flex items-center gap-3 rounded-xl border border-slate-100 p-3 transition hover:border-sky-200 hover:bg-sky-50/30"
                      >
                        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${accent.icon} text-white`}>
                          <Wallet aria-hidden="true" className="h-4 w-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-semibold text-slate-800">{wallet.name}</span>
                          <span className="block text-[10px] text-slate-400">
                            {wallet.purpose || wallet.type}
                            {wallet.targetKobo ? ` · ${percentFromBps(wallet.progressBps)} of target` : ''}
                          </span>
                        </span>
                        <span className="whitespace-nowrap text-xs font-semibold text-slate-900">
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
              <Link href="/notifications" className="text-[11px] font-medium text-[#2188D8] hover:underline">
                {unread > 0 ? `${String(unread)} unread` : 'View all'}
              </Link>
            </div>
            {notificationsQuery.isLoading ? (
              <div className="mt-3 space-y-2">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : (notificationsQuery.data?.items.length ?? 0) === 0 ? (
              <p className="mt-3 text-xs leading-relaxed text-slate-400">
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
                    <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-slate-500">
                      {notification.body}
                    </p>
                    <p className="mt-1 text-[10px] text-slate-400">{formatDayMonth(notification.createdAt)}</p>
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
