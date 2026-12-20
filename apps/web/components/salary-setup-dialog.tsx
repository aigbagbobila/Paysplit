'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ApiError,
  type RuleDraft,
  type RuleKind,
  type SplitRule,
  type WalletType,
} from '@paysplit/api-client';
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Banknote,
  Check,
  CircleAlert,
  ReceiptText,
  Split,
  Users,
  Wallet,
} from 'lucide-react';
import { useApi, useAuthState } from './providers';
import { useToast } from './toast';
import { Badge, Button, Field, Input, Modal, Select } from './ui';
import {
  bpsFromPercentInput,
  formatKobo,
  koboToNairaInput,
  parseNairaToKobo,
  percentFromBps,
} from '@/lib/format';

export type SalarySetupStep = 'income' | 'wallet' | 'recipient' | 'rule';

const STEPS: Array<{
  key: SalarySetupStep;
  label: string;
  hint: string;
  icon: typeof Banknote;
}> = [
  { key: 'income', label: 'Income', hint: 'Salary info', icon: Banknote },
  { key: 'wallet', label: 'Wallets', hint: 'Savings pocket', icon: Wallet },
  { key: 'recipient', label: 'Recipients', hint: 'Beneficiaries', icon: Users },
  { key: 'rule', label: 'Rule', hint: 'Split strategy', icon: Split },
];

const MIN_FIXED_KOBO = 100n;

function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Please try again.';
}

export function SalarySetupDialog({
  open,
  onClose,
  initialStep = 'income',
}: {
  open: boolean;
  onClose: () => void;
  initialStep?: SalarySetupStep;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { isSignedIn } = useAuthState();

  const [step, setStep] = useState<SalarySetupStep>(initialStep);
  const hydrated = useRef(false);

  // Income
  const [employer, setEmployer] = useState('');
  const [salaryNaira, setSalaryNaira] = useState('');
  const [payday, setPayday] = useState('25');
  const [incomeError, setIncomeError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Wallet
  const [walletName, setWalletName] = useState('');
  const [walletType, setWalletType] = useState<WalletType>('SAVINGS');
  const [walletPurpose, setWalletPurpose] = useState('');
  const [walletTarget, setWalletTarget] = useState('');
  const [walletError, setWalletError] = useState<string | null>(null);

  // Recipient
  const [bankCode, setBankCode] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [label, setLabel] = useState('');
  const [recipientError, setRecipientError] = useState<string | null>(null);
  const [resolvedName, setResolvedName] = useState<string | null>(null);

  // First rule
  const [ruleName, setRuleName] = useState('');
  const [ruleKind, setRuleKind] = useState<RuleKind>('PERCENT');
  const [rulePercent, setRulePercent] = useState('');
  const [ruleAmount, setRuleAmount] = useState('');
  const [ruleDestination, setRuleDestination] = useState('');
  const [ruleError, setRuleError] = useState<string | null>(null);

  const profileQuery = useQuery({
    queryKey: ['profile'],
    queryFn: () => api.getProfile(),
    enabled: open && isSignedIn,
  });
  const walletsQuery = useQuery({
    queryKey: ['wallets'],
    queryFn: () => api.listWallets(),
    enabled: open && isSignedIn,
  });
  const beneficiariesQuery = useQuery({
    queryKey: ['beneficiaries'],
    queryFn: () => api.listBeneficiaries(),
    enabled: open && isSignedIn,
  });
  const rulesQuery = useQuery({
    queryKey: ['rules'],
    queryFn: () => api.listRules(),
    enabled: open && isSignedIn,
  });
  const banksQuery = useQuery({
    queryKey: ['banks'],
    queryFn: () => api.listBanks(),
    enabled: open && isSignedIn && step === 'recipient',
    staleTime: 60 * 60 * 1000,
  });

  const wallets = useMemo(() => walletsQuery.data ?? [], [walletsQuery.data]);
  const beneficiaries = useMemo(
    () => (beneficiariesQuery.data ?? []).filter((item) => item.status === 'ACTIVE'),
    [beneficiariesQuery.data],
  );
  const rules = useMemo(() => rulesQuery.data ?? [], [rulesQuery.data]);

  useEffect(() => {
    if (open) {
      hydrated.current = false;
      setStep(initialStep);
      setIncomeError(null);
      setWalletError(null);
      setRecipientError(null);
      setResolvedName(null);
      setRuleError(null);
      setFieldErrors({});
    }
  }, [open, initialStep]);

  useEffect(() => {
    if (!open || hydrated.current || !profileQuery.isSuccess) return;
    hydrated.current = true;
    const profile = profileQuery.data;
    setEmployer(profile.employerName ?? '');
    setSalaryNaira(profile.expectedSalaryKobo ? koboToNairaInput(profile.expectedSalaryKobo) : '');
    setPayday(profile.expectedPayday ? String(profile.expectedPayday) : '25');
  }, [open, profileQuery.isSuccess, profileQuery.data]);

  const done: Record<SalarySetupStep, boolean> = {
    income: Boolean(
      profileQuery.data?.employerName?.trim() &&
        profileQuery.data?.expectedSalaryKobo &&
        profileQuery.data?.expectedPayday,
    ),
    wallet: wallets.length > 0,
    recipient: beneficiaries.length > 0,
    rule: rules.length > 0,
  };

  function invalidateAll(): void {
    for (const key of [
      'profile',
      'checklist',
      'dashboard',
      'wallets',
      'beneficiaries',
      'rules',
      'notifications',
      'schedule',
      'split-rules',
    ]) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  }

  const incomeMutation = useMutation({
    mutationFn: async () => {
      const errors: Record<string, string> = {};
      if (!employer.trim()) errors.employer = 'Enter your employer name.';
      const kobo = salaryNaira.trim() ? parseNairaToKobo(salaryNaira) : null;
      if (kobo === null || BigInt(kobo) <= 0n) {
        errors.salary = 'Enter a valid monthly salary greater than zero.';
      }
      const day = Number.parseInt(payday, 10);
      if (!Number.isInteger(day) || day < 1 || day > 28) {
        errors.payday = 'Choose a day from 1 to 28.';
      }
      setFieldErrors(errors);
      if (Object.keys(errors).length > 0 || kobo === null) {
        throw new Error('Fix the highlighted fields.');
      }
      return api.updateProfile({
        employerName: employer.trim(),
        expectedSalaryKobo: kobo,
        expectedPayday: day,
      });
    },
    onSuccess: () => {
      setIncomeError(null);
      invalidateAll();
      toast({
        title: 'Income saved',
        description: 'Your employer, salary and payday are set.',
        variant: 'success',
      });
      setStep('wallet');
    },
    onError: (error) => setIncomeError(errorText(error)),
  });

  const walletMutation = useMutation({
    mutationFn: async () => {
      if (!walletName.trim()) {
        setWalletError('Give your wallet a name.');
        throw new Error('Give your wallet a name.');
      }
      let targetKobo: string | null = null;
      if (walletTarget.trim()) {
        const parsed = parseNairaToKobo(walletTarget);
        if (parsed === null || BigInt(parsed) <= 0n) {
          setWalletError('Enter a valid target amount greater than zero, or leave it blank.');
          throw new Error('Invalid target.');
        }
        targetKobo = parsed;
      }
      return api.createWallet({
        name: walletName.trim(),
        type: walletType,
        purpose: walletPurpose.trim() || null,
        targetKobo,
      });
    },
    onSuccess: (created) => {
      setWalletError(null);
      setWalletName('');
      setWalletPurpose('');
      setWalletTarget('');
      setWalletType('SAVINGS');
      invalidateAll();
      toast({
        title: 'Wallet created',
        description: `${created.name} is ready for your salary splits.`,
        variant: 'success',
      });
      setStep('recipient');
    },
    onError: (error) => setWalletError(errorText(error)),
  });

  const recipientMutation = useMutation({
    mutationFn: async () => {
      if (!bankCode) {
        setRecipientError('Choose a bank.');
        throw new Error('Choose a bank.');
      }
      if (!/^\d{10}$/.test(accountNumber.trim())) {
        setRecipientError('Enter a 10-digit account number.');
        throw new Error('Enter a 10-digit account number.');
      }
      return api.createBeneficiary({
        bankCode,
        accountNumber: accountNumber.trim(),
        ...(label.trim() ? { label: label.trim() } : {}),
      });
    },
    onSuccess: (created) => {
      setRecipientError(null);
      setResolvedName(created.resolvedAccountName);
      setAccountNumber('');
      setLabel('');
      invalidateAll();
      toast({
        title: 'Recipient added',
        description: `Account name resolved to ${created.resolvedAccountName}.`,
        variant: 'success',
      });
    },
    onError: (error) => setRecipientError(errorText(error)),
  });

  const ruleMutation = useMutation({
    mutationFn: async () => {
      const chosenDestination =
        ruleDestination ||
        (walletList[0]
          ? `SAVINGS:${walletList[0].id}`
          : beneficiaries[0]
            ? `BENEFICIARY:${beneficiaries[0].id}`
            : '');
      const destination = chosenDestination.split(':');
      const type = destination[0];
      const id = destination.slice(1).join(':');
      if (!ruleName.trim()) {
        setRuleError('Give this rule a name.');
        throw new Error('Give this rule a name.');
      }
      if ((type !== 'SAVINGS' && type !== 'BENEFICIARY') || !id) {
        setRuleError('Choose a wallet or recipient.');
        throw new Error('Choose a wallet or recipient.');
      }
      const base: RuleDraft = {
        name: ruleName.trim(),
        kind: ruleKind,
        destinationType: type,
        enabled: true,
        ...(type === 'SAVINGS' ? { savingsWalletId: id } : { beneficiaryId: id }),
      };
      if (ruleKind === 'FIXED') {
        const kobo = parseNairaToKobo(ruleAmount);
        if (kobo === null || BigInt(kobo) < MIN_FIXED_KOBO) {
          setRuleError('Enter a fixed amount of at least ₦1.');
          throw new Error('Invalid amount.');
        }
        return api.replaceRules([{ ...base, fixedAmountKobo: kobo }]);
      }
      const bps = bpsFromPercentInput(rulePercent);
      if (bps === null || bps < 1 || bps > 10_000) {
        setRuleError('Enter a percentage between 0.01 and 100.');
        throw new Error('Invalid percentage.');
      }
      return api.replaceRules([{ ...base, percentBps: bps }]);
    },
    onSuccess: () => {
      setRuleError(null);
      invalidateAll();
      toast({
        title: 'First rule saved',
        description: 'Your salary will follow this rule on the next pay-in.',
        variant: 'success',
      });
      onClose();
    },
    onError: (error) => setRuleError(errorText(error)),
  });

  const stepIndex = STEPS.findIndex((item) => item.key === step);
  const walletList = wallets;
  const destinationOptions = [
    ...(walletList.length > 0
      ? [
          {
            label: 'Wallets',
            options: walletList.map((wallet) => ({
              value: `SAVINGS:${wallet.id}`,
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
              value: `BENEFICIARY:${beneficiary.id}`,
              label: `${beneficiary.label} — ${beneficiary.bankName} ${beneficiary.maskedAccountNumber}`,
            })),
          },
        ]
      : []),
  ];

  function defaultDestination(): string {
    if (ruleDestination) return ruleDestination;
    const firstWallet = walletList[0];
    if (firstWallet) return `SAVINGS:${firstWallet.id}`;
    const firstBeneficiary = beneficiaries[0];
    if (firstBeneficiary) return `BENEFICIARY:${firstBeneficiary.id}`;
    return '';
  }

  const busy =
    incomeMutation.isPending ||
    walletMutation.isPending ||
    recipientMutation.isPending ||
    ruleMutation.isPending;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title="Configure your salary partitions"
      description="Four short steps. Each step saves as you go, and the setup checklist updates."
      size="lg"
    >
      <div className="grid gap-5 md:grid-cols-[200px_1fr]">
        <nav aria-label="Salary setup steps">
          <ol className="flex gap-1.5 overflow-x-auto md:flex-col md:overflow-visible">
            {STEPS.map((item, index) => {
              const isDone = done[item.key];
              const isCurrent = item.key === step;
              const Icon = item.icon;
              return (
                <li key={item.key} className="shrink-0">
                  <button
                    type="button"
                    aria-current={isCurrent ? 'step' : undefined}
                    onClick={() => setStep(item.key)}
                    className={`flex w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 ${
                      isCurrent
                        ? 'border-[#2F9BEF] bg-sky-50/70 text-slate-900'
                        : 'border-transparent text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg ${
                        isDone
                          ? 'bg-emerald-50 text-emerald-700'
                          : isCurrent
                            ? 'bg-[#1C77BE] text-white'
                            : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {isDone ? <Check aria-hidden="true" className="h-3.5 w-3.5" /> : <Icon aria-hidden="true" className="h-3.5 w-3.5" />}
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 font-semibold">
                        {index + 1}. {item.label}
                        {isDone ? <span className="sr-only"> (done)</span> : null}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-slate-600">{item.hint}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        <div className="min-w-0">
          {step === 'income' ? (
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                incomeMutation.mutate();
              }}
            >
              <h3 className="text-sm font-semibold text-slate-900">Income</h3>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                Tell us where your salary comes from and when you expect it.
              </p>
              <div className="mt-4 space-y-4">
                <Field label="Employer name" htmlFor="setup-employer" error={fieldErrors.employer}>
                  <Input
                    id="setup-employer"
                    value={employer}
                    placeholder="e.g. Acme Ltd"
                    onChange={(event) => {
                      setEmployer(event.target.value);
                      setFieldErrors((current) => ({ ...current, employer: '' }));
                    }}
                  />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Monthly salary (₦)" htmlFor="setup-salary" error={fieldErrors.salary}>
                    <Input
                      id="setup-salary"
                      inputMode="decimal"
                      value={salaryNaira}
                      placeholder="e.g. 600000"
                      onChange={(event) => {
                        setSalaryNaira(event.target.value);
                        setFieldErrors((current) => ({ ...current, salary: '' }));
                      }}
                    />
                  </Field>
                  <Field label="Payday" htmlFor="setup-payday" error={fieldErrors.payday}>
                    <Select id="setup-payday" value={payday} onChange={(event) => setPayday(event.target.value)}>
                      {Array.from({ length: 28 }, (_, index) => index + 1).map((day) => (
                        <option key={day} value={String(day)}>
                          Day {day} of each month
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                {incomeError ? (
                  <p role="alert" className="flex items-start gap-1.5 text-xs text-rose-600">
                    <CircleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {incomeError}
                  </p>
                ) : null}
              </div>
              <div className="mt-6 flex justify-end">
                <Button type="submit" loading={incomeMutation.isPending}>
                  Save and continue <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </Button>
              </div>
            </form>
          ) : null}

          {step === 'wallet' ? (
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {wallets.length > 0 ? 'Add another wallet' : 'Create your first wallet'}
              </h3>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                Wallets hold the shares that stay inside PaySplit, such as rent or an emergency fund.
              </p>
              {wallets.length > 0 ? (
                <ul className="mt-3 space-y-1.5">
                  {wallets.map((wallet) => (
                    <li
                      key={wallet.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2 text-xs"
                    >
                      <span className="truncate font-medium text-slate-800">{wallet.name}</span>
                      <span className="text-slate-600">{formatKobo(wallet.balanceKobo)}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <form
                noValidate
                className="mt-4 space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  walletMutation.mutate();
                }}
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Wallet name" htmlFor="setup-wallet-name">
                    <Input
                      id="setup-wallet-name"
                      value={walletName}
                      placeholder="e.g. Rent, Emergency fund"
                      onChange={(event) => {
                        setWalletName(event.target.value);
                        setWalletError(null);
                      }}
                    />
                  </Field>
                  <Field label="Type" htmlFor="setup-wallet-type">
                    <Select
                      id="setup-wallet-type"
                      value={walletType}
                      onChange={(event) => setWalletType(event.target.value as WalletType)}
                    >
                      <option value="SAVINGS">Savings</option>
                      <option value="BILLS">Bills</option>
                      <option value="GOAL">Goal</option>
                    </Select>
                  </Field>
                  <Field label="Purpose (optional)" htmlFor="setup-wallet-purpose">
                    <Input
                      id="setup-wallet-purpose"
                      value={walletPurpose}
                      placeholder="e.g. Monthly rent"
                      onChange={(event) => setWalletPurpose(event.target.value)}
                    />
                  </Field>
                  <Field label="Target amount (₦, optional)" htmlFor="setup-wallet-target">
                    <Input
                      id="setup-wallet-target"
                      inputMode="decimal"
                      value={walletTarget}
                      placeholder="e.g. 50000"
                      onChange={(event) => setWalletTarget(event.target.value)}
                    />
                  </Field>
                </div>
                {walletError ? (
                  <p role="alert" className="flex items-start gap-1.5 text-xs text-rose-600">
                    <CircleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {walletError}
                  </p>
                ) : null}
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setStep('income')}
                  >
                    <ArrowLeft aria-hidden="true" className="h-4 w-4" /> Back
                  </Button>
                  <div className="flex flex-col-reverse gap-2 sm:flex-row">
                    {wallets.length > 0 ? (
                      <Button type="button" variant="ghost" onClick={() => setStep('recipient')}>
                        Skip for now
                      </Button>
                    ) : null}
                    <Button type="submit" loading={walletMutation.isPending}>
                      Create wallet <ArrowRight aria-hidden="true" className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </form>
              {wallets.length > 0 ? (
                <Button variant="ghost" size="sm" className="mt-3" onClick={() => setStep('recipient')}>
                  Continue to recipients <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                </Button>
              ) : null}
            </div>
          ) : null}

          {step === 'recipient' ? (
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {beneficiaries.length > 0 ? 'Add another recipient' : 'Add your first recipient'}
              </h3>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                Recipients get paid through HePaid (test mode). We check the account name live
                with the bank before saving. In test mode HePaid confirms the sandbox test
                account: Access Bank (044), account 0123456789.
              </p>
              {beneficiaries.length > 0 ? (
                <ul className="mt-3 space-y-1.5">
                  {beneficiaries.map((beneficiary) => (
                    <li
                      key={beneficiary.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2 text-xs"
                    >
                      <span className="min-w-0 truncate">
                        <span className="font-medium text-slate-800">{beneficiary.label}</span>{' '}
                        <span className="text-slate-600">
                          {beneficiary.bankName} {beneficiary.maskedAccountNumber}
                        </span>
                      </span>
                      <Badge tone="success">
                        <BadgeCheck aria-hidden="true" className="h-3 w-3" /> {beneficiary.resolvedAccountName}
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : null}
              {resolvedName ? (
                <div
                  role="status"
                  className="mt-3 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800"
                >
                  <BadgeCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-semibold">Account name resolved: {resolvedName}</p>
                    <p className="mt-0.5 text-[11px] text-emerald-700">
                      The recipient is saved. Continue when you are ready.
                    </p>
                  </div>
                </div>
              ) : null}
              <form
                noValidate
                className="mt-4 space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  setResolvedName(null);
                  recipientMutation.mutate();
                }}
              >
                <Field label="Bank" htmlFor="setup-bank">
                  <Select
                    id="setup-bank"
                    value={bankCode}
                    disabled={banksQuery.isLoading}
                    onChange={(event) => {
                      setBankCode(event.target.value);
                      setRecipientError(null);
                    }}
                  >
                    <option value="">{banksQuery.isLoading ? 'Loading banks…' : 'Select a bank'}</option>
                    {(banksQuery.data ?? []).map((bank) => (
                      <option key={bank.code} value={bank.code}>
                        {bank.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                {banksQuery.isError ? (
                  <p role="alert" className="text-xs text-rose-600">
                    Could not load the bank list. Try again.
                  </p>
                ) : null}
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Account number (10 digits)" htmlFor="setup-account">
                    <Input
                      id="setup-account"
                      inputMode="numeric"
                      maxLength={10}
                      autoComplete="off"
                      value={accountNumber}
                      placeholder="e.g. 0123456789"
                      onChange={(event) => {
                        setAccountNumber(event.target.value.replace(/\D/g, '').slice(0, 10));
                        setRecipientError(null);
                      }}
                    />
                  </Field>
                  <Field label="Label (optional)" htmlFor="setup-label" hint="Defaults to the resolved account name.">
                    <Input
                      id="setup-label"
                      value={label}
                      placeholder="e.g. Mother"
                      onChange={(event) => setLabel(event.target.value)}
                    />
                  </Field>
                </div>
                {recipientError ? (
                  <p role="alert" className="flex items-start gap-1.5 text-xs text-rose-600">
                    <CircleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {recipientError}
                  </p>
                ) : null}
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setStep('wallet')}
                  >
                    <ArrowLeft aria-hidden="true" className="h-4 w-4" /> Back
                  </Button>
                  <div className="flex flex-col-reverse gap-2 sm:flex-row">
                    {beneficiaries.length > 0 ? (
                      <Button type="button" variant="ghost" onClick={() => setStep('rule')}>
                        Skip for now
                      </Button>
                    ) : null}
                    <Button type="submit" loading={recipientMutation.isPending}>
                      Check name and save <ReceiptText aria-hidden="true" className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </form>
              {beneficiaries.length > 0 ? (
                <Button variant="ghost" size="sm" className="mt-3" onClick={() => setStep('rule')}>
                  Continue to rule <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                </Button>
              ) : null}
            </div>
          ) : null}

          {step === 'rule' ? (
            <div>
              <h3 className="text-sm font-semibold text-slate-900">First split rule</h3>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                Choose how the first share of your salary is split. You can add more rules later.
              </p>
              {rules.length > 0 ? (
                <div className="mt-4">
                  <ul className="space-y-1.5">
                    {rules.map((rule: SplitRule) => (
                      <li
                        key={rule.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2 text-xs"
                      >
                        <span className="font-medium text-slate-800">
                          {rule.priority}. {rule.name}
                        </span>
                        <span className="text-slate-600">
                          {rule.kind === 'FIXED'
                            ? formatKobo(rule.fixedAmountKobo ?? '0')
                            : percentFromBps(rule.percentBps)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-xs text-slate-600">
                    Rules already exist. Manage or add more on the{' '}
                    <Link href="/split-rules" className="font-medium text-[#1C77BE] hover:underline">
                      Split Rules
                    </Link>{' '}
                    page.
                  </p>
                  <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                    <Button type="button" variant="outline" onClick={() => setStep('recipient')}>
                      <ArrowLeft aria-hidden="true" className="h-4 w-4" /> Back
                    </Button>
                    <Button onClick={onClose}>Finish setup</Button>
                  </div>
                </div>
              ) : destinationOptions.length === 0 ? (
                <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                  <p className="font-semibold">Add a wallet or recipient first.</p>
                  <p className="mt-1">
                    A rule needs a destination. Go back to the Wallets or Recipients step.
                  </p>
                  <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row">
                    <Button type="button" variant="outline" onClick={() => setStep('wallet')}>
                      Wallets
                    </Button>
                    <Button type="button" onClick={() => setStep('recipient')}>
                      Recipients
                    </Button>
                  </div>
                </div>
              ) : (
                <form
                  noValidate
                  className="mt-4 space-y-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    ruleMutation.mutate();
                  }}
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Rule name" htmlFor="setup-rule-name">
                      <Input
                        id="setup-rule-name"
                        value={ruleName}
                        placeholder="e.g. Rent, Savings, Mother"
                        onChange={(event) => {
                          setRuleName(event.target.value);
                          setRuleError(null);
                        }}
                      />
                    </Field>
                    <Field label="Destination" htmlFor="setup-rule-destination">
                      <Select
                        id="setup-rule-destination"
                        value={defaultDestination()}
                        onChange={(event) => setRuleDestination(event.target.value)}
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
                    <Field label="Type" htmlFor="setup-rule-kind">
                      <Select
                        id="setup-rule-kind"
                        value={ruleKind}
                        onChange={(event) => setRuleKind(event.target.value as RuleKind)}
                      >
                        <option value="PERCENT">Percent of salary</option>
                        <option value="FIXED">Fixed amount</option>
                      </Select>
                    </Field>
                    {ruleKind === 'FIXED' ? (
                      <Field label="Amount (₦)" htmlFor="setup-rule-amount">
                        <Input
                          id="setup-rule-amount"
                          inputMode="decimal"
                          value={ruleAmount}
                          placeholder="e.g. 50000"
                          onChange={(event) => {
                            setRuleAmount(event.target.value);
                            setRuleError(null);
                          }}
                        />
                      </Field>
                    ) : (
                      <Field label="Share (%)" htmlFor="setup-rule-percent">
                        <Input
                          id="setup-rule-percent"
                          inputMode="decimal"
                          value={rulePercent}
                          placeholder="e.g. 20"
                          onChange={(event) => {
                            setRulePercent(event.target.value);
                            setRuleError(null);
                          }}
                        />
                      </Field>
                    )}
                  </div>
                  {ruleError ? (
                    <p role="alert" className="flex items-start gap-1.5 text-xs text-rose-600">
                      <CircleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      {ruleError}
                    </p>
                  ) : null}
                  <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                    <Button type="button" variant="outline" onClick={() => setStep('recipient')}>
                      <ArrowLeft aria-hidden="true" className="h-4 w-4" /> Back
                    </Button>
                    <Button type="submit" loading={ruleMutation.isPending}>
                      Save rule and finish
                    </Button>
                  </div>
                </form>
              )}
            </div>
          ) : null}
        </div>
      </div>
      <p className="mt-4 flex items-center justify-between text-[11px] text-slate-600">
        <span>
          Step {stepIndex + 1} of {STEPS.length}
        </span>
        <button
          type="button"
          className="rounded font-medium text-slate-600 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2"
          disabled={busy}
          onClick={onClose}
        >
          Close setup
        </button>
      </p>
    </Modal>
  );
}
