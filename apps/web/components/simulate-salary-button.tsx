'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FlaskConical, Info } from 'lucide-react';
import { useApi, useAuthState } from './providers';
import { useToast } from './toast';
import { Button, Field, Input, Modal } from './ui';
import { formatKobo, koboToNairaInput, parseNairaToKobo } from '@/lib/format';

export function SimulateSalaryButton({
  defaultAmountKobo,
  dark = false,
}: {
  defaultAmountKobo?: string | null;
  dark?: boolean;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { isSignedIn } = useAuthState();

  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);

  const statusQuery = useQuery({
    queryKey: ['sandbox-status'],
    queryFn: () => api.getSandboxStatus(),
    enabled: isSignedIn,
    staleTime: 5 * 60_000,
    retry: false,
  });

  useEffect(() => {
    if (!open) return;
    setAmount(defaultAmountKobo ? koboToNairaInput(defaultAmountKobo) : '600000');
    setError(null);
  }, [open, defaultAmountKobo]);

  const simulateMutation = useMutation({
    mutationFn: (grossKobo: string) => api.simulateSalary(grossKobo),
    onSuccess: (result) => {
      setOpen(false);
      const description = result.duplicate
        ? 'That simulated credit already exists and was not added twice.'
        : result.ignored
          ? 'The simulated credit was ignored for this account.'
          : 'Demo only: no provider funds moved. If you have saved rules, the split runs automatically in a few seconds.';
      toast({
        title: result.payInId ? 'Simulated salary credit created' : 'Simulation returned no credit',
        description,
        variant: result.duplicate || result.ignored ? 'info' : 'success',
      });
      for (const key of [
        'dashboard',
        'transactions',
        'notifications',
        'collection',
        'profile',
        'wallets',
        'rules',
        'split-runs',
      ]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
    onError: (caught) => {
      setError(caught instanceof Error ? caught.message : 'Could not simulate a salary credit.');
    },
  });

  if (!isSignedIn || !statusQuery.data?.enabled) return null;

  const parsedKobo = amount.trim() ? parseNairaToKobo(amount) : null;

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className={
          dark
            ? 'h-9 border-white/15 bg-white/5 text-xs text-white/90 shadow-none hover:bg-white/10 hover:text-white'
            : undefined
        }
        onClick={() => setOpen(true)}
      >
        <FlaskConical aria-hidden="true" className="h-3.5 w-3.5" /> Simulate salary (demo)
      </Button>

      <Modal
        open={open}
        onClose={() => {
          if (!simulateMutation.isPending) setOpen(false);
        }}
        title="Simulate a salary credit (demo only)"
        description="Creates a synthetic pay-in so you can test the ledger and split flow without a real credit."
        size="sm"
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" disabled={simulateMutation.isPending} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={simulateMutation.isPending}
              onClick={() => {
                if (parsedKobo === null || BigInt(parsedKobo) <= 0n) {
                  setError('Enter a valid salary amount greater than zero.');
                  return;
                }
                setError(null);
                simulateMutation.mutate(parsedKobo);
              }}
            >
              <FlaskConical aria-hidden="true" className="h-4 w-4" /> Simulate credit
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div
            role="note"
            className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900"
          >
            <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <p className="leading-relaxed">
              <span className="font-semibold">Demo only.</span> No real money or provider funds
              move. This adds a labelled synthetic salary credit to your collection account and
              queues the same split path as a real credit. It is hidden when sandbox simulation
              is off.
            </p>
          </div>

          <Field
            label="Salary amount (₦)"
            htmlFor="simulate-amount"
            error={error ?? undefined}
            hint={
              parsedKobo && BigInt(parsedKobo) > 0n
                ? `Credit amount: ${formatKobo(parsedKobo)}`
                : 'Enter the amount to simulate.'
            }
          >
            <Input
              id="simulate-amount"
              inputMode="decimal"
              value={amount}
              placeholder="e.g. 600000"
              aria-invalid={Boolean(error)}
              onChange={(event) => {
                setAmount(event.target.value);
                setError(null);
              }}
            />
          </Field>

          <p className="text-[11px] leading-relaxed text-slate-600">
            A new synthetic reference is created for each simulation, so repeat runs act like new
            salary credits. Do not use this with real customer data.
          </p>
        </div>
      </Modal>
    </>
  );
}
