import { z } from 'zod';

export const provisionCollectionSchema = z.object({
  idType: z.enum(['BVN', 'NIN']),
  idNumber: z.string().regex(/^\d{11}$/, 'must be an 11-digit BVN or NIN'),
});

export type ProvisionCollectionInput = z.infer<typeof provisionCollectionSchema>;

const walletTypeSchema = z.enum(['SAVINGS', 'BILLS', 'GOAL']);

const targetKobo = z
  .string()
  .regex(/^\d{1,15}$/, 'targetKobo must be a whole number of kobo')
  .transform((value) => BigInt(value))
  .refine((value) => value > 0n, 'targetKobo must be positive');

const walletName = z.string().trim().min(1, 'name is required').max(60, 'name is too long');
const walletPurpose = z.string().trim().max(160, 'purpose is too long').nullable().optional();

export const createSavingsWalletSchema = z.object({
  name: walletName,
  type: walletTypeSchema.default('SAVINGS'),
  purpose: walletPurpose,
  targetKobo: targetKobo.nullable().optional(),
});

export type CreateSavingsWalletInput = z.infer<typeof createSavingsWalletSchema>;

export const updateSavingsWalletSchema = z
  .object({
    name: walletName.optional(),
    type: walletTypeSchema.optional(),
    purpose: walletPurpose,
    targetKobo: targetKobo.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one wallet field',
  });

export type UpdateSavingsWalletInput = z.infer<typeof updateSavingsWalletSchema>;

/** Backwards-compatible name-only schema. */
export const savingsWalletNameSchema = z.object({ name: walletName });
export type SavingsWalletNameInput = z.infer<typeof savingsWalletNameSchema>;
