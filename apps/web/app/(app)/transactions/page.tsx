'use client';

import { useMemo, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, FileText, Search } from 'lucide-react';
import type { Transaction } from '@paysplit/api-client';
import { useApi, useAuthState } from '@/components/providers';
import { useDownload } from '@/lib/download';
import { useToast } from '@/components/toast';
import { PageHeader } from '@/components/page-header';
import { Button, Card, ErrorState, PillTabs, Skeleton } from '@/components/ui';
import { TransactionDrawer } from '@/components/transaction-drawer';
import { TransactionTable } from '@/components/transaction-table';
import { categoryForTransaction, formatDateTime, formatKobo } from '@/lib/format';

type Tab = 'all' | 'wallet' | 'beneficiary';

export default function TransactionsPage() {
  const api = useApi();
  const download = useDownload();
  const { toast } = useToast();
  const { isSignedIn } = useAuthState();
  const [tab, setTab] = useState<Tab>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [activeTransaction, setActiveTransaction] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'csv' | 'pdf' | null>(null);

  const query = useInfiniteQuery({
    queryKey: ['transactions', 'feed', tab],
    queryFn: ({ pageParam }) =>
      api.listTransactions({
        limit: 10,
        ...(pageParam ? { cursor: pageParam as string } : {}),
        ...(tab === 'wallet' ? { destinationType: 'WALLET' as const } : {}),
        ...(tab === 'beneficiary' ? { destinationType: 'BENEFICIARY' as const } : {}),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: isSignedIn,
  });

  const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return items;
    return items.filter((item) => {
      const text = [
        item.providerReference,
        item.destination?.name,
        item.description,
        categoryForTransaction({ type: item.type, description: item.destination?.name }),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return text.includes(term);
    });
  }, [items, search]);

  function toggleRow(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    const visibleIds = filtered.map((item) => item.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));
    setSelected((current) => {
      const next = new Set(current);
      if (allSelected) visibleIds.forEach((id) => next.delete(id));
      else visibleIds.forEach((id) => next.add(id));
      return next;
    });
  }

  function exportSelected() {
    const chosen = filtered.filter((item) => selected.has(item.id));
    if (chosen.length === 0) {
      toast({ title: 'Select transactions first', description: 'Tick one or more rows to export.', variant: 'info' });
      return;
    }
    const rows = [
      ['Reference', 'Type', 'Destination', 'Category', 'Date', 'Status', 'Amount', 'Currency'],
      ...chosen.map((item) => [
        item.providerReference ?? item.id,
        item.type,
        item.destination?.name ?? item.description,
        categoryForTransaction({ type: item.type, description: item.destination?.name }),
        formatDateTime(item.occurredAt),
        item.status,
        formatKobo(item.amountKobo, { decimals: true }),
        'NGN',
      ]),
    ];
    const csv = rows
      .map((row) =>
        row
          .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
          .join(','),
      )
      .join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'paysplit-selected-transactions.csv';
    anchor.click();
    URL.revokeObjectURL(url);
    toast({ title: `Exported ${String(chosen.length)} transactions`, variant: 'success' });
  }

  async function downloadStatement(format: 'csv' | 'pdf') {
    setExporting(format);
    try {
      await download(
        `/statements/transactions.${format}`,
        `paysplit-statement.${format}`,
      );
      toast({ title: `Statement ${format.toUpperCase()} downloaded`, variant: 'success' });
    } catch (error) {
      toast({
        title: 'Could not download statement',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'error',
      });
    } finally {
      setExporting(null);
    }
  }

  if (!isSignedIn) return null;

  return (
    <div>
      <PageHeader
        title="Transactions"
        crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Transactions' }]}
        action={
          <>
            <Button variant="outline" loading={exporting === 'pdf'} onClick={() => void downloadStatement('pdf')}>
              <FileText aria-hidden="true" className="h-4 w-4" /> Statement PDF
            </Button>
            <Button loading={exporting === 'csv'} onClick={() => void downloadStatement('csv')}>
              <Download aria-hidden="true" className="h-4 w-4" /> Export Statement CSV
            </Button>
          </>
        }
      />

      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Transaction & Splits History</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Salary credits, savings moves and beneficiary payouts in one place.
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search"
                aria-label="Search transactions"
                className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-xs outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100 sm:w-48"
              />
            </div>
            <PillTabs
              ariaLabel="Filter transactions by destination"
              value={tab}
              onChange={(next) => {
                setTab(next);
                setSelected(new Set());
              }}
              options={[
                { value: 'all', label: 'All' },
                { value: 'wallet', label: 'Wallet' },
                { value: 'beneficiary', label: 'Beneficiary' },
              ]}
            />
          </div>
        </div>

        {query.isError ? (
          <div className="p-5">
            <ErrorState title="Could not load transactions" error={query.error} onRetry={() => void query.refetch()} />
          </div>
        ) : (
          <TransactionTable
            items={filtered}
            loading={query.isLoading}
            onOpen={(transaction: Transaction) => setActiveTransaction(transaction.id)}
            selectable
            selectedIds={selected}
            onToggleRow={toggleRow}
            onToggleAll={toggleAll}
            emptyTitle={search ? 'No matching transactions' : 'No transactions yet'}
            emptyDescription={
              search
                ? 'Try a different reference, destination or category.'
                : 'Salary credits, wallet moves and payouts will appear here.'
            }
          />
        )}

        <div className="flex flex-col items-center justify-between gap-3 border-t border-slate-100 px-5 py-4 text-xs text-slate-500 sm:flex-row">
          <p>
            Showing {filtered.length} {filtered.length === 1 ? 'entry' : 'entries'}
            {selected.size > 0 ? ` · ${String(selected.size)} selected` : ''}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {selected.size > 0 ? (
              <Button variant="outline" size="sm" onClick={exportSelected}>
                <FileSpreadsheet aria-hidden="true" className="h-3.5 w-3.5" /> Export selected
              </Button>
            ) : null}
            <div className="flex items-center gap-1" aria-label="Pagination">
              {Array.from({ length: query.data?.pages.length ?? 1 }).map((_, index) => (
                <span
                  key={index}
                  aria-current={index === (query.data?.pages.length ?? 1) - 1 ? 'page' : undefined}
                  className={`grid h-7 w-7 place-items-center rounded-md text-[11px] font-medium ${
                    index === (query.data?.pages.length ?? 1) - 1
                      ? 'bg-[#0B1B29] text-white'
                      : 'text-slate-500'
                  }`}
                >
                  {index + 1}
                </span>
              ))}
            </div>
            {query.hasNextPage ? (
              <Button
                variant="outline"
                size="sm"
                loading={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              >
                Load more
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      {query.isLoading ? (
        <div className="mt-4 space-y-2">
          <Skeleton className="h-8 w-40" />
        </div>
      ) : null}

      <TransactionDrawer transactionId={activeTransaction} onClose={() => setActiveTransaction(null)} />
    </div>
  );
}
