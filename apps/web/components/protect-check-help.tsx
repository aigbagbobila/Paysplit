'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { PROTECT_CHECK_STALL_MS, isProtectCheckPath } from '@/lib/protect-check';
import { Button } from './ui';

// Clerk routes the protect-check step with history navigation that Next's usePathname does not
// observe on catch-all auth routes, so track the browser location directly.
function useWindowPathname(): string {
  const [pathname, setPathname] = useState('');
  useEffect(() => {
    const sync = () => setPathname(window.location.pathname);
    sync();
    window.addEventListener('popstate', sync);
    const timer = window.setInterval(sync, 400);
    return () => {
      window.removeEventListener('popstate', sync);
      window.clearInterval(timer);
    };
  }, []);
  return pathname;
}

export function ProtectCheckHelp({ mode }: { mode: 'sign-in' | 'sign-up' }) {
  const pathname = useWindowPathname();
  const onProtectCheck = isProtectCheckPath(pathname);
  const [stalled, setStalled] = useState(false);

  useEffect(() => {
    setStalled(false);
    if (!onProtectCheck) return;
    const timer = window.setTimeout(() => setStalled(true), PROTECT_CHECK_STALL_MS);
    return () => window.clearTimeout(timer);
  }, [onProtectCheck, pathname]);

  if (!onProtectCheck || !stalled) return null;

  const startPath = mode === 'sign-up' ? '/sign-up' : '/sign-in';
  const other =
    mode === 'sign-up'
      ? { href: '/sign-in', label: 'Sign in to an existing account instead' }
      : { href: '/sign-up', label: 'Create a new account instead' };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="protect-check-help"
      className="mt-6 rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-left text-sm text-amber-950"
    >
      <p className="font-semibold">This security check is taking longer than expected</p>
      <p className="mt-1 text-xs leading-relaxed text-amber-900">
        Our sign-in provider adds a quick automated verification when a network or browser looks
        unusual, such as a VPN, proxy, ad blocker, or in-app browser. It has not finished. Turn those
        off, or open PaySplit in a regular browser tab (Chrome, Edge, Firefox, or Safari), then try
        again.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={() => window.location.reload()}>
          Try again
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => window.location.assign(startPath)}
        >
          Start over
        </Button>
      </div>
      <p className="mt-3 text-xs text-amber-900">
        <Link href={other.href} className="font-medium underline underline-offset-2">
          {other.label}
        </Link>
      </p>
    </div>
  );
}
