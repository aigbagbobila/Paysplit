import { z } from 'zod';

const koboString = z
  .string()
  .regex(/^\d{1,15}$/, 'fixedAmountKobo must be a whole number of kobo')
  .transform((value) => BigInt(value));

const ruleDraftSchema = z
  .object({
    name: z.string().trim().min(1, 'name is required').max(60, 'name is too long'),
    kind: z.enum(['FIXED', 'PERCENT']),
    fixedAmountKobo: koboString.optional(),
    percentBps: z.number().int().min(1).max(10_000).optional(),
    destinationType: z.enum(['BENEFICIARY', 'SAVINGS']),
    beneficiaryId: z.string().uuid().optional(),
    savingsWalletId: z.string().uuid().optional(),
    enabled: z.boolean().default(true),
  })
  .superRefine((rule, ctx) => {
    if (rule.kind === 'FIXED' && rule.fixedAmountKobo === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fixedAmountKobo'],
        message: 'fixedAmountKobo is required for a fixed rule',
      });
    }
    if (rule.kind === 'PERCENT' && rule.percentBps === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['percentBps'],
        message: 'percentBps is required for a percentage rule',
      });
    }
    if (rule.destinationType === 'BENEFICIARY' && !rule.beneficiaryId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['beneficiaryId'],
        message: 'beneficiaryId is required for a beneficiary destination',
      });
    }
    if (rule.destinationType === 'SAVINGS' && !rule.savingsWalletId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['savingsWalletId'],
        message: 'savingsWalletId is required for a savings destination',
      });
    }
  });

export type RuleDraft = z.infer<typeof ruleDraftSchema>;

export const replaceRulesSchema = z.object({
  rules: z.array(ruleDraftSchema).min(1).max(20),
});

export type ReplaceRulesInput = z.infer<typeof replaceRulesSchema>;

export const previewRulesSchema = z.object({
  grossKobo: z
    .string()
    .regex(/^\d{1,15}$/, 'grossKobo must be a whole number of kobo')
    .transform((value) => BigInt(value))
    .refine((value) => value > 0n, 'grossKobo must be positive'),
  rules: z.array(ruleDraftSchema).min(1).max(20),
});

export type PreviewRulesInput = z.infer<typeof previewRulesSchema>;

export const scheduleSchema = z.object({
  dayOfMonth: z.number().int().min(1).max(28),
  enabled: z.boolean().default(true),
});

export type ScheduleInput = z.infer<typeof scheduleSchema>;
