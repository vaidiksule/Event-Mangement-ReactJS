const TOKEN_KEY = 'sk_token';

export const getToken = () => {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
};
export const setToken = (t) => {
  clearCache(); // never show one login's figures to the next
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ }
};

// ----- what the server said last -----
// Kept in memory only, so a screen seen before opens at once and is refreshed behind the scenes.
// Any change made here empties it: after saving, only fresh figures are shown.
const seen = new Map();
const asking = new Map();
let epoch = 0;
export const clearCache = () => { seen.clear(); asking.clear(); epoch++; };
export const peek = (path) => seen.get(path);

/** GET with one request shared by everyone asking for the same thing at the same moment. */
export function load(path) {
  if (asking.has(path)) return asking.get(path);
  const started = epoch;
  const p = api(path).then((data) => {
    if (started === epoch) seen.set(path, data);
    return data;
  }).finally(() => { if (asking.get(path) === p) asking.delete(path); });
  asking.set(path, p);
  return p;
}
export const preload = (...paths) => paths.forEach((p) => load(p).catch(() => {}));

// ----- the thin line at the top that shows work in progress -----
let working = 0;
const activity = (n) => { working += n; window.dispatchEvent(new CustomEvent('sk-busy', { detail: working > 0 })); };
async function send(url, options) {
  activity(1);
  try { return await fetch(url, options); } finally { activity(-1); }
}

export class ApiError extends Error {
  constructor(status, message, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  const token = getToken();
  let res;
  try {
    res = await send(`/api${path}`, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'offline');
  }
  const data = await res.json().catch(() => null);
  if (res.status === 401 && token && !path.startsWith('/auth/')) {
    setToken(null);
    window.dispatchEvent(new Event('sk-unauth'));
  }
  if (!res.ok) throw new ApiError(res.status, data?.error || (res.status === 413 ? 'too_big' : 'error'), data);
  if (method !== 'GET') clearCache();
  return data;
}

/** Send a statement file for reading. The PDF password goes in a header, never in the URL. */
export async function uploadStatement(file, { password, mapping } = {}) {
  const q = new URLSearchParams({ filename: file.name });
  if (mapping) q.set('mapping', JSON.stringify(mapping));
  let res;
  try {
    res = await send(`/api/import/parse?${q}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${getToken()}`, 'content-type': 'application/octet-stream', ...(password ? { 'x-statement-password': password } : {}) },
      body: file,
    });
  } catch {
    throw new ApiError(0, 'offline');
  }
  const data = await res.json().catch(() => null);
  if (res.status === 401) { setToken(null); window.dispatchEvent(new Event('sk-unauth')); }
  if (!res.ok) throw new ApiError(res.status, data?.error || (res.status === 413 ? 'too_big' : 'error'), data);
  return data;
}
