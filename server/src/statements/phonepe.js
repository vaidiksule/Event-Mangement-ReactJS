// PhonePe "Transaction Statement" PDF text -> transactions.
//
// Each transaction is a block that starts with a date line such as "Dec 05, 2024" and contains a time,
// "Paid to X" / "Received from X", DEBIT or CREDIT, an amount like ₹1,200 and Transaction ID / UTR lines.
// The text extractor may put the pieces of a block on one line or on several, so this works on whole blocks.
import { ImportError, parseDateText } from './util.js';

const DATE_START = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2}, \d{4}\b/i;
const META = /^(transaction id|utr no|utr|paid by|credited to|debited from|ref no|reference|bank|upi ref)\b/i;
const TIME = /\b\d{1,2}:\d{2}(?::\d{2})?\s?(am|pm)?\b/i;

export function looksLikePhonePe(lines) {
  const head = lines.slice(0, 60).join('\n');
  return /phonepe/i.test(head) || (lines.filter((l) => DATE_START.test(l)).length >= 2 && /\b(DEBIT|CREDIT)\b/.test(lines.join('\n')));
}

export function parsePhonePe(lines) {
  const blocks = [];
  let cur = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (DATE_START.test(line)) { cur = [line]; blocks.push(cur); } else if (cur) cur.push(line);
  }
  const txns = [];
  for (const b of blocks) {
    const text = b.join('  ');
    const date = parseDateText(b[0]);
    const type = text.match(/\b(DEBIT|CREDIT)\b/);
    const amt = text.match(/(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)/i);
    if (!date || !type || !amt) continue;
    const paise = Math.round(Number(amt[1].replace(/,/g, '')) * 100);
    if (!(paise > 0)) continue;

    // description: everything that is not the date, time, type, amount or a metadata line
    const parts = [];
    for (let i = 0; i < b.length; i++) {
      let l = b[i];
      if (i === 0) l = l.replace(DATE_START, '');
      l = l.replace(/\b(DEBIT|CREDIT)\b/g, ' ').replace(/(?:₹|Rs\.?|INR)\s*[\d,]+(?:\.\d{1,2})?/gi, ' ').replace(TIME, ' ');
      l = l.replace(/\s+/g, ' ').trim();
      if (!l || META.test(l)) continue;
      // metadata can share a line with the description: cut it off
      l = l.replace(/\s+(transaction id|utr no\.?|paid by|credited to|debited from)\b.*$/i, '').trim();
      if (l) parts.push(l);
    }
    const ref = (text.match(/Transaction ID\s*:?\s*([A-Z0-9]+)/i) || text.match(/UTR No\.?\s*:?\s*(\d+)/i) || [])[1] || '';
    txns.push({ date, description: parts.join(' ').slice(0, 200), amount: paise, direction: type[1] === 'DEBIT' ? 'out' : 'in', ref });
  }
  if (txns.length === 0) throw new ImportError('no_transactions', 'No PhonePe transactions found');
  return { txns, warnings: [] };
}
