/**
 * Single source of truth for the API base URL used by every web request.
 *
 * `NEXT_PUBLIC_API_URL` is read at build time. In development a missing value
 * falls back to the local API. In any other environment a missing value is a
 * hard error so a misconfigured deploy fails loudly instead of silently
 * calling `http://localhost:3001`.
 */
export function getApiBaseUrl(): string {
  const raw = process.env.NEXT_PUBLIC_API_URL?.trim();
  const isDevelopment = process.env.NODE_ENV === 'development';

  if (raw) {
    return raw.replace(/\/+$/, '');
  }

  if (isDevelopment) {
    return 'http://localhost:3001';
  }

  const message =
    'NEXT_PUBLIC_API_URL is not set. Set it to your deployed API URL, for example https://paysplit-api-live.onrender.com.';
  if (typeof console !== 'undefined') {
    console.error(`[Paysplit] ${message}`);
  }
  throw new Error(message);
}

export const getApiUrl = getApiBaseUrl;

export const API_BASE_URL = getApiBaseUrl();
