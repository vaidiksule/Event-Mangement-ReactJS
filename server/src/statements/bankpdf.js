// Bank statement PDF text -> transactions.
//
// Rows start with a date; the money columns are at the end of the row, the last number being the running
// balance. Whether a row is a debit or a credit is decided from the change in balance (reliable), then from a
// Dr/Cr marker, then from the narration (UPI/CR, SALARY ...) - and flagged as uncertain only in that last case.
import { ImportError, parseDateText } from './util.js';

const DATE_START = /^(\d{1,2}[-/. ](?:\d{1,2}|[A-Za-z]{3,9})[-/., ]+\d{2,4}|\d{4}-\d{2}-\d{2})\b/;
const MONEY = /(?<![\d.])(\d{1,3}(?:,\d{2,3})*\.\d{2}|\d+\.\d{2})(?:\s?(Cr|Dr|CR|DR))?(?![\d.])/g;
const NOISE = /^(page \d+|statement of account|account (no|number|statement)|opening balance|closing balance|total|date\s+(narration|description|particulars)|txn date|brought forward|carried forward|\*+)/i;

const CREDIT_WORDS = /\b(cr|credit|credited|deposit|salary|refund|reversal|interest paid|int\.? ?pd|by transfer|upi\/cr|neft cr|imps cr|received)\b/i;
const DEBIT_WORDS = /\b(dr|debit|debited|withdrawal|wdl|atm|pos|to transfer|upi\/dr|neft dr|imps dr|charges|chg|paid)\b/i;

export function parseBankLines(lines) {
  const rows = [];
  let cur = null;
  let opening = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/opening balance/i.test(line) && opening === null) {
      const m = [...line.matchAll(MONEY)];
      if (m.length) opening = Math.round(Number(m[m.length - 1][1].replace(/,/g, '')) * 100);
    }
    if (DATE_START.test(line)) { cur = { first: line, extra: [] }; rows.push(cur); continue; }
    if (cur && !NOISE.test(line)) cur.extra.push(line);
  }

  const txns = [];
  let prevBalance = opening;
  let uncertain = 0;
  for (const r of rows) {
    const text = [r.first, ...r.extra].join(' ');
    const date = parseDateText(r.first);
    if (!date) continue;
    MONEY.lastIndex = 0;
    const money = [...text.matchAll(MONEY)].map((m) => ({ paise: Math.round(Number(m[1].replace(/,/g, '')) * 100), drcr: m[2] ? m[2].toLowerCase() : null, at: m.index, len: m[0].length }));
    if (money.length === 0) continue;

    let amount;
    let balance = null;
    if (money.length >= 2) { amount = money[money.length - 2]; balance = money[money.length - 1]; } else amount = money[0];

    let direction = null;
    if (balance && prevBalance !== null) {
      if (Math.abs(prevBalance + amount.paise - balance.paise) <= 1) direction = 'in';
      else if (Math.abs(prevBalance - amount.paise - balance.paise) <= 1) direction = 'out';
    }
    if (!direction && amount.drcr) direction = amount.drcr === 'cr' ? 'in' : 'out';
    let guessed = false;
    if (!direction) {
      const inScore = CREDIT_WORDS.test(text);
      const outScore = DEBIT_WORDS.test(text);
      if (inScore && !outScore) direction = 'in';
      else if (outScore && !inScore) direction = 'out';
      else { direction = outScore ? 'out' : 'in'; }
      guessed = true;
      uncertain++;
    }
    if (balance) prevBalance = balance.paise;

    // narration = text between the (first) date(s) and the first money figure, plus wrapped lines
    let desc = text;
    for (const m of [...money].sort((a, b) => b.at - a.at)) desc = desc.slice(0, m.at) + ' ' + desc.slice(m.at + m.len);
    desc = desc.replace(DATE_START, ' ').replace(DATE_START, ' ').replace(/\s+/g, ' ').trim();
    const ref = (desc.match(/\b\d{9,16}\b/) || [])[0] || '';
    txns.push({ date, description: desc.slice(0, 200), amount: amount.paise, direction, ref, ...(guessed ? { uncertain: true } : {}) });
  }
  if (txns.length === 0) throw new ImportError('no_transactions', 'No transactions found');
  return { txns, warnings: uncertain ? ['direction_guessed'] : [] };
}
