'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  LayoutDashboard,
  LogOut,
  Menu,
  Search,
  Settings,
  ShieldCheck,
  Split,
  Wallet,
  X,
} from 'lucide-react';
import { Logo } from './logo';
import { useApi, useAuthState } from './providers';
import { Button, LoadingState, Modal } from './ui';
import { cn } from '@/lib/utils';
import { initials } from '@/lib/format';

const NAV = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/transactions', label: 'Transactions' },
  { href: '/destinations', label: 'Destinations' },
  { href: '/split-rules', label: 'Split Rules' },
  { href: '/analytics', label: 'Analytics' },
];

function isActive(pathname: string, href: string): boolean {
  if (href === '/dashboard') return pathname === '/dashboard' || pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const api = useApi();
  const { isLoaded, isSignedIn, signOut, clerkEnabled } = useAuthState();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [signOutOpen, setSignOutOpen] = useState(false);

  const profileQuery = useQuery({
    queryKey: ['profile'],
    queryFn: () => api.getProfile(),
    enabled: isLoaded && isSignedIn,
  });
  const notificationsQuery = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: () => api.listNotifications(20),
    enabled: isLoaded && isSignedIn,
    refetchInterval: 30_000,
  });

  useEffect(() => {
    if (isLoaded && !isSignedIn) router.replace('/sign-in');
  }, [isLoaded, isSignedIn, router]);

  useEffect(() => {
    setMobileOpen(false);
    setAvatarOpen(false);
  }, [pathname]);

  const unread = notificationsQuery.data?.unread ?? 0;
  const email = profileQuery.data?.email ?? '';
  const name = profileQuery.data?.fullName?.trim() || email.split('@')[0]?.trim() || 'Account';

  const commands = useMemo(
    () => [
      { href: '/dashboard', label: 'Go to Dashboard', icon: LayoutDashboard },
      { href: '/transactions', label: 'View Transactions', icon: ArrowLeftRight },
      { href: '/destinations', label: 'Manage Destinations', icon: Wallet },
      { href: '/split-rules', label: 'Edit Split Rules', icon: Split },
      { href: '/analytics', label: 'Analytics', icon: BarChart3 },
      { href: '/onboarding', label: 'Onboarding checklist', icon: ShieldCheck },
      { href: '/notifications', label: 'Notifications', icon: Bell },
      { href: '/settings', label: 'Settings', icon: Settings },
    ],
    [],
  );
  const filteredCommands = commands.filter((command) =>
    command.label.toLowerCase().includes(searchText.trim().toLowerCase()),
  );

  if (!isLoaded || !isSignedIn) {
    return (
      <div className="min-h-screen bg-[#F7F9FC]">
        <LoadingState label="Checking your session…" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F9FC]">
      <header className="sticky top-0 z-30 border-b border-slate-200/70 bg-white/95 backdrop-blur">
        <div className="page-shell flex h-[84px] items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen((open) => !open)}
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <Link href="/dashboard" aria-label="PaySplit dashboard" className="shrink-0">
              <Logo />
            </Link>
          </div>

          <nav
            aria-label="Primary"
            className="hidden items-center rounded-xl border border-slate-200 bg-white p-0.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] lg:flex"
          >
            {NAV.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'relative rounded-lg px-5 py-2.5 text-[13px] transition-colors',
                    active
                      ? 'bg-sky-50 font-semibold text-slate-900'
                      : 'font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900',
                  )}
                >
                  {item.label}
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-2 -bottom-[3px] h-[2px] rounded-full bg-[#2F9BEF]"
                    />
                  ) : null}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Search pages"
              onClick={() => setSearchOpen(true)}
              className="grid h-10 w-10 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
            >
              <Search className="h-[18px] w-[18px]" />
            </button>
            <Link
              href="/notifications"
              aria-label={unread > 0 ? `Notifications, ${String(unread)} unread` : 'Notifications'}
              className="relative grid h-10 w-10 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
            >
              <Bell className="h-[18px] w-[18px]" />
              {unread > 0 ? (
                <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-rose-500 px-1 text-[9px] font-semibold text-white">
                  {unread > 9 ? '9+' : unread}
                </span>
              ) : null}
            </Link>

            <div className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={avatarOpen}
                onClick={() => setAvatarOpen((open) => !open)}
                className="flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white p-1 pr-2.5 text-sm transition hover:bg-slate-50 sm:pr-3"
              >
                <span className="grid h-8 w-8 place-items-center rounded-full bg-[#0B1B29] text-[11px] font-semibold text-white">
                  {initials(name)}
                </span>
                <span className="hidden max-w-[96px] truncate text-[13px] font-semibold text-slate-800 sm:block">
                  {name.split(' ')[0]}
                </span>
              </button>
              {avatarOpen ? (
                <>
                  <button
                    type="button"
                    aria-label="Close account menu"
                    className="fixed inset-0 z-30 cursor-default"
                    onClick={() => setAvatarOpen(false)}
                  />
                  <div
                    role="menu"
                    className="absolute right-0 z-40 mt-2 w-60 overflow-hidden rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl"
                  >
                    <div className="border-b border-slate-100 px-3 py-2.5">
                      <p className="truncate text-sm font-semibold text-slate-900">{name}</p>
                      <p className="truncate text-xs text-slate-600">{email}</p>
                    </div>
                    <Link
                      role="menuitem"
                      href="/profile"
                      className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                    >
                      <ShieldCheck className="h-4 w-4 text-slate-600" /> Profile & settings
                    </Link>
                    <Link
                      role="menuitem"
                      href="/onboarding"
                      className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                    >
                      <ShieldCheck className="h-4 w-4 text-slate-600" /> Identity & onboarding
                    </Link>
                    <Link
                      role="menuitem"
                      href="/transactions"
                      className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                    >
                      <ArrowLeftRight className="h-4 w-4 text-slate-600" /> Receipts & statements
                    </Link>
                    <Link
                      role="menuitem"
                      href="/settings"
                      className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                    >
                      <Settings className="h-4 w-4 text-slate-600" /> Settings
                    </Link>
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setAvatarOpen(false);
                        setSignOutOpen(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-rose-600 hover:bg-rose-50"
                    >
                      <LogOut className="h-4 w-4" /> Sign out
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>

        {mobileOpen ? (
          <nav aria-label="Mobile" className="border-t border-slate-100 bg-white px-4 py-3 lg:hidden">
            <div className="grid gap-1">
              {NAV.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive(pathname, item.href) ? 'page' : undefined}
                  className={cn(
                    'rounded-lg px-3 py-2.5 text-sm font-medium',
                    isActive(pathname, item.href)
                      ? 'bg-sky-50 text-[#155A94]'
                      : 'text-slate-600 hover:bg-slate-50',
                  )}
                >
                  {item.label}
                </Link>
              ))}
              <Link href="/onboarding" className="rounded-lg px-3 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">
                Onboarding & KYC
              </Link>
              <Link href="/notifications" className="rounded-lg px-3 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">
                Notifications {unread > 0 ? `(${unread})` : ''}
              </Link>
              <Link href="/profile" className="rounded-lg px-3 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">
                Profile & settings
              </Link>
              <Link href="/transactions" className="rounded-lg px-3 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">
                Receipts & statements
              </Link>
            </div>
          </nav>
        ) : null}
      </header>

      <main id="main" className="page-shell py-7 pb-16 sm:py-8">
        {children}
      </main>

      <Modal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        title="Search PaySplit"
        description="Jump to a page or workflow."
        size="sm"
      >
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-600" />
          <input
            autoFocus
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && filteredCommands[0]) {
                router.push(filteredCommands[0].href);
                setSearchOpen(false);
              }
            }}
            aria-label="Search pages"
            placeholder="Search dashboard, transactions, rules…"
            className="h-11 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
          />
        </div>
        <div className="mt-3 max-h-72 space-y-1 overflow-y-auto">
          {filteredCommands.length === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-slate-600">No matching pages.</p>
          ) : (
            filteredCommands.map((command) => (
              <button
                key={command.href}
                type="button"
                onClick={() => {
                  router.push(command.href);
                  setSearchOpen(false);
                  setSearchText('');
                }}
                className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-slate-700 hover:bg-slate-50"
              >
                <command.icon aria-hidden="true" className="h-4 w-4 text-slate-600" />
                {command.label}
              </button>
            ))
          )}
        </div>
      </Modal>

      <Modal
        open={signOutOpen}
        onClose={() => setSignOutOpen(false)}
        title="Sign out of Paysplit?"
        description="If you sign out You'll need to sign in again to access your account."
        size="sm"
      >
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={() => setSignOutOpen(false)}>
            Cancel
          </Button>
          <Button
            onClick={async () => {
              setSignOutOpen(false);
              await signOut();
              router.replace('/');
            }}
          >
            Sign out
          </Button>
        </div>
        {!clerkEnabled ? (
          <p className="mt-4 text-center text-[11px] text-slate-600">
            Local token mode: signing out clears the token stored in this browser.
          </p>
        ) : null}
      </Modal>

      {unread > 0 && pathname !== '/notifications' ? (
        <span className="sr-only" role="status">
          You have {unread} unread notifications.
        </span>
      ) : null}
    </div>
  );
}
