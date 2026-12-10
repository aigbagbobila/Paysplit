import { createHmac, timingSafeEqual } from 'node:crypto';

export interface VerifyOptions {
  toleranceSeconds?: number;
  nowSeconds?: number;
}

/**
 * `HePaid-Signature: t=<unix>,v1=<hmac-sha256 hex>` where the MAC is computed
 * over `${t}.${rawBody}` with the endpoint's `whsec_` secret. The raw bytes must
 * be used, never a re-serialised body.
 */
export function verifyHepaidSignature(
  rawBody: Buffer | string,
  header: string | undefined,
  secret: string,
  options: VerifyOptions = {},
): boolean {
  if (!header || !secret) return false;

  const parts = new Map<string, string>();
  for (const part of header.split(',')) {
    const separator = part.indexOf('=');
    if (separator <= 0) continue;
    parts.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
  }

  const timestamp = parts.get('t');
  const signature = parts.get('v1');
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) return false;

  const seconds = Number(timestamp);
  if (!Number.isSafeInteger(seconds)) return false;

  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - seconds) > (options.toleranceSeconds ?? 300)) return false;

  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();
  const provided = Buffer.from(signature, 'hex');
  if (provided.length !== expected.length) return false;

  return timingSafeEqual(provided, expected);
}

export function signHepaidPayload(
  rawBody: Buffer | string,
  secret: string,
  timestampSeconds: number,
): string {
  const signature = createHmac('sha256', secret)
    .update(`${timestampSeconds}.`)
    .update(rawBody)
    .digest('hex');
  return `t=${timestampSeconds},v1=${signature}`;
}
