import { z } from 'zod';

const dateString = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), 'must be an ISO date')
  .transform((value) => new Date(value));

export const listTransactionsSchema = z
  .object({
    type: z.enum(['PAY_IN', 'TRANSFER', 'SAVINGS_ALLOCATION']).optional(),
    status: z.string().trim().max(30).optional(),
    from: dateString.optional(),
    to: dateString.optional(),
    destinationType: z.enum(['WALLET', 'BENEFICIARY']).optional(),
    destinationId: z.string().uuid().optional(),
    cursor: z.string().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .refine(
    (value) => !value.destinationId || Boolean(value.destinationType),
    'destinationType is required when destinationId is set',
  )
  .refine(
    (value) => !value.from || !value.to || value.from.getTime() <= value.to.getTime(),
    'from must be before to',
  );

export type ListTransactionsInput = z.infer<typeof listTransactionsSchema>;
