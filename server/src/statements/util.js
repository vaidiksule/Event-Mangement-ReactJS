// Shared helpers for reading bank / wallet statements.

export class ImportError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');

function ymd(y, m, d) {
  if (y < 100) y += 2000;
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1) return null; // e.g. 31 Feb
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Date text -> 'YYYY-MM-DD' or null. Numeric dates are read day-first, as Indian banks write them. */
export function parseDateText(input) {
  if (input == null) return null;
  if (input instanceof Date) return Number.isNaN(input.getTime()) ? null : `${input.getUTCFullYear()}-${pad(input.getUTCMonth() + 1)}-${pad(input.getUTCDate())}`;
  const s = String(input).trim();
  let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/))) return ymd(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})(?!\d)/))) return ymd(+m[3], +m[2], +m[1]);
  if ((m = s.match(/^(\d{1,2})[-/. ]([A-Za-z]{3,9})[-/.,\s]+(\d{4}|\d{2})(?!\d)/))) {
    const mon = MONTHS[m[2].toLowerCase().slice(0, 4)] ?? MONTHS[m[2].toLowerCase().slice(0, 3)];
    return mon ? ymd(+m[3], mon, +m[1]) : null;
  }
  if ((m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})(?!\d)/))) {
    const mon = MONTHS[m[1].toLowerCase().slice(0, 4)] ?? MONTHS[m[1].toLowerCase().slice(0, 3)];
    return mon ? ymd(+m[3], mon, +m[2]) : null;
  }
  return null;
}

/** Excel stores dates as day counts from 1899-12-30. */
export function excelSerialToDate(n) {
  if (!Number.isFinite(n) || n < 20000 || n > 80000) return null;
  return parseDateText(new Date(Math.round((n - 25569) * 86400000)));
}

export function cellToDate(cell) {
  if (typeof cell === 'number') return excelSerialToDate(cell);
  return parseDateText(cell);
}

/**
 * Amount cell -> { paise, sign, drcr } or null. Understands "1,234.50", "₹500", "Rs. 500", "(500.00)",
 * "- Rs.500", "+500", "1,200.00 Dr" and plain numbers. `sign` is -1 for money out, +1 for money in, 0 if
 * the text does not say.
 */
export function parseAmount(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v === 0) return null;
    return { paise: Math.round(Math.abs(v) * 100), sign: v < 0 ? -1 : 0, drcr: null };
  }
  let s = String(v).trim();
  if (!s) return null;
  let sign = 0;
  let drcr = null;
  const suffix = s.match(/\b(dr|cr|debit|credit)\.?\s*$/i);
  if (suffix) { drcr = /^d/i.test(suffix[1]) ? 'dr' : 'cr'; s = s.slice(0, suffix.index); }
  const prefix = s.match(/^\s*(dr|cr|debit|credit)\b\.?/i);
  if (prefix) { drcr = /^d/i.test(prefix[1]) ? 'dr' : 'cr'; s = s.slice(prefix[0].length); }
  if (/^\s*\(.*\)\s*$/.test(s)) sign = -1;
  if (/^\s*[-−–]/.test(s)) sign = -1;
  else if (/^\s*\+/.test(s)) sign = 1;
  s = s.replace(/rs\.?|inr|₹|rupees?|\/-|[\s,()+\-−–]/gi, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (!(n > 0)) return null;
  if (drcr === 'dr') sign = -1;
  if (drcr === 'cr') sign = 1;
  return { paise: Math.round(n * 100), sign, drcr };
}

const BANK_WORDS = new Set([
  'upi', 'dr', 'cr', 'neft', 'imps', 'rtgs', 'ach', 'pos', 'atm', 'nach', 'payment', 'paymentfrom', 'phonepe', 'googlepay', 'gpay', 'paytm', 'bhim', 'amazonpay',
  'hdfc', 'sbi', 'icici', 'axis', 'kotak', 'yes', 'idfc', 'bob', 'pnb', 'canara', 'union', 'bank', 'ltd', 'limited', 'okhdfcbank', 'okicici', 'oksbi', 'okaxis', 'ybl', 'ibl', 'axl',
  'transfer', 'from', 'to', 'by', 'ref', 'upi-ref', 'na', 'collect', 'request', 'mandate',
]);

const BANK_CODE = /^(ok)?(hdfc|icic|icici|sbi|sbin|axis|utib|kotak|kkbk|yes|yesb|idfc|idfb|pnb|punb|canara|cnrb|bob|barb|union|ubin|ybl|ibl|axl|paytm|apl)[a-z0-9]*$/i;
const stripBankTail = (name) => {
  const toks = name.split(/\s+/);
  while (toks.length > 1 && BANK_CODE.test(toks[toks.length - 1])) toks.pop();
  return toks.join(' ');
};

/** Best guess at who the other side of a transaction is. */
export function counterparty(description) {
  const d = String(description || '').replace(/\s+/g, ' ').trim();
  let m = d.match(/\b(?:paid to|received from|payment to|payment from|sent to|transfer to|transfer from|credited by|debited to)\s+(.+?)(?:\s+(?:transaction id|utr|ref|upi)\b.*)?$/i);
  if (m) return m[1].replace(/[-/|].*$/, '').trim();
  const segs = d.split(/[/|]|\s-\s|-(?=[A-Za-z@])/).map((x) => x.trim());
  for (const seg of segs) {
    if (!/^[A-Za-z][A-Za-z .&'()]{2,40}$/.test(seg)) continue;
    const toks = seg.toLowerCase().split(/\s+/);
    if (toks.every((t) => BANK_WORDS.has(t.replace(/[^a-z]/g, '')))) continue;
    if (BANK_WORDS.has(seg.toLowerCase().replace(/[^a-z]/g, ''))) continue;
    return stripBankTail(seg);
  }
  return d.slice(0, 40);
}

/** Stable key for "the same payee" across statements (used for remembered rules). */
export const counterpartyKey = (description) =>
  counterparty(description).toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
