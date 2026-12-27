const TOKEN_KEY = 'sk_token';

export const getToken = () => {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
};
export const setToken = (t) => {
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ }
};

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
    res = await fetch(`/api${path}`, {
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
  if (!res.ok) throw new ApiError(res.status, data?.error || 'error', data);
  return data;
}

/** Send a statement file for reading. The PDF password goes in a header, never in the URL. */
export async function uploadStatement(file, { password, mapping } = {}) {
  const q = new URLSearchParams({ filename: file.name });
  if (mapping) q.set('mapping', JSON.stringify(mapping));
  let res;
  try {
    res = await fetch(`/api/import/parse?${q}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${getToken()}`, 'content-type': 'application/octet-stream', ...(password ? { 'x-statement-password': password } : {}) },
      body: file,
    });
  } catch {
    throw new ApiError(0, 'offline');
  }
  const data = await res.json().catch(() => null);
  if (res.status === 401) { setToken(null); window.dispatchEvent(new Event('sk-unauth')); }
  if (!res.ok) throw new ApiError(res.status, data?.error || 'error', data);
  return data;
}

export async function downloadBackup() {
  const res = await fetch('/api/backup', { headers: { authorization: `Bearer ${getToken()}` } });
  if (!res.ok) throw new ApiError(res.status, 'backup failed');
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `sule-khaata-${new Date().toISOString().slice(0, 10)}.db`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
