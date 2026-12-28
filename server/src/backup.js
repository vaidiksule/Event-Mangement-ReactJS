import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DATA_DIR, audit } from './db.js';

const FORMAT = 'sule-khaata-backup';
// In the order they can be loaded back (parents first). The PIN and login sessions are never in a backup.
const TABLES = {
  people: ['id', 'name', 'phone', 'notes', 'archived', 'created_at'],
  loans: ['id', 'person_id', 'direction', 'start_date', 'rate_percent', 'rate_period', 'interest_type', 'interest_basis', 'expected_monthly',
    'penalty_type', 'penalty_value', 'allocation', 'grace_days', 'status', 'closed_on', 'notes', 'created_at'],
  entries: ['id', 'loan_id', 'person_id', 'date', 'kind', 'amount', 'category', 'note', 'source', 'period_key', 'system', 'locked', 'voided', 'created_at', 'updated_at'],
  imports: ['id', 'filename', 'account', 'format', 'row_count', 'saved_count', 'created_at'],
  imported_txns: ['fingerprint', 'import_id', 'entry_id', 'loan_id', 'txn_date', 'amount', 'direction', 'description', 'action', 'created_at'],
  import_rules: ['key', 'action', 'category', 'person_id', 'uses', 'created_at'],
  settings: ['key', 'value'],
};
const WITH_ID = ['people', 'loans', 'entries', 'imports'];

/** Everything needed to rebuild the khaata, read at one moment in time. */
export function exportData(db) {
  return db.tx(async (t) => {
    await t.run('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const tables = {};
    for (const [name, cols] of Object.entries(TABLES)) {
      tables[name] = await t.all(`SELECT ${cols.join(', ')} FROM khaata.${name} ${name === 'settings' ? "WHERE key <> 'pin'" : ''} ORDER BY 1`);
    }
    return { format: FORMAT, version: 1, exported_at: new Date().toISOString(), tables };
  });
}

export function validBackup(data) {
  return data?.format === FORMAT && data.version === 1 && !!data.tables
    && Object.keys(TABLES).every((n) => Array.isArray(data.tables[n]) && data.tables[n].every((r) => r && typeof r === 'object'));
}

/** Replace everything with the contents of a backup, or change nothing if any of it is bad. The PIN stays. */
export function restoreData(db, data) {
  return db.tx(async (t) => {
    await t.run(`LOCK TABLE ${Object.keys(TABLES).map((n) => `khaata.${n}`).join(', ')} IN ACCESS EXCLUSIVE MODE`);
    for (const name of Object.keys(TABLES).reverse()) await t.run(`DELETE FROM khaata.${name} ${name === 'settings' ? "WHERE key <> 'pin'" : ''}`);
    const counts = {};
    for (const [name, cols] of Object.entries(TABLES)) {
      const rows = name === 'settings' ? data.tables[name].filter((r) => r.key !== 'pin') : data.tables[name];
      counts[name] = rows.length;
      if (!rows.length) continue;
      const list = cols.join(', ');
      await t.run(`INSERT INTO khaata.${name}(${list}) SELECT ${list} FROM jsonb_populate_recordset(NULL::khaata.${name}, ?::jsonb)`, JSON.stringify(rows));
    }
    for (const name of WITH_ID) {
      await t.run(`SELECT setval(pg_get_serial_sequence('khaata.${name}', 'id'), (SELECT coalesce(max(id), 0) + 1 FROM khaata.${name}), false)`);
    }
    await audit(t, 'restore', 'backup', null, { exported_at: data.exported_at, counts });
    return counts;
  });
}

/**
 * PC only: a daily backup file in data/backups and, if BACKUP_DIR is set (for example a Google Drive or USB
 * folder), a second copy there. Keeps the newest 60 in each place.
 */
export async function runBackups(db) {
  const file = `sule-khaata-${new Date().toISOString().slice(0, 10)}.json.gz`;
  const body = zlib.gzipSync(JSON.stringify(await exportData(db)));
  for (const dir of [path.join(DATA_DIR, 'backups'), process.env.BACKUP_DIR].filter(Boolean)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, file), body);
      const old = fs.readdirSync(dir).filter((f) => /^sule-khaata-\d{4}-\d{2}-\d{2}\.json\.gz$/.test(f)).sort().slice(0, -60);
      for (const f of old) fs.rmSync(path.join(dir, f));
    } catch (err) {
      console.error(`Backup to ${dir} failed:`, err.message);
    }
  }
}
