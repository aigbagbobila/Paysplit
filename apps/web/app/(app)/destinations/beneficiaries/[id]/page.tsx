'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Landmark } from 'lucide-react';
import type { Transaction } from '@paysplit/api-client';
import { useApi, useAuthState } from '@/components/providers';
import { PageHeader } from '@/components/page-header';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui';
import { TransactionTable } from '@/components/transaction-table';
import { TransactionDrawer } from '@/components/transaction-drawer';
import { formatKobo, statusLabel, statusTone } from '@/lib/format';

export default function BeneficiaryDetailPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? decodeURIComponent(params.id) : '';
  const api = useApi();
  const { isSignedIn } = useAuthState();
  const [activeTransaction, setActiveTransaction] = useState<string | null>(null);

  const beneficiariesQuery = useQuery({
    queryKey: ['beneficiaries'],
    queryFn: () => api.listBeneficiaries(),
    enabled: isSignedIn,
  });
  const rulesQuery = useQuery({
    queryKey: ['rules'],
    queryFn: () => api.listRules(),
    enabled: isSignedIn,
  });
  const activityQuery = useQuery({
    queryKey: ['transactions', 'beneficiary', id],
    queryFn: () => api.listTransactions({ limit: 50, destinationType: 'BENEFICIARY', destinationId: id }),
    enabled: isSignedIn && Boolean(id),
  });

  if (!isSignedIn) return null;

  const beneficiary = beneficiariesQuery.data?.find((item) => item.id === id);
  const linkedRules = (rulesQuery.data ?? []).filter(
    (rule) => rule.destinationType === 'BENEFICIARY' && rule.beneficiary?.id === id,
  );
  const items = activityQuery.data?.items ?? [];
  const totalPaidKobo = items
    .filter((item) => item.direction === 'DEBIT')
    .reduce((sum, item) => sum + BigInt(item.amountKobo), 0n)
    .toString();

  return (
    <div>
      <PageHeader
        title={beneficiary?.label ?? 'Beneficiary'}
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Destinations', href: '/destinations?tab=beneficiary' },
          { label: beneficiary?.label ?? 'Beneficiary' },
        ]}
        action={
          <Link
            href="/destinations?tab=beneficiary"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50"
          >
            <ArrowLeft aria-hidden="true" className="h-4 w-4" /> All beneficiaries
          </Link>
        }
      />

      {beneficiariesQuery.isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-44 w-full rounded-2xl" />
          <Skeleton className="h-72 w-full rounded-2xl" />
        </div>
      ) : beneficiariesQuery.isError ? (
        <ErrorState
          title="Could not load this beneficiary"
          error={beneficiariesQuery.error}
          onRetry={() => void beneficiariesQuery.refetch()}
        />
      ) : !beneficiary ? (
        <EmptyState
          title="Beneficiary not found"
          description="This recipient may have been archived or the link is out of date."
          action={
            <Link
              href="/destinations?tab=beneficiary"
              className="text-xs font-medium text-[#155A94] hover:underline"
            >
              Back to destinations →
            </Link>
          }
        />
      ) : (
        <div className="space-y-5">
          <Card className="p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-sky-50 text-[#155A94]">
                  <Landmark aria-hidden="true" className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-base font-semibold text-slate-900">{beneficiary.resolvedAccountName}</p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    {beneficiary.bankName} · <span className="font-mono">{beneficiary.maskedAccountNumber}</span>
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Badge tone={statusTone(beneficiary.status)}>{statusLabel(beneficiary.status)}</Badge>
                    {linkedRules.map((rule) => (
                      <Badge key={rule.id} tone="neutral">
                        {rule.name}
                      </Badge>
                    ))}
                  </div>
                </div>
              </div>
              <div className="text-left sm:text-right">
                <p className="text-xs font-medium text-slate-600">Total paid out</p>
                <p className="mt-1 text-[26px] font-semibold tracking-tight text-slate-900">
                  {formatKobo(totalPaidKobo)}
                </p>
              </div>
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-900">Payout history</h2>
              <p className="mt-0.5 text-xs text-slate-600">Every transfer sent to this recipient, newest first.</p>
            </div>
            {activityQuery.isError ? (
              <div className="p-4">
                <ErrorState
                  title="Could not load payout history"
                  error={activityQuery.error}
                  onRetry={() => void activityQuery.refetch()}
                />
              </div>
            ) : (
              <TransactionTable
                items={items}
                loading={activityQuery.isLoading}
                onOpen={(transaction: Transaction) => setActiveTransaction(transaction.id)}
                emptyTitle="No payouts yet"
                emptyDescription="When a split rule pays this recipient, the transfer will appear here."
              />
            )}
          </Card>
        </div>
      )}

      <TransactionDrawer transactionId={activeTransaction} onClose={() => setActiveTransaction(null)} />
    </div>
  );
}
