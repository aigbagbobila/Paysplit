'use client';

import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Wallet, WalletType } from '@paysplit/api-client';
import { useApi } from './providers';
import { useToast } from './toast';
import { Button, Field, Input, Modal, Select } from './ui';
import { koboToNairaInput, parseNairaToKobo, WALLET_ACCENTS } from '@/lib/format';

const schema = z.object({
  name: z.string().trim().min(2, 'Give your wallet a name').max(60, 'Keep it under 60 characters'),
  type: z.enum(['SAVINGS', 'BILLS', 'GOAL']),
  purpose: z.string().trim().max(120, 'Keep the purpose under 120 characters').optional(),
  targetNaira: z.string().optional(),
  noTarget: z.boolean().optional(),
});

type FormValues = z.infer<typeof schema>;

const TYPE_LABEL: Record<WalletType, string> = {
  SAVINGS: 'Savings',
  BILLS: 'Bills',
  GOAL: 'Goal',
};

export function WalletDialog({
  open,
  onClose,
  wallet,
}: {
  open: boolean;
  onClose: () => void;
  wallet?: Wallet | null;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [accent, setAccent] = useState(0);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setError,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', type: 'SAVINGS', purpose: '', targetNaira: '', noTarget: false },
  });

  useEffect(() => {
    if (!open) return;
    reset({
      name: wallet?.name ?? '',
      type: wallet?.type ?? 'SAVINGS',
      purpose: wallet?.purpose ?? '',
      targetNaira: wallet?.targetKobo ? koboToNairaInput(wallet.targetKobo) : '',
      noTarget: wallet ? wallet.targetKobo === null : false,
    });
    setAccent(0);
  }, [open, wallet, reset]);

  const noTarget = watch('noTarget');

  const mutation = useMutation({
    mutationFn: async (values: FormValues) => {
      let targetKobo: string | null = null;
      if (!values.noTarget && values.targetNaira?.trim()) {
        const parsed = parseNairaToKobo(values.targetNaira);
        if (!parsed || BigInt(parsed) <= 0n) {
          setError('targetNaira', { message: 'Enter a valid amount greater than zero.' });
          throw new Error('Enter a valid target amount.');
        }
        targetKobo = parsed;
      }
      const input = {
        name: values.name.trim(),
        type: values.type,
        purpose: values.purpose?.trim() || null,
        targetKobo,
      };
      return wallet ? api.updateWallet(wallet.id, input) : api.createWallet(input);
    },
    onSuccess: () => {
      toast({
        title: wallet ? 'Wallet updated' : 'Wallet created',
        description: wallet ? 'Your changes are saved.' : 'New allocations will start flowing to it on the next split.',
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['wallets'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['checklist'] });
      void queryClient.invalidateQueries({ queryKey: ['collection'] });
      void queryClient.invalidateQueries({ queryKey: ['transactions'] });
      onClose();
    },
    onError: (error) => {
      toast({
        title: wallet ? 'Could not update wallet' : 'Could not create wallet',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'error',
      });
    },
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={wallet ? 'Edit Wallet' : 'Create New Wallet'}
      description={wallet ? 'Update the name, category or target for this wallet.' : 'Give this pocket of money a clear job.'}
      size="md"
    >
      <form onSubmit={handleSubmit((values) => mutation.mutate(values))} noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Wallet Name *" error={errors.name?.message} htmlFor="wallet-name">
            <Input id="wallet-name" placeholder="e.g Children school fees" {...register('name')} />
          </Field>
          <Field label="Select Category" error={errors.type?.message} htmlFor="wallet-type">
            <Select id="wallet-type" {...register('type')}>
              {Object.entries(TYPE_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Purpose (optional)" error={errors.purpose?.message} htmlFor="wallet-purpose">
            <Input id="wallet-purpose" placeholder="e.g Rent, travel, emergency" {...register('purpose')} />
          </Field>
          <Field label="Budget Target Amount (₦)" error={errors.targetNaira?.message} htmlFor="wallet-target">
            <Input
              id="wallet-target"
              placeholder="e.g 1,500,000"
              inputMode="decimal"
              disabled={noTarget}
              {...register('targetNaira')}
            />
          </Field>
          <div className="sm:col-span-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
              <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-[#1C77BE]" {...register('noTarget')} />
              No Targeted Amount
            </label>
          </div>
          <Field label="Accent Color (visual)" className="sm:col-span-2">
            <div className="flex flex-wrap gap-2">
              {WALLET_ACCENTS.map((item, index) => (
                <button
                  key={item.name}
                  type="button"
                  onClick={() => setAccent(index)}
                  aria-pressed={accent === index}
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                    accent === index ? 'border-slate-400 bg-slate-50' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <span className={`h-4 w-4 rounded-full ${item.icon}`} />
                  {item.name}
                </button>
              ))}
            </div>
          </Field>
        </div>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          <Button type="button" variant="outline" className="sm:min-w-[160px]" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={mutation.isPending} className="sm:min-w-[200px]">
            {wallet ? 'Save changes' : 'Create Wallet'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
