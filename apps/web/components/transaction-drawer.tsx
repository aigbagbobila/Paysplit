'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, ExternalLink, RefreshCw, X } from 'lucide-react';
import { useApi } from './providers';
import { useDownload } from '@/lib/download';
import { useToast } from './toast';
import { formatDateTime, formatKobo, statusLabel, titleCase } from '@/lib/format';
import { Badge, Button, ErrorState, Skeleton } from './ui';
import { TransactionStatusBadge } from './transaction-table';

export function TransactionDrawer({
  transactionId,
  onClose,
}: {
  transactionId: string | null;
  onClose: () => void;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const download = useDownload();
  const { toast } = useToast();

  const detailQuery = useQuery({
    queryKey: ['transaction', transactionId],
    queryFn: () => api.getTransaction(transactionId as string),
    enabled: Boolean(transactionId),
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
      void queryClient.invalidateQueries({ queryKey: ['transaction', transactionId] });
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

  useEffect(() => {
    if (!transactionId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previous;
    };
  }, [transactionId, onClose]);

  if (!transactionId) return null;

  const detail = detailQuery.data;
  const transaction = detail?.transaction;

  async function exportPdf() {
    if (!transaction) return;
    try {
      if (transaction.type === 'PAY_IN' && transaction.payInId) {
        await download(
          `/pay-ins/${transaction.payInId}/receipt.pdf`,
          `paysplit-receipt-${transaction.payInId.slice(0, 8)}.pdf`,
        );
      } else if (transaction.transferId) {
        await download(
          `/transfers/${transaction.transferId}/receipt.pdf`,
          `paysplit-payout-${transaction.transferId.slice(0, 8)}.pdf`,
        );
      } else {
        toast({
          title: 'Statement download',
          description: 'Savings allocations are included in your transaction statement CSV.',
          variant: 'info',
        });
        await download('/statements/transactions.csv', 'paysplit-statement.csv');
      }
    } catch (error) {
      toast({
        title: 'Could not export',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'error',
      });
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Transaction details">
      <button
        type="button"
        aria-label="Close transaction details"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-slate-900/35 backdrop-blur-[2px]"
      />
      <aside className="relative z-10 flex h-full w-full max-w-[440px] flex-col overflow-y-auto bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">Transaction Details</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {detailQuery.isLoading ? (
          <div className="space-y-4 p-5">
            <Skeleton className="mx-auto h-8 w-36" />
            <Skeleton className="mx-auto h-4 w-24" />
            <Skeleton className="h-28 w-full" />
          </div>
        ) : detailQuery.isError ? (
          <div className="p-5">
            <ErrorState error={detailQuery.error} onRetry={() => void detailQuery.refetch()} />
          </div>
        ) : transaction && detail ? (
          <>
            <div className="border-b border-slate-100 px-5 py-6 text-center">
              <p className="text-xs text-slate-600">
                {transaction.direction === 'CREDIT' ? 'Total Received Amount' : 'Total Disbursed Amount'}
              </p>
              <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900">
                {formatKobo(transaction.amountKobo)}
              </p>
              <div className="mt-2">
                <TransactionStatusBadge status={transaction.status} />
              </div>
            </div>

            <dl className="divide-y divide-slate-100 px-5 text-sm">
              <div className="flex items-start justify-between gap-6 py-3.5">
                <dt className="text-xs text-slate-600">Recipient / Destination</dt>
                <dd className="text-right text-xs font-semibold text-slate-800">
                  {transaction.destination?.name ?? titleCase(transaction.type)}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-6 py-3.5">
                <dt className="text-xs text-slate-600">Destination Type</dt>
                <dd className="text-right text-xs font-semibold text-slate-800">
                  {transaction.destination ? titleCase(transaction.destination.type) : titleCase(transaction.type)}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-6 py-3.5">
                <dt className="text-xs text-slate-600">Timestamp</dt>
                <dd className="text-right text-xs font-medium text-slate-700">
                  {formatDateTime(transaction.occurredAt)}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-6 py-3.5">
                <dt className="text-xs text-slate-600">Settlement Reference</dt>
                <dd className="max-w-[220px] break-all text-right font-mono text-[11px] text-slate-700">
                  {transaction.providerReference ?? transaction.id}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-6 py-3.5">
                <dt className="text-xs text-slate-600">Category</dt>
                <dd className="text-right text-xs font-medium text-slate-700">
                  {transaction.type === 'PAY_IN'
                    ? 'Salary'
                    : transaction.type === 'SAVINGS_ALLOCATION'
                      ? 'Savings'
                      : 'Transfer'}
                </dd>
              </div>
            </dl>

            {detail.timeline.length > 0 ? (
              <div className="border-t border-slate-100 px-5 py-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">Timeline</p>
                <ol className="mt-3 space-y-3">
                  {detail.timeline.map((event, index) => (
                    <li key={`${event.status}-${String(index)}`} className="flex gap-3 text-xs">
                      <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[#1C77BE]" />
                      <div>
                        <p className="font-medium text-slate-800">{statusLabel(event.status)}</p>
                        <p className="text-slate-600">{formatDateTime(event.at)}</p>
                        {event.note ? <p className="mt-0.5 text-slate-600">{event.note}</p> : null}
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}

            {detail.ledgerEntries.length > 0 ? (
              <div className="border-t border-slate-100 px-5 py-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">Ledger entries</p>
                <div className="mt-3 space-y-2">
                  {detail.ledgerEntries.map((entry) => (
                    <div key={entry.id} className="rounded-xl border border-slate-100 bg-slate-50/60 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <Badge tone="info">{titleCase(entry.kind)}</Badge>
                        <span className="font-mono text-[10px] text-slate-600">{entry.reference}</span>
                      </div>
                      <div className="mt-2 space-y-1">
                        {entry.lines.map((line, index) => (
                          <div key={`${entry.id}-${String(index)}`} className="flex justify-between text-[11px]">
                            <span className="truncate text-slate-600">{line.accountCode}</span>
                            <span className="ml-2 whitespace-nowrap font-medium text-slate-700">
                              {line.direction === 'DEBIT' ? 'Dr' : 'Cr'} {formatKobo(line.amountKobo)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="mt-auto border-t border-slate-100 px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <Link
                  href={`/transactions/${encodeURIComponent(transaction.id)}`}
                  onClick={onClose}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#155A94] hover:underline"
                >
                  Open full page <ExternalLink className="h-3.5 w-3.5" />
                </Link>
                <div className="flex flex-wrap items-center justify-end gap-2">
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
                  <Button variant="outline" size="sm" onClick={() => void exportPdf()}>
                    <Download aria-hidden="true" className="h-3.5 w-3.5" /> Export
                  </Button>
                </div>
              </div>
            </div>
          </>
        ) : null}
      </aside>
    </div>
  );
}
