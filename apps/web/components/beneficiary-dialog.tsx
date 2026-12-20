'use client';

import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Beneficiary } from '@paysplit/api-client';
import { useApi } from './providers';
import { useToast } from './toast';
import { Button, Field, Input, Modal, Select } from './ui';

const addSchema = z.object({
  bankCode: z.string().min(1, 'Choose a bank'),
  accountNumber: z.string().trim().regex(/^\d{10}$/, 'Enter a 10-digit account number'),
  label: z.string().trim().min(2, 'Give this recipient a name').max(60, 'Keep it under 60 characters'),
});
type AddValues = z.infer<typeof addSchema>;

const editSchema = z.object({
  label: z.string().trim().min(2, 'Give this recipient a name').max(60, 'Keep it under 60 characters'),
});
type EditValues = z.infer<typeof editSchema>;

export function BeneficiaryDialog({
  open,
  onClose,
  beneficiary,
}: {
  open: boolean;
  onClose: () => void;
  beneficiary?: Beneficiary | null;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [resolved, setResolved] = useState<string | null>(null);

  const banksQuery = useQuery({
    queryKey: ['banks'],
    queryFn: () => api.listBanks(),
    enabled: open && !beneficiary,
    staleTime: 60 * 60 * 1000,
  });

  const addForm = useForm<AddValues>({
    resolver: zodResolver(addSchema),
    defaultValues: { bankCode: '', accountNumber: '', label: '' },
  });
  const editForm = useForm<EditValues>({
    resolver: zodResolver(editSchema),
    defaultValues: { label: '' },
  });

  useEffect(() => {
    if (!open) return;
    addForm.reset({ bankCode: '', accountNumber: '', label: '' });
    editForm.reset({ label: beneficiary?.label ?? '' });
    setResolved(null);
  }, [open, beneficiary, addForm, editForm]);

  const createMutation = useMutation({
    mutationFn: (values: AddValues) => api.createBeneficiary(values),
    onSuccess: (created) => {
      setResolved(created.resolvedAccountName);
      toast({
        title: 'Recipient added',
        description: `${created.label} resolved to ${created.resolvedAccountName}.`,
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['beneficiaries'] });
      void queryClient.invalidateQueries({ queryKey: ['checklist'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['profile'] });
      onClose();
    },
    onError: (error) => {
      toast({
        title: 'Could not add recipient',
        description: error instanceof Error ? error.message : 'Check the account details and try again.',
        variant: 'error',
      });
    },
  });

  const editMutation = useMutation({
    mutationFn: (values: EditValues) => api.updateBeneficiary(beneficiary?.id as string, values),
    onSuccess: () => {
      toast({ title: 'Recipient updated', variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['beneficiaries'] });
      void queryClient.invalidateQueries({ queryKey: ['rules'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['transactions'] });
      onClose();
    },
    onError: (error) => {
      toast({
        title: 'Could not update recipient',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'error',
      });
    },
  });

  const banks = banksQuery.data ?? [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={beneficiary ? 'Edit Recipient' : 'Add Recipient/Beneficiary'}
      description={
        beneficiary
          ? 'Update how this recipient appears in your rules and history.'
          : 'We resolve the account name with the bank before saving.'
      }
      size="md"
    >
      {beneficiary ? (
        <form onSubmit={editForm.handleSubmit((values) => editMutation.mutate(values))} noValidate>
          <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4 text-xs text-slate-600">
            <p className="font-medium text-slate-800">{beneficiary.resolvedAccountName}</p>
            <p className="mt-1">
              {beneficiary.bankName} · {beneficiary.maskedAccountNumber}
            </p>
          </div>
          <div className="mt-4">
            <Field label="Recipient label *" error={editForm.formState.errors.label?.message} htmlFor="beneficiary-edit-label">
              <Input id="beneficiary-edit-label" {...editForm.register('label')} />
            </Field>
          </div>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={editMutation.isPending}>
              Save changes
            </Button>
          </div>
        </form>
      ) : (
        <form onSubmit={addForm.handleSubmit((values) => createMutation.mutate(values))} noValidate>
          <div className="space-y-4">
            <Field label="Bank Name *" error={addForm.formState.errors.bankCode?.message} htmlFor="beneficiary-bank">
              <Select id="beneficiary-bank" {...addForm.register('bankCode')} disabled={banksQuery.isLoading}>
                <option value="">{banksQuery.isLoading ? 'Loading banks…' : 'Select a bank'}</option>
                {banks.map((bank) => (
                  <option key={bank.code} value={bank.code}>
                    {bank.name}
                  </option>
                ))}
              </Select>
            </Field>
            {banksQuery.isError ? (
              <p role="alert" className="text-xs text-rose-600">
                Could not load the bank list. Close and try again.
              </p>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Account Number (10 Digits)"
                error={addForm.formState.errors.accountNumber?.message}
                htmlFor="beneficiary-account"
              >
                <Input
                  id="beneficiary-account"
                  inputMode="numeric"
                  placeholder="e.g 1234567898"
                  maxLength={10}
                  autoComplete="off"
                  {...addForm.register('accountNumber')}
                />
              </Field>
              <Field label="Recipient name *" error={addForm.formState.errors.label?.message} htmlFor="beneficiary-label">
                <Input id="beneficiary-label" placeholder="e.g Funke Adebayo" {...addForm.register('label')} />
              </Field>
            </div>
            {resolved ? (
              <p className="text-xs font-medium text-emerald-700">✓ {resolved}</p>
            ) : (
              <p className="text-[11px] leading-relaxed text-slate-600">
                Account names are resolved with HePaid when you save. Only the last four digits are shown afterwards.
                Test mode confirms the sandbox test account: Access Bank (044), account 0123456789.
              </p>
            )}
          </div>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={createMutation.isPending}>
              Add beneficiary
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
