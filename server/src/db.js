// Postgres access. The same SQL runs on:
//   * Supabase (or any Postgres server) when DATABASE_URL / POSTGRES_URL is set - used on Vercel;
//   * PGlite, a real Postgres inside this Node process that keeps its files in data/pg - used on a PC for
//     testing, with nothing to install.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIGRATIONS } from './schema.js';
import { SUPABASE_CA } from './supabase-ca.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.DATA_DIR || path.resolve(here, '../../data');

const INT8 = 20;
const DATE = 1082;
const num = (v) => Number(v); // paise and ids are far below 2^53
const text = (v) => v; // keep dates as 'YYYY-MM-DD'

/** Queries are written with ? placeholders; Postgres wants $1, $2 ... */
const numbered = (sql) => { let n = 0; return sql.replace(/\?/g, () => `$${++n}`); };

/** The small interface the rest of the app uses. `query` runs one statement and returns its rows. */
function wrap(query, begin) {
  const db = {
    all: (sql, ...args) => query(numbered(sql), args),
    get: async (sql, ...args) => (await query(numbered(sql), args))[0],
    run: async (sql, ...args) => { await query(numbered(sql), args); },
    /** INSERT that returns the new id. */
    insert: async (sql, ...args) => (await query(`${numbered(sql)} RETURNING id`, args))[0].id,
  };
  // Inside a transaction, a nested tx simply joins it.
  db.tx = begin ?? ((fn) => fn(db));
  return db;
}

async function openServer(url) {
  const { default: pg } = await import('pg');
  const u = new URL(url);
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(u.hostname);
  u.searchParams.delete('sslmode'); // would override the ssl settings below
  const supabase = /\.supabase\.(co|com)$/.test(u.hostname);
  const pool = new pg.Pool({
    connectionString: u.toString(),
    ssl: local ? false : { rejectUnauthorized: true, ...(supabase ? { ca: SUPABASE_CA } : {}) },
    max: Number(process.env.PG_POOL_MAX) || 3,
    idleTimeoutMillis: 5000,
    connectionTimeoutMillis: 10000,
    types: { getTypeParser: (oid, format) => (oid === INT8 ? num : oid === DATE ? text : pg.types.getTypeParser(oid, format)) },
  });
  pool.on('error', (err) => console.error('Idle database connection failed:', err.message));
  const on = (c) => async (sql, args) => (await c.query(sql, args)).rows;
  const db = wrap(on(pool), async (fn) => {
    const client = await pool.connect();
    let broken;
    try {
      await client.query('BEGIN');
      const result = await fn(wrap(on(client)));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch((e) => { broken = e; });
      throw err;
    } finally {
      client.release(broken);
    }
  });
  // Several statements at once (migrations).
  db.script = async (sql) => {
    const client = await pool.connect();
    try { await client.query(sql); } finally { client.release(); }
  };
  db.close = () => pool.end();
  return db;
}

async function openEmbedded(dir) {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dir) fs.mkdirSync(dir, { recursive: true });
  const lite = await PGlite.create({ ...(dir ? { dataDir: dir } : {}), parsers: { [INT8]: num, [DATE]: text } });
  const on = (c) => async (sql, args) => (await c.query(sql, args)).rows;
  const db = wrap(on(lite), (fn) => lite.transaction((t) => fn(wrap(on(t)))));
  db.script = async (sql) => { await lite.exec(sql); };
  db.close = () => lite.close();
  return db;
}

async function migrate(db) {
  // One round trip when the database is already set up, which is every start but the first.
  const { v: version } = await db.get('SELECT coalesce(max(version), 0) AS v FROM khaata.migrations').catch((err) => {
    if (['42P01', '3F000'].includes(err.code)) return { v: 0 }; // no such table / schema yet
    throw err;
  });
  if (version >= MIGRATIONS.length) return;
  const schema = await db.get("SELECT to_regnamespace('khaata') IS NOT NULL AS yes");
  // One transaction, one lock: two servers starting together cannot both apply a migration.
  await db.script(`
    BEGIN;
    SELECT pg_advisory_xact_lock(7203111);
    ${schema.yes ? '' : 'CREATE SCHEMA IF NOT EXISTS khaata;'}
    CREATE TABLE IF NOT EXISTS khaata.migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
    ALTER TABLE khaata.migrations ENABLE ROW LEVEL SECURITY;
    ${MIGRATIONS.map((sql, i) => (i < version ? '' : `INSERT INTO khaata.migrations(version) VALUES (${i + 1}); ${sql}`)).join('\n')}
    COMMIT;
  `).catch(async (err) => {
    await db.script('ROLLBACK').catch(() => {});
    if (err.code !== '23505') throw err; // 23505: the other server got there first
  });
}

/**
 * Open the database and bring its schema up to date.
 * url: a Postgres address; without one, an embedded Postgres in `dir` (dir null = in memory, for tests).
 */
export async function openDb({ url = process.env.DATABASE_URL || process.env.POSTGRES_URL, dir = path.join(DATA_DIR, 'pg') } = {}) {
  if (!url && process.env.VERCEL) throw new Error('DATABASE_URL is not set');
  const db = url ? await openServer(url) : await openEmbedded(dir);
  await migrate(db);
  return db;
}

export async function getSetting(db, key, fallback = null) {
  const row = await db.get('SELECT value FROM khaata.settings WHERE key = ?', key);
  return row ? row.value : fallback;
}

export const setSetting = (db, key, value) =>
  db.run('INSERT INTO khaata.settings(key, value) VALUES(?, ?::jsonb) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));

export const audit = (db, action, entity, entityId, detail) =>
  db.run('INSERT INTO khaata.audit_log(action, entity, entity_id, detail) VALUES(?,?,?,?::jsonb)',
    action, entity, entityId ?? null, detail === undefined ? null : JSON.stringify(detail));

/** Run fn(t) inside a transaction; roll back if it throws. Use `t`, not `db`, inside. */
export const tx = (db, fn) => db.tx(fn);
