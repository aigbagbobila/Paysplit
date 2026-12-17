'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BellRing,
  Check,
  Mail,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  UserRound,
} from 'lucide-react';
import type { NotificationPreferences } from '@paysplit/api-client';
import { useApi, useAuthState } from '@/components/providers';
import { useToast } from '@/components/toast';
import { PageHeader } from '@/components/page-header';
import {
  Button,
  Card,
  ErrorState,
  Field,
  Input,
  Skeleton,
  Toggle,
} from '@/components/ui';

const PREFERENCE_ROWS: Array<{
  key: Exclude<keyof NotificationPreferences, 'emailEnabled'>;
  label: string;
  detail: string;
}> = [
  { key: 'payInReceived', label: 'Salary received', detail: 'When a salary credit lands in your collection account.' },
  { key: 'splitCompleted', label: 'Split results', detail: 'When a split run finishes, partly completes or fails.' },
  { key: 'transferFailed', label: 'Payout problems', detail: 'When a recipient payout through HePaid fails.' },
  { key: 'kycResult', label: 'Verification updates', detail: 'When your identity check passes or fails.' },
  { key: 'ruleChanged', label: 'Rule changes', detail: 'When your split rules are replaced with a new set.' },
];

export default function SettingsPage() {
  const api = useApi();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { isSignedIn } = useAuthState();

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [hydrated, setHydrated] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.getSettings(),
    enabled: isSignedIn,
  });
  const prefsQuery = useQuery({
    queryKey: ['notification-preferences'],
    queryFn: () => api.getNotificationPreferences(),
    enabled: isSignedIn,
  });

  useEffect(() => {
    if (hydrated || !settingsQuery.isSuccess) return;
    setFullName(settingsQuery.data.fullName ?? '');
    setPhone(settingsQuery.data.phone ?? '');
    setHydrated(true);
  }, [hydrated, settingsQuery.isSuccess, settingsQuery.data]);

  const settingsMutation = useMutation({
    mutationFn: async () => {
      const next: Record<string, string> = {};
      if (!fullName.trim()) next.fullName = 'Enter your full name.';
      if (phone.trim() && !/^\+?[0-9]{7,15}$/.test(phone.trim())) {
        next.phone = 'Use 7–15 digits, with an optional +.';
      }
      setErrors(next);
      if (Object.keys(next).length > 0) throw new Error('Fix the highlighted fields.');
      return api.updateSettings({ fullName: fullName.trim(), phone: phone.trim() || null });
    },
    onSuccess: () => {
      toast({ title: 'Settings saved', variant: 'success' });
      for (const key of ['settings', 'profile', 'dashboard', 'checklist']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
    onError: (error) => {
      toast({
        title: 'Could not save settings',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'error',
      });
    },
  });

  const prefMutation = useMutation({
    mutationFn: (patch: Partial<NotificationPreferences>) =>
      api.updateNotificationPreferences(patch),
    onSuccess: (updated) => {
      queryClient.setQueryData(['notification-preferences'], updated);
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      toast({ title: 'Notification preference saved', variant: 'success' });
    },
    onError: (error) => {
      toast({
        title: 'Could not save preference',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'error',
      });
    },
  });

  if (!isSignedIn) return null;

  const prefs = prefsQuery.data;

  return (
    <div>
      <PageHeader
        title="Settings"
        crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Settings' }]}
        description="Manage your account details and choose which updates you receive."
      />

      <div className="grid gap-5 lg:grid-cols-[1fr_1.1fr]">
        <div className="space-y-5">
          <section aria-labelledby="account-settings-heading">
            <Card className="overflow-hidden">
              <div className="border-b border-slate-100 px-5 py-4">
                <h2 id="account-settings-heading" className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <UserRound aria-hidden="true" className="h-4 w-4 text-[#1C77BE]" />
                  Account details
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  The name and phone shown across PaySplit.
                </p>
              </div>
              {settingsQuery.isLoading ? (
                <div className="space-y-3 p-5">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : settingsQuery.isError ? (
                <div className="p-5">
                  <ErrorState
                    title="Could not load settings"
                    error={settingsQuery.error}
                    onRetry={() => void settingsQuery.refetch()}
                  />
                </div>
              ) : (
                <form
                  noValidate
                  className="space-y-4 p-5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    settingsMutation.mutate();
                  }}
                >
                  <Field label="Email" htmlFor="settings-email" hint="Email is managed by your sign-in account.">
                    <Input id="settings-email" value={settingsQuery.data?.email ?? ''} readOnly disabled />
                  </Field>
                  <Field label="Full name" htmlFor="settings-full-name" error={errors.fullName}>
                    <Input
                      id="settings-full-name"
                      value={fullName}
                      autoComplete="name"
                      onChange={(event) => {
                        setFullName(event.target.value);
                        setErrors((current) => ({ ...current, fullName: '' }));
                      }}
                    />
                  </Field>
                  <Field label="Phone (optional)" htmlFor="settings-phone" error={errors.phone}>
                    <Input
                      id="settings-phone"
                      value={phone}
                      inputMode="tel"
                      autoComplete="tel"
                      placeholder="+2348012345678"
                      onChange={(event) => {
                        setPhone(event.target.value);
                        setErrors((current) => ({ ...current, phone: '' }));
                      }}
                    />
                  </Field>
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <Link
                      href="/profile"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#155A94] hover:underline"
                    >
                      <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" /> Open profile and KYC
                    </Link>
                    <Button type="submit" loading={settingsMutation.isPending}>
                      <Save aria-hidden="true" className="h-4 w-4" /> Save details
                    </Button>
                  </div>
                </form>
              )}
            </Card>
          </section>

          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <SlidersHorizontal aria-hidden="true" className="h-4 w-4 text-[#1C77BE]" />
              Shortcuts
            </h2>
            <ul className="mt-3 space-y-1.5 text-xs">
              {[
                { href: '/split-rules', label: 'Split rules and payday' },
                { href: '/destinations', label: 'Wallets and recipients' },
                { href: '/notifications', label: 'Notification centre' },
                { href: '/onboarding', label: 'Setup checklist' },
              ].map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2.5 font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2"
                  >
                    {link.label} <span aria-hidden="true" className="text-slate-600">→</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <section id="notifications" aria-labelledby="notification-settings-heading">
          <Card className="overflow-hidden">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 id="notification-settings-heading" className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <BellRing aria-hidden="true" className="h-4 w-4 text-[#1C77BE]" />
                Notification preferences
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Choose which events create an in-app notification. Email uses the same choices,
                and its master switch is below.
              </p>
            </div>
            {prefsQuery.isLoading ? (
              <div className="space-y-3 p-5">
                {Array.from({ length: 6 }).map((_, index) => (
                  <Skeleton key={index} className="h-12 w-full" />
                ))}
              </div>
            ) : prefsQuery.isError || !prefs ? (
              <div className="p-5">
                <ErrorState
                  title="Could not load notification preferences"
                  error={prefsQuery.error ?? new Error('Preferences unavailable')}
                  onRetry={() => void prefsQuery.refetch()}
                />
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {PREFERENCE_ROWS.map((row) => (
                  <li key={row.key} className="flex items-start justify-between gap-4 px-5 py-3.5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-800">{row.label}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-slate-600">{row.detail}</p>
                    </div>
                    <Toggle
                      checked={prefs[row.key]}
                      disabled={prefMutation.isPending}
                      label={`In-app notification: ${row.label}`}
                      onChange={(next) => prefMutation.mutate({ [row.key]: next })}
                    />
                  </li>
                ))}
                <li className="flex items-start justify-between gap-4 bg-slate-50/60 px-5 py-3.5">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-sm font-medium text-slate-800">
                      <Mail aria-hidden="true" className="h-3.5 w-3.5 text-slate-600" />
                      Email notifications
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                      Send an email for the events above. Turn off to keep updates in-app only.
                    </p>
                  </div>
                  <Toggle
                    checked={prefs.emailEnabled}
                    disabled={prefMutation.isPending}
                    label="Email notifications"
                    onChange={(next) => prefMutation.mutate({ emailEnabled: next })}
                  />
                </li>
              </ul>
            )}
            <div className="flex items-center gap-2 border-t border-slate-100 px-5 py-3 text-[11px] text-slate-600">
              <Check aria-hidden="true" className="h-3.5 w-3.5 text-emerald-700" />
              Changes save as soon as you flip a switch.
            </div>
          </Card>
        </section>
      </div>
    </div>
  );
}
