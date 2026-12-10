import { z } from 'zod';

const DATA_URI_PREFIX = /^data:image\/(?:jpeg|jpg|png);base64,/i;
const BASE64_BODY = /^[A-Za-z0-9+/]+={0,2}$/;

export const kycSubmissionSchema = z.object({
  idType: z.enum(['BVN', 'NIN']),
  idNumber: z.string().regex(/^\d{11}$/, 'must be an 11-digit BVN or NIN'),
  selfieImage: z
    .string()
    .min(1_000, 'selfie is missing or too small')
    .max(6_000_000, 'selfie is too large')
    .transform((value) => value.replace(DATA_URI_PREFIX, '').replace(/\s/g, ''))
    .refine((value) => BASE64_BODY.test(value), 'selfie must be base64-encoded image data'),
});

export type KycSubmission = z.infer<typeof kycSubmissionSchema>;
