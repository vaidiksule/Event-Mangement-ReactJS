import os from 'node:os';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { syncAll } from './ledger.js';
import { runBackups } from './backup.js';

const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || '0.0.0.0';

const db = await openDb();
const app = createApp(db);

const tick = () => syncAll(db).catch((err) => console.error('Monthly close failed:', err));
const backup = () => runBackups(db).catch((err) => console.error('Backup failed:', err));
await tick();
await backup();
setInterval(tick, 60 * 60 * 1000).unref();
setInterval(backup, 12 * 60 * 60 * 1000).unref();

app.listen(PORT, HOST, () => {
  console.log(`\n  Sule Khaata is running.\n`);
  console.log(`  On this computer:  http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list ?? []) {
      if (i.family === 'IPv4' && !i.internal) console.log(`  On your phone:     http://${i.address}:${PORT}   (same Wi-Fi)`);
    }
  }
  console.log('');
});
