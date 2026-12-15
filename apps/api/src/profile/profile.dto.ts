import { z } from 'zod';

const koboString = z
  .string()
  .regex(/^\d{1,15}$/, 'expectedSalaryKobo must be a whole number of kobo')
  .transform((value) => BigInt(value))
  .refine((value) => value > 0n, 'expectedSalaryKobo must be positive');

export const updateProfileSchema = z
  .object({
    fullName: z.string().trim().min(1).max(100).nullable().optional(),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9]{7,15}$/, 'phone must be 7–15 digits, optionally with +')
      .nullable()
      .optional(),
    employerName: z.string().trim().min(1).max(120).nullable().optional(),
    expectedSalaryKobo: koboString.nullable().optional(),
    expectedPayday: z.number().int().min(1).max(28).nullable().optional(),
    verificationCountry: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/, 'verificationCountry must be a 2-letter ISO code')
      .transform((value) => value.toUpperCase())
      .nullable()
      .optional(),
    verificationLocation: z.string().trim().min(1).max(120).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one profile field',
  });

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
