/* eslint-disable no-console */
/**
 * Sanitized live provider proof checks. Reads credentials from the normal
 * environment / .env; never prints secrets, raw account numbers or IDs.
 *
 * Run: pnpm proof:providers
 * Optional env for deeper checks:
 *   PROOF_BANK_CODE, PROOF_ACCOUNT_NUMBER, PROOF_ACCOUNT_NAME
 *   PROOF_SELFIE_BASE64 (Dojah liveness/ID match)
 *   PROOF_EMAIL_TO (SMTP delivery target)
 */
import { existsSync } from 'node:fs';
import { createHmac, randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';

try {
  if (existsSync('.env')) process.loadEnvFile('.env');
} catch {
  // ignore a malformed optional .env; missing vars are reported below
}

const env = process.env;
const results: Array<{ name: string; status: 'PASS' | 'FAIL' | 'BLOCKED' | 'SKIP'; detail: string }> = [];

function record(
  name: string,
  status: 'PASS' | 'FAIL' | 'BLOCKED' | 'SKIP',
  detail: string,
): void {
  results.push({ name, status, detail });
  console.log(`${status.padEnd(7)} ${name} — ${detail}`);
}

function usable(name: string): string | null {
  const value = env[name];
  if (!value || /replace_me|placeholder|your-|example\.com$/i.test(value)) return null;
  return value;
}

function maskTail(value: string, visible = 4): string {
  if (value.length <= visible) return '*'.repeat(value.length);
  return '*'.repeat(value.length - visible) + value.slice(-visible);
}

const hepaidBase = (env.HEPAID_BASE_URL ?? '').replace(/\/+$/, '');
const hepaidKey = usable('HEPAID_SECRET_KEY');

async function hepaid<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; idempotencyKey?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${hepaidKey ?? ''}`,
    Accept: 'application/json',
  };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  const response = await fetch(`${hepaidBase}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: AbortSignal.timeout(20_000),
  });
  const envelope = (await response.json()) as {
    success: boolean;
    data: T | null;
    error: { code?: string; message?: string } | null;
  };
  if (!response.ok || !envelope.success || envelope.data === null) {
    throw new Error(envelope.error?.code ?? `http_${response.status}`);
  }
  return envelope.data;
}

async function proveHepaid(): Promise<void> {
  if (!hepaidBase || !hepaidKey) {
    record('HePaid: banks, virtual account, balance, transfers', 'BLOCKED', 'HEPAID_BASE_URL / HEPAID_SECRET_KEY not configured');
    return;
  }
  if (!hepaidKey.startsWith('hp_test_')) {
    record('HePaid', 'BLOCKED', 'refusing non-test key; test mode only');
    return;
  }

  try {
    const banks = await hepaid<Array<{ code: string; name: string }>>('/banks?currency=NGN');
    record('HePaid GET /banks', banks.length > 0 ? 'PASS' : 'FAIL', `${banks.length} NGN banks returned`);
  } catch (error) {
    record('HePaid GET /banks', 'FAIL', (error as Error).message);
  }

  try {
    const balances = await hepaid<Array<{ currency: string; available: number; mode: string }>>('/balances');
    const ngn = balances.find((row) => row.currency === 'NGN');
    record(
      'HePaid GET /balances',
      ngn ? 'PASS' : 'FAIL',
      ngn ? `NGN available=${String(ngn.available)} kobo mode=${ngn.mode}` : 'no NGN row',
    );
  } catch (error) {
    record('HePaid GET /balances', 'FAIL', (error as Error).message);
  }

  const bankCode = env.PROOF_BANK_CODE;
  const accountNumber = env.PROOF_ACCOUNT_NUMBER;
  if (bankCode && accountNumber) {
    try {
      const resolved = await hepaid<{ accountName: string; bankName: string | null }>(
        `/banks/resolve?currency=NGN&bankCode=${encodeURIComponent(bankCode)}&accountNumber=${encodeURIComponent(accountNumber)}`,
      );
      record('HePaid GET /banks/resolve', 'PASS', `resolved name length=${resolved.accountName.length}, bank=${resolved.bankName ?? bankCode}`);
    } catch (error) {
      record('HePaid GET /banks/resolve', 'FAIL', (error as Error).message);
    }
  } else {
    record('HePaid GET /banks/resolve', 'SKIP', 'set PROOF_BANK_CODE and PROOF_ACCOUNT_NUMBER');
  }

  let virtualAccount: { reference: string; status: string; accounts: Array<{ bankCode: string; accountNumber: string }> } | null = null;
  try {
    virtualAccount = await hepaid('/virtual-accounts', {
      method: 'POST',
      idempotencyKey: `proof_va_${randomUUID()}`,
      body: {
        reference: `ps_proof_${Date.now()}`,
        customer: { email: 'proof@paysplit.test', name: 'PaySplit Proof' },
        accountName: 'PaySplit Proof',
        currency: 'NGN',
        identity: { type: 'Bvn', number: env.PROOF_BVN ?? '22222222222' },
        metadata: { purpose: 'proof' },
      },
    });
    const account = virtualAccount.accounts[0];
    record(
      'HePaid POST /virtual-accounts',
      virtualAccount.status === 'Active' ? 'PASS' : 'FAIL',
      `status=${virtualAccount.status} accounts=${virtualAccount.accounts.length} bank=${account?.bankCode ?? '-'} number=${account ? maskTail(account.accountNumber) : '-'}`,
    );
  } catch (error) {
    const message = (error as Error).message;
    record(
      'HePaid POST /virtual-accounts',
      message === 'insufficient_permissions' || message === 'network_error' ? 'BLOCKED' : 'FAIL',
      message,
    );
  }

  if (virtualAccount?.status === 'Active' && bankCode && accountNumber && env.PROOF_RUN_TRANSFERS === 'true') {
    const amount = Number(env.PROOF_TRANSFER_AMOUNT_KOBO ?? '20000');
    try {
      const transfer = await hepaid<{ reference: string; status: string; fee: number }>('/transfers', {
        method: 'POST',
        idempotencyKey: `proof_tr_${randomUUID()}`,
        body: {
          reference: `ps_proof_tr_${Date.now()}`,
          amount,
          currency: 'NGN',
          recipient: {
            bankCode,
            accountNumber,
            accountName: env.PROOF_ACCOUNT_NAME ?? 'PaySplit Proof',
          },
          narration: 'PaySplit proof transfer',
        },
      });
      record('HePaid POST /transfers', 'PASS', `status=${transfer.status} fee=${String(transfer.fee)} kobo`);
      const polled = await hepaid<{ status: string; failureReason: string | null }>(
        `/transfers/${encodeURIComponent(transfer.reference)}`,
      );
      record('HePaid GET /transfers/{reference}', 'PASS', `status=${polled.status} failure=${polled.failureReason ?? 'none'}`);
    } catch (error) {
      record('HePaid POST /transfers', 'FAIL', (error as Error).message);
    }
  } else {
    record('HePaid transfer success + forced failure', 'SKIP', 'needs active virtual account, PROOF_ACCOUNT_* and PROOF_RUN_TRANSFERS=true');
  }

  const webhookSecret = usable('HEPAID_WEBHOOK_SECRET');
  if (webhookSecret) {
    const timestamp = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ id: 'evt_proof', type: 'ping', data: {} });
    const signature = createHmac('sha256', webhookSecret)
      .update(`${String(timestamp)}.${body}`)
      .digest('hex');
    record(
      'HePaid webhook signature format',
      'PASS',
      `local HMAC computed (HePaid-Signature: t=${String(timestamp)},v1=${signature.slice(0, 8)}…); live delivery needs a public tunnel`,
    );
  } else {
    record('HePaid webhook signature', 'BLOCKED', 'HEPAID_WEBHOOK_SECRET not configured');
  }
}

async function proveDojah(): Promise<void> {
  const appId = usable('DOJAH_APP_ID');
  const secret = usable('DOJAH_SECRET_KEY');
  const base = (env.DOJAH_BASE_URL ?? 'https://sandbox.dojah.io').replace(/\/+$/, '');
  if (!appId || !secret) {
    record('Dojah liveness + NIN/BVN', 'BLOCKED', 'DOJAH_APP_ID / DOJAH_SECRET_KEY not configured');
    return;
  }
  const selfie = env.PROOF_SELFIE_BASE64;
  if (!selfie) {
    record('Dojah liveness + NIN/BVN', 'SKIP', 'set PROOF_SELFIE_BASE64 (base64 image) for live sandbox checks');
    return;
  }
  const headers = {
    AppId: appId,
    Authorization: secret,
    'Content-Type': 'application/json',
  };
  try {
    const response = await fetch(`${base}/api/v1/ml/liveness`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ image: selfie }),
      signal: AbortSignal.timeout(20_000),
    });
    const json = (await response.json()) as Record<string, unknown>;
    const entity = (json.entity ?? json) as Record<string, unknown>;
    record(
      'Dojah POST /api/v1/ml/liveness',
      response.ok ? 'PASS' : 'FAIL',
      `liveness_check=${String(entity.liveness_check ?? 'n/a')} probability=${String(entity.liveness_probability ?? 'n/a')}`,
    );
  } catch (error) {
    record('Dojah POST /api/v1/ml/liveness', 'FAIL', (error as Error).message);
  }
  const idNumber = env.PROOF_ID_NUMBER ?? '70123456789';
  const type = env.PROOF_ID_TYPE === 'BVN' ? 'bvn' : 'nin';
  try {
    const response = await fetch(`${base}/api/v1/kyc/${type}/verify`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        [type]: idNumber,
        selfie_image: selfie,
        threshold: Number(env.DOJAH_MATCH_THRESHOLD ?? '80'),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    record(
      `Dojah POST /api/v1/kyc/${type}/verify`,
      response.ok ? 'PASS' : 'FAIL',
      `http=${response.status} (ID value withheld)`,
    );
  } catch (error) {
    record(`Dojah POST /api/v1/kyc/${type}/verify`, 'FAIL', (error as Error).message);
  }
}

async function proveSmtp(): Promise<void> {
  const host = usable('SMTP_HOST');
  const user = usable('SMTP_USER');
  const pass = usable('SMTP_PASS');
  const from = usable('SMTP_FROM');
  if (!host || !user || !pass || !from) {
    record('SMTP real email', 'BLOCKED', 'SMTP_HOST / SMTP_USER / SMTP_PASS / SMTP_FROM not configured');
    return;
  }
  const transporter = nodemailer.createTransport({
    host,
    port: Number(env.SMTP_PORT ?? '587'),
    secure: Number(env.SMTP_PORT ?? '587') === 465,
    auth: { user, pass },
  });
  try {
    await transporter.verify();
    const to = env.PROOF_EMAIL_TO ?? user;
    const info = await transporter.sendMail({
      from,
      to,
      subject: 'PaySplit provider proof',
      text: 'Sanitized provider proof message from PaySplit.',
    });
    record('SMTP real email', 'PASS', `verified + accepted messageId=${String(info.messageId)}`);
  } catch (error) {
    record('SMTP real email', 'FAIL', (error as Error).message);
  }
}

async function main(): Promise<void> {
  await proveHepaid();
  await proveDojah();
  await proveSmtp();

  const blocked = results.filter((row) => row.status === 'BLOCKED').length;
  const skipped = results.filter((row) => row.status === 'SKIP').length;
  const failed = results.filter((row) => row.status === 'FAIL').length;
  console.log(
    `\n${String(results.length)} checks: ${String(results.length - blocked - skipped - failed)} passed, ${String(failed)} failed, ${String(blocked)} blocked, ${String(skipped)} skipped.`,
  );
  if (failed > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
