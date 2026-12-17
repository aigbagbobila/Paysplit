import Link from 'next/link';
import { Compass } from 'lucide-react';

export default function NotFound() {
  return (
    <main
      id="main"
      className="flex min-h-screen flex-col items-center justify-center bg-[#F4F7FB] px-6 py-16 text-center"
    >
      <div className="grid h-14 w-14 place-items-center rounded-full bg-white text-[#1C77BE] shadow-sm">
        <Compass aria-hidden="true" className="h-6 w-6" />
      </div>
      <p className="mt-5 text-xs font-semibold uppercase tracking-wide text-[#1C77BE]">404</p>
      <h1 className="mt-1 text-2xl font-semibold text-slate-900">Page not found</h1>
      <p className="mt-2 max-w-sm text-sm text-slate-600">
        The page you are looking for does not exist, or it may have moved.
      </p>
      <Link
        href="/dashboard"
        className="mt-6 inline-flex h-10 items-center justify-center rounded-lg bg-[#1C77BE] px-4 text-sm font-medium text-white shadow-sm transition hover:bg-[#165F9C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2"
      >
        Back to dashboard
      </Link>
    </main>
  );
}
