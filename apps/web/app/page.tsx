const steps = [
  {
    title: 'Salary lands once',
    body: 'Your employer pays into your dedicated PaySplit account number, just like any other bank transfer.',
  },
  {
    title: 'Rules do the rest',
    body: 'Fixed amounts and percentages go to savings and beneficiaries the moment the credit clears.',
  },
  {
    title: 'Every kobo is traceable',
    body: 'A double-entry ledger records each movement, with a receipt you can download.',
  },
];

export default function HomePage() {
  return (
    <div className="min-h-screen">
      <header className="border-b border-border/70">
        <div className="container flex h-16 items-center justify-between">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="grid h-8 w-8 place-items-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground"
            >
              P
            </span>
            <span className="text-lg font-semibold tracking-tight">PaySplit</span>
          </div>
          <span className="rounded-full bg-accent px-3 py-1 text-xs font-medium text-accent-foreground">
            Sandbox
          </span>
        </div>
      </header>

      <main id="main" className="container">
        <section className="py-20 sm:py-28">
          <p className="text-sm font-medium uppercase tracking-widest text-primary">
            Salary automation
          </p>
          <h1 className="mt-4 max-w-3xl text-4xl font-semibold leading-tight tracking-tight sm:text-6xl">
            Your salary, split the way you planned it.
          </h1>
          <p className="mt-6 max-w-xl text-lg text-muted-foreground">
            Set percentages and fixed amounts once. Every pay cycle, PaySplit moves money into
            savings and the people you support, and leaves the rest where you can see it.
          </p>
        </section>

        <section aria-label="How PaySplit works" className="grid gap-4 pb-24 sm:grid-cols-3">
          {steps.map((step, index) => (
            <article key={step.title} className="rounded-lg border border-border bg-card p-6">
              <span className="text-xs font-medium text-muted-foreground">
                Step {index + 1}
              </span>
              <h2 className="mt-3 text-lg font-semibold">{step.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
            </article>
          ))}
        </section>
      </main>

      <footer className="border-t border-border/70">
        <div className="container flex flex-col gap-2 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>PaySplit runs in test mode. No real money moves.</p>
          <p>Lagos, Nigeria</p>
        </div>
      </footer>
    </div>
  );
}
