'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download, RefreshCw } from 'lucide-react';
import { useApi, useAuthState } from '@/components/providers';
import { useDownload } from '@/lib/download';
import { useToast } from '@/components/toast';
import { PageHeader } from '@/components/page-header';
import { Badge, Button, Card, ErrorState, LoadingState } from '@/components/ui';
import { TransactionStatusBadge } from '@/components/transaction-table';
import { formatDateTime, formatKobo, statusLabel, titleCase } from '@/lib/format';

export default function TransactionDetailPage() {
  const params = useParams<{ id: string }>();
  const id = decodeURIComponent(params.id ?? '');
  const api = useApi();
  const queryClient = useQueryClient();
  const download = useDownload();
  const { toast } = useToast();
  const { isSignedIn } = useAuthState();

  const detailQuery = useQuery({
    queryKey: ['transaction', id],
    queryFn: () => api.getTransaction(id),
    enabled: isSignedIn && Boolean(id),
  });

  const retryMutation = useMutation({
    mutationFn: (transferId: string) => api.refreshTransfer(transferId),
    onSuccess: (updated) => {
      const result = updated as { status?: string; failureReason?: string | null } | null;
      toast({
        title: result?.status === 'FAILED' ? 'Payout is still failed' : 'Payout status refreshed',
        description:
          result?.status === 'FAILED'
            ? result?.failureReason || 'The provider still reports a failure. Check the recipient details.'
            : 'The latest status from the provider is now shown.',
        variant: result?.status === 'FAILED' ? 'error' : 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['transaction', id] });
      void queryClient.invalidateQueries({ queryKey: ['transactions'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (error) => {
      toast({
        title: 'Could not retry the failed item',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'error',
      });
    },
  });

  if (!isSignedIn) return null;
  if (detailQuery.isLoading) return <LoadingState label="Loading transaction…" />;
  if (detailQuery.isError || !detailQuery.data) {
    return (
      <ErrorState
        title="Could not load transaction"
        error={detailQuery.error ?? new Error('Transaction not found')}
        onRetry={() => void detailQuery.refetch()}
      />
    );
  }

  const { transaction, timeline, ledgerEntries } = detailQuery.data;

  async function exportReceipt() {
    try {
      if (transaction.type === 'PAY_IN' && transaction.payInId) {
        await download(`/pay-ins/${transaction.payInId}/receipt.pdf`, 'paysplit-receipt.pdf');
      } else if (transaction.transferId) {
        await download(`/transfers/${transaction.transferId}/receipt.pdf`, 'paysplit-payout.pdf');
      } else if (transaction.payInId) {
        await download(`/pay-ins/${transaction.payInId}/receipt.pdf`, 'paysplit-receipt.pdf');
      } else {
        await download('/statements/transactions.csv', 'paysplit-statement.csv');
      }
      toast({ title: 'Export downloaded', variant: 'success' });
    } catch (error) {
      toast({
        title: 'Could not export',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'error',
      });
    }
  }

  return (
    <div>
      <PageHeader
        title="Transaction Details"
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Transactions', href: '/transactions' },
          { label: transaction.providerReference ?? transaction.id.slice(0, 16) },
        ]}
        action={
          <Button variant="outline" onClick={() => void exportReceipt()}>
            <Download aria-hidden="true" className="h-4 w-4" /> Export receipt
          </Button>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[1fr_1.25fr]">
        <Card className="p-5 sm:p-6">
          <div className="text-center">
            <p className="text-xs text-slate-600">
              {transaction.direction === 'CREDIT' ? 'Total Received Amount' : 'Total Disbursed Amount'}
            </p>
            <p className="mt-2 text-4xl font-semibold tracking-tight text-slate-900">
              {formatKobo(transaction.amountKobo)}
            </p>
            <div className="mt-3">
              <TransactionStatusBadge status={transaction.status} />
            </div>
          </div>
          <dl className="mt-6 divide-y divide-slate-100 text-sm">
            {[
              ['Type', titleCase(transaction.type)],
              ['Destination', transaction.destination?.name ?? '—'],
              ['Destination type', transaction.destination ? titleCase(transaction.destination.type) : '—'],
              ['Timestamp', formatDateTime(transaction.occurredAt)],
              ['Settlement reference', transaction.providerReference ?? transaction.id],
              ['Description', transaction.description],
            ].map(([label, value]) => (
              <div key={label} className="flex items-start justify-between gap-6 py-3.5">
                <dt className="text-xs text-slate-600">{label}</dt>
                <dd className="max-w-[240px] break-words text-right text-xs font-medium text-slate-800">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-5 flex flex-wrap gap-2">
            {transaction.transferId &&
            ['FAILED', 'PENDING', 'PROCESSING'].includes(transaction.status) ? (
              <Button
                variant="outline"
                size="sm"
                loading={retryMutation.isPending}
                onClick={() => retryMutation.mutate(transaction.transferId as string)}
              >
                <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
                {transaction.status === 'FAILED' ? 'Retry failed item' : 'Refresh status'}
              </Button>
            ) : null}
            {transaction.payInId || transaction.transferId ? (
              <Button variant="outline" size="sm" onClick={() => void exportReceipt()}>
                <Download aria-hidden="true" className="h-3.5 w-3.5" /> Download PDF receipt
              </Button>
            ) : null}
            <Link
              href="/transactions"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to transactions
            </Link>
          </div>
        </Card>

        <div className="space-y-5">
          <Card className="p-5 sm:p-6">
            <h2 className="text-sm font-semibold text-slate-900">Timeline</h2>
            {timeline.length === 0 ? (
              <p className="mt-3 text-xs text-slate-600">No timeline events recorded.</p>
            ) : (
              <ol className="mt-4 space-y-4">
                {timeline.map((event, index) => (
                  <li key={`${event.status}-${String(index)}`} className="flex gap-3">
                    <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-[#1C77BE] ring-4 ring-sky-50" />
                    <div>
                      <p className="text-sm font-medium text-slate-800">{statusLabel(event.status)}</p>
                      <p className="mt-0.5 text-xs text-slate-600">{formatDateTime(event.at)}</p>
                      {event.note ? <p className="mt-1 text-xs text-slate-600">{event.note}</p> : null}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Card>

          <Card className="p-5 sm:p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Ledger entries</h2>
              <Badge tone="info">{ledgerEntries.length} entries</Badge>
            </div>
            {ledgerEntries.length === 0 ? (
              <p className="mt-3 text-xs text-slate-600">No ledger entries linked to this transaction.</p>
            ) : (
              <div className="mt-4 space-y-3">
                {ledgerEntries.map((entry) => (
                  <div key={entry.id} className="rounded-xl border border-slate-100 bg-slate-50/60 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge tone="info">{titleCase(entry.kind)}</Badge>
                      <span className="font-mono text-[10px] text-slate-600">{entry.reference}</span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600">{formatDateTime(entry.occurredAt)}</p>
                    <div className="mt-3 space-y-1.5">
                      {entry.lines.map((line, index) => (
                        <div key={`${entry.id}-${String(index)}`} className="flex justify-between gap-4 text-xs">
                          <span className="truncate font-mono text-[11px] text-slate-600">{line.accountCode}</span>
                          <span className="whitespace-nowrap font-medium text-slate-800">
                            {line.direction === 'DEBIT' ? 'Debit' : 'Credit'} {formatKobo(line.amountKobo)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
