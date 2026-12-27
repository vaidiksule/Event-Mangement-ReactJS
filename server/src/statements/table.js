// Spreadsheet-like statements (CSV / XLSX): find the header row, map the columns, read the rows.
import { ImportError, cellToDate, parseAmount, parseDateText } from './util.js';

// ---------- CSV ----------

export function parseCsv(text) {
  const t = text.replace(/^\uFEFF/, '');
  const firstLines = t.split(/\r?\n/).slice(0, 30).join('\n');
  const count = (c) => (firstLines.match(new RegExp(`\\${c}`, 'g')) || []).length;
  const delim = [',', ';', '\t', '|'].map((d) => [d, count(d)]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows.map((r) => r.map((x) => x.trim()));
}

// ---------- header detection ----------

const HEADER_WORDS = {
  date: [/^(txn|tran|trans|transaction|posting|booking)\.? ?date/, /^date$/, /^date\b/, /^value ?date/],
  desc: [/narration/, /description/, /particulars/, /transaction details/, /transaction remarks/, /remarks/, /^details/, /^payee/, /^to\/from/],
  debit: [/withdrawal/, /^debit/, /^dr\b/, /paid out/, /money out/],
  credit: [/deposit/, /^credit/, /^cr\b/, /paid in/, /money in/],
  amount: [/^amount/, /txn amount/, /transaction amount/],
  type: [/^dr ?\/ ?cr/, /^cr ?\/ ?dr/, /^type$/, /transaction type/, /^txn type/],
  ref: [/chq|cheque/, /ref(erence)?\.? ?(no|num)?/, /utr/],
  balance: [/balance/],
};

const norm = (c) => String(c ?? '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z/ ]/g, ' ').replace(/\s+/g, ' ').trim();

function detectMapping(header) {
  const cells = header.map(norm);
  const used = new Set();
  const m = {};
  for (const key of ['type', 'debit', 'credit', 'date', 'desc', 'amount', 'ref', 'balance']) {
    for (const re of HEADER_WORDS[key]) {
      const idx = cells.findIndex((c, i) => !used.has(i) && c && re.test(c));
      if (idx >= 0) { m[key] = idx; used.add(idx); break; }
    }
  }
  return m;
}

function findHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 80); i++) {
    const m = detectMapping(rows[i]);
    if (m.date !== undefined && (m.debit !== undefined || m.credit !== undefined || m.amount !== undefined)) return { index: i, mapping: m };
  }
  return null;
}

/**
 * rows: array of arrays of cells (strings / numbers / Dates).
 * mapping: optional manual override of column indexes { date, desc, debit, credit, amount, type, ref }.
 */
export function parseTable(rows, mapping) {
  let found = null;
  if (mapping) {
    // Manual mapping: the header is the last row before the first row that starts with a date.
    const first = rows.findIndex((r) => cellToDate(r[mapping.date]));
    found = { index: Math.max(0, first - 1), mapping };
  } else found = findHeader(rows);
  if (!found) {
    const widest = rows.slice(0, 40).reduce((a, r) => (r.length > a.length ? r : a), []);
    throw Object.assign(new ImportError('needs_mapping', 'Could not find the columns'), {
      headers: widest.map((c) => String(c ?? '')),
      sample: rows.slice(0, 40).map((r) => r.map((c) => String(c ?? ''))),
    });
  }
  const { index, mapping: m } = found;
  const get = (r, k) => (m[k] === undefined || m[k] === null || m[k] === '' ? undefined : r[m[k]]);
  const txns = [];
  const warnings = [];
  let skipped = 0;
  for (const r of rows.slice(index + 1)) {
    const date = cellToDate(get(r, 'date'));
    if (!date) { if (r.some((c) => c !== '' && c != null)) skipped++; continue; }
    const debit = parseAmount(get(r, 'debit'));
    const credit = parseAmount(get(r, 'credit'));
    let paise = null;
    let direction = null;
    let guessed = false;
    if (debit && !credit) { paise = debit.paise; direction = 'out'; }
    else if (credit && !debit) { paise = credit.paise; direction = 'in'; }
    else if (debit && credit) { // some banks fill both columns; the larger side is the real movement
      if (credit.paise >= debit.paise) { paise = credit.paise; direction = 'in'; } else { paise = debit.paise; direction = 'out'; }
    } else {
      const a = parseAmount(get(r, 'amount'));
      if (!a) continue;
      paise = a.paise;
      const typeText = String(get(r, 'type') ?? '').toLowerCase();
      if (/^(dr|debit|d|withdrawal|paid)/.test(typeText)) direction = 'out';
      else if (/^(cr|credit|c|deposit|received)/.test(typeText)) direction = 'in';
      else if (a.sign) direction = a.sign < 0 ? 'out' : 'in';
      else { direction = 'out'; guessed = true; }
    }
    const description = [get(r, 'desc')].filter(Boolean).map(String).join(' ').replace(/\s+/g, ' ').trim();
    txns.push({ date, description, amount: paise, direction, ref: get(r, 'ref') ? String(get(r, 'ref')).trim() : '', ...(guessed ? { uncertain: true } : {}) });
  }
  if (txns.length === 0) throw new ImportError('no_transactions', 'No transactions found');
  if (txns.some((t) => t.uncertain)) warnings.push('direction_guessed');
  return { txns, warnings, mapping: m, headerRow: index, skipped };
}

export { parseDateText };
