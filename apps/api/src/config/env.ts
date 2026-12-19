import { z } from 'zod';

/**
 * Env is validated once at boot and the process refuses to start on a bad
 * value. Error messages name the variable, never echo the secret.
 */
const kobo = z
  .coerce
  .bigint({ invalid_type_error: 'must be whole kobo' })
  .refine((value) => value >= 0n, 'must be non-negative');

const booleanFlag = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true');

/** Render treats blank env values as empty strings, so "" means "not set". */
const optionalString = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().optional(),
);

const optionalUrl = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().url().optional(),
);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

    API_PORT: z.coerce.number().int().min(1).max(65_535).default(3001),
    API_PUBLIC_URL: z.string().url().default('http://localhost:3001'),
    WEB_ORIGIN: z.string().url(),

    DATABASE_URL: z.string().url().startsWith('postgres', 'must be a postgres URL'),
    DIRECT_DATABASE_URL: z.string().url().startsWith('postgres', 'must be a postgres URL').optional(),

    CLERK_SECRET_KEY: z.string().min(10),
    /** Optional: the frontend API host is derived from this if CLERK_JWKS_URL/CLERK_ISSUER are unset. */
    CLERK_PUBLISHABLE_KEY: optionalString,
    CLERK_JWKS_URL: optionalUrl,
    CLERK_ISSUER: optionalUrl,
    CLERK_API_URL: z.string().url().default('https://api.clerk.com'),
    /** Comma-separated origins allowed in the token's `azp` claim. */
    CLERK_AUTHORIZED_PARTIES: z
      .string()
      .optional()
      .transform((value) =>
        value
          ? value
              .split(',')
              .map((party) => party.trim())
              .filter(Boolean)
          : [],
      ),

    HEPAID_BASE_URL: z.string().url(),
    HEPAID_SECRET_KEY: z
      .string()
      .startsWith('hp_test_', 'test mode only: use an hp_test_ key'),
    HEPAID_WEBHOOK_SECRET: z.string().startsWith('whsec_'),
    HEPAID_FEE_ESTIMATE_KOBO: kobo.default(5_000n),
    /** Stay below HePaid's documented 300 requests/minute per key. */
    HEPAID_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(300).default(240),
    HEPAID_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(4),

    DOJAH_BASE_URL: z.string().url(),
    DOJAH_APP_ID: z.string().min(1),
    DOJAH_SECRET_KEY: z.string().min(1),
    DOJAH_MATCH_THRESHOLD: z.coerce.number().int().min(50).max(100).default(80),

    SMTP_HOST: z.string().min(1),
    SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
    SMTP_USER: z.string().min(1),
    SMTP_PASS: z.string().min(1),
    SMTP_FROM: z.string().min(3),

    INTERNAL_TICK_SECRET: z.string().min(16),
    ENABLE_SANDBOX_SIMULATION: booleanFlag.default('false'),
    /** In-process worker loop for the Postgres job queue and maintenance jobs. */
    ENABLE_WORKERS: booleanFlag.default('true'),
    WORKER_INTERVAL_MS: z.coerce.number().int().min(500).max(300_000).default(3_000),
    /** How long processed/failed operational rows are kept before cleanup. */
    WEBHOOK_EVENT_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    JOB_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(7),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && !env.DIRECT_DATABASE_URL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DIRECT_DATABASE_URL'],
        message: 'required in production for migrations and the job queue',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export interface EnvIssue {
  path: string;
  message: string;
}

export class EnvValidationError extends Error {
  constructor(readonly issues: EnvIssue[]) {
    super(`Invalid environment: ${issues.map((i) => i.path).join(', ')}`);
    this.name = 'EnvValidationError';
  }
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Readonly<Env> {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    // Only paths and messages — parsed values are never included.
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join('.') || '(root)',
      message: issue.message,
    }));
    throw new EnvValidationError(issues);
  }
  return Object.freeze(parsed.data);
}
