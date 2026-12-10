import { z } from 'zod';

export const updateSettingsSchema = z
  .object({
    fullName: z.string().trim().min(1).max(100).nullable().optional(),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9]{7,15}$/, 'phone must be 7–15 digits, optionally with +')
      .nullable()
      .optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one setting',
  });

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;
