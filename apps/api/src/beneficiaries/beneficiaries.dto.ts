import { z } from 'zod';

export const createBeneficiarySchema = z.object({
  bankCode: z.string().regex(/^\d{3,6}$/, 'bankCode must be a 3–6 digit bank code'),
  accountNumber: z.string().regex(/^\d{10}$/, 'accountNumber must be 10 digits'),
  label: z.string().trim().min(1).max(60).optional(),
});

export type CreateBeneficiaryInput = z.infer<typeof createBeneficiarySchema>;

export const updateBeneficiarySchema = z.object({
  label: z.string().trim().min(1).max(60),
});

export type UpdateBeneficiaryInput = z.infer<typeof updateBeneficiarySchema>;
