import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.DATA_DIR || path.resolve(here, '../../data');
fs.mkdirSync(DATA_DIR, { recursive: true });
export const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'sule-khaata.db');

export function openDb(file = DB_PATH) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS people (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT,
      notes TEXT,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS loans (
      id INTEGER PRIMARY KEY,
      person_id INTEGER NOT NULL REFERENCES people(id),
      direction TEXT NOT NULL CHECK (direction IN ('lent','borrowed')),
      start_date TEXT NOT NULL,
      rate_percent REAL NOT NULL DEFAULT 0,
      rate_period TEXT NOT NULL DEFAULT 'month' CHECK (rate_period IN ('month','year')),
      interest_type TEXT NOT NULL DEFAULT 'simple' CHECK (interest_type IN ('simple','compound')),
      interest_basis TEXT NOT NULL DEFAULT 'start' CHECK (interest_basis IN ('start','daily')),
      expected_monthly INTEGER,
      penalty_type TEXT NOT NULL DEFAULT 'none' CHECK (penalty_type IN ('none','fixed','percent','manual')),
      penalty_value REAL NOT NULL DEFAULT 0,
      allocation TEXT NOT NULL DEFAULT 'penalty,interest,principal',
      grace_days INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS entries (
      id INTEGER PRIMARY KEY,
      loan_id INTEGER REFERENCES loans(id),
      person_id INTEGER REFERENCES people(id),
      date TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('disbursement','payment','interest','penalty','waiver','expense','income')),
      amount INTEGER NOT NULL CHECK (amount > 0),
      category TEXT,
      note TEXT,
      source TEXT NOT NULL DEFAULT 'manual',
      period_key TEXT,
      system INTEGER NOT NULL DEFAULT 0,
      locked INTEGER NOT NULL DEFAULT 0,
      voided INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_entries_date ON entries(date);
    CREATE INDEX IF NOT EXISTS idx_entries_loan ON entries(loan_id);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_entries_system_period
      ON entries(loan_id, kind, period_key) WHERE system = 1 AND voided = 0;

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY,
      ts TEXT NOT NULL DEFAULT (datetime('now')),
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id INTEGER,
      detail TEXT
    );

    CREATE TABLE IF NOT EXISTS imports (
      id INTEGER PRIMARY KEY,
      filename TEXT,
      account TEXT,
      format TEXT,
      row_count INTEGER NOT NULL DEFAULT 0,
      saved_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    -- One row per statement line that was reviewed. The fingerprint stops the same line being imported twice.
    CREATE TABLE IF NOT EXISTS imported_txns (
      fingerprint TEXT PRIMARY KEY,
      import_id INTEGER REFERENCES imports(id),
      entry_id INTEGER REFERENCES entries(id),
      loan_id INTEGER REFERENCES loans(id),
      txn_date TEXT NOT NULL,
      amount INTEGER NOT NULL,
      direction TEXT NOT NULL,
      description TEXT,
      action TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    -- "Always treat payments to/from X like this": filled in when a reviewed line is saved with Remember on.
    CREATE TABLE IF NOT EXISTS import_rules (
      key TEXT PRIMARY KEY,
      action TEXT NOT NULL CHECK (action IN ('ignore','expense','income','person')),
      category TEXT,
      person_id INTEGER REFERENCES people(id),
      uses INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  return db;
}

export function getSetting(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : fallback;
}

export function setSetting(db, key, value) {
  db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    JSON.stringify(value),
  );
}

export function audit(db, action, entity, entityId, detail) {
  db.prepare('INSERT INTO audit_log(action, entity, entity_id, detail) VALUES(?,?,?,?)').run(
    action,
    entity,
    entityId ?? null,
    detail === undefined ? null : JSON.stringify(detail),
  );
}

/** Run fn inside a transaction; roll back if it throws. */
export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
