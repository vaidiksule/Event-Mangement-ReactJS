// Turns parsed statement lines into reviewable suggestions, and records what was imported.
// Pure suggestion logic lives in `suggest` (tested without a database).
import crypto from 'node:crypto';
import { matchPeople, guessCategory } from './parse.js';
import { counterparty, counterpartyKey } from './statements/util.js';

const CASH = /\b(atm|nwd|cash (wdl|withdrawal)|cash wdl|self)\b/i;
const BANK_INTEREST = /\b(int\.? ?pd|interest (paid|credit)|int credit|sb int)\b/i;
const BANK_CHARGE = /\b(sms (chg|charge)|charges?|chg|annual fee|min bal|debit card (fee|annual)|gst)\b/i;

// Statement narrations glue words together with - / @ _, so split on every non-letter.
const tokens = (s) => String(s || '').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

const normDesc = (d) => String(d || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

export function fingerprints(txns) {
  const seen = new Map();
  return txns.map((t) => {
    const base = crypto.createHash('sha1').update([t.date, t.amount, t.direction, t.ref || '', normDesc(t.description)].join('|')).digest('hex').slice(0, 24);
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}.${n}`; // two identical lines on one day are two payments
  });
}

const loanBrief = (l) => ({ id: l.id, start_date: l.start_date, totalOwed: l.totalOwed });

/**
 * Suggest what a statement line is.
 * ctx: { people, loans (active, with totalOwed), rules: Map(key -> rule), categories }
 * Returns { kind, person_id, loan_id, loans, candidates, category, confidence, reason, issues }
 *   kind: receive | repay | lend | borrow | expense | income | ignore
 */
export function suggest(txn, ctx) {
  const inbound = txn.direction === 'in';
  const who = counterparty(txn.description);
  const key = counterpartyKey(txn.description);
  const out = { kind: null, person_id: null, loan_id: null, loans: [], candidates: [], category: null, confidence: 'low', reason: 'none', issues: [], key };
  const categories = ctx.categories?.length ? ctx.categories : ['Other'];

  const forPerson = (personId, confidence, reason) => {
    const loans = ctx.loans.filter((l) => l.person_id === personId);
    const lent = loans.filter((l) => l.direction === 'lent');
    const borrowed = loans.filter((l) => l.direction === 'borrowed');
    out.person_id = personId;
    out.reason = reason;
    out.confidence = confidence;
    if (inbound) {
      if (lent.length > 0) {
        out.kind = 'receive';
        out.loans = lent.map(loanBrief);
        if (lent.length === 1) out.loan_id = lent[0].id; else { out.issues.push('loan_ambiguous'); out.confidence = 'medium'; }
      } else {
        out.kind = 'borrow';
        out.confidence = 'low';
        out.issues.push('no_open_loan');
        out.loans = borrowed.map(loanBrief);
      }
    } else if (borrowed.length > 0 && lent.length === 0) {
      out.kind = 'repay';
      out.loans = borrowed.map(loanBrief);
      if (borrowed.length === 1) out.loan_id = borrowed[0].id; else { out.issues.push('loan_ambiguous'); out.confidence = 'medium'; }
    } else {
      out.kind = 'lend';
      out.loans = lent.map(loanBrief);
      if (lent.length > 0) { out.issues.push('lend_new_or_topup'); out.confidence = 'medium'; } else out.confidence = 'low';
      if (borrowed.length > 0 && lent.length === 0) out.issues.push('lend_or_repay');
    }
  };

  // 1. a remembered rule for this payee
  const rule = key && ctx.rules?.get(key);
  if (rule) {
    if (rule.action === 'ignore') return { ...out, kind: 'ignore', confidence: 'high', reason: 'rule' };
    if (rule.action === 'expense' && !inbound) return { ...out, kind: 'expense', category: categories.includes(rule.category) ? rule.category : 'Other', confidence: 'high', reason: 'rule' };
    if (rule.action === 'income' && inbound) return { ...out, kind: 'income', category: rule.category || 'Income', confidence: 'high', reason: 'rule' };
    if (rule.action === 'person' && rule.person_id && ctx.people.some((p) => p.id === rule.person_id)) {
      forPerson(rule.person_id, 'high', 'rule');
      if (out.confidence === 'high' && out.issues.length === 0) return out;
      return out;
    }
  }

  // 2. a person we know
  const ws = tokens(`${who} ${txn.description}`);
  const m = matchPeople(ws, ctx.people);
  if (m.best) {
    const full = m.tokens.length >= 2 || ctx.people.find((p) => p.id === m.best.id).name.trim().split(/\s+/).length === 1;
    forPerson(m.best.id, full ? 'high' : 'medium', 'name');
    return out;
  }
  if (m.candidates.length > 1) {
    return { ...out, kind: inbound ? 'receive' : 'lend', candidates: m.candidates.map((p) => ({ id: p.id, name: p.name })), issues: ['person_ambiguous'], reason: 'name' };
  }

  // 3. well-known patterns
  if (CASH.test(txn.description) && !inbound) return { ...out, kind: 'ignore', confidence: 'medium', reason: 'cash' };
  if (inbound && BANK_INTEREST.test(txn.description)) return { ...out, kind: 'income', category: 'Interest', confidence: 'high', reason: 'bank_interest' };
  if (!inbound) {
    const g = guessCategory(tokens(txn.description), categories);
    if (BANK_CHARGE.test(txn.description) && !g.guessed) return { ...out, kind: 'expense', category: categories.includes('Other') ? 'Other' : categories[0], confidence: 'medium', reason: 'bank_charge' };
    return { ...out, kind: 'expense', category: g.category, confidence: g.guessed ? 'medium' : 'low', reason: g.guessed ? 'keyword' : 'none', issues: g.guessed ? [] : ['category_guess'] };
  }
  return { ...out, kind: 'income', category: 'Income', confidence: 'low', reason: 'none', issues: ['unknown_sender'] };
}


/** Existing entry that is probably the same money movement, typed in by hand. */
export function findDuplicate(txn, existing) {
  const day = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000;
  const t = day(txn.date);
  for (const e of existing) {
    if (e.amount !== txn.amount || Math.abs(day(e.date) - t) > 3) continue;
    const moneyIn = (e.kind === 'payment' && e.direction === 'lent') || (e.kind === 'disbursement' && e.direction === 'borrowed') || e.kind === 'income';
    const moneyOut = (e.kind === 'payment' && e.direction === 'borrowed') || (e.kind === 'disbursement' && e.direction === 'lent') || e.kind === 'expense';
    if ((txn.direction === 'in' && moneyIn) || (txn.direction === 'out' && moneyOut)) {
      return { entry_id: e.id, date: e.date, kind: e.kind, person_name: e.person_name || null, category: e.category || null };
    }
  }
  return null;
}

/** Everything the review screen needs. */
export async function review(db, txns, { people, loans, categories }) {
  const fps = fingerprints(txns);
  const done = new Set(
    (await db.all('SELECT fingerprint FROM khaata.imported_txns WHERE fingerprint = ANY(?::text[])', fps)).map((r) => r.fingerprint),
  );
  const rules = new Map((await db.all('SELECT * FROM khaata.import_rules')).map((r) => [r.key, r]));
  const dates = txns.map((t) => t.date).sort();
  const existing = dates.length
    ? await db.all(
        `SELECT e.id, e.date, e.kind, e.amount, e.category, p.name AS person_name, l.direction AS direction
         FROM khaata.entries e LEFT JOIN khaata.people p ON p.id = e.person_id LEFT JOIN khaata.loans l ON l.id = e.loan_id
         WHERE NOT e.voided AND NOT e.system AND e.source != 'import' AND e.date >= ?::date - 3 AND e.date <= ?::date + 3
           AND e.kind IN ('payment','disbursement','expense','income')`,
        dates[0], dates[dates.length - 1])
    : [];

  let alreadyImported = 0;
  const rows = [];
  txns.forEach((t, i) => {
    if (done.has(fps[i])) { alreadyImported++; return; }
    const s = suggest(t, { people, loans, rules, categories });
    const duplicate = findDuplicate(t, existing);
    rows.push({
      fingerprint: fps[i], ...t, counterparty: counterparty(t.description), suggestion: s, duplicate,
      selected: !duplicate && s.confidence !== 'low' && s.kind !== 'ignore',
    });
  });
  return { rows, alreadyImported };
}

/** Remember how a payee was handled so the next statement needs fewer taps. */
export async function remember(db, key, kind, { person_id, category }) {
  if (!key) return;
  let action;
  if (kind === 'ignore') action = 'ignore';
  else if (kind === 'expense') action = 'expense';
  else if (kind === 'income') action = 'income';
  else if (person_id) action = 'person';
  else return;
  await db.run(
    `INSERT INTO khaata.import_rules(key, action, category, person_id) VALUES(?,?,?,?)
     ON CONFLICT(key) DO UPDATE SET action = excluded.action, category = excluded.category, person_id = excluded.person_id`,
    key, action, kind === 'expense' || kind === 'income' ? category ?? null : null, action === 'person' ? person_id : null);
}

