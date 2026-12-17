import Link from 'next/link';
import {
  ArrowRight,
  BellRing,
  CheckCircle2,
  ShieldCheck,
  Split,
  Wallet,
} from 'lucide-react';
import { Logo } from '@/components/logo';

function StoreBadge({ kind }: { kind: 'apple' | 'google' }) {
  return (
    <a
      href="#waitlist"
      className="inline-flex items-center gap-3 rounded-xl bg-[#0B1118] px-4 py-2.5 text-white ring-1 ring-white/15 transition hover:bg-[#111A24]"
      aria-label={kind === 'apple' ? 'Download on the App Store' : 'Download on Google Play'}
    >
      {kind === 'apple' ? (
        <svg viewBox="0 0 24 24" className="h-6 w-6 fill-current" aria-hidden="true">
          <path d="M16.7 12.8c0-2.2 1.8-3.3 1.9-3.4-1-1.5-2.6-1.7-3.2-1.7-1.4-.1-2.7.8-3.4.8-.7 0-1.8-.8-3-.8-1.5 0-3 .9-3.8 2.3-1.6 2.8-.4 6.9 1.2 9.2.8 1.1 1.7 2.3 2.9 2.3 1.2 0 1.6-.8 3.1-.8 1.5 0 1.8.8 3.1.7 1.3 0 2.1-1.1 2.9-2.2.9-1.3 1.3-2.6 1.3-2.7-.1 0-2.9-1.1-3-4.3zM14.5 5.8c.7-.8 1.1-2 1-3.2-1 .1-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 3 1.1.1 2.2-.5 2.9-1.3z" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
          <path fill="#34A853" d="M3.6 2.3 13.8 12 3.6 21.7c-.4-.3-.6-.8-.6-1.4V3.7c0-.6.2-1.1.6-1.4z" />
          <path fill="#4285F4" d="m16.6 9.2-2.8 2.8L3.6 2.3c.4-.3.9-.3 1.5 0l11.5 6.9z" />
          <path fill="#FBBC04" d="m16.6 14.8-2.8-2.8 2.8-2.8 3.7 2.2c1 .6 1 1.6 0 2.2l-3.7 1.2z" />
          <path fill="#EA4335" d="M3.6 21.7 13.8 12l2.8 2.8-11.5 6.9c-.6.3-1.1.3-1.5 0z" />
        </svg>
      )}
      <span className="leading-tight">
        <span className="block text-[10px] font-normal text-white/70">
          {kind === 'apple' ? 'Download on the' : 'Download on the'}
        </span>
        <span className="block text-[15px] font-semibold">
          {kind === 'apple' ? 'App Store' : 'Google play'}
        </span>
      </span>
    </a>
  );
}

function LaptopPreview() {
  return (
    <div className="relative mx-auto w-full max-w-[650px]">
      <div
        aria-hidden="true"
        className="absolute -inset-10 rounded-full bg-[#1C77BE]/20 blur-3xl"
      />
      <div className="relative rounded-[22px] border border-white/15 bg-[#111820] p-2 shadow-[0_40px_100px_-20px_rgba(0,0,0,0.8)]">
        <div className="overflow-hidden rounded-[14px] bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
            <Logo className="scale-90 origin-left" />
            <div className="hidden items-center gap-5 text-[9px] font-medium text-slate-600 sm:flex">
              <span className="border-b-2 border-[#2F9BEF] pb-1 text-slate-900">Dashboard</span>
              <span>Transactions</span>
              <span>Destination</span>
              <span>Split Rules</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-4 w-4 rounded-full bg-slate-100" />
              <span className="grid h-5 w-5 place-items-center rounded-full bg-amber-100 text-[7px] font-bold text-amber-800">
                P
              </span>
              <span className="text-[8px] font-medium text-slate-600">Paul</span>
            </div>
          </div>
          <div className="bg-[#0C1B27] px-4 pb-3 pt-4 text-white">
            <p className="text-[13px] font-medium">Good Afternoon, Paul!</p>
            <p className="mt-0.5 text-[7px] text-white/50">Saturday, December 29th, 2025</p>
          </div>
          <div className="grid grid-cols-4 gap-2 px-4 py-3">
            <div className="rounded-lg bg-[#F5F9FD] p-2">
              <p className="text-[7px] text-slate-600">Unallocated Balance</p>
              <p className="mt-1 text-[12px] font-semibold text-slate-900">₦850,000</p>
              <p className="mt-0.5 text-[6px] text-slate-600">Direct deposit into access Bank PLC</p>
            </div>
            <div className="rounded-lg border border-slate-100 p-2">
              <p className="text-[7px] text-slate-600">Split Allocation</p>
              <p className="mt-1 text-[12px] font-semibold text-slate-900">₦612,500</p>
              <p className="mt-0.5 text-[6px] text-emerald-500">↗ 12% from last salary</p>
            </div>
            <div className="rounded-lg border border-slate-100 p-2">
              <p className="text-[7px] text-slate-600">Total in Vaults</p>
              <p className="mt-1 text-[12px] font-semibold text-slate-900">₦1,610,000</p>
              <p className="mt-0.5 text-[6px] text-slate-600">Active Vaults</p>
            </div>
            <div className="rounded-lg border border-slate-100 p-2">
              <p className="text-[7px] text-slate-600">Next Split Run</p>
              <p className="mt-1 text-[12px] font-semibold text-slate-900">Nov 25, 2026</p>
              <p className="mt-0.5 text-[6px] text-rose-400">Fixed Status</p>
            </div>
          </div>
          <div className="grid grid-cols-[1.5fr_1fr] gap-3 px-4 pb-4">
            <div className="rounded-lg border border-slate-100 p-3">
              <div className="flex items-center justify-between">
                <p className="text-[8px] font-semibold text-slate-800">
                  Salary Allocation & Split Cash Flow
                </p>
                <p className="text-[8px] font-semibold text-slate-900">₦850,000</p>
              </div>
              <div className="mt-4 flex h-24 items-end gap-2">
                {[36, 58, 44, 40, 72, 82, 38, 48, 64, 54, 42, 68].map((height, index) => (
                  <div key={index} className="flex flex-1 flex-col justify-end gap-0.5">
                    <div
                      className={index === 5 ? 'rounded-t-sm bg-[#1C77BE]' : 'rounded-t-sm bg-slate-200'}
                      style={{ height: `${height}%` }}
                    />
                    <div
                      className={index === 5 ? 'h-2 rounded-b-sm bg-[#0B1B29]' : 'h-1.5 rounded-b-sm bg-slate-100'}
                    />
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 p-3">
              <p className="text-[8px] font-semibold text-slate-800">Salary Partition</p>
              <div className="mt-3 flex items-center justify-center gap-3">
                <div className="relative h-20 w-20">
                  <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
                    <circle cx="50" cy="50" r="36" fill="none" stroke="#E2E8F0" strokeWidth="10" />
                    <circle
                      cx="50"
                      cy="50"
                      r="36"
                      fill="none"
                      stroke="#2F9BEF"
                      strokeWidth="10"
                      strokeDasharray="145 226"
                      strokeLinecap="round"
                    />
                    <circle
                      cx="50"
                      cy="50"
                      r="36"
                      fill="none"
                      stroke="#0B1B29"
                      strokeWidth="10"
                      strokeDasharray="48 226"
                      strokeDashoffset="-150"
                      strokeLinecap="round"
                    />
                  </svg>
                  <div className="absolute inset-0 grid place-items-center text-center">
                    <div>
                      <p className="text-[6px] text-slate-600">Total</p>
                      <p className="text-[9px] font-semibold text-slate-900">₦237,500</p>
                    </div>
                  </div>
                </div>
              </div>
              <div className="mt-3 flex justify-between text-[6px] text-slate-600">
                <span>● Savings 20%</span>
                <span>● Transfers 80%</span>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-[1.6fr_1fr] gap-3 border-t border-slate-100 px-4 py-3">
            <div>
              <p className="text-[8px] font-semibold text-slate-800">Recent Activity & Splits</p>
              <div className="mt-2 space-y-1.5">
                {[
                  ['PAY-20261025-9901', 'Dec Trip Fund Wallet', 'Savings', '-₦850,000'],
                  ['PAY-20261025-9901', 'Funkе Adebayo', 'Food & Drinks', '-₦150,000'],
                  ['PAY-20261025-9901', 'Emergency Buffer', 'Emergency', '-₦850,000'],
                ].map(([ref = '', name = '', category = '', amount = '']) => (
                  <div key={ref + name} className="flex items-center gap-2 rounded-md bg-slate-50/70 px-2 py-1.5">
                    <span className="h-3 w-3 rounded-full bg-sky-100" />
                    <span className="text-[6px] text-slate-600">{ref}</span>
                    <span className="flex-1 truncate text-[7px] font-medium text-slate-800">{name}</span>
                    <span className="rounded bg-slate-100 px-1 py-0.5 text-[6px] text-slate-600">{category}</span>
                    <span className="text-[7px] font-medium text-slate-900">{amount}</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <p className="text-[8px] font-semibold text-slate-800">My Wallets</p>
              <div className="mt-2 space-y-1.5">
                {['Dec Trip Fund', 'Emergency Buffer', 'Wealth Pocket'].map((name, index) => (
                  <div key={name} className="flex items-center gap-2 rounded-md border border-slate-100 px-2 py-1.5">
                    <span
                      className={`h-5 w-5 rounded-md ${['bg-emerald-500', 'bg-orange-500', 'bg-violet-500'][index]}`}
                    />
                    <span className="flex-1 text-[7px] font-medium text-slate-800">{name}</span>
                    <span className="text-[7px] font-semibold text-slate-900">₦220,000</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="mx-auto h-3 w-[92%] rounded-b-[24px] border-x border-b border-white/10 bg-gradient-to-b from-[#30363d] to-[#161b22]" />
      <div className="mx-auto h-1 w-[30%] rounded-b-lg bg-[#0b0f14]" />
    </div>
  );
}

const features = [
  {
    icon: Split,
    title: 'Rules that run themselves',
    body: 'Set fixed amounts or percentages once. Every salary is split by priority the moment it lands — rent, family, savings and the rest.',
  },
  {
    icon: Wallet,
    title: 'Vaults with real targets',
    body: 'Create named wallets for bills, emergencies and goals. Track progress against each target, kobo by kobo.',
  },
  {
    icon: ShieldCheck,
    title: 'Ledger-grade clarity',
    body: 'Every movement is recorded in a double-entry ledger. Download receipts, statements and a full transaction history whenever you need.',
  },
  {
    icon: BellRing,
    title: 'Quietly in the loop',
    body: 'Get a clear notification when salary lands, when a split completes and if a payout needs attention.',
  },
];

const steps = [
  {
    title: 'Verify your identity',
    body: 'Confirm your BVN or NIN with a quick liveness check. Your details are never stored.',
  },
  {
    title: 'Add your salary account',
    body: 'We reserve a dedicated account number in your name. Ask your employer to pay your salary there.',
  },
  {
    title: 'Build your split rules',
    body: 'Choose who and what gets funded first, preview the split on your salary and save.',
  },
  {
    title: 'Salary day runs itself',
    body: 'When your salary lands, PaySplit moves the money and leaves the remainder safe in your collection account.',
  },
];

export default function HomePage() {
  return (
    <div className="min-h-screen overflow-x-hidden bg-[#030A10] text-white">
      <header className="relative z-20 border-b border-white/5">
        <div className="page-shell flex h-[72px] items-center justify-between">
          <Link href="/" aria-label="PaySplit home">
            <Logo light />
          </Link>
          <nav aria-label="Main navigation" className="hidden items-center gap-7 text-sm text-white/85 md:flex">
            <a className="transition hover:text-white" href="#about">
              About PaySplit
            </a>
            <a className="transition hover:text-white" href="#blog">
              Blog
            </a>
            <a className="transition hover:text-white" href="#contact">
              Contact
            </a>
          </nav>
          <div className="flex items-center gap-3 sm:gap-5">
            <Link href="/sign-in" className="inline-flex items-center gap-1.5 text-sm text-white/90 transition hover:text-white">
              Login <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
            <Link
              href="/sign-up"
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#1C77BE] px-4 text-sm font-medium text-white shadow-lg shadow-sky-500/20 transition hover:bg-[#165F9C]"
            >
              Get Started <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </header>

      <main id="main">
        <section className="landing-grid relative overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-32 top-10 h-[520px] w-[520px] rounded-full bg-[#1C77BE]/20 blur-[120px]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -left-40 bottom-0 h-[420px] w-[420px] rounded-full bg-[#1C77BE]/15 blur-[100px]"
          />
          <div className="page-shell relative grid items-center gap-14 pb-16 pt-14 lg:grid-cols-[0.95fr_1.05fr] lg:gap-8 lg:pb-24 lg:pt-20">
            <div className="max-w-[560px]">
              <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-white/70">
                <span className="h-1.5 w-1.5 rounded-full bg-[#1C77BE]" />
                Test mode · no real money moves
              </p>
              <h1 className="text-balance text-[44px] font-medium leading-[1.04] tracking-[-0.035em] text-white sm:text-[58px] lg:text-[64px]">
                We automate salary partitions that ignite financial clarity.
              </h1>
              <p className="mt-6 max-w-lg text-base leading-relaxed text-white/65 sm:text-lg">
                One salary lands. Your rent, family support, savings and goals are funded automatically —
                with a clear record of every kobo.
              </p>
              <div className="mt-8 flex flex-wrap gap-3" id="waitlist">
                <StoreBadge kind="apple" />
                <StoreBadge kind="google" />
              </div>
              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-white/50">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-[#1C77BE]" />
                  Double-entry ledger
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-[#1C77BE]" />
                  BVN / NIN verification
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-[#1C77BE]" />
                  Downloadable receipts
                </span>
              </div>
            </div>
            <div className="lg:pl-2">
              <LaptopPreview />
            </div>
          </div>
        </section>

        <section id="about" className="relative border-y border-white/5 bg-[#06111A] py-16 sm:py-24">
          <div className="page-shell">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#1C77BE]">
                Financial clarity, by default
              </p>
              <h2 className="mt-3 text-3xl font-medium tracking-[-0.025em] text-white sm:text-4xl">
                Your salary should follow your plan — not your memory.
              </h2>
              <p className="mt-4 text-sm leading-relaxed text-white/60 sm:text-base">
                PaySplit sits between your salary and your spending. Set the plan once, and every payday
                executes it the same way, with every movement reconciled.
              </p>
            </div>
            <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {features.map((feature) => (
                <article
                  key={feature.title}
                  className="rounded-2xl border border-white/10 bg-white/[0.035] p-5 transition hover:border-[#2F9BEF]/40 hover:bg-white/[0.055]"
                >
                  <div className="grid h-10 w-10 place-items-center rounded-xl bg-[#1C77BE]/15 text-[#7DC3F8]">
                    <feature.icon aria-hidden="true" className="h-5 w-5" />
                  </div>
                  <h3 className="mt-4 font-semibold text-white">{feature.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-white/60">{feature.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="blog" className="py-16 sm:py-24">
          <div className="page-shell">
            <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-end">
              <div className="max-w-xl">
                <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#1C77BE]">
                  How it works
                </p>
                <h2 className="mt-3 text-3xl font-medium tracking-[-0.025em] text-white sm:text-4xl">
                  From salary to funded goals in four steps.
                </h2>
              </div>
              <Link
                href="/sign-up"
                className="inline-flex items-center gap-2 text-sm font-medium text-[#7DC3F8] transition hover:text-white"
              >
                Start with a test account <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </div>
            <ol className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
              {steps.map((step, index) => (
                <li key={step.title} className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                  <span className="grid h-8 w-8 place-items-center rounded-full border border-[#2F9BEF]/30 bg-[#1C77BE]/10 text-xs font-semibold text-[#7DC3F8]">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <h3 className="mt-4 font-semibold text-white">{step.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-white/60">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="contact" className="border-t border-white/5 bg-gradient-to-b from-[#06111A] to-[#030A10] py-16 sm:py-20">
          <div className="page-shell flex flex-col items-start justify-between gap-8 rounded-3xl border border-white/10 bg-[#0C1B27] p-8 sm:p-12 lg:flex-row lg:items-center">
            <div className="max-w-2xl">
              <h2 className="text-3xl font-medium tracking-[-0.025em] text-white sm:text-4xl">
                Give every payday a plan.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-white/60 sm:text-base">
                Try PaySplit in sandbox mode. Connect your test identity, add rules and watch a salary split
                into real ledger entries — without moving real money.
              </p>
            </div>
            <Link
              href="/sign-up"
              className="inline-flex h-12 shrink-0 items-center gap-2 rounded-xl bg-[#1C77BE] px-6 text-sm font-semibold text-white shadow-xl shadow-sky-500/20 transition hover:bg-[#165F9C]"
            >
              Get started free <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/5 py-8">
        <div className="page-shell flex flex-col gap-4 text-xs text-white/45 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <Logo light className="scale-90 origin-left" />
            <span>Test mode only. No real money moves.</span>
          </div>
          <div className="flex flex-wrap gap-5">
            <span>Lagos, Nigeria</span>
            <a href="#about" className="transition hover:text-white/80">
              About
            </a>
            <a href="mailto:hello@paysplit.app" className="transition hover:text-white/80">
              Contact
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
