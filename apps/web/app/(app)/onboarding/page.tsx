'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  BadgeCheck,
  Building2,
  Check,
  CircleDollarSign,
  Landmark,
  ListChecks,
  Plus,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { useApi, useAuthState } from '@/components/providers';
import { useToast } from '@/components/toast';
import { PageHeader } from '@/components/page-header';
import { SalarySetupDialog, type SalarySetupStep } from '@/components/salary-setup-dialog';
import { Badge, Button, Card, ErrorState, Field, Input, LoadingState, Modal, Skeleton } from '@/components/ui';
import { formatDate, formatKobo, percentFromBps, statusLabel, titleCase } from '@/lib/format';

const ITEM_ICONS: Record<string, typeof BadgeCheck> = {
  profile: ListChecks,
  kyc: ShieldCheck,
  collection_account: Landmark,
  first_wallet: Wallet,
  first_beneficiary: Users,
  first_rule: CircleDollarSign,
  schedule_payday: Building2,
};

const ITEM_HREFS: Record<string, string> = {
  profile: '/settings',
  kyc: '/onboarding/kyc',
  collection_account: '/onboarding',
  first_wallet: '/destinations',
  first_beneficiary: '/destinations?tab=beneficiary',
  first_rule: '/split-rules',
  schedule_payday: '/split-rules#schedule',
};

const SETUP_STEPS: Array<{ item: string; step: SalarySetupStep; label: string; detail: string }> = [
  { item: 'schedule_payday', step: 'income', label: 'Income', detail: 'Employer, salary and payday' },
  { item: 'first_wallet', step: 'wallet', label: 'First wallet', detail: 'Where savings shares go' },
  { item: 'first_beneficiary', step: 'recipient', label: 'First recipient', detail: 'Live account name check' },
  { item: 'first_rule', step: 'rule', label: 'First rule', detail: 'How the salary is split' },
];

export default function OnboardingPage() {
  const api = useApi();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { isSignedIn } = useAuthState();
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [idType, setIdType] = useState<'BVN' | 'NIN'>('BVN');
  const [idNumber, setIdNumber] = useState('');
  const [idError, setIdError] = useState('');
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupStep, setSetupStep] = useState<SalarySetupStep>('income');

  const checklistQuery = useQuery({
    queryKey: ['checklist'],
    queryFn: () => api.getChecklist(),
    enabled: isSignedIn,
  });
  const profileQuery = useQuery({
    queryKey: ['profile'],
    queryFn: () => api.getProfile(),
    enabled: isSignedIn,
  });
  const kycQuery = useQuery({
    queryKey: ['kyc-status'],
    queryFn: () => api.getKycStatus(),
    enabled: isSignedIn,
  });
  const collectionQuery = useQuery({
    queryKey: ['collection'],
    queryFn: () => api.getCollection(),
    enabled: isSignedIn,
  });

  const provision = useMutation({
    mutationFn: () => api.provisionCollection({ idType, idNumber: idNumber.trim() }),
    onSuccess: () => {
      toast({ title: 'Collection account ready', description: 'Your dedicated account number has been reserved.', variant: 'success' });
      setCollectionOpen(false);
      setIdNumber('');
      void queryClient.invalidateQueries({ queryKey: ['checklist'] });
      void queryClient.invalidateQueries({ queryKey: ['collection'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['profile'] });
    },
    onError: (error) => {
      toast({ title: 'Could not create collection account', description: error instanceof Error ? error.message : 'Please try again.', variant: 'error' });
    },
  });

  const checklist = checklistQuery.data;
  const profile = profileQuery.data;
  const kyc = kycQuery.data;
  const collection = collectionQuery.data;

  if (checklistQuery.isLoading) return <LoadingState label="Loading your setup…" />;
  if (checklistQuery.isError || !checklist) {
    return (
      <ErrorState
        title="Could not load onboarding"
        error={checklistQuery.error ?? new Error('Checklist unavailable')}
        onRetry={() => void checklistQuery.refetch()}
      />
    );
  }

  const kycComplete = checklist.items.find((item) => item.key === 'kyc')?.complete;
  const setupProgress = SETUP_STEPS.map((entry) => ({
    ...entry,
    complete: Boolean(checklist.items.find((item) => item.key === entry.item)?.complete),
  }));
  const nextSetupStep = setupProgress.find((entry) => !entry.complete)?.step ?? 'income';
  const setupDone = setupProgress.filter((entry) => entry.complete).length;

  function openSetup(step: SalarySetupStep = nextSetupStep): void {
    setSetupStep(step);
    setSetupOpen(true);
  }

  return (
    <div>
      <PageHeader
        title="Setup & Verification"
        crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Onboarding' }]}
        description="Complete these steps once. After that, your salary is split automatically every payday."
        action={
          kyc?.status === 'VERIFIED' ? (
            <Badge tone="success" className="h-8 px-3 text-xs">
              <BadgeCheck className="h-3.5 w-3.5" /> Identity verified
            </Badge>
          ) : (
            <Badge tone="warning" className="h-8 px-3 text-xs">
              Verification required for payouts
            </Badge>
          )
        }
      />

      <div className="grid gap-5 lg:grid-cols-[1.55fr_1fr]">
        <div className="space-y-5">
          <Card className="overflow-hidden">
            <div className="border-b border-slate-100 bg-gradient-to-r from-[#F7FBFF] to-white p-5 sm:p-6">
              <div className="flex items-end justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-slate-600">Setup progress</p>
                  <p className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
                    {percentFromBps(checklist.percentBps)}
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    {checklist.completed} of {checklist.total} steps complete
                  </p>
                </div>
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-sky-50 text-[#1C77BE]">
                  <ListChecks aria-hidden="true" className="h-5 w-5" />
                </span>
              </div>
              <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-200/70">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#2F9BEF] to-[#65B8F8] transition-all"
                  style={{ width: `${String(checklist.percentBps / 100)}%` }}
                />
              </div>
            </div>
            <ul className="divide-y divide-slate-100">
              {checklist.items.map((item) => {
                const Icon = ITEM_ICONS[item.key] ?? BadgeCheck;
                const isCollection = item.key === 'collection_account';
                return (
                  <li key={item.key} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl ${
                          item.complete ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {item.complete ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-slate-800">{item.label}</p>
                          {item.complete ? <Badge tone="success">Done</Badge> : <Badge tone="neutral">Pending</Badge>}
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-slate-600">{item.detail}</p>
                      </div>
                    </div>
                    {item.complete ? null : isCollection && kycComplete ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setIdError('');
                          setCollectionOpen(true);
                        }}
                      >
                        <Plus aria-hidden="true" className="h-3.5 w-3.5" /> Create account
                      </Button>
                    ) : SETUP_STEPS.some((entry) => entry.item === item.key) ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          const entry = SETUP_STEPS.find((candidate) => candidate.item === item.key);
                          if (entry) openSetup(entry.step);
                        }}
                      >
                        Set up <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                      </Button>
                    ) : (
                      <Link
                        href={ITEM_HREFS[item.key] ?? '/dashboard'}
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                      >
                        {item.key === 'kyc' ? 'Verify now' : 'Open'} <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card className="p-5 sm:p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Salary setup</h2>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                  Stage 2: salary, first wallet, first recipient and first rule. {setupDone} of{' '}
                  {setupProgress.length} done.
                </p>
              </div>
              <Button size="sm" onClick={() => openSetup()}>
                {setupDone === 0 ? 'Start salary setup' : setupDone === setupProgress.length ? 'Review setup' : 'Continue setup'}
                <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
              </Button>
            </div>
            <ol className="mt-4 grid gap-2 sm:grid-cols-2">
              {setupProgress.map((entry, index) => (
                <li key={entry.step}>
                  <button
                    type="button"
                    onClick={() => openSetup(entry.step)}
                    className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 ${
                      entry.complete ? 'border-emerald-100 bg-emerald-50/50' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <span
                      className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[11px] font-semibold ${
                        entry.complete ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {entry.complete ? <Check aria-hidden="true" className="h-3.5 w-3.5" /> : index + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-slate-800">{entry.label}</span>
                      <span className="mt-0.5 block truncate text-[11px] text-slate-600">{entry.detail}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </Card>

          <Card className="p-5 sm:p-6">
            <h2 className="text-sm font-semibold text-slate-900">Profile snapshot</h2>
            <dl className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <dt className="text-[11px] text-slate-600">Full name</dt>
                <dd className="mt-0.5 text-sm font-medium text-slate-800">{profile?.fullName || 'Not set'}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-slate-600">Email</dt>
                <dd className="mt-0.5 truncate text-sm font-medium text-slate-800">{profile?.email}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-slate-600">Employer</dt>
                <dd className="mt-0.5 text-sm font-medium text-slate-800">{profile?.employerName || 'Not set'}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-slate-600">Expected salary</dt>
                <dd className="mt-0.5 text-sm font-medium text-slate-800">
                  {profile?.expectedSalaryKobo ? formatKobo(profile.expectedSalaryKobo) : 'Not set'}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-slate-600">Expected payday</dt>
                <dd className="mt-0.5 text-sm font-medium text-slate-800">
                  {profile?.expectedPayday ? `Day ${String(profile.expectedPayday)} of the month` : 'Not set'}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-slate-600">Verification location</dt>
                <dd className="mt-0.5 text-sm font-medium text-slate-800">
                  {[profile?.verificationLocation, profile?.verificationCountry].filter(Boolean).join(', ') || 'Not set'}
                </dd>
              </div>
            </dl>
            <Link href="/settings" className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-[#155A94] hover:underline">
              Edit profile details <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </Card>
        </div>

        <div className="space-y-5">
          <Card className="overflow-hidden">
            <div className="bg-gradient-to-br from-[#0B1B29] to-[#143C58] p-5 text-white">
              <div className="flex items-center justify-between">
                <div className="grid h-10 w-10 place-items-center rounded-xl bg-white/10">
                  <ShieldCheck aria-hidden="true" className="h-5 w-5 text-[#7DC3F8]" />
                </div>
                <Badge tone={kyc?.status === 'VERIFIED' ? 'success' : kyc?.status === 'FAILED' ? 'danger' : 'neutral'}>
                  {statusLabel(kyc?.status ?? 'NOT_STARTED')}
                </Badge>
              </div>
              <h2 className="mt-4 text-lg font-semibold">Identity verification</h2>
              <p className="mt-1 text-xs leading-relaxed text-white/60">
                BVN or NIN plus a liveness selfie. Required before any payout can leave PaySplit.
              </p>
              {kyc?.idType ? (
                <p className="mt-3 font-mono text-[11px] text-white/70">
                  {kyc.idType} ending {kyc.idLast4 ?? '••••'}
                </p>
              ) : null}
              {kyc?.failureReason ? (
                <p className="mt-2 rounded-lg bg-rose-500/15 px-3 py-2 text-[11px] text-rose-100">
                  Last attempt: {titleCase(kyc.failureReason)}
                </p>
              ) : null}
              <Link
                href="/onboarding/kyc"
                className="mt-5 inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#1C77BE] text-sm font-medium text-white transition hover:bg-[#165F9C]"
              >
                {kyc?.status === 'VERIFIED' ? 'View verification' : kyc?.status === 'FAILED' ? 'Try again' : 'Start verification'}
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </div>
          </Card>

          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Collection account</h2>
              <Badge tone={collection?.status === 'ACTIVE' ? 'success' : 'neutral'}>
                {collection ? statusLabel(collection.status) : 'Not created'}
              </Badge>
            </div>
            {collectionQuery.isLoading ? (
              <Skeleton className="mt-4 h-20 w-full" />
            ) : collection ? (
              <div className="mt-3 space-y-2 text-xs">
                <p className="text-slate-600">Your dedicated salary account</p>
                <p className="text-xl font-semibold tracking-tight text-slate-900">{collection.accountNumber}</p>
                <p className="text-slate-600">
                  {collection.bankName} · {collection.accountName}
                </p>
                <p className="text-slate-600">Balance {formatKobo(collection.balanceKobo)}</p>
                {collection.provisionedAt ? (
                  <p className="text-slate-600">Created {formatDate(collection.provisionedAt)}</p>
                ) : null}
              </div>
            ) : (
              <div className="mt-3">
                <p className="text-xs leading-relaxed text-slate-600">
                  {kycComplete
                    ? 'Your account is usually created automatically when verification succeeds. Create it now if it was missed.'
                    : 'Verify your identity first; your dedicated account number is created right after.'}
                </p>
                {kycComplete ? (
                  <Button
                    className="mt-4 w-full"
                    variant="outline"
                    onClick={() => {
                      setIdError('');
                      setCollectionOpen(true);
                    }}
                  >
                    <Plus aria-hidden="true" className="h-4 w-4" /> Create collection account
                  </Button>
                ) : (
                  <Link href="/onboarding/kyc" className="mt-4 inline-flex text-xs font-medium text-[#155A94] hover:underline">
                    Verify identity first →
                  </Link>
                )}
              </div>
            )}
          </Card>
        </div>
      </div>

      <SalarySetupDialog open={setupOpen} onClose={() => setSetupOpen(false)} initialStep={setupStep} />

      <Modal
        open={collectionOpen}
        onClose={() => setCollectionOpen(false)}
        title="Create collection account"
        description="We use this once with HePaid to reserve your dedicated virtual account. The ID number is not stored."
        size="sm"
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => setCollectionOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={provision.isPending}
              onClick={() => {
                if (!/^\d{11}$/.test(idNumber.trim())) {
                  setIdError('Enter the 11-digit ID number.');
                  return;
                }
                provision.mutate();
              }}
            >
              Create account
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <Field label="ID type">
            <div className="grid grid-cols-2 gap-2">
              {(['BVN', 'NIN'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setIdType(option)}
                  className={`rounded-lg border px-3 py-2.5 text-sm font-medium transition ${
                    idType === option
                      ? 'border-[#2F9BEF] bg-sky-50 text-[#1D78C0]'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {option === 'BVN' ? 'Bank Verification Number' : 'National ID (NIN)'}
                </button>
              ))}
            </div>
          </Field>
          <Field label="11-digit ID number" error={idError} htmlFor="collection-id">
            <Input
              id="collection-id"
              value={idNumber}
              onChange={(event) => {
                setIdNumber(event.target.value.replace(/\D/g, '').slice(0, 11));
                setIdError('');
              }}
              inputMode="numeric"
              autoComplete="off"
              placeholder="Enter 11 digits"
            />
          </Field>
          <p className="rounded-lg bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600">
            Your collection account is held with PaySplit&apos;s payment partner and is ledgered to you. In test
            mode no real salary should be sent to it.
          </p>
        </div>
      </Modal>
    </div>
  );
}
