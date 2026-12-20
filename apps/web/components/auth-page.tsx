'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { SignIn, SignUp } from '@clerk/nextjs';
import { ArrowLeft, KeyRound } from 'lucide-react';
import { Logo } from './logo';
import { setDevToken, useAuthState } from './providers';
import { ProtectCheckHelp } from './protect-check-help';
import { DEV_AUTH_ENABLED } from '@/lib/dev-auth';
import { Button, Textarea } from './ui';

export function AuthPage({ mode }: { mode: 'sign-in' | 'sign-up' }) {
  const { clerkEnabled } = useAuthState();
  const router = useRouter();
  const [token, setToken] = useState('');
  const [error, setError] = useState('');

  const title = mode === 'sign-in' ? 'Welcome back' : 'Create your PaySplit account';
  const subtitle =
    mode === 'sign-in'
      ? 'Sign in to see your salary plan and every movement.'
      : 'Start routing your salary into savings and the people you support.';

  function continueWithToken() {
    if (!DEV_AUTH_ENABLED) return;
    const value = token.trim();
    if (!value) {
      setError('Paste a Clerk session JWT to continue in local development.');
      return;
    }
    setDevToken(value);
    router.replace('/dashboard');
  }

  return (
    <div className="min-h-screen bg-[#F4F7FB]">
      <div className="page-shell flex min-h-screen flex-col py-6">
        <div className="flex items-center justify-between">
          <Link href="/" aria-label="PaySplit home">
            <Logo />
          </Link>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-sm text-slate-600 transition hover:text-slate-900"
          >
            <ArrowLeft aria-hidden="true" className="h-4 w-4" />
            Back to home
          </Link>
        </div>

        <main id="main" className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-[440px]">
            <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-[0_24px_70px_-30px_rgba(15,23,42,0.25)] sm:p-8">
              <div className="text-center">
                <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-sky-50 text-[#1C77BE]">
                  <KeyRound aria-hidden="true" className="h-5 w-5" />
                </div>
                <h1 className="mt-4 text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{subtitle}</p>
              </div>

              {clerkEnabled ? <ProtectCheckHelp mode={mode} /> : null}

              {clerkEnabled ? (
                <div className="mt-6 flex justify-center">
                  {mode === 'sign-in' ? (
                    <SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" forceRedirectUrl="/dashboard" />
                  ) : (
                    <SignUp routing="path" path="/sign-up" signInUrl="/sign-in" forceRedirectUrl="/onboarding" />
                  )}
                </div>
              ) : !DEV_AUTH_ENABLED ? (
                <div
                  role="alert"
                  className="mt-6 rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-xs leading-relaxed text-rose-900"
                >
                  Sign-in is not available because Clerk is not configured for this deployment. Contact the
                  site operator.
                </div>
              ) : (
                <div className="mt-6 space-y-4">
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs leading-relaxed text-amber-900">
                    Clerk is not configured for this web build. You can paste a test Clerk session JWT from
                    your API environment to preview authenticated screens locally. It stays in this
                    browser only.
                  </div>
                  <div>
                    <label htmlFor="dev-token" className="text-xs font-medium text-slate-600">
                      Session token (local development only)
                    </label>
                    <Textarea
                      id="dev-token"
                      value={token}
                      onChange={(event) => {
                        setToken(event.target.value);
                        setError('');
                      }}
                      placeholder="eyJhbGciOi…"
                      className="mt-1.5 font-mono text-xs"
                      rows={4}
                      autoComplete="off"
                    />
                    {error ? (
                      <p role="alert" className="mt-1.5 text-xs font-medium text-rose-600">
                        {error}
                      </p>
                    ) : null}
                  </div>
                  <Button className="w-full" onClick={continueWithToken}>
                    Continue to dashboard
                  </Button>
                  <p className="text-center text-xs text-slate-600">
                    {mode === 'sign-in' ? (
                      <>
                        New here?{' '}
                        <Link href="/sign-up" className="font-medium text-[#155A94] hover:underline">
                          Create an account
                        </Link>
                      </>
                    ) : (
                      <>
                        Already have an account?{' '}
                        <Link href="/sign-in" className="font-medium text-[#155A94] hover:underline">
                          Sign in
                        </Link>
                      </>
                    )}
                  </p>
                </div>
              )}
            </div>
            <p className="mt-6 text-center text-xs text-slate-600">
              Test mode. No real money moves. Your BVN/NIN and selfie are never stored.
            </p>
          </div>
        </main>
      </div>
    </div>
  );
}
