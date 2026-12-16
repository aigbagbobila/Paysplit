'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ApiError,
  type DestinationType,
  type Preview,
  type RuleDraft,
  type RuleKind,
  type SplitRule,
} from '@paysplit/api-client';
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  Info,
  Play,
  Plus,
  Save,
  ShieldAlert,
  Split,
  Trash2,
} from 'lucide-react';
import { useApi, useAuthState } from '@/components/providers';
import { useToast } from '@/components/toast';
import { PageHeader } from '@/components/page-header';
import { SimulateSalaryButton } from '@/components/simulate-salary-button';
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
  Toggle,
} from '@/components/ui';
import {
  bpsFromPercentInput,
  formatDate,
  formatKobo,
  koboToNairaInput,
  parseNairaToKobo,
  percentFromBps,
  percentInputFromBps,
  statusLabel,
} from '@/lib/format';

const MIN_FIXED_KOBO = 100n;
const MAX_PERCENT_BPS = 10_000;
const MAX_RULES = 20;

interface RuleForm {
  key: string;
  name: string;
  kind: RuleKind;
  /** Naira text for FIXED rules. */
  amount: string;
  /** Percent text for PERCENT rules (up to 2 decimals). */
  percent: string;
  /** `${DestinationType}:${id}` or empty. */
  destinationKey: string;
  enabled: boolean;
}

interface RuleErrors {
  name?: string;
  amount?: string;
  percent?: string;
  destination?: string;
}

function makeKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `rule-${String(Date.now())}-${Math.random().toString(36).slice(2)}`;
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `web-${crypto.randomUUID()}`;
  }
  return `web-${String(Date.now())}-${Math.random().toString(36).slice(2)}`;
}

function destinationKey(type: DestinationType, id: string): string {
  return `${type}:${id}`;
}

function parseDestinationKey(key: string): { type: DestinationType; id: string } | null {
  const separator = key.indexOf(':');
  if (separator <= 0) return null;
  const type = key.slice(0, separator);
  const id = key.slice(separator + 1);
  if (!id) return null;
  if (type !== 'SAVINGS' && type !== 'BENEFICIARY') return null;
  return { type, id };
}

function fromServer(rules: SplitRule[]): RuleForm[] {
  return rules.map((rule) => ({
    key: rule.id,
    name: rule.name,
    kind: rule.kind,
    amount:
      rule.kind === 'FIXED' && rule.fixedAmountKobo !== null
        ? koboToNairaInput(rule.fixedAmountKobo)
        : '',
    percent:
      rule.kind === 'PERCENT' && rule.percentBps !== null
        ? percentInputFromBps(rule.percentBps)
        : '',
    destinationKey:
      rule.destinationType === 'SAVINGS' && rule.savingsWallet
        ? destinationKey('SAVINGS', rule.savingsWallet.id)
        : rule.destinationType === 'BENEFICIARY' && rule.beneficiary
          ? destinationKey('BENEFICIARY', rule.beneficiary.id)
          : '',
    enabled: rule.enabled,
  }));
}

function emptyRule(): RuleForm {
  return {
    key: makeKey(),
    name: '',
    kind: 'PERCENT',
    amount: '',
    percent: '',
    destinationKey: '',
    enabled: true,
  };
}

function validateRule(rule: RuleForm): RuleErrors {
  const errors: RuleErrors = {};
  const name = rule.name.trim();
  if (!name) errors.name = 'Give this rule a name.';
  else if (name.length > 60) errors.name = 'Keep the name under 60 characters.';

  if (!parseDestinationKey(rule.destinationKey)) {
    errors.destination = 'Choose a wallet or recipient.';
  }

  if (rule.kind === 'FIXED') {
    if (!rule.amount.trim()) {
      errors.amount = 'Enter an amount in Naira.';
    } else {
      const kobo = parseNairaToKobo(rule.amount);
      if (kobo === null) {
        errors.amount = 'Enter a Naira amount with at most 2 decimals.';
      } else if (BigInt(kobo) < MIN_FIXED_KOBO) {
        errors.amount = 'The smallest fixed amount is ₦1.';
      }
    }
  } else if (!rule.percent.trim()) {
    errors.percent = 'Enter a percentage.';
  } else {
    const bps = bpsFromPercentInput(rule.percent);
    if (bps === null || bps < 1) {
      errors.percent = 'Enter a percentage between 0.01 and 100.';
    } else if (bps > MAX_PERCENT_BPS) {
      errors.percent = 'A percentage cannot be more than 100%.';
    }
  }

  return errors;
}

function toDraft(rule: RuleForm): RuleDraft | null {
  const destination = parseDestinationKey(rule.destinationKey);
  if (!destination) return null;
  const base = {
    name: rule.name.trim(),
    kind: rule.kind,
    destinationType: destination.type,
    enabled: rule.enabled,
    ...(destination.type === 'SAVINGS'
      ? { savingsWalletId: destination.id }
      : { beneficiaryId: destination.id }),
  };
  if (rule.kind === 'FIXED') {
    const kobo = parseNairaToKobo(rule.amount);
    if (kobo === null) return null;
    return { ...base, fixedAmountKobo: kobo };
  }
  const bps = bpsFromPercentInput(rule.percent);
  if (bps === null) return null;
  return { ...base, percentBps: bps };
}

function ordinal(day: number): string {
  if (day === 1 || day === 21) return 'st';
  if (day === 2 || day === 22) return 'nd';
  if (day === 3 || day === 23) return 'rd';
  return 'th';
}

function describeRule(rule: SplitRule): string {
  const share =
    rule.kind === 'FIXED'
      ? formatKobo(rule.fixedAmountKobo ?? '0')
      : percentFromBps(rule.percentBps);
  const target =
    rule.destinationType === 'SAVINGS'
      ? (rule.savingsWallet?.name ?? 'Wallet')
      : rule.beneficiary
        ? `${rule.beneficiary.label} (${rule.beneficiary.maskedAccountNumber})`
        : 'Recipient';
  return `${share} → ${target}`;
}

function apiErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Please try again.';
}

export default function SplitRulesPage() {
  const api = useApi();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { isSignedIn } = useAuthState();

  const [rules, setRules] = useState<RuleForm[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [salaryInput, setSalaryInput] = useState('');
  const [salaryTouched, setSalaryTouched] = useState(false);

  const [dayInput, setDayInput] = useState('25');
  const [scheduleEnabled, setScheduleEnabled] = useState(true);
  const [scheduleHydrated, setScheduleHydrated] = useState(false);

  const [runOpen, setRunOpen] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [runError, setRunError] = useState<string | null>(null);
  const [runErrorCode, setRunErrorCode] = useState<string | null>(null);

  const rulesQuery = useQuery({
    queryKey: ['rules'],
    queryFn: () => api.listRules(),
    enabled: isSignedIn,
  });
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
  const scheduleQuery = useQuery({
    queryKey: ['schedule'],
    queryFn: () => api.getSchedule(),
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
  const dashboardQuery = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.getDashboard(),
    enabled: isSignedIn,
  });

  const wallets = useMemo(() => walletsQuery.data ?? [], [walletsQuery.data]);
  const beneficiaries = useMemo(
    () => (beneficiariesQuery.data ?? []).filter((item) => item.status === 'ACTIVE'),
    [beneficiariesQuery.data],
  );
  const hasDestinations = wallets.length > 0 || beneficiaries.length > 0;
  const destinationsLoaded = walletsQuery.isSuccess && beneficiariesQuery.isSuccess;

  // Load the saved rules once; later saves replace the local state directly.
  useEffect(() => {
    if (!hydrated && rulesQuery.isSuccess) {
      setRules(fromServer(rulesQuery.data));
      setHydrated(true);
    }
  }, [hydrated, rulesQuery.isSuccess, rulesQuery.data]);

  useEffect(() => {
    if (!scheduleHydrated && scheduleQuery.isSuccess) {
      const schedule = scheduleQuery.data;
      if (schedule) {
        setDayInput(String(schedule.dayOfMonth));
        setScheduleEnabled(schedule.enabled);
      }
      setScheduleHydrated(true);
    }
  }, [scheduleHydrated, scheduleQuery.isSuccess, scheduleQuery.data]);

  useEffect(() => {
    if (salaryTouched || !profileQuery.isSuccess) return;
    const kobo =
      profileQuery.data.expectedSalaryKobo ??
      dashboardQuery.data?.salary?.lastSalaryKobo ??
      null;
    if (kobo) setSalaryInput(koboToNairaInput(kobo));
  }, [
    salaryTouched,
    profileQuery.isSuccess,
    profileQuery.data,
    dashboardQuery.data,
  ]);

  function updateRule(key: string, patch: Partial<RuleForm>): void {
    setRules((current) =>
      current.map((rule) => (rule.key === key ? { ...rule, ...patch } : rule)),
    );
    setDirty(true);
    setFormError(null);
  }

  function moveRule(index: number, direction: -1 | 1): void {
    setRules((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      const [item] = next.splice(index, 1);
      if (!item) return current;
      next.splice(target, 0, item);
      return next;
    });
    setDirty(true);
    setFormError(null);
  }

  function addRule(): void {
    if (rules.length >= MAX_RULES) {
      setFormError(`You can have at most ${String(MAX_RULES)} rules.`);
      return;
    }
    setRules((current) => [...current, emptyRule()]);
    setDirty(true);
    setFormError(null);
  }

  function removeRule(key: string): void {
    setRules((current) => current.filter((rule) => rule.key !== key));
    setDirty(true);
    setFormError(null);
  }

  const errorsByKey = useMemo(() => {
    const map = new Map<string, RuleErrors>();
    for (const rule of rules) map.set(rule.key, validateRule(rule));
    return map;
  }, [rules]);

  const percentTotalBps = useMemo(
    () =>
      rules
        .filter((rule) => rule.kind === 'PERCENT' && rule.enabled)
        .reduce((total, rule) => total + (bpsFromPercentInput(rule.percent) ?? 0), 0),
    [rules],
  );

  const allRulesValid = useMemo(() => {
    if (rules.length === 0 || rules.length > MAX_RULES) return false;
    if (percentTotalBps > MAX_PERCENT_BPS) return false;
    return rules.every((rule) => Object.keys(errorsByKey.get(rule.key) ?? {}).length === 0);
  }, [rules, errorsByKey, percentTotalBps]);

  const drafts = useMemo<RuleDraft[] | null>(() => {
    if (!allRulesValid) return null;
    const converted: RuleDraft[] = [];
    for (const rule of rules) {
      const draft = toDraft(rule);
      if (!draft) return null;
      converted.push(draft);
    }
    return converted;
  }, [allRulesValid, rules]);

  const grossKobo = useMemo(() => {
    if (!salaryInput.trim()) return null;
    const parsed = parseNairaToKobo(salaryInput);
    if (parsed === null || BigInt(parsed) <= 0n) return null;
    return parsed;
  }, [salaryInput]);

  const previewQuery = useQuery({
    queryKey: ['split-rules', 'preview', grossKobo ?? '', JSON.stringify(drafts ?? [])],
    queryFn: () => api.previewRules(grossKobo as string, drafts as RuleDraft[]),
    enabled: isSignedIn && grossKobo !== null && drafts !== null,
    retry: false,
    staleTime: 0,
  });

  const validationMessages = useMemo(() => {
    const messages: string[] = [];
    if (rules.length === 0) messages.push('Add at least one rule to split your salary.');
    if (rules.length > MAX_RULES) {
      messages.push(`You can have at most ${String(MAX_RULES)} rules.`);
    }
    if (percentTotalBps > MAX_PERCENT_BPS) {
      messages.push(
        `Enabled percentage rules add up to ${percentFromBps(percentTotalBps)}. They cannot exceed 100%.`,
      );
    }
    return messages;
  }, [rules.length, percentTotalBps]);

  const saveMutation = useMutation({
    mutationFn: (input: RuleDraft[]) => api.replaceRules(input),
    onSuccess: (saved) => {
      setRules(fromServer(saved));
      setDirty(false);
      setFormError(null);
      toast({
        title: 'Split rules saved',
        description: `Your next salary will be split across ${String(saved.filter((rule) => rule.enabled).length)} active rule${saved.filter((rule) => rule.enabled).length === 1 ? '' : 's'}.`,
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['rules'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      void queryClient.invalidateQueries({ queryKey: ['checklist'] });
      void queryClient.invalidateQueries({ queryKey: ['profile'] });
    },
    onError: (error) => {
      const message = apiErrorMessage(error);
      setFormError(message);
      toast({ title: 'Could not save rules', description: message, variant: 'error' });
    },
  });

  function handleSave(): void {
    if (!drafts) {
      setFormError(
        validationMessages[0] ?? 'Fix the highlighted fields before saving your rules.',
      );
      return;
    }
    setFormError(null);
    saveMutation.mutate(drafts);
  }

  const scheduleMutation = useMutation({
    mutationFn: async () => {
      const dayOfMonth = Number.parseInt(dayInput, 10);
      if (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 28) {
        throw new Error('Choose a payday between the 1st and the 28th.');
      }
      const currentExpected = profileQuery.data?.expectedPayday ?? null;
      if (currentExpected !== dayOfMonth) {
        await api.updateProfile({ expectedPayday: dayOfMonth });
      }
      return api.putSchedule({ dayOfMonth, enabled: scheduleEnabled });
    },
    onSuccess: (schedule) => {
      void queryClient.invalidateQueries({ queryKey: ['schedule'] });
      void queryClient.invalidateQueries({ queryKey: ['profile'] });
      void queryClient.invalidateQueries({ queryKey: ['checklist'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      toast({
        title: 'Payday saved',
        description: `Next scheduled check: ${formatDate(schedule.nextRunAt, { day: 'numeric', month: 'long', year: 'numeric' })}.`,
        variant: 'success',
      });
    },
    onError: (error) => {
      toast({
        title: 'Could not save payday',
        description: apiErrorMessage(error),
        variant: 'error',
      });
    },
  });

  const runMutation = useMutation({
    mutationFn: (key: string) => api.runSplit(key),
    onSuccess: (run) => {
      toast({
        title: 'Split run created',
        description: `${formatKobo(run.allocatedKobo)} allocated, ${formatKobo(run.remainderKobo)} left in your collection account.`,
        variant: 'success',
      });
      setRunOpen(false);
      setRunError(null);
      setRunErrorCode(null);
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['transactions'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      void queryClient.invalidateQueries({ queryKey: ['rules'] });
      void queryClient.invalidateQueries({ queryKey: ['split-runs'] });
      void queryClient.invalidateQueries({ queryKey: ['collection'] });
    },
    onError: (error) => {
      setRunError(apiErrorMessage(error));
      setRunErrorCode(error instanceof ApiError ? error.code : null);
    },
  });

  function openRunDialog(): void {
    // The server enforces the KYC gate; a fresh key is prepared for this attempt.
    setIdempotencyKey(makeIdempotencyKey());
    setRunError(null);
    setRunErrorCode(null);
    setRunOpen(true);
  }

  if (!isSignedIn) return null;

  const loading =
    rulesQuery.isLoading || walletsQuery.isLoading || beneficiariesQuery.isLoading;
  const loadError = rulesQuery.error ?? walletsQuery.error ?? beneficiariesQuery.error;

  if (loading) {
    return (
      <div>
        <PageHeader
          title="Split Rules"
          crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Split Rules' }]}
        />
        <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
          <div className="space-y-4">
            <Card className="space-y-4 p-5">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
            </Card>
          </div>
          <div className="space-y-4">
            <Card className="space-y-3 p-5">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </Card>
            <Card className="space-y-3 p-5">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-16 w-full" />
            </Card>
          </div>
        </div>
      </div>
    );
  }

  if (loadError || !rulesQuery.isSuccess) {
    return (
      <div>
        <PageHeader
          title="Split Rules"
          crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Split Rules' }]}
        />
        <ErrorState
          title="Could not load split rules"
          error={loadError ?? new Error('Rules unavailable')}
          onRetry={() => {
            void rulesQuery.refetch();
            void walletsQuery.refetch();
            void beneficiariesQuery.refetch();
          }}
        />
      </div>
    );
  }

  const schedule = scheduleQuery.data ?? null;
  const nextRunAt = schedule?.enabled ? schedule.nextRunAt : null;
  const collectionBalanceKobo = dashboardQuery.data?.collection?.balanceKobo ?? null;
  const kycVerified = kycQuery.data?.status === 'VERIFIED';
  const enabledCount = rules.filter((rule) => rule.enabled).length;
  const saving = saveMutation.isPending;

  return (
    <div>
      <PageHeader
        title="Split Rules"
        crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Split Rules' }]}
        description="Name each share, choose where it goes, and set the order. Rules run in priority order after every salary credit."
        action={
          <>
            <Button variant="outline" onClick={handleSave} loading={saving} disabled={!dirty && !saveMutation.isError}>
              <Save aria-hidden="true" className="h-4 w-4" /> Save rules
            </Button>
            <Button onClick={openRunDialog}>
              <Play aria-hidden="true" className="h-4 w-4" /> Run split now
            </Button>
          </>
        }
      />

      {!kycVerified && kycQuery.isSuccess ? (
        <div
          role="status"
          className="mb-5 flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div>
              <p className="font-semibold">Identity verification is needed before a split can run.</p>
              <p className="mt-0.5 text-xs leading-relaxed text-amber-800">
                You can save rules and preview them now. Running a split pays recipients, so it
                stays blocked until your KYC is verified.
              </p>
            </div>
          </div>
          <Link
            href="/onboarding/kyc"
            className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg border border-amber-300 bg-white px-3 text-xs font-medium text-amber-900 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2"
          >
            Verify identity
          </Link>
        </div>
      ) : null}

      {formError ? (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          <CircleAlert aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
          <div>
            <p className="font-semibold">Your rules were not saved.</p>
            <p className="mt-0.5 text-xs leading-relaxed text-rose-700">{formError}</p>
          </div>
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <section aria-labelledby="rules-heading" className="space-y-5">
          <Card className="overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 id="rules-heading" className="text-sm font-semibold text-slate-900">
                  Your rules
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Priority 1 is paid first. Use the arrows to change the order.
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={addRule} disabled={rules.length >= MAX_RULES}>
                <Plus aria-hidden="true" className="h-3.5 w-3.5" /> Add rule
              </Button>
            </div>

            {!destinationsLoaded ? (
              <div className="p-5">
                <LoadingState label="Loading destinations…" />
              </div>
            ) : rules.length === 0 ? (
              <div className="p-5">
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-6 py-12 text-center">
                  <span className="grid h-11 w-11 place-items-center rounded-full bg-white text-slate-400 shadow-sm">
                    <Split aria-hidden="true" className="h-5 w-5" />
                  </span>
                  <p className="mt-3 text-sm font-semibold text-slate-800">No split rules yet</p>
                  <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-500">
                    Add your first rule to choose how each salary is shared between wallets and
                    recipients.
                  </p>
                  <Button className="mt-4" onClick={addRule} disabled={!hasDestinations}>
                    <Plus aria-hidden="true" className="h-4 w-4" /> Add your first rule
                  </Button>
                  {!hasDestinations ? (
                    <p className="mt-3 max-w-sm text-xs text-slate-500">
                      Add a wallet or recipient first in{' '}
                      <Link href="/destinations" className="font-medium text-[#2F9BEF] hover:underline">
                        Destinations
                      </Link>
                      .
                    </p>
                  ) : null}
                </div>
              </div>
            ) : (
              <ol className="divide-y divide-slate-100">
                {rules.map((rule, index) => {
                  const errors = errorsByKey.get(rule.key) ?? {};
                  const idPrefix = `rule-${rule.key}`;
                  const destinationOptions = [
                    ...(wallets.length > 0
                      ? [
                          {
                            label: 'Wallets',
                            options: wallets.map((wallet) => ({
                              value: destinationKey('SAVINGS', wallet.id),
                              label: `${wallet.name} (wallet)`,
                            })),
                          },
                        ]
                      : []),
                    ...(beneficiaries.length > 0
                      ? [
                          {
                            label: 'Recipients',
                            options: beneficiaries.map((beneficiary) => ({
                              value: destinationKey('BENEFICIARY', beneficiary.id),
                              label: `${beneficiary.label} — ${beneficiary.bankName} ${beneficiary.maskedAccountNumber}`,
                            })),
                          },
                        ]
                      : []),
                  ];
                  return (
                    <li key={rule.key} className="p-5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="grid h-6 w-6 place-items-center rounded-full bg-[#EAF5FF] text-[11px] font-semibold text-[#155A94]">
                            {index + 1}
                          </span>
                          <span className="text-xs font-medium text-slate-500">Priority {index + 1}</span>
                          {!rule.enabled ? <Badge tone="neutral">Paused</Badge> : null}
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            aria-label={`Move ${rule.name.trim() || `rule ${String(index + 1)}`} up`}
                            disabled={index === 0}
                            onClick={() => moveRule(index, -1)}
                          >
                            <ArrowUp aria-hidden="true" className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            aria-label={`Move ${rule.name.trim() || `rule ${String(index + 1)}`} down`}
                            disabled={index === rules.length - 1}
                            onClick={() => moveRule(index, 1)}
                          >
                            <ArrowDown aria-hidden="true" className="h-4 w-4" />
                          </Button>
                          <Toggle
                            checked={rule.enabled}
                            onChange={(next) => updateRule(rule.key, { enabled: next })}
                            label={`${rule.name.trim() || `Rule ${String(index + 1)}`} enabled`}
                          />
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-slate-400 hover:text-rose-600"
                            aria-label={`Remove ${rule.name.trim() || `rule ${String(index + 1)}`}`}
                            onClick={() => removeRule(rule.key)}
                          >
                            <Trash2 aria-hidden="true" className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>

                      <div className="mt-4 grid gap-3 sm:grid-cols-2">
                        <Field label="Rule name" htmlFor={`${idPrefix}-name`} error={errors.name}>
                          <Input
                            id={`${idPrefix}-name`}
                            value={rule.name}
                            placeholder="e.g. Rent, Mother, Emergency fund"
                            maxLength={60}
                            aria-invalid={Boolean(errors.name)}
                            onChange={(event) => updateRule(rule.key, { name: event.target.value })}
                          />
                        </Field>
                        <Field label="Destination" htmlFor={`${idPrefix}-destination`} error={errors.destination}>
                          <Select
                            id={`${idPrefix}-destination`}
                            value={rule.destinationKey}
                            aria-invalid={Boolean(errors.destination)}
                            onChange={(event) =>
                              updateRule(rule.key, { destinationKey: event.target.value })
                            }
                          >
                            <option value="">Select a wallet or recipient</option>
                            {destinationOptions.map((group) => (
                              <optgroup key={group.label} label={group.label}>
                                {group.options.map((option) => (
                                  <option key={option.value} value={option.value}>
                                    {option.label}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </Select>
                        </Field>
                        <Field label="Type" htmlFor={`${idPrefix}-kind`}>
                          <Select
                            id={`${idPrefix}-kind`}
                            value={rule.kind}
                            onChange={(event) =>
                              updateRule(rule.key, { kind: event.target.value as RuleKind })
                            }
                          >
                            <option value="PERCENT">Percent of salary</option>
                            <option value="FIXED">Fixed amount</option>
                          </Select>
                        </Field>
                        {rule.kind === 'FIXED' ? (
                          <Field
                            label="Amount (₦)"
                            htmlFor={`${idPrefix}-amount`}
                            error={errors.amount}
                            hint="Minimum ₦1."
                          >
                            <Input
                              id={`${idPrefix}-amount`}
                              inputMode="decimal"
                              value={rule.amount}
                              placeholder="e.g. 50000"
                              aria-invalid={Boolean(errors.amount)}
                              onChange={(event) =>
                                updateRule(rule.key, { amount: event.target.value })
                              }
                            />
                          </Field>
                        ) : (
                          <Field
                            label="Share (%)"
                            htmlFor={`${idPrefix}-percent`}
                            error={errors.percent}
                            hint="Up to 2 decimals. Enabled percent rules cannot exceed 100%."
                          >
                            <Input
                              id={`${idPrefix}-percent`}
                              inputMode="decimal"
                              value={rule.percent}
                              placeholder="e.g. 20"
                              aria-invalid={Boolean(errors.percent)}
                              onChange={(event) =>
                                updateRule(rule.key, { percent: event.target.value })
                              }
                            />
                          </Field>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}

            {rules.length > 0 ? (
              <div className="flex flex-col gap-3 border-t border-slate-100 bg-slate-50/50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  {validationMessages.length > 0 ? (
                    <ul className="space-y-1 text-xs text-rose-600" role="alert">
                      {validationMessages.map((message) => (
                        <li key={message}>{message}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-slate-500">
                      {enabledCount} active rule{enabledCount === 1 ? '' : 's'} · percent total{' '}
                      {percentFromBps(percentTotalBps)}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {dirty ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={saving}
                      onClick={() => {
                        setRules(fromServer(rulesQuery.data));
                        setDirty(false);
                        setFormError(null);
                      }}
                    >
                      Discard changes
                    </Button>
                  ) : null}
                  <Button size="sm" onClick={handleSave} loading={saving}>
                    <Save aria-hidden="true" className="h-3.5 w-3.5" /> Save rules
                  </Button>
                </div>
              </div>
            ) : null}
          </Card>

          <section aria-labelledby="preview-heading">
            <Card className="overflow-hidden">
              <div className="border-b border-slate-100 px-5 py-4">
                <h2 id="preview-heading" className="text-sm font-semibold text-slate-900">
                  Live preview
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  See how a salary is shared before you save. Nothing moves here.
                </p>
              </div>
              <div className="grid gap-3 border-b border-slate-100 px-5 py-4 sm:grid-cols-[220px_1fr] sm:items-end">
                <Field
                  label="Salary to preview (₦)"
                  htmlFor="preview-salary"
                  hint={
                    salaryInput.trim() && grossKobo === null
                      ? 'Enter a valid Naira amount greater than zero.'
                      : 'Defaults to your expected salary.'
                  }
                >
                  <Input
                    id="preview-salary"
                    inputMode="decimal"
                    value={salaryInput}
                    placeholder="e.g. 600000"
                    aria-invalid={Boolean(salaryInput.trim()) && grossKobo === null}
                    onChange={(event) => {
                      setSalaryTouched(true);
                      setSalaryInput(event.target.value);
                    }}
                  />
                </Field>
                <p className="text-xs leading-relaxed text-slate-500">
                  Preview uses your current rules in the form. Save to apply them to the next
                  salary credit.
                </p>
              </div>

              <div aria-live="polite" className="px-5 py-5">
                {!drafts ? (
                  <p className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                    <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    Fix the highlighted fields to see a live preview.
                  </p>
                ) : grossKobo === null ? (
                  <p className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                    <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    Enter a salary amount above to preview this rule set.
                  </p>
                ) : previewQuery.isLoading ? (
                  <div className="space-y-3">
                    <Skeleton className="h-5 w-48" />
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                  </div>
                ) : previewQuery.isError ? (
                  <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                    Could not preview these rules: {apiErrorMessage(previewQuery.error)}
                  </p>
                ) : previewQuery.data ? (
                  <PreviewPanel preview={previewQuery.data} />
                ) : null}
              </div>
            </Card>
          </section>
        </section>

        <aside className="space-y-5">
          <section id="schedule" aria-labelledby="schedule-heading">
            <Card className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 id="schedule-heading" className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <CalendarDays aria-hidden="true" className="h-4 w-4 text-[#2F9BEF]" />
                    Payday schedule
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    The scheduler checks for unsplit salary credits on this day each month
                    (Africa/Lagos).
                  </p>
                </div>
              </div>

              {scheduleQuery.isLoading ? (
                <div className="mt-4 space-y-3">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : scheduleQuery.isError ? (
                <div className="mt-4">
                  <ErrorState
                    title="Could not load payday"
                    error={scheduleQuery.error}
                    onRetry={() => void scheduleQuery.refetch()}
                  />
                </div>
              ) : (
                <div className="mt-4 space-y-4">
                  <Field label="Payday (day of month)" htmlFor="schedule-day">
                    <Select
                      id="schedule-day"
                      value={dayInput}
                      onChange={(event) => setDayInput(event.target.value)}
                    >
                      {Array.from({ length: 28 }, (_, index) => index + 1).map((day) => (
                        <option key={day} value={String(day)}>
                          {day}{ordinal(day)} of each month
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2.5">
                    <div>
                      <p className="text-xs font-medium text-slate-700">Catch up automatically</p>
                      <p className="text-[11px] text-slate-500">
                        Toggle off to stop scheduled checks.
                      </p>
                    </div>
                    <Toggle
                      checked={scheduleEnabled}
                      onChange={setScheduleEnabled}
                      label="Enable scheduled catch-up"
                    />
                  </div>
                  <div className="rounded-lg border border-sky-100 bg-sky-50/60 p-3 text-xs text-sky-900">
                    {nextRunAt ? (
                      <>
                        <span className="font-semibold">Next run:</span>{' '}
                        {formatDate(nextRunAt, {
                          weekday: 'short',
                          day: 'numeric',
                          month: 'long',
                          year: 'numeric',
                        })}
                        <span className="mt-0.5 block text-[11px] text-sky-800">
                          Scheduled catch-up only processes salary credits already received. It
                          never starts a split without a pay-in.
                        </span>
                      </>
                    ) : (
                      'Scheduled checks are off. You can still run a split manually after a salary credit.'
                    )}
                  </div>
                  <Button
                    className="w-full"
                    variant="outline"
                    loading={scheduleMutation.isPending}
                    onClick={() => scheduleMutation.mutate()}
                  >
                    <Save aria-hidden="true" className="h-4 w-4" /> Save payday
                  </Button>
                </div>
              )}
            </Card>
          </section>

          <section aria-labelledby="saved-heading">
            <Card className="p-5">
              <h2 id="saved-heading" className="text-sm font-semibold text-slate-900">
                Saved rules
              </h2>
              {rulesQuery.data && rulesQuery.data.length > 0 ? (
                <ul className="mt-3 space-y-2.5">
                  {rulesQuery.data.map((rule) => (
                    <li key={rule.id} className="flex items-start justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-slate-800">
                          {rule.priority}. {rule.name}
                        </p>
                        <p className="mt-0.5 truncate text-slate-500">{describeRule(rule)}</p>
                      </div>
                      <Badge tone={rule.enabled ? 'success' : 'neutral'}>
                        {rule.enabled ? 'Active' : 'Paused'}
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-xs leading-relaxed text-slate-500">
                  Nothing saved yet. Save a rule set to see it here.
                </p>
              )}
              {dirty ? (
                <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-800">
                  You have unsaved changes. “Run split now” uses the saved rules above.
                </p>
              ) : null}
            </Card>
          </section>

          <section aria-labelledby="run-heading">
            <Card className="border-[#CDE7FB] bg-gradient-to-br from-[#F5FAFF] to-white p-5">
              <h2 id="run-heading" className="text-sm font-semibold text-slate-900">
                Split now
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Moves the collection balance with your saved rules. Wallet shares move inside
                PaySplit. Recipient shares are paid through HePaid (test mode).
              </p>
              <div className="mt-3 flex items-center justify-between rounded-lg border border-white bg-white/80 px-3 py-2 text-xs">
                <span className="text-slate-500">Collection balance</span>
                <span className="font-semibold text-slate-900">
                  {collectionBalanceKobo !== null ? formatKobo(collectionBalanceKobo) : '—'}
                </span>
              </div>
              <Button className="mt-4 w-full" onClick={openRunDialog}>
                <Play aria-hidden="true" className="h-4 w-4" /> Run split now
              </Button>
              <div className="mt-2 flex justify-center">
                <SimulateSalaryButton defaultAmountKobo={profileQuery.data?.expectedSalaryKobo ?? null} />
              </div>
            </Card>
          </section>
        </aside>
      </div>

      <Modal
        open={runOpen}
        onClose={() => {
          if (!runMutation.isPending) setRunOpen(false);
        }}
        title="Run a split now?"
        description="This uses your saved rules and the current collection balance."
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              variant="outline"
              disabled={runMutation.isPending}
              onClick={() => setRunOpen(false)}
            >
              Cancel
            </Button>
            <Button
              loading={runMutation.isPending}
              disabled={
                runMutation.isPending ||
                dirty ||
                enabledCount === 0 ||
                saveMutation.isPending ||
                !rulesQuery.isSuccess ||
                rulesQuery.data.length === 0
              }
              onClick={() => runMutation.mutate(idempotencyKey)}
            >
              <Play aria-hidden="true" className="h-4 w-4" /> Confirm and run
            </Button>
          </div>
        }
      >
        <div className="space-y-3 text-sm">
          <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
            <span className="text-slate-500">Amount in collection account</span>
            <span className="font-semibold text-slate-900">
              {collectionBalanceKobo !== null ? formatKobo(collectionBalanceKobo) : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
            <span className="text-slate-500">Saved active rules</span>
            <span className="font-semibold text-slate-900">
              {rulesQuery.data?.filter((rule) => rule.enabled).length ?? 0}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-slate-600">
            Rules run in priority order. If the balance does not cover every share, lower
            priority rules are skipped or partly paid. The remainder stays in your collection
            account. Test mode only: no real money leaves PaySplit.
          </p>
          {dirty ? (
            <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              Save or discard your unsaved rule changes before running a split.
            </p>
          ) : null}
          {enabledCount === 0 || (rulesQuery.data?.length ?? 0) === 0 ? (
            <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              Save at least one active rule before running a split.
            </p>
          ) : null}
          {runError ? (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              <p className="font-semibold">
                {runErrorCode === 'KYC_REQUIRED' ? 'Identity verification required' : 'Split could not run'}
              </p>
              <p className="mt-0.5 leading-relaxed">{runError}</p>
              {runErrorCode === 'KYC_REQUIRED' ? (
                <Link
                  href="/onboarding/kyc"
                  className="mt-2 inline-flex font-medium text-[#1C77BE] underline"
                >
                  Complete identity verification
                </Link>
              ) : null}
            </div>
          ) : null}
          <p className="text-[11px] leading-relaxed text-slate-500">
            A fresh idempotency key is created for this attempt, so a retry cannot run the same
            split twice.
          </p>
        </div>
      </Modal>
    </div>
  );
}

function PreviewPanel({ preview }: { preview: Preview }) {
  const statusToneMap: Record<string, 'success' | 'warning' | 'neutral'> = {
    FUNDED: 'success',
    PARTIAL: 'warning',
    SKIPPED: 'neutral',
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3">
          <p className="text-[11px] font-medium text-slate-500">Salary</p>
          <p className="mt-1 text-base font-semibold tracking-tight text-slate-900">
            {formatKobo(preview.grossKobo)}
          </p>
        </div>
        <div className="rounded-xl border border-emerald-100 bg-emerald-50/50 p-3">
          <p className="text-[11px] font-medium text-emerald-700">Allocated</p>
          <p className="mt-1 text-base font-semibold tracking-tight text-emerald-900">
            {formatKobo(preview.allocatedKobo)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3">
          <p className="text-[11px] font-medium text-slate-500">Left in collection</p>
          <p className="mt-1 text-base font-semibold tracking-tight text-slate-900">
            {formatKobo(preview.remainderKobo)}
          </p>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <caption className="sr-only">Preview of each rule share for this salary</caption>
          <thead>
            <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wide text-slate-500">
              <th scope="col" className="py-2 pr-3 font-medium">Rule</th>
              <th scope="col" className="py-2 pr-3 font-medium">Destination</th>
              <th scope="col" className="py-2 pr-3 font-medium">Amount</th>
              <th scope="col" className="py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {preview.lines.map((line, index) => (
              <tr key={`${line.ruleId}-${String(index)}`}>
                <td className="py-2.5 pr-3">
                  <span className="font-medium text-slate-800">{line.ruleName}</span>
                  <span className="mt-0.5 block text-[11px] text-slate-400">
                    Priority {line.priority} · {line.kind === 'FIXED' ? 'Fixed' : 'Percent'}
                  </span>
                </td>
                <td className="py-2.5 pr-3 text-slate-600">
                  {line.destination.type === 'SAVINGS'
                    ? line.destination.name
                    : `${line.destination.label} — ${line.destination.bankName} ${line.destination.maskedAccountNumber}`}
                </td>
                <td className="py-2.5 pr-3 font-medium text-slate-900">
                  {formatKobo(line.amountKobo)}
                </td>
                <td className="py-2.5">
                  <Badge tone={statusToneMap[line.status] ?? 'neutral'}>
                    {line.status === 'FUNDED' ? (
                      <CheckCircle2 aria-hidden="true" className="h-3 w-3" />
                    ) : null}
                    {statusLabel(line.status)}
                  </Badge>
                  {line.skipReason ? (
                    <span className="mt-0.5 block text-[11px] text-slate-500">{line.skipReason}</span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {preview.warnings.length > 0 ? (
        <ul className="space-y-1.5">
          {preview.warnings.map((warning) => (
            <li
              key={warning.code}
              className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-800"
            >
              <Info aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {warning.message}
            </li>
          ))}
        </ul>
      ) : null}

      <p className="text-[11px] text-slate-500">
        Preview only. Amounts are calculated in whole kobo, then shown in Naira.
      </p>
    </div>
  );
}
