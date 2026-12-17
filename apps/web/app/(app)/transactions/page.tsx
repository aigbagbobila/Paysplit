'use client';

import { useMemo, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, FileText, FilterX, Search } from 'lucide-react';
import type { Transaction } from '@paysplit/api-client';
import { useApi, useAuthState } from '@/components/providers';
import { useDownload } from '@/lib/download';
import { useToast } from '@/components/toast';
import { PageHeader } from '@/components/page-header';
import { Button, Card, ErrorState, Field, Input, PillTabs, Select, Skeleton } from '@/components/ui';
import { TransactionDrawer } from '@/components/transaction-drawer';
import { TransactionTable } from '@/components/transaction-table';
import { categoryForTransaction, formatDateTime, formatKobo } from '@/lib/format';

type Tab = 'all' | 'wallet' | 'beneficiary';
type TypeFilter = 'all' | 'PAY_IN' | 'TRANSFER' | 'SAVINGS_ALLOCATION';

const STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'RECEIVED', label: 'Received' },
  { value: 'SPLIT_TRIGGERED', label: 'Split triggered' },
  { value: 'SUCCEEDED', label: 'Succeeded' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'PROCESSING', label: 'Processing' },
  { value: 'FAILED', label: 'Failed' },
  { value: 'REVERSED', label: 'Reversed' },
  { value: 'IGNORED', label: 'Ignored' },
];

function statementSuffix(from: string, to: string): string {
  const params = new URLSearchParams();
  if (from) params.set('from', new Date(`${from}T00:00:00.000`).toISOString());
  if (to) params.set('to', new Date(`${to}T23:59:59.999`).toISOString());
  const text = params.toString();
  return text ? `?${text}` : '';
}

export default function TransactionsPage() {
  const api = useApi();
  const download = useDownload();
  const { toast } = useToast();
  const { isSignedIn } = useAuthState();
  const [tab, setTab] = useState<Tab>('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [activeTransaction, setActiveTransaction] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'csv' | 'pdf' | null>(null);

  const rangeInvalid = Boolean(fromDate && toDate && fromDate > toDate);

  const query = useInfiniteQuery({
    queryKey: ['transactions', 'feed', tab, typeFilter, statusFilter, fromDate, toDate],
    queryFn: ({ pageParam }) =>
      api.listTransactions({
        limit: 10,
        ...(pageParam ? { cursor: pageParam as string } : {}),
        ...(tab === 'wallet' ? { destinationType: 'WALLET' as const } : {}),
        ...(tab === 'beneficiary' ? { destinationType: 'BENEFICIARY' as const } : {}),
        ...(typeFilter !== 'all' ? { type: typeFilter } : {}),
        ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
        ...(fromDate ? { from: new Date(`${fromDate}T00:00:00.000`).toISOString() } : {}),
        ...(toDate ? { to: new Date(`${toDate}T23:59:59.999`).toISOString() } : {}),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: isSignedIn && !rangeInvalid,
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

  const hasFilters =
    tab !== 'all' ||
    typeFilter !== 'all' ||
    statusFilter !== 'all' ||
    Boolean(fromDate) ||
    Boolean(toDate) ||
    Boolean(search);

  function clearFilters(): void {
    setTab('all');
    setTypeFilter('all');
    setStatusFilter('all');
    setFromDate('');
    setToDate('');
    setSearch('');
  }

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
    if (rangeInvalid) {
      toast({ title: 'Check the date range', description: 'The start date must be before the end date.', variant: 'error' });
      return;
    }
    setExporting(format);
    try {
      const suffix = statementSuffix(fromDate, toDate);
      await download(
        `/statements/transactions.${format}${suffix}`,
        `paysplit-statement${fromDate || toDate ? `-${fromDate || 'start'}-to-${toDate || 'now'}` : ''}.${format}`,
      );
      toast({
        title: `Statement ${format.toUpperCase()} downloaded`,
        description: fromDate || toDate ? 'The statement covers the selected date range.' : 'The statement covers your full history.',
        variant: 'success',
      });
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
        description="Salary credits, savings moves and recipient payouts in one feed."
        action={
          <>
            <Button variant="outline" loading={exporting === 'pdf'} onClick={() => void downloadStatement('pdf')}>
              <FileText aria-hidden="true" className="h-4 w-4" /> Statement PDF
            </Button>
            <Button loading={exporting === 'csv'} onClick={() => void downloadStatement('csv')}>
              <Download aria-hidden="true" className="h-4 w-4" /> Statement CSV
            </Button>
          </>
        }
      />

      <Card className="overflow-hidden">
        <div className="border-b border-slate-100 px-4 py-4 sm:px-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Transaction &amp; Splits History</h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Filters apply on the server. Statements download for the same date range.
              </p>
            </div>
            <PillTabs
              value={tab}
              onChange={(value) => {
                setTab(value);
                setSelected(new Set());
              }}
              ariaLabel="Transaction destination filter"
              options={[
                { value: 'all', label: 'All' },
                { value: 'wallet', label: 'Wallet' },
                { value: 'beneficiary', label: 'Beneficiary' },
              ]}
            />
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
            <Field label="Type" htmlFor="tx-type">
              <Select
                id="tx-type"
                value={typeFilter}
                onChange={(event) => {
                  setTypeFilter(event.target.value as TypeFilter);
                  setSelected(new Set());
                }}
              >
                <option value="all">All types</option>
                <option value="PAY_IN">Salary credit</option>
                <option value="TRANSFER">Recipient payout</option>
                <option value="SAVINGS_ALLOCATION">Wallet move</option>
              </Select>
            </Field>
            <Field label="Status" htmlFor="tx-status">
              <Select
                id="tx-status"
                value={statusFilter}
                onChange={(event) => {
                  setStatusFilter(event.target.value);
                  setSelected(new Set());
                }}
              >
                <option value="all">All statuses</option>
                {STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="From date" htmlFor="tx-from">
              <Input
                id="tx-from"
                type="date"
                value={fromDate}
                max={toDate || undefined}
                aria-invalid={rangeInvalid}
                onChange={(event) => setFromDate(event.target.value)}
              />
            </Field>
            <Field
              label="To date"
              htmlFor="tx-to"
              error={rangeInvalid ? 'End date must be on or after the start date.' : undefined}
            >
              <Input
                id="tx-to"
                type="date"
                value={toDate}
                min={fromDate || undefined}
                aria-invalid={rangeInvalid}
                onChange={(event) => setToDate(event.target.value)}
              />
            </Field>
            <Field label="Search loaded rows" htmlFor="tx-search">
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-600"
                />
                <Input
                  id="tx-search"
                  className="pl-9"
                  value={search}
                  placeholder="Reference, category, recipient"
                  onChange={(event) => setSearch(event.target.value)}
                />
              </div>
            </Field>
          </div>

          {hasFilters ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                <FilterX aria-hidden="true" className="h-3.5 w-3.5" /> Clear filters
              </Button>
              <span className="text-[11px] text-slate-600">
                Filters are active. Clear them to see the full feed.
              </span>
            </div>
          ) : null}
        </div>

        {rangeInvalid ? (
          <div className="p-5">
            <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
              The end date is before the start date. Fix the dates to load transactions.
            </p>
          </div>
        ) : query.isError ? (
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
            emptyTitle={hasFilters ? 'No matching transactions' : 'No transactions yet'}
            emptyDescription={
              hasFilters
                ? 'Try a wider date range, another status, or clear the filters.'
                : 'Salary credits, wallet moves and payouts will appear here.'
            }
          />
        )}

        <div className="flex flex-col items-center justify-between gap-3 border-t border-slate-100 px-5 py-4 text-xs text-slate-600 sm:flex-row">
          <p aria-live="polite">
            Showing {filtered.length} {filtered.length === 1 ? 'entry' : 'entries'}
            {query.hasNextPage ? ' · more available' : ''}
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
                      : 'text-slate-600'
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
            ) : query.data && query.data.pages.length > 0 ? (
              <span className="text-[11px] text-slate-600">End of feed</span>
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
