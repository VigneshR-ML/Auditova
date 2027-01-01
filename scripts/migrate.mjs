#!/usr/bin/env node
// Minimal forward-only migration runner.
// Usage: node scripts/migrate.mjs [--reset]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadEnv } from './load-env.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnv(root);

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}

const reset = process.argv.includes('--reset');
const migrationsDir = path.join(root, 'db', 'migrations');
const files = fs
  .readdirSync(migrationsDir)
  .filter((f) => f.endsWith('.sql'))
  .sort();

const useSsl = /sslmode=require/i.test(url) || process.env.DATABASE_SSL === 'true';
const client = new pg.Client({
  connectionString: url,
  ssl: useSsl ? { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'true' } : undefined,
});

async function main() {
  await client.connect();
  if (reset) {
    await client.query('drop schema public cascade; create schema public;');
    console.log('· schema reset');
  }
  await client.query(`
    create table if not exists schema_migrations (
      version text primary key,
      applied_at timestamptz not null default now()
    )
  `);
  const { rows } = await client.query('select version from schema_migrations');
  const applied = new Set(rows.map((r) => r.version));
  let count = 0;
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await client.query('begin');
    try {
      await client.query(sql);
      await client.query('insert into schema_migrations (version) values ($1)', [file]);
      await client.query('commit');
      console.log(`✓ applied ${file}`);
      count++;
    } catch (err) {
      await client.query('rollback');
      console.error(`✗ failed ${file}:`, err.message);
      process.exitCode = 1;
      return;
    }
  }
  console.log(count === 0 ? 'Nothing to migrate — schema is current.' : `Done. ${count} migration(s) applied.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => client.end().catch(() => {}));
