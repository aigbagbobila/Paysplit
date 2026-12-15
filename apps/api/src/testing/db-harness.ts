import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PrismaClient } from '@prisma/client';

/**
 * Embedded real Postgres (PGlite) test harness.
 *
 * PGlite is the actual PostgreSQL engine compiled to WebAssembly, so the
 * hand-written migrations, deferred constraint triggers, views and Prisma
 * queries all execute against real Postgres SQL without Docker.
 *
 * `PGLiteSocketServer` exposes the in-process database over the Postgres wire
 * protocol, which lets Prisma connect normally. PGlite is single-connection,
 * so concurrency at the connection level is serialized; unique constraints and
 * idempotency are still proven against the database.
 */

const nodeRequire = createRequire(join(process.cwd(), 'package.json'));

// Load pglite from its ESM entry by absolute URL: the package's CJS build and
// bare ESM re-export bindings are unreliable under Vitest's transform here.
async function loadPGlite(): Promise<{ PGlite: new () => PGliteLike }> {
  const cjsEntry = nodeRequire.resolve('@electric-sql/pglite');
  const esmEntry = join(dirname(cjsEntry), 'index.js');
  return (await import(pathToFileURL(esmEntry).href)) as { PGlite: new () => PGliteLike };
}

function loadSocketServer(): {
  PGLiteSocketServer: new (options: {
    db: PGliteLike;
    port: number;
    host: string;
  }) => { start(): Promise<void>; stop(): Promise<void> };
} {
  return nodeRequire('@electric-sql/pglite-socket') as {
    PGLiteSocketServer: new (options: {
      db: PGliteLike;
      port: number;
      host: string;
    }) => { start(): Promise<void>; stop(): Promise<void> };
  };
}

export interface PGliteLike {
  exec(sql: string): Promise<unknown>;
  query<T = Record<string, unknown>>(sql: string): Promise<{ rows: T[] }>;
  close(): Promise<void>;
}

export interface TestDatabase {
  db: PGliteLike;
  prisma: PrismaClient;
  url: string;
  exec(sql: string): Promise<void>;
  query<T = Record<string, unknown>>(sql: string): Promise<T[]>;
  /** Unique constraint error detection for expected DB rejections. */
  expectReject(sql: string): Promise<Error>;
  stop(): Promise<void>;
}

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}

export function migrationsDir(): string {
  return resolve(process.cwd(), 'prisma', 'migrations');
}

export async function applyMigrationsAsync(db: PGliteLike): Promise<string[]> {
  const dir = migrationsDir();
  const names = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  for (const name of names) {
    const sql = readFileSync(join(dir, name, 'migration.sql'), 'utf8');
    await db.exec(sql);
  }
  return names;
}

export async function startTestDatabase(): Promise<TestDatabase> {
  const { PGlite } = await loadPGlite();
  const { PGLiteSocketServer } = loadSocketServer();
  const db = new PGlite();
  await applyMigrationsAsync(db);

  const port = await freePort();
  const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1' });
  await server.start();

  // pgbouncer=true disables named prepared statements, which PGlite's single
  // persistent session cannot reuse across clients (e.g. repeated seed runs).
  const url = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?connection_limit=1&pgbouncer=true`;
  const prisma = new PrismaClient({ datasources: { db: { url } } });

  return {
    db,
    prisma,
    url,
    async exec(sql: string) {
      await db.exec(sql);
    },
    async query<T = Record<string, unknown>>(sql: string) {
      const result = await db.query<T>(sql);
      return result.rows;
    },
    async expectReject(sql: string): Promise<Error> {
      try {
        await db.exec(sql);
      } catch (error) {
        return error instanceof Error ? error : new Error(String(error));
      }
      throw new Error('Expected the database statement to fail, but it succeeded');
    },
    async stop() {
      await prisma.$disconnect().catch(() => undefined);
      await server.stop().catch(() => undefined);
      await db.close().catch(() => undefined);
    },
  };
}
