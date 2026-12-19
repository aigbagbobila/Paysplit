'use client';

import { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Eye,
  Pencil,
  Plus,
  Search,
  Trash2,
  Wallet,
} from 'lucide-react';
import type { Beneficiary, Transaction, Wallet as WalletTypeView } from '@paysplit/api-client';
import { useApi, useAuthState } from '@/components/providers';
import { useToast } from '@/components/toast';
import { PageHeader } from '@/components/page-header';
import { Badge, Button, Card, EmptyState, ErrorState, Modal, PillTabs, Skeleton } from '@/components/ui';
import { WalletDialog } from '@/components/wallet-dialog';
import { BeneficiaryDialog } from '@/components/beneficiary-dialog';
import { TransactionDrawer } from '@/components/transaction-drawer';
import { TransactionTable } from '@/components/transaction-table';
import {
  formatDate,
  formatDayMonth,
  formatKobo,
  percentFromBps,
  walletAccent,
} from '@/lib/format';

type Tab = 'wallets' | 'beneficiary';

function DestinationsContent() {
  const api = useApi();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { isSignedIn } = useAuthState();
  const searchParams = useSearchParams();
  const initialTab: Tab = searchParams.get('tab') === 'beneficiary' ? 'beneficiary' : 'wallets';
  const walletAutoOpen = searchParams.get('new') === 'wallet';
  const beneficiaryAutoOpen = searchParams.get('new') === 'beneficiary';
  const [tab, setTab] = useState<Tab>(initialTab);
  const [walletDialogOpen, setWalletDialogOpen] = useState(walletAutoOpen);
  const [editingWallet, setEditingWallet] = useState<WalletTypeView | null>(null);
  const [beneficiaryDialogOpen, setBeneficiaryDialogOpen] = useState(beneficiaryAutoOpen);
  const [editingBeneficiary, setEditingBeneficiary] = useState<Beneficiary | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<Beneficiary | null>(null);
  const [walletSearch, setWalletSearch] = useState('');
  const [beneficiarySearch, setBeneficiarySearch] = useState('');
  const [beneficiaryFilter, setBeneficiaryFilter] = useState<'all' | 'active' | 'paused'>('all');
  const [activeTransaction, setActiveTransaction] = useState<string | null>(null);

  const walletsQuery = useQuery({
    queryKey: ['wallets'],
    queryFn: () => api.listWallets(),
    enabled: isSignedIn,
  });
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
  const scheduleQuery = useQuery({
    queryKey: ['schedule'],
    queryFn: () => api.getSchedule(),
    enabled: isSignedIn,
  });
  const activityQuery = useQuery({
    queryKey: ['transactions', 'destinations'],
    queryFn: () => api.listTransactions({ limit: 20, destinationType: 'WALLET' }),
    enabled: isSignedIn,
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => api.archiveBeneficiary(id),
    onSuccess: () => {
      toast({ title: 'Recipient archived', description: 'It can no longer be used in new rules.', variant: 'success' });
      setArchiveTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['beneficiaries'] });
      void queryClient.invalidateQueries({ queryKey: ['rules'] });
    },
    onError: (error) => {
      toast({
        title: 'Could not archive recipient',
        description: error instanceof Error ? error.message : 'Remove rules using it first.',
        variant: 'error',
      });
    },
  });

  const wallets = walletsQuery.data ?? [];
  const beneficiaries = beneficiariesQuery.data ?? [];
  const rules = rulesQuery.data ?? [];

  const filteredWallets = wallets.filter((wallet) =>
    `${wallet.name} ${wallet.purpose ?? ''} ${wallet.type}`.toLowerCase().includes(walletSearch.trim().toLowerCase()),
  );
  const filteredBeneficiaries = useMemo(() => {
    const term = beneficiarySearch.trim().toLowerCase();
    return beneficiaries.filter((beneficiary) => {
      if (beneficiaryFilter === 'active' && beneficiary.status !== 'ACTIVE') return false;
      if (beneficiaryFilter === 'paused' && beneficiary.status === 'ACTIVE') return false;
      if (!term) return true;
      return `${beneficiary.label} ${beneficiary.resolvedAccountName} ${beneficiary.bankName} ${beneficiary.maskedAccountNumber}`
        .toLowerCase()
        .includes(term);
    });
  }, [beneficiaries, beneficiarySearch, beneficiaryFilter]);

  const walletActivity = activityQuery.data?.items ?? [];
  const walletActivityFiltered = walletActivity
    .filter((item) => `${item.destination?.name ?? item.description}`.toLowerCase().includes(walletSearch.trim().toLowerCase()))
    .slice(0, 8);

  if (!isSignedIn) return null;

  return (
    <div>
      <PageHeader
        title="Destinations"
        crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Destinations' }]}
        description="Wallets hold your savings and bills. Beneficiaries are the people you support."
      />

      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <PillTabs
            ariaLabel="Destination type"
            value={tab}
            onChange={(next) => {
              setTab(next);
              setWalletSearch('');
              setBeneficiarySearch('');
            }}
            options={[
              { value: 'wallets', label: 'Wallets' },
              { value: 'beneficiary', label: 'Beneficiary' },
            ]}
          />
          {tab === 'wallets' ? (
            <Button
              onClick={() => {
                setEditingWallet(null);
                setWalletDialogOpen(true);
              }}
            >
              <Plus aria-hidden="true" className="h-4 w-4" /> Create Wallet
            </Button>
          ) : (
            <Button
              onClick={() => {
                setEditingBeneficiary(null);
                setBeneficiaryDialogOpen(true);
              }}
            >
              <Plus aria-hidden="true" className="h-4 w-4" /> Add beneficiary
            </Button>
          )}
        </div>

        {tab === 'wallets' ? (
          <div className="p-4 sm:p-5">
            {walletsQuery.isLoading ? (
              <div className="grid gap-4 md:grid-cols-3">
                {Array.from({ length: 3 }).map((_, index) => (
                  <Skeleton key={index} className="h-52 w-full rounded-2xl" />
                ))}
              </div>
            ) : walletsQuery.isError ? (
              <ErrorState title="Could not load wallets" error={walletsQuery.error} onRetry={() => void walletsQuery.refetch()} />
            ) : wallets.length === 0 ? (
              <EmptyState
                title="No wallets yet"
                description="Create a wallet for savings, bills or a goal. Your split rules can then send money to it automatically."
                action={
                  <Button
                    onClick={() => {
                      setEditingWallet(null);
                      setWalletDialogOpen(true);
                    }}
                  >
                    <Plus className="h-4 w-4" /> Create your first wallet
                  </Button>
                }
              />
            ) : (
              <>
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {filteredWallets.map((wallet) => {
                    const index = wallets.findIndex((item) => item.id === wallet.id);
                    const accent = walletAccent(index);
                    const percentage = wallet.progressBps !== null ? Math.min(100, wallet.progressBps / 100) : null;
                    return (
                      <article key={wallet.id} className={`rounded-2xl border p-5 ${accent.card}`}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3">
                            <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${accent.icon} text-white`}>
                              <Wallet aria-hidden="true" className="h-5 w-5" />
                            </span>
                            <div>
                              <h3 className="text-sm font-semibold text-slate-900">{wallet.name}</h3>
                              <p className={`mt-0.5 text-[11px] font-medium ${accent.text}`}>
                                {wallet.purpose || wallet.type}
                              </p>
                            </div>
                          </div>
                          <p className="whitespace-nowrap text-xl font-semibold tracking-tight text-slate-900">
                            {formatKobo(wallet.balanceKobo)}
                          </p>
                        </div>

                        <div className="mt-7">
                          <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
                            <span>
                              Target: {wallet.targetKobo ? formatKobo(wallet.targetKobo) : 'No target set'}
                            </span>
                            {wallet.progressBps !== null ? (
                              <span className="font-semibold text-slate-800">{percentFromBps(wallet.progressBps)}</span>
                            ) : null}
                          </div>
                          <div className="relative mt-2 h-4 rounded-full bg-white/70 shadow-inner">
                            <div
                              className="h-4 rounded-full bg-[#1F2937] transition-all"
                              style={{ width: `${String(percentage ?? 0)}%` }}
                            />
                            <span
                              aria-hidden="true"
                              className="absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full border-2 border-white bg-gradient-to-br from-slate-200 to-slate-400 shadow"
                              style={{ left: `calc(${String(percentage ?? 0)}% - 10px)` }}
                            />
                          </div>
                        </div>

                        <div className="mt-7 flex items-center justify-between border-t border-slate-900/5 pt-3 text-[11px]">
                          <span className="text-slate-600">Created: {formatDate(wallet.createdAt)}</span>
                          <Link
                            href={`/destinations/wallets/${wallet.id}`}
                            className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-slate-950"
                          >
                            View wallet <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        </div>
                      </article>
                    );
                  })}
                </div>

                {wallets.length > 0 ? (
                  <div className="mt-6">
                    <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h2 className="text-sm font-semibold text-slate-900">All Wallet Activity</h2>
                        <p className="mt-0.5 text-xs text-slate-600">Allocations into your wallets and moves back.</p>
                      </div>
                      <div className="relative">
                        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-600" />
                        <input
                          value={walletSearch}
                          onChange={(event) => setWalletSearch(event.target.value)}
                          placeholder="Search wallets"
                          aria-label="Search wallets"
                          className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-xs outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100 sm:w-56"
                        />
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-100">
                      <TransactionTable
                        items={walletActivityFiltered}
                        loading={activityQuery.isLoading}
                        onOpen={(transaction: Transaction) => setActiveTransaction(transaction.id)}
                        emptyTitle="No wallet allocations yet"
                        emptyDescription="When a split sends money to a wallet, it will appear here."
                      />
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : (
          <div className="p-4 sm:p-5">
            {beneficiariesQuery.isLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 4 }).map((_, index) => (
                  <Skeleton key={index} className="h-12 w-full" />
                ))}
              </div>
            ) : beneficiariesQuery.isError ? (
              <ErrorState
                title="Could not load beneficiaries"
                error={beneficiariesQuery.error}
                onRetry={() => void beneficiariesQuery.refetch()}
              />
            ) : beneficiaries.length === 0 ? (
              <EmptyState
                title="No beneficiaries yet"
                description="Add someone you support. We verify their account name with the bank before saving."
                action={
                  <Button
                    onClick={() => {
                      setEditingBeneficiary(null);
                      setBeneficiaryDialogOpen(true);
                    }}
                  >
                    <Plus className="h-4 w-4" /> Add beneficiary
                  </Button>
                }
              />
            ) : (
              <>
                <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">All Beneficiary</h2>
                    <p className="mt-0.5 text-xs text-slate-600">
                      {filteredBeneficiaries.length} of {beneficiaries.length} recipients
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <div className="relative">
                      <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-600" />
                      <input
                        value={beneficiarySearch}
                        onChange={(event) => setBeneficiarySearch(event.target.value)}
                        placeholder="Search"
                        aria-label="Search beneficiaries"
                        className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-xs outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100 sm:w-48"
                      />
                    </div>
                    <PillTabs
                      ariaLabel="Filter beneficiaries"
                      value={beneficiaryFilter}
                      onChange={setBeneficiaryFilter}
                      options={[
                        { value: 'all', label: 'All' },
                        { value: 'active', label: 'Active' },
                        { value: 'paused', label: 'Paused' },
                      ]}
                    />
                  </div>
                </div>

                <div className="overflow-x-auto scrollbar-thin rounded-xl border border-slate-100">
                  <table className="w-full min-w-[760px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-600">
                        <th className="px-4 py-3">Recipient / Entity</th>
                        <th className="px-4 py-3">Bank Name</th>
                        <th className="px-4 py-3">Account Number</th>
                        <th className="px-4 py-3">Category</th>
                        <th className="px-4 py-3">Next split</th>
                        <th className="px-4 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredBeneficiaries.map((beneficiary) => {
                        const linkedRule = rules.find(
                          (rule) => rule.destinationType === 'BENEFICIARY' && rule.beneficiary?.id === beneficiary.id,
                        );
                        return (
                          <tr key={beneficiary.id} className="border-b border-slate-100/80 last:border-0 hover:bg-slate-50/60">
                            <td className="px-4 py-3.5">
                              <div className="flex items-center gap-2.5">
                                <span className="grid h-8 w-8 place-items-center rounded-full bg-sky-50 text-xs font-semibold text-[#155A94]">
                                  {beneficiary.label.slice(0, 1).toUpperCase()}
                                </span>
                                <div>
                                  <p className="text-sm font-medium text-slate-800">{beneficiary.label}</p>
                                  <p className="text-[10px] text-slate-600">{beneficiary.resolvedAccountName}</p>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3.5 text-xs text-slate-600">{beneficiary.bankName}</td>
                            <td className="px-4 py-3.5 font-mono text-xs text-slate-600">{beneficiary.maskedAccountNumber}</td>
                            <td className="px-4 py-3.5">
                              <Badge tone="neutral">{linkedRule?.name ?? 'Recipient'}</Badge>
                            </td>
                            <td className="px-4 py-3.5 text-xs text-slate-600">
                              {linkedRule && scheduleQuery.data?.enabled
                                ? formatDayMonth(scheduleQuery.data.nextRunAt)
                                : 'Not scheduled'}
                            </td>
                            <td className="px-4 py-3.5">
                              <div className="flex items-center justify-end gap-1">
                                <Link
                                  href={`/destinations/beneficiaries/${beneficiary.id}`}
                                  aria-label={`View ${beneficiary.label}`}
                                  className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-700"
                                >
                                  <Eye className="h-4 w-4" />
                                </Link>
                                <button
                                  type="button"
                                  aria-label={`Edit ${beneficiary.label}`}
                                  onClick={() => {
                                    setEditingBeneficiary(beneficiary);
                                    setBeneficiaryDialogOpen(true);
                                  }}
                                  className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-700"
                                >
                                  <Pencil className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Archive ${beneficiary.label}`}
                                  onClick={() => setArchiveTarget(beneficiary)}
                                  className="rounded-lg p-2 text-rose-400 hover:bg-rose-50 hover:text-rose-600"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {filteredBeneficiaries.length === 0 ? (
                    <div className="p-4">
                      <EmptyState title="No matching recipients" description="Try another search or filter." />
                    </div>
                  ) : null}
                </div>
              </>
            )}
          </div>
        )}
      </Card>

      <WalletDialog
        open={walletDialogOpen}
        onClose={() => setWalletDialogOpen(false)}
        wallet={editingWallet}
      />
      <BeneficiaryDialog
        open={beneficiaryDialogOpen}
        onClose={() => setBeneficiaryDialogOpen(false)}
        beneficiary={editingBeneficiary}
      />

      <Modal
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        title="Archive recipient?"
        description={
          archiveTarget
            ? `${archiveTarget.label} will be removed from new rules. Historical transactions stay recorded.`
            : undefined
        }
        size="sm"
      >
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={() => setArchiveTarget(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={archiveMutation.isPending}
            onClick={() => {
              if (archiveTarget) archiveMutation.mutate(archiveTarget.id);
            }}
          >
            Archive recipient
          </Button>
        </div>
      </Modal>

      <TransactionDrawer transactionId={activeTransaction} onClose={() => setActiveTransaction(null)} />
    </div>
  );
}

export default function DestinationsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
      <DestinationsContent />
    </Suspense>
  );
}
