'use client';

import { ArrowDownLeft, ArrowUpRight, ChevronRight, Wallet } from 'lucide-react';
import type { Transaction } from '@paysplit/api-client';
import { cn } from '@/lib/utils';
import { categoryForTransaction, formatDateTime, formatKobo, statusLabel, statusTone } from '@/lib/format';
import { Badge, EmptyState, Skeleton } from './ui';

export function TransactionIcon({ type }: { type: Transaction['type'] }) {
  if (type === 'PAY_IN') {
    return (
      <span className="grid h-6 w-6 place-items-center rounded-full bg-emerald-50 text-emerald-600">
        <ArrowDownLeft aria-hidden="true" className="h-3.5 w-3.5" />
      </span>
    );
  }
  if (type === 'SAVINGS_ALLOCATION') {
    return (
      <span className="grid h-6 w-6 place-items-center rounded-full bg-sky-50 text-[#2F9BEF]">
        <Wallet aria-hidden="true" className="h-3.5 w-3.5" />
      </span>
    );
  }
  return (
    <span className="grid h-6 w-6 place-items-center rounded-full bg-rose-50 text-rose-500">
      <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
    </span>
  );
}

export function TransactionStatusBadge({ status }: { status: string }) {
  const tone = statusTone(status);
  const label = status === 'SUCCEEDED' ? 'Success' : statusLabel(status);
  return <Badge tone={tone}>{label}</Badge>;
}

export function TransactionAmount({ transaction }: { transaction: Transaction }) {
  const credit = transaction.direction === 'CREDIT';
  return (
    <span
      className={cn(
        'whitespace-nowrap text-sm font-semibold tabular-nums',
        credit
          ? 'text-emerald-600'
          : transaction.type === 'SAVINGS_ALLOCATION'
            ? 'text-[#2F9BEF]'
            : 'text-rose-500',
      )}
    >
      {credit ? '+' : '-'}
      {formatKobo(transaction.amountKobo)}
    </span>
  );
}

export function TransactionTable({
  items,
  onOpen,
  loading,
  emptyTitle = 'No transactions yet',
  emptyDescription,
  selectable = false,
  selectedIds,
  onToggleRow,
  onToggleAll,
}: {
  items: Transaction[];
  onOpen: (transaction: Transaction) => void;
  loading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  selectable?: boolean;
  selectedIds?: Set<string>;
  onToggleRow?: (id: string) => void;
  onToggleAll?: () => void;
}) {
  if (loading) {
    return (
      <div className="space-y-2 p-4">
        {Array.from({ length: 5 }).map((_, index) => (
          <div key={index} className="grid grid-cols-[1.2fr_1.4fr_1fr_1fr_0.6fr_0.8fr] items-center gap-4 py-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-4 w-16" />
            <Skeleton className="h-4 w-20" />
          </div>
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="p-4 sm:p-6">
        <EmptyState
          title={emptyTitle}
          description={emptyDescription ?? 'Activity will appear here once your salary lands and rules run.'}
        />
      </div>
    );
  }

  const allSelected = Boolean(
    selectable && selectedIds && items.length > 0 && items.every((item) => selectedIds.has(item.id)),
  );

  return (
    <div className="overflow-x-auto scrollbar-thin">
      <table className="w-full min-w-[820px] border-collapse text-left">
        <thead>
          <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-500">
            {selectable ? (
              <th className="w-10 px-4 py-3">
                <input
                  type="checkbox"
                  aria-label="Select all transactions"
                  checked={allSelected}
                  onChange={onToggleAll}
                  className="h-4 w-4 rounded border-slate-300 text-[#2F9BEF] focus:ring-[#2F9BEF]"
                />
              </th>
            ) : null}
            <th className="px-4 py-3">Reference</th>
            <th className="px-4 py-3">Destination</th>
            <th className="px-4 py-3">Category</th>
            <th className="px-4 py-3">Date</th>
            <th className="px-4 py-3">Status</th>
            <th className="px-4 py-3 text-right">Amount</th>
            <th className="w-10 px-3 py-3" />
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const destinationName =
              item.destination?.name ??
              (item.type === 'PAY_IN' ? 'Collection account' : item.description);
            const category = categoryForTransaction({
              type: item.type,
              description: destinationName,
              status: item.status,
            });
            return (
              <tr
                key={item.id}
                className="group border-b border-slate-100/80 transition-colors last:border-0 hover:bg-slate-50/70"
              >
                {selectable ? (
                  <td className="px-4 py-3.5">
                    <input
                      type="checkbox"
                      aria-label={`Select ${destinationName}`}
                      checked={selectedIds?.has(item.id) ?? false}
                      onChange={() => onToggleRow?.(item.id)}
                      onClick={(event) => event.stopPropagation()}
                      className="h-4 w-4 rounded border-slate-300 text-[#2F9BEF] focus:ring-[#2F9BEF]"
                    />
                  </td>
                ) : null}
                <td className="max-w-[170px] truncate px-4 py-3.5 font-mono text-[11px] text-slate-600">
                  {item.providerReference ?? item.id.replace(/^[^:]+:/, 'PAY-').slice(0, 18)}
                </td>
                <td className="px-4 py-3.5">
                  <button
                    type="button"
                    onClick={() => onOpen(item)}
                    className="flex max-w-[230px] items-center gap-2 text-left text-sm font-medium text-slate-800 hover:text-[#1D78C0]"
                  >
                    <TransactionIcon type={item.type} />
                    <span className="truncate">{destinationName}</span>
                  </button>
                </td>
                <td className="px-4 py-3.5">
                  <span className="inline-flex rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600">
                    {category}
                  </span>
                </td>
                <td className="whitespace-nowrap px-4 py-3.5 text-xs text-slate-500">
                  {formatDateTime(item.occurredAt)}
                </td>
                <td className="px-4 py-3.5">
                  <TransactionStatusBadge status={item.status} />
                </td>
                <td className="px-4 py-3.5 text-right">
                  <TransactionAmount transaction={item} />
                </td>
                <td className="px-3 py-3.5">
                  <button
                    type="button"
                    aria-label={`Open details for ${destinationName}`}
                    onClick={() => onOpen(item)}
                    className="rounded-md p-1.5 text-slate-300 transition group-hover:text-slate-500 hover:bg-slate-100"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
