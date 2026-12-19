'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Target } from 'lucide-react';
import type { Transaction } from '@paysplit/api-client';
import { useApi, useAuthState } from '@/components/providers';
import { PageHeader } from '@/components/page-header';
import { Card, EmptyState, ErrorState, Skeleton } from '@/components/ui';
import { TransactionTable } from '@/components/transaction-table';
import { TransactionDrawer } from '@/components/transaction-drawer';
import { formatDate, formatKobo, percentFromBps, titleCase } from '@/lib/format';

export default function WalletDetailPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? decodeURIComponent(params.id) : '';
  const api = useApi();
  const { isSignedIn } = useAuthState();
  const [activeTransaction, setActiveTransaction] = useState<string | null>(null);

  const walletsQuery = useQuery({
    queryKey: ['wallets'],
    queryFn: () => api.listWallets(),
    enabled: isSignedIn,
  });
  const activityQuery = useQuery({
    queryKey: ['transactions', 'wallet', id],
    queryFn: () => api.listTransactions({ limit: 50, destinationType: 'WALLET', destinationId: id }),
    enabled: isSignedIn && Boolean(id),
  });

  if (!isSignedIn) return null;

  const wallet = walletsQuery.data?.find((item) => item.id === id);
  const items = activityQuery.data?.items ?? [];
  const progress = wallet?.progressBps !== null && wallet?.progressBps !== undefined ? Math.min(100, wallet.progressBps / 100) : 0;

  return (
    <div>
      <PageHeader
        title={wallet?.name ?? 'Wallet'}
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Destinations', href: '/destinations' },
          { label: wallet?.name ?? 'Wallet' },
        ]}
        action={
          <Link
            href="/destinations"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50"
          >
            <ArrowLeft aria-hidden="true" className="h-4 w-4" /> All destinations
          </Link>
        }
      />

      {walletsQuery.isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-44 w-full rounded-2xl" />
          <Skeleton className="h-72 w-full rounded-2xl" />
        </div>
      ) : walletsQuery.isError ? (
        <ErrorState
          title="Could not load this wallet"
          error={walletsQuery.error}
          onRetry={() => void walletsQuery.refetch()}
        />
      ) : !wallet ? (
        <EmptyState
          title="Wallet not found"
          description="This wallet may have been archived or the link is out of date."
          action={
            <Link href="/destinations" className="text-xs font-medium text-[#155A94] hover:underline">
              Back to destinations →
            </Link>
          }
        />
      ) : (
        <div className="space-y-5">
          <Card className="p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-slate-600">
                  {wallet.purpose || titleCase(wallet.type)} · Wallet balance
                </p>
                <p className="mt-1 text-[30px] font-semibold tracking-tight text-slate-900">
                  {formatKobo(wallet.balanceKobo)}
                </p>
                <p className="mt-1 text-[11px] text-slate-600">Created: {formatDate(wallet.createdAt)}</p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-sky-50 px-2.5 py-1 text-[11px] font-medium text-[#155A94]">
                <Target aria-hidden="true" className="h-3.5 w-3.5" /> {titleCase(wallet.type)} wallet
              </span>
            </div>

            <div className="mt-6">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
                <span>Target: {wallet.targetKobo ? formatKobo(wallet.targetKobo) : 'No target set'}</span>
                {wallet.progressBps !== null ? (
                  <span className="font-semibold text-slate-800">{percentFromBps(wallet.progressBps)}</span>
                ) : null}
              </div>
              <div className="relative mt-2 h-3 overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-[#0B1B29] transition-all"
                  style={{ width: `${String(progress)}%` }}
                />
              </div>
              {wallet.targetKobo && wallet.progressBps !== null && wallet.progressBps >= 10000 ? (
                <p className="mt-2 text-[11px] font-medium text-emerald-700">Target reached</p>
              ) : null}
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-900">Wallet activity</h2>
              <p className="mt-0.5 text-xs text-slate-600">Every allocation into this wallet, newest first.</p>
            </div>
            {activityQuery.isError ? (
              <div className="p-4">
                <ErrorState
                  title="Could not load wallet activity"
                  error={activityQuery.error}
                  onRetry={() => void activityQuery.refetch()}
                />
              </div>
            ) : (
              <TransactionTable
                items={items}
                loading={activityQuery.isLoading}
                onOpen={(transaction: Transaction) => setActiveTransaction(transaction.id)}
                emptyTitle="No allocations yet"
                emptyDescription="When a split rule sends money to this wallet, the allocation will appear here."
              />
            )}
          </Card>
        </div>
      )}

      <TransactionDrawer transactionId={activeTransaction} onClose={() => setActiveTransaction(null)} />
    </div>
  );
}
