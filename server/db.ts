import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

export type StorageBackend = 'postgres' | 'pglite';

export interface QueryExecutor {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

let pool: pg.Pool | undefined;
let localDbPromise: Promise<PGlite> | undefined;
let localTxChain: Promise<void> = Promise.resolve();

function getDatabaseUrl(): string {
  return process.env.DATABASE_URL?.trim() ?? '';
}

export function getStorageBackend(): StorageBackend {
  return getDatabaseUrl() !== '' ? 'postgres' : 'pglite';
}

async function resolveMigrationsDir(): Promise<string> {
  const fromModule = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../migrations',
  );
  const candidates = [path.resolve(process.cwd(), 'migrations'), fromModule];
  for (const dir of candidates) {
    const files = await readdir(dir).catch(() => null);
    if (files && files.some((f) => f.endsWith('.sql'))) {
      return dir;
    }
  }
  return fromModule;
}

async function startLocalDb(): Promise<PGlite> {
  const db = new PGlite();
  const dir = await resolveMigrationsDir();
  const files = (await readdir(dir).catch(() => []))
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    await db.exec(await readFile(path.join(dir, file), 'utf8'));
  }
  return db;
}

async function getLocalDb(): Promise<PGlite> {
  localDbPromise ??= startLocalDb().catch((error: unknown) => {
    localDbPromise = undefined;
    throw error;
  });
  return localDbPromise;
}

function getPool(): pg.Pool {
  const url = getDatabaseUrl();
  pool ??= new pg.Pool({ connectionString: url, max: 5 });
  return pool;
}

export async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  if (getDatabaseUrl() !== '') {
    const result = await getPool().query(text, params);
    return result.rows as T[];
  }
  const db = await getLocalDb();
  const result = await db.query<T>(text, params);
  return result.rows;
}

export async function withTransaction<T>(
  fn: (tx: QueryExecutor) => Promise<T>,
): Promise<T> {
  if (getDatabaseUrl() !== '') {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const executor: QueryExecutor = {
        async query<R = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<R[]> {
          const res = await client.query(text, params);
          return res.rows as R[];
        },
      };
      const value = await fn(executor);
      await client.query('COMMIT');
      return value;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  // Serialize transactions on single-connection PGlite so concurrent local requests never overlap BEGIN/COMMIT.
  let releaseGate!: () => void;
  const previousGate = localTxChain;
  localTxChain = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });

  await previousGate;
  try {
    const db = await getLocalDb();
    await db.query('BEGIN');
    const executor: QueryExecutor = {
      async query<R = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<R[]> {
        const res = await db.query<R>(text, params);
        return res.rows;
      },
    };
    try {
      const value = await fn(executor);
      await db.query('COMMIT');
      return value;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  } finally {
    releaseGate();
  }
}

export async function resetLocalDbForTests(): Promise<void> {
  if (getDatabaseUrl() !== '') {
    return;
  }
  if (localDbPromise) {
    const existing = await localDbPromise.catch(() => null);
    localDbPromise = undefined;
    if (existing) {
      await existing.close().catch(() => undefined);
    }
  }
}
