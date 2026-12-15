/* eslint-disable no-console */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { startTestDatabase } from '../src/testing/db-harness';

const require = createRequire(join(process.cwd(), 'package.json'));

interface VerifyDb {
  query<T = Record<string, unknown>>(sql: string): Promise<T[]>;
  expectReject(sql: string): Promise<Error>;
  stop(): Promise<void>;
}

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

const checks: Check[] = [];
function check(name: string, ok: boolean, detail: string): void {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} — ${detail}`);
}

function runCommand(args: string[], databaseUrl: string): Promise<void> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, args, {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        DIRECT_DATABASE_URL: databaseUrl,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', rejectRun);
    child.on('close', (code) => {
      if (code !== 0) {
        rejectRun(new Error(`Command failed (exit ${String(code)}): ${stderr || stdout}`));
        return;
      }
      resolveRun();
    });
  });
}

function runMigrations(databaseUrl: string): Promise<void> {
  const prismaCli = require.resolve('prisma/build/index.js');
  return runCommand([prismaCli, 'migrate', 'deploy'], databaseUrl);
}

function runSeed(databaseUrl: string): Promise<void> {
  const tsxCli = require.resolve('tsx/cli');
  return new Promise((resolveSeed, rejectSeed) => {
    const child = spawn(process.execPath, [tsxCli, 'prisma/seed.ts'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        DIRECT_DATABASE_URL: databaseUrl,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', rejectSeed);
    child.on('close', (code) => {
      if (code !== 0) {
        rejectSeed(new Error(`Seed failed (exit ${String(code)}): ${stderr || stdout}`));
        return;
      }
      resolveSeed();
    });
  });
}

function remoteDatabase(url: string): VerifyDb {
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  return {
    async query<T = Record<string, unknown>>(sql: string): Promise<T[]> {
      return prisma.$queryRawUnsafe<T[]>(sql);
    },
    async expectReject(sql: string): Promise<Error> {
      try {
        if (/^\s*BEGIN/i.test(sql)) {
          const body = sql.replace(/^\s*BEGIN\s*;?/i, '').replace(/COMMIT\s*;?\s*$/i, '');
          const statements = body
            .split(';')
            .map((statement) => statement.trim())
            .filter(Boolean);
          await prisma.$transaction(async (tx) => {
            for (const statement of statements) await tx.$executeRawUnsafe(statement);
          });
        } else {
          await prisma.$executeRawUnsafe(sql);
        }
      } catch (error) {
        return error instanceof Error ? error : new Error(String(error));
      }
      throw new Error('Expected the database statement to fail, but it succeeded');
    },
    async stop() {
      await prisma.$disconnect().catch(() => undefined);
    },
  };
}

async function main(): Promise<void> {
  const remoteUrl =
    process.env.VERIFY_DATABASE_URL ??
    (process.env.ALLOW_REMOTE_VERIFY === 'true' ? process.env.DATABASE_URL : undefined);
  const local = remoteUrl ? null : await startTestDatabase();
  const db: VerifyDb = remoteUrl ? remoteDatabase(remoteUrl) : (local as VerifyDb);
  const databaseUrl = remoteUrl ?? local?.url;
  if (!databaseUrl) throw new Error('No database URL available');
  if (remoteUrl) {
    console.log('Using VERIFY_DATABASE_URL; applying migrations with prisma migrate deploy…');
    await runMigrations(remoteUrl);
  }
  try {
    // 1. Seed (twice) through the real seed script via the Postgres wire socket.
    console.log('Running migrations + prisma/seed.ts twice…');
    await runSeed(databaseUrl);
    const first = {
      collection: await db.query<{ balance_kobo: string }>(
        `SELECT balance_kobo FROM ledger_account_balances WHERE code LIKE 'user:%:collection' LIMIT 1`,
      ),
      payIns: await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM pay_ins'),
      journals: await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM journal_entries'),
      users: await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM users'),
      wallets: await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM savings_wallets'),
      rules: await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM split_rules'),
      beneficiaries: await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM beneficiaries'),
    };

    const balance = BigInt(first.collection[0]?.balance_kobo ?? '0');
    check(
      'seed collection balance is NGN 600,000.00',
      balance === 60_000_000n,
      `ledger_account_balances collection = ${balance.toString()} kobo`,
    );
    check(
      'seed created one pay-in and one journal',
      first.payIns[0]?.c === 1 && first.journals[0]?.c === 1,
      `pay_ins=${String(first.payIns[0]?.c)}, journal_entries=${String(first.journals[0]?.c)}`,
    );

    await runSeed(databaseUrl);
    const second = {
      collection: await db.query<{ balance_kobo: string }>(
        `SELECT balance_kobo FROM ledger_account_balances WHERE code LIKE 'user:%:collection' LIMIT 1`,
      ),
      payIns: await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM pay_ins'),
      journals: await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM journal_entries'),
      users: await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM users'),
      wallets: await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM savings_wallets'),
      rules: await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM split_rules'),
      beneficiaries: await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM beneficiaries'),
    };
    const idempotent =
      BigInt(second.collection[0]?.balance_kobo ?? '1') === balance &&
      second.payIns[0]?.c === first.payIns[0]?.c &&
      second.journals[0]?.c === first.journals[0]?.c &&
      second.users[0]?.c === first.users[0]?.c &&
      second.wallets[0]?.c === first.wallets[0]?.c &&
      second.rules[0]?.c === first.rules[0]?.c &&
      second.beneficiaries[0]?.c === first.beneficiaries[0]?.c;
    check(
      'seed run twice is idempotent',
      idempotent,
      `balance=${String(second.collection[0]?.balance_kobo)}, pay_ins=${String(second.payIns[0]?.c)}, journals=${String(second.journals[0]?.c)}`,
    );

    // 2. Unbalanced journal must fail at COMMIT (deferred constraint trigger).
    const unbalanced = await db.expectReject(`
      BEGIN;
      INSERT INTO journal_entries (id, kind, reference, occurred_at)
        VALUES (gen_random_uuid(), 'VERIFY', 'verify:unbalanced', now());
      INSERT INTO ledger_lines (id, journal_entry_id, account_id, direction, amount_kobo, currency)
        SELECT gen_random_uuid(), je.id, la.id, 'DEBIT', 100, 'NGN'
        FROM journal_entries je, ledger_accounts la
        WHERE je.reference = 'verify:unbalanced' AND la.code = 'provider_balance';
      INSERT INTO ledger_lines (id, journal_entry_id, account_id, direction, amount_kobo, currency)
        SELECT gen_random_uuid(), je.id, la.id, 'CREDIT', 1, 'NGN'
        FROM journal_entries je, ledger_accounts la
        WHERE je.reference = 'verify:unbalanced' AND la.code = 'provider_balance';
      COMMIT;
    `);
    check(
      'unbalanced journal fails at COMMIT',
      /Unbalanced journal entry/i.test(unbalanced.message),
      unbalanced.message.split('\n')[0] ?? unbalanced.message,
    );

    // 3. Append-only ledger and journal tables.
    const updateLine = await db.expectReject(
      `UPDATE ledger_lines SET amount_kobo = amount_kobo + 1 WHERE id = (SELECT id FROM ledger_lines LIMIT 1)`,
    );
    check(
      'UPDATE ledger_lines is rejected',
      /append-only/i.test(updateLine.message),
      updateLine.message.split('\n')[0] ?? updateLine.message,
    );
    const deleteLine = await db.expectReject(
      `DELETE FROM ledger_lines WHERE id = (SELECT id FROM ledger_lines LIMIT 1)`,
    );
    check(
      'DELETE ledger_lines is rejected',
      /append-only/i.test(deleteLine.message),
      deleteLine.message.split('\n')[0] ?? deleteLine.message,
    );
    const updateJournal = await db.expectReject(
      `UPDATE journal_entries SET kind = 'TAMPERED' WHERE id = (SELECT id FROM journal_entries LIMIT 1)`,
    );
    check(
      'UPDATE journal_entries is rejected',
      /append-only/i.test(updateJournal.message),
      updateJournal.message.split('\n')[0] ?? updateJournal.message,
    );
    const deleteJournal = await db.expectReject(
      `DELETE FROM journal_entries WHERE id = (SELECT id FROM journal_entries LIMIT 1)`,
    );
    check(
      'DELETE journal_entries is rejected',
      /append-only/i.test(deleteJournal.message),
      deleteJournal.message.split('\n')[0] ?? deleteJournal.message,
    );

    // 4. Overdrawing the collection liability must fail at COMMIT.
    const overdraw = await db.expectReject(`
      BEGIN;
      INSERT INTO journal_entries (id, kind, reference, occurred_at)
        VALUES (gen_random_uuid(), 'VERIFY', 'verify:overdraw', now());
      INSERT INTO ledger_lines (id, journal_entry_id, account_id, direction, amount_kobo, currency)
        SELECT gen_random_uuid(), je.id, la.id, 'DEBIT', 60000001, 'NGN'
        FROM journal_entries je, ledger_accounts la
        WHERE je.reference = 'verify:overdraw' AND la.code LIKE 'user:%:collection';
      INSERT INTO ledger_lines (id, journal_entry_id, account_id, direction, amount_kobo, currency)
        SELECT gen_random_uuid(), je.id, la.id, 'CREDIT', 60000001, 'NGN'
        FROM journal_entries je, ledger_accounts la
        WHERE je.reference = 'verify:overdraw' AND la.code = 'provider_balance';
      COMMIT;
    `);
    check(
      'debiting collection below zero fails at COMMIT',
      /would go negative/i.test(overdraw.message),
      overdraw.message.split('\n')[0] ?? overdraw.message,
    );

    const failed = checks.filter((entry) => !entry.ok);
    console.log(`\n${checks.length - failed.length}/${checks.length} database checks passed.`);
    if (failed.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await db.stop();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
