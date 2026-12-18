import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db.js';

const stamp = () => new Date().toISOString().slice(0, 10);

/** Write a consistent snapshot of the database (safe while the app is running). */
export function snapshot(db, dir, name = `sule-khaata-${stamp()}.db`) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  if (fs.existsSync(file)) fs.rmSync(file);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  return file;
}

function prune(dir, keep) {
  const files = fs
    .readdirSync(dir)
    .filter((f) => /^sule-khaata-\d{4}-\d{2}-\d{2}\.db$/.test(f))
    .sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.rmSync(path.join(dir, f));
}

/**
 * Daily backup into data/backups and, if BACKUP_DIR is set (for example a Google Drive or USB
 * folder), a second copy there too. Keeps the newest 60 daily files in each place.
 */
export function runBackups(db) {
  const targets = [path.join(DATA_DIR, 'backups')];
  if (process.env.BACKUP_DIR) targets.push(process.env.BACKUP_DIR);
  const done = [];
  for (const dir of targets) {
    try {
      done.push(snapshot(db, dir));
      prune(dir, 60);
    } catch (err) {
      console.error(`Backup to ${dir} failed:`, err.message);
    }
  }
  return done;
}
