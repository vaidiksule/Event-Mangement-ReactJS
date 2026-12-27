// Copies of the whole khaata kept on this phone (in the browser's own storage), so the records survive even if
// the online database is lost. A fresh copy is taken when the app is opened, at most once a day.
import { api, getToken, ApiError, clearCache } from './api.js';
import { todayLocal } from './format.js';

const KEEP = 7;

const request = (r) => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });

async function store(mode) {
  const open = indexedDB.open('sule-khaata', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('copies', { keyPath: 'day' });
  const db = await request(open);
  return db.transaction('copies', mode).objectStore('copies');
}

/** Take a copy now. Returns { day, at, data }. */
export async function saveCopy() {
  const data = await api('/backup');
  const copy = { day: todayLocal(), at: Date.now(), data };
  await request((await store('readwrite')).put(copy));
  const days = await request((await store('readonly')).getAllKeys());
  for (const day of days.sort().slice(0, -KEEP)) await request((await store('readwrite')).delete(day));
  navigator.storage?.persist?.(); // ask the browser not to clear it when space runs low
  return copy;
}

export async function latestCopy() {
  try {
    const s = await store('readonly');
    const days = await request(s.getAllKeys());
    return days.length ? await request((await store('readonly')).get(days.sort().at(-1))) : null;
  } catch { return null; }
}

export async function dailyCopy() {
  try {
    if ((await latestCopy())?.day !== todayLocal()) await saveCopy();
  } catch { /* no storage or no network: try again next time the app opens */ }
}

/** Save a copy as a normal file (Downloads), to keep on a computer or in Drive. */
export function downloadCopy(copy) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(copy.data)], { type: 'application/json' }));
  a.download = `sule-khaata-${copy.day}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** Replace everything online with the contents of a backup file. */
export async function restoreFile(file) {
  let body = file;
  const headers = { authorization: `Bearer ${getToken()}`, 'content-type': 'application/json' };
  const magic = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (magic[0] === 0x1f && magic[1] === 0x8b) headers['content-encoding'] = 'gzip'; // a .json.gz made on a PC
  else if (window.CompressionStream) {
    body = await new Response(file.stream().pipeThrough(new CompressionStream('gzip'))).blob();
    headers['content-encoding'] = 'gzip';
  }
  const res = await fetch('/api/restore', { method: 'POST', headers, body });
  if (!res.ok) throw new ApiError(res.status, 'restore failed');
  clearCache();
}
