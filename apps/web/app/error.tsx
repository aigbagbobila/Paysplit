'use client';

import { useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui';

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Unhandled application error', error.message);
  }, [error]);

  return (
    <main
      id="main"
      className="flex min-h-screen flex-col items-center justify-center bg-[#F4F7FB] px-6 py-16 text-center"
    >
      <div className="grid h-14 w-14 place-items-center rounded-full bg-rose-50 text-rose-600">
        <AlertTriangle aria-hidden="true" className="h-6 w-6" />
      </div>
      <h1 className="mt-5 text-2xl font-semibold text-slate-900">Something went wrong</h1>
      <p role="alert" className="mt-2 max-w-sm text-sm text-slate-600">
        This screen could not load. Try again. If the problem continues, reload the page.
      </p>
      {error.digest ? (
        <p className="mt-1 text-[11px] text-slate-600">Reference: {error.digest}</p>
      ) : null}
      <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
        <Button onClick={reset}>Try again</Button>
        <Button variant="outline" onClick={() => window.location.assign('/dashboard')}>
          Back to dashboard
        </Button>
      </div>
    </main>
  );
}
