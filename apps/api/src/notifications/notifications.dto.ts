import { z } from 'zod';

export const notificationPreferencesSchema = z
  .object({
    splitCompleted: z.boolean().optional(),
    transferFailed: z.boolean().optional(),
    kycResult: z.boolean().optional(),
    payInReceived: z.boolean().optional(),
    ruleChanged: z.boolean().optional(),
    emailEnabled: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one preference',
  });

export type NotificationPreferencesInput = z.infer<typeof notificationPreferencesSchema>;
