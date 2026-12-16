/**
 * Local development auth bridge.
 *
 * `process.env.NODE_ENV` is replaced at compile time by Next.js, so a production
 * build (`next build` sets NODE_ENV=production) removes the bridge code entirely.
 * This is a build-time guard, not a runtime toggle.
 */
export const DEV_AUTH_ENABLED = process.env.NODE_ENV !== 'production';

/** Tokens with this prefix are only accepted by the local dev bridge. */
export const DEV_TOKEN_PREFIX = 'dev_';
