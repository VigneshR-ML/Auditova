import { Pool, type PoolClient, type QueryResultRow } from 'pg';

// A single pool per Node process. Cached on globalThis so dev HMR doesn't leak.
const globalForDb = globalThis as unknown as { __auditovaPool?: Pool };

export function getPool(): Pool {
  if (!globalForDb.__auditovaPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL is not set');
    }
    const needsSsl =
      process.env.DATABASE_SSL === 'true' ||
      /sslmode=(require|verify-ca|verify-full)/i.test(connectionString) ||
      /supabase\.(co|com)/i.test(connectionString);
    globalForDb.__auditovaPool = new Pool({
      connectionString,
      max: Number(process.env.DATABASE_POOL_MAX || 8),
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 8_000,
      ssl: needsSsl
        ? { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'true' }
        : undefined,
    });
    globalForDb.__auditovaPool.on('error', (err) => {
      console.error('[db] idle client error', err.message);
    });
  }
  return globalForDb.__auditovaPool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await getPool().query<T>(text, params);
  return res.rows;
}

export async function queryOne<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

export async function execute(text: string, params: unknown[] = []): Promise<number> {
  const res = await getPool().query(text, params);
  return res.rowCount ?? 0;
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    try {
      await client.query('rollback');
    } catch {
      // ignore rollback failure
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function pingDb(): Promise<boolean> {
  try {
    await query('select 1');
    return true;
  } catch {
    return false;
  }
}

/** Close the pool (tests / scripts). */
export async function closeDb(): Promise<void> {
  if (globalForDb.__auditovaPool) {
    const pool = globalForDb.__auditovaPool;
    globalForDb.__auditovaPool = undefined;
    await pool.end();
  }
}
