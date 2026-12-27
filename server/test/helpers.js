import crypto from 'node:crypto';
import { openDb } from '../src/db.js';

/**
 * A fresh, empty database: embedded Postgres in memory, or a throwaway database on a real server when
 * TEST_DATABASE_URL is set (its user must be allowed to create databases).
 */
export async function testDb() {
  const base = process.env.TEST_DATABASE_URL;
  if (!base) return openDb({ url: null, dir: null });
  const { default: pg } = await import('pg');
  const name = `khaata_test_${crypto.randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(base);
  url.pathname = `/${name}`;
  const db = await openDb({ url: url.toString() });
  const close = db.close;
  db.close = async () => { await close(); await admin.query(`DROP DATABASE ${name} WITH (FORCE)`); await admin.end(); };
  return db;
}
