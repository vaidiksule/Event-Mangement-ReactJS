export function money(paise) {
  const neg = paise < 0;
  const v = Math.abs(paise) / 100;
  const s = v.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
  return `${neg ? '-' : ''}₹${s}`;
}

/** '1,500.50' -> 150050 paise; null if not a positive number. */
export function parseRupees(text) {
  const n = Number(String(text ?? '').replace(/[,₹\s]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100);
}

export const toRupeeText = (paise) => (paise == null ? '' : String(paise / 100));

const locale = (lang) => (lang === 'hi' ? 'hi-IN' : 'en-IN');

export function fmtDate(s, lang = 'en') {
  if (!s) return '';
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale(lang), { day: 'numeric', month: 'short', year: 'numeric' });
}

export function fmtDay(s, lang = 'en') {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale(lang), { weekday: 'short', day: 'numeric', month: 'short' });
}

export function monthLabel(month, lang = 'en') {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(locale(lang), { month: 'long', year: 'numeric' });
}

export function shiftMonth(month, n) {
  const [y, m] = month.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

/** Today in India, the same day the server uses. */
export const todayIndia = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export function todayLocal() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function daysFromToday(date, today) {
  const a = new Date(`${today}T00:00:00`);
  const b = new Date(`${date}T00:00:00`);
  return Math.round((b - a) / 86400000);
}

export function fmtShort(s, lang = 'en') {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale(lang), { day: 'numeric', month: 'short', year: '2-digit' });
}
