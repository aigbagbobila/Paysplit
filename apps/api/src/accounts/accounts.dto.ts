import { z } from 'zod';

export const provisionCollectionSchema = z.object({
  idType: z.enum(['BVN', 'NIN']),
  idNumber: z.string().regex(/^\d{11}$/, 'must be an 11-digit BVN or NIN'),
});

export type ProvisionCollectionInput = z.infer<typeof provisionCollectionSchema>;

export const savingsWalletNameSchema = z.object({
  name: z.string().trim().min(1, 'name is required').max(60, 'name is too long'),
});

export type SavingsWalletNameInput = z.infer<typeof savingsWalletNameSchema>;
