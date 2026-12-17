'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, type KycSummary } from '@paysplit/api-client';
import {
  BadgeCheck,
  Banknote,
  Briefcase,
  Check,
  Copy,
  CreditCard,
  Landmark,
  Mail,
  MapPin,
  Pencil,
  Phone,
  ShieldAlert,
  UserRound,
} from 'lucide-react';
import { useApi, useAuthState } from '@/components/providers';
import { useToast } from '@/components/toast';
import { PageHeader } from '@/components/page-header';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Field,
  Input,
  LoadingState,
  Modal,
  Select,
  Skeleton,
} from '@/components/ui';
import {
  formatDate,
  formatDateTime,
  formatKobo,
  koboToNairaInput,
  parseNairaToKobo,
  percentFromBps,
  statusLabel,
  statusTone,
  titleCase,
} from '@/lib/format';

function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Please try again.';
}

/** Show only the first and last digits; copy copies the full number. */
function maskNumber(accountNumber: string): string {
  if (accountNumber.length <= 4) return accountNumber;
  return `${accountNumber.slice(0, 2)}${'•'.repeat(Math.max(0, accountNumber.length - 6))}${accountNumber.slice(-4)}`;
}

function InfoRow({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof UserRound;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-3 px-5 py-3.5">
      <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-50 text-slate-600">
        <Icon aria-hidden="true" className="h-4 w-4" />
      </span>
      <div className="min-w-0">
        <dt className="text-[11px] font-medium text-slate-600">{label}</dt>
        <dd className="mt-0.5 break-words text-sm font-medium text-slate-900">{children}</dd>
      </div>
    </div>
  );
}

export default function ProfilePage() {
  const api = useApi();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { isSignedIn } = useAuthState();

  const [editOpen, setEditOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [employer, setEmployer] = useState('');
  const [salaryNaira, setSalaryNaira] = useState('');
  const [payday, setPayday] = useState('');
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const [provisionOpen, setProvisionOpen] = useState(false);
  const [idType, setIdType] = useState<'BVN' | 'NIN'>('BVN');
  const [idNumber, setIdNumber] = useState('');
  const [idError, setIdError] = useState('');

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
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 1,
  });

  const profile = profileQuery.data;
  const kyc = kycQuery.data;
  const collection = collectionQuery.data ?? null;
  const collectionMissing =
    collectionQuery.isError &&
    collectionQuery.error instanceof ApiError &&
    collectionQuery.error.status === 404;

  useEffect(() => {
    if (!editOpen || !profile) return;
    setFullName(profile.fullName ?? '');
    setPhone(profile.phone ?? '');
    setEmployer(profile.employerName ?? '');
    setSalaryNaira(profile.expectedSalaryKobo ? koboToNairaInput(profile.expectedSalaryKobo) : '');
    setPayday(profile.expectedPayday ? String(profile.expectedPayday) : '');
    setFormErrors({});
    setFormError(null);
  }, [editOpen, profile]);

  const profileMutation = useMutation({
    mutationFn: async () => {
      const errors: Record<string, string> = {};
      if (!fullName.trim()) errors.fullName = 'Enter your full name.';
      if (phone.trim() && !/^\+?[0-9]{7,15}$/.test(phone.trim())) {
        errors.phone = 'Use 7–15 digits, with an optional +.';
      }
      let salaryKobo: string | null = null;
      if (salaryNaira.trim()) {
        const parsed = parseNairaToKobo(salaryNaira);
        if (parsed === null || BigInt(parsed) <= 0n) {
          errors.salary = 'Enter a valid monthly salary greater than zero.';
        } else {
          salaryKobo = parsed;
        }
      }
      let paydayNumber: number | null = null;
      if (payday) {
        const parsed = Number.parseInt(payday, 10);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 28) {
          errors.payday = 'Choose a day from 1 to 28.';
        } else {
          paydayNumber = parsed;
        }
      }
      setFormErrors(errors);
      if (Object.keys(errors).length > 0) throw new Error('Fix the highlighted fields.');
      return api.updateProfile({
        fullName: fullName.trim(),
        phone: phone.trim() || null,
        employerName: employer.trim() || null,
        expectedSalaryKobo: salaryKobo,
        expectedPayday: paydayNumber,
      });
    },
    onSuccess: () => {
      setEditOpen(false);
      toast({ title: 'Profile updated', variant: 'success' });
      for (const key of ['profile', 'checklist', 'dashboard', 'schedule']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
    onError: (error) => setFormError(errorText(error)),
  });

  const provisionMutation = useMutation({
    mutationFn: () => api.provisionCollection({ idType, idNumber: idNumber.trim() }),
    onSuccess: (account) => {
      setProvisionOpen(false);
      setIdNumber('');
      toast({
        title: 'Collection account ready',
        description: `${account.bankName} account reserved for you.`,
        variant: 'success',
      });
      for (const key of ['collection', 'checklist', 'dashboard', 'profile']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
    onError: (error) => {
      toast({ title: 'Could not create collection account', description: errorText(error), variant: 'error' });
    },
  });

  async function copyAccountNumber(accountNumber: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(accountNumber);
      toast({ title: 'Account number copied', description: 'Paste it wherever you need it.', variant: 'success' });
    } catch {
      toast({
        title: 'Copy failed',
        description: 'Your browser blocked clipboard access. Select the number and copy it.',
        variant: 'error',
      });
    }
  }

  if (!isSignedIn) return null;
  if (profileQuery.isLoading || kycQuery.isLoading) {
    return (
      <div>
        <PageHeader title="Profile" crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Profile' }]} />
        <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
          <Card className="space-y-4 p-5">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </Card>
          <Card className="space-y-4 p-5">
            <Skeleton className="h-6 w-32" />
            <Skeleton className="h-24 w-full" />
          </Card>
        </div>
      </div>
    );
  }
  if (profileQuery.isError || !profile) {
    return (
      <div>
        <PageHeader title="Profile" crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Profile' }]} />
        <ErrorState
          title="Could not load your profile"
          error={profileQuery.error ?? new Error('Profile unavailable')}
          onRetry={() => void profileQuery.refetch()}
        />
      </div>
    );
  }

  const kycStatus = kyc?.status ?? 'NOT_STARTED';
  const verified = kycStatus === 'VERIFIED';

  return (
    <div>
      <PageHeader
        title="Profile"
        crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Profile' }]}
        description="Your personal details, identity verification and dedicated collection account."
        action={
          <Button variant="outline" onClick={() => setEditOpen(true)}>
            <Pencil aria-hidden="true" className="h-4 w-4" /> Edit details
          </Button>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr]">
        <section aria-labelledby="personal-heading" className="space-y-5">
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div>
                <h2 id="personal-heading" className="text-sm font-semibold text-slate-900">
                  Personal information
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Onboarding progress: {percentFromBps(profile.progress.percentBps)} (
                  {profile.progress.completed} of {profile.progress.total} steps)
                </p>
              </div>
              <Badge tone={profile.onboardingStep === 'COMPLETE' ? 'success' : 'warning'}>
                {profile.onboardingStep === 'COMPLETE'
                  ? 'Setup complete'
                  : profile.onboardingStep === 'FINANCIAL_SETUP'
                    ? 'Stage 2 of 2'
                    : 'Stage 1 of 2'}
              </Badge>
            </div>
            <dl className="divide-y divide-slate-100">
              <InfoRow icon={UserRound} label="Full name">
                {profile.fullName || 'Not set'}
              </InfoRow>
              <InfoRow icon={Mail} label="Email">
                {profile.email}
              </InfoRow>
              <InfoRow icon={Phone} label="Phone">
                {profile.phone || 'Not set'}
              </InfoRow>
              <InfoRow icon={Briefcase} label="Employer">
                {profile.employerName || 'Not set'}
              </InfoRow>
              <InfoRow icon={Banknote} label="Expected salary">
                {profile.expectedSalaryKobo ? formatKobo(profile.expectedSalaryKobo) : 'Not set'}
              </InfoRow>
              <InfoRow icon={CreditCard} label="Expected payday">
                {profile.expectedPayday ? `Day ${String(profile.expectedPayday)} of each month` : 'Not set'}
              </InfoRow>
              <InfoRow icon={MapPin} label="Verification location">
                {[profile.verificationLocation, profile.verificationCountry].filter(Boolean).join(', ') || 'Not set'}
              </InfoRow>
            </dl>
          </Card>

          <section aria-labelledby="kyc-heading">
            <Card className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 id="kyc-heading" className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <BadgeCheck aria-hidden="true" className="h-4 w-4 text-[#1C77BE]" />
                    Identity verification (KYC)
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Only a verified identity can send money to recipients. The server enforces this.
                  </p>
                </div>
                <Badge tone={statusTone(kycStatus)}>{titleCase(kycStatus)}</Badge>
              </div>
              <KycSummaryBlock kyc={kyc} />
              <div className="mt-4 flex flex-wrap gap-2">
                <Link
                  href="/onboarding/kyc"
                  className="inline-flex h-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2"
                >
                  {verified ? 'View verification' : kycStatus === 'FAILED' ? 'Try verification again' : 'Verify identity'}
                </Link>
              </div>
            </Card>
          </section>
        </section>

        <section aria-labelledby="account-heading" className="space-y-5">
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div>
                <h2 id="account-heading" className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Landmark aria-hidden="true" className="h-4 w-4 text-[#1C77BE]" />
                  Collection account
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  The dedicated account your salary is paid into.
                </p>
              </div>
              {collection ? (
                <Badge tone={statusTone(collection.status)}>{statusLabel(collection.status)}</Badge>
              ) : null}
            </div>

            {collectionQuery.isLoading ? (
              <div className="space-y-3 p-5">
                <Skeleton className="h-8 w-48" />
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : collection ? (
              <div className="p-5">
                <div className="rounded-xl border border-slate-100 bg-gradient-to-br from-[#F5FAFF] to-white p-4">
                  <p className="text-[11px] font-medium text-slate-600">Account number</p>
                  <div className="mt-1 flex items-center justify-between gap-3">
                    <p className="font-mono text-2xl font-semibold tracking-wide text-slate-900">
                      {maskNumber(collection.accountNumber)}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label="Copy collection account number"
                      onClick={() => void copyAccountNumber(collection.accountNumber)}
                    >
                      <Copy aria-hidden="true" className="h-3.5 w-3.5" /> Copy
                    </Button>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-600">
                    The number is partly hidden. Copy puts the full number on your clipboard.
                  </p>
                </div>
                <dl className="mt-4 grid gap-3 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-slate-600">Account name</dt>
                    <dd className="mt-0.5 font-medium text-slate-900">{collection.accountName}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-600">Bank</dt>
                    <dd className="mt-0.5 font-medium text-slate-900">{collection.bankName}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-600">Balance</dt>
                    <dd className="mt-0.5 font-medium text-slate-900">{formatKobo(collection.balanceKobo)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-600">Provisioned</dt>
                    <dd className="mt-0.5 font-medium text-slate-900">
                      {collection.provisionedAt ? formatDate(collection.provisionedAt) : 'Not recorded'}
                    </dd>
                  </div>
                </dl>
                {collection.status === 'PENDING' ? (
                  <p role="status" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                    Your account is still being provisioned with our payment partner. Refresh in a
                    moment.
                  </p>
                ) : null}
                {collection.status === 'FAILED' ? (
                  <div role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                    <p className="font-semibold">Provisioning failed.</p>
                    <p className="mt-0.5">Try creating the account again, or contact support.</p>
                    {verified ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="mt-2"
                        onClick={() => {
                          setIdError('');
                          setProvisionOpen(true);
                        }}
                      >
                        Try again
                      </Button>
                    ) : null}
                  </div>
                ) : null}
                {collection.status === 'DEALLOCATED' ? (
                  <p role="status" className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                    This account was deallocated and can no longer receive salary credits. Create a
                    new one to continue.
                  </p>
                ) : null}
              </div>
            ) : collectionMissing || collectionQuery.isError ? (
              <div className="p-5">
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-4 text-center">
                  <span className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-white text-slate-600 shadow-sm">
                    <Landmark aria-hidden="true" className="h-5 w-5" />
                  </span>
                  <p className="mt-2.5 text-sm font-semibold text-slate-800">No collection account yet</p>
                  <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-slate-600">
                    {verified
                      ? 'Your identity is verified. Create your dedicated account now; it is usually created automatically after verification.'
                      : 'Verify your identity first. Your dedicated account is created right after.'}
                  </p>
                  {verified ? (
                    <Button
                      className="mt-4"
                      onClick={() => {
                        setIdError('');
                        setProvisionOpen(true);
                      }}
                    >
                      Create collection account
                    </Button>
                  ) : (
                    <Link
                      href="/onboarding/kyc"
                      className="mt-4 inline-flex h-10 items-center justify-center rounded-lg bg-[#1C77BE] px-4 text-sm font-medium text-white transition hover:bg-[#165F9C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2"
                    >
                      Verify identity first
                    </Link>
                  )}
                </div>
              </div>
            ) : (
              <LoadingState label="Loading collection account…" />
            )}
          </Card>

          {!verified ? (
            <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900">
              <ShieldAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <p className="leading-relaxed">
                Unverified accounts cannot send money to recipients. You can still save rules,
                create wallets and preview splits.
              </p>
            </div>
          ) : null}
        </section>
      </div>

      <Modal
        open={editOpen}
        onClose={() => {
          if (!profileMutation.isPending) setEditOpen(false);
        }}
        title="Edit personal details"
        description="Changes apply to your profile and salary setup."
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" disabled={profileMutation.isPending} onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button loading={profileMutation.isPending} onClick={() => profileMutation.mutate()}>
              Save changes
            </Button>
          </div>
        }
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            profileMutation.mutate();
          }}
        >
          <Field label="Full name" htmlFor="profile-full-name" error={formErrors.fullName}>
            <Input
              id="profile-full-name"
              value={fullName}
              autoComplete="name"
              onChange={(event) => setFullName(event.target.value)}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Phone (optional)" htmlFor="profile-phone" error={formErrors.phone}>
              <Input
                id="profile-phone"
                value={phone}
                inputMode="tel"
                autoComplete="tel"
                placeholder="+2348012345678"
                onChange={(event) => setPhone(event.target.value)}
              />
            </Field>
            <Field label="Employer (optional)" htmlFor="profile-employer">
              <Input
                id="profile-employer"
                value={employer}
                autoComplete="organization"
                onChange={(event) => setEmployer(event.target.value)}
              />
            </Field>
            <Field label="Expected monthly salary (₦)" htmlFor="profile-salary" error={formErrors.salary}>
              <Input
                id="profile-salary"
                value={salaryNaira}
                inputMode="decimal"
                placeholder="e.g. 600000"
                onChange={(event) => setSalaryNaira(event.target.value)}
              />
            </Field>
            <Field label="Payday" htmlFor="profile-payday" error={formErrors.payday}>
              <Select id="profile-payday" value={payday} onChange={(event) => setPayday(event.target.value)}>
                <option value="">Not set</option>
                {Array.from({ length: 28 }, (_, index) => index + 1).map((day) => (
                  <option key={day} value={String(day)}>
                    Day {day} of each month
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {formError ? (
            <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
              {formError}
            </p>
          ) : null}
          <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
        </form>
      </Modal>

      <Modal
        open={provisionOpen}
        onClose={() => {
          if (!provisionMutation.isPending) setProvisionOpen(false);
        }}
        title="Create collection account"
        description="We use this once with HePaid to reserve your dedicated virtual account. The ID number is not stored."
        size="sm"
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" disabled={provisionMutation.isPending} onClick={() => setProvisionOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={provisionMutation.isPending}
              onClick={() => {
                if (!/^\d{11}$/.test(idNumber.trim())) {
                  setIdError('Enter the 11-digit ID number.');
                  return;
                }
                provisionMutation.mutate();
              }}
            >
              <Check aria-hidden="true" className="h-4 w-4" /> Create account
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
                  aria-pressed={idType === option}
                  onClick={() => setIdType(option)}
                  className={`rounded-lg border px-3 py-2.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 ${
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
          <Field label="11-digit ID number" error={idError} htmlFor="profile-id">
            <Input
              id="profile-id"
              value={idNumber}
              inputMode="numeric"
              autoComplete="off"
              placeholder="Enter 11 digits"
              onChange={(event) => {
                setIdNumber(event.target.value.replace(/\D/g, '').slice(0, 11));
                setIdError('');
              }}
            />
          </Field>
          <p className="rounded-lg bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600">
            The collection account is held with PaySplit&apos;s payment partner. In test mode, do
            not send real salary to it.
          </p>
        </div>
      </Modal>
    </div>
  );
}

function KycSummaryBlock({ kyc }: { kyc: KycSummary | undefined }) {
  if (!kyc) return null;
  if (kyc.status === 'NOT_STARTED') {
    return (
      <p className="mt-3 rounded-lg border border-slate-100 bg-slate-50/70 p-3 text-xs leading-relaxed text-slate-600">
        No verification submitted yet. You need a BVN or NIN and a selfie to start.
      </p>
    );
  }
  return (
    <dl className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
      {kyc.idType && kyc.idLast4 ? (
        <div>
          <dt className="text-slate-600">ID document</dt>
          <dd className="mt-0.5 font-medium text-slate-900">
            {kyc.idType} ending {kyc.idLast4}
          </dd>
        </div>
      ) : null}
      {kyc.submittedAt ? (
        <div>
          <dt className="text-slate-600">Submitted</dt>
          <dd className="mt-0.5 font-medium text-slate-900">{formatDateTime(kyc.submittedAt)}</dd>
        </div>
      ) : null}
      {kyc.decidedAt ? (
        <div>
          <dt className="text-slate-600">Decided</dt>
          <dd className="mt-0.5 font-medium text-slate-900">{formatDateTime(kyc.decidedAt)}</dd>
        </div>
      ) : null}
      {kyc.status === 'FAILED' && kyc.failureReason ? (
        <div className="sm:col-span-2">
          <dt className="text-slate-600">Reason</dt>
          <dd className="mt-0.5 font-medium text-rose-700">{titleCase(kyc.failureReason)}</dd>
        </div>
      ) : null}
    </dl>
  );
}
