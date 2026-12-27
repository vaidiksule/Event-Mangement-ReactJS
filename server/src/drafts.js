import { audit } from './db.js';
import { getLoan, insertEntry } from './ledger.js';
import { parseAllocation } from './engine.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const bad = (msg) => new HttpError(400, msg);

export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))
  && new Date(s).toISOString().slice(0, 10) === s; // rejects 31 February
export const isMonth = (s) => typeof s === 'string' && /^\d{4}-\d{2}$/.test(s);
export const posInt = (n) => Number.isInteger(n) && n > 0;
export const str = (v, max = 500) => (v == null ? null : String(v).trim().slice(0, max) || null);


export function parseTerms(body, existing = {}) {
  const t = { ...existing, ...body };
  const out = {};
  out.direction = t.direction;
  if (!['lent', 'borrowed'].includes(out.direction)) throw bad('direction must be lent or borrowed');
  out.rate_percent = Number(t.rate_percent);
  if (!(out.rate_percent >= 0 && out.rate_percent <= 100)) throw bad('rate_percent must be 0-100');
  out.rate_period = t.rate_period || 'month';
  if (!['month', 'year'].includes(out.rate_period)) throw bad('rate_period must be month or year');
  out.interest_type = t.interest_type || 'simple';
  if (!['simple', 'compound'].includes(out.interest_type)) throw bad('interest_type must be simple or compound');
  out.interest_basis = t.interest_basis || 'start';
  if (!['start', 'daily'].includes(out.interest_basis)) throw bad('interest_basis must be start or daily');
  out.expected_monthly = t.expected_monthly == null || t.expected_monthly === '' ? null : Number(t.expected_monthly);
  if (out.expected_monthly !== null && !posInt(out.expected_monthly)) throw bad('expected_monthly must be paise > 0 or empty');
  out.penalty_type = t.penalty_type || 'none';
  if (!['none', 'fixed', 'percent', 'manual'].includes(out.penalty_type)) throw bad('invalid penalty_type');
  out.penalty_value = Number(t.penalty_value) || 0;
  if (out.penalty_value < 0) throw bad('penalty_value cannot be negative');
  out.allocation = parseAllocation(t.allocation).join(',');
  out.grace_days = Number.isInteger(Number(t.grace_days)) ? Number(t.grace_days) : 0;
  if (out.grace_days < 0 || out.grace_days > 60) throw bad('grace_days must be 0-60');
  out.notes = str(t.notes, 1000);
  return out;
}

export async function createLoan(db, { personId, startDate, amount, terms: t, note, source }) {
  const loanId = await db.insert(
    `INSERT INTO khaata.loans(person_id, direction, start_date, rate_percent, rate_period, interest_type, interest_basis,
       expected_monthly, penalty_type, penalty_value, allocation, grace_days, notes)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    personId, t.direction, startDate, t.rate_percent, t.rate_period, t.interest_type, t.interest_basis,
    t.expected_monthly, t.penalty_type, t.penalty_value, t.allocation, t.grace_days, t.notes);
  await insertEntry(db, { loan_id: loanId, person_id: personId, date: startDate, kind: 'disbursement', amount, note, source });
  await audit(db, 'create', 'loan', loanId, { ...t, amount, source });
  return loanId;
}


/**
 * Save one confirmed draft (from quick entry or a statement import).
 * Returns what was created; loan ids touched are added to `touched` so the caller can re-run the monthly close.
 */
export async function commitDraft(db, it, { categories, touched, source }) {
  const note = str(it.note);
  if (!isDate(it.date)) throw bad('date must be YYYY-MM-DD');
  if (!posInt(it.amount)) throw bad('amount must be paise > 0');
  if (it.kind === 'expense' || it.kind === 'income') {
    const category = str(it.category, 80) ?? (it.kind === 'expense' ? 'Other' : 'Income');
    if (it.kind === 'expense' && !categories.includes(category)) throw bad('unknown category');
    return { kind: it.kind, id: await insertEntry(db, { date: it.date, kind: it.kind, amount: it.amount, category, note, source }) };
  }
  if (it.kind === 'receive' || it.kind === 'repay') {
    const loan = await getLoan(db, it.loan_id);
    if (!loan || loan.status !== 'active') throw bad('loan_id is required for a payment');
    if (loan.direction !== (it.kind === 'receive' ? 'lent' : 'borrowed')) throw bad('that loan is the other way round');
    touched.add(loan.id);
    return { kind: it.kind, loan_id: loan.id, id: await insertEntry(db, { loan_id: loan.id, person_id: loan.person_id, date: it.date, kind: 'payment', amount: it.amount, note, source }) };
  }
  if (it.kind === 'lend' || it.kind === 'borrow') {
    const direction = it.kind === 'lend' ? 'lent' : 'borrowed';
    if (it.topup_loan_id) {
      const loan = await getLoan(db, it.topup_loan_id);
      if (!loan || loan.status !== 'active' || loan.direction !== direction) throw bad('cannot add to that loan');
      if (it.date < loan.start_date) throw bad('A top-up cannot be before the loan start date');
      touched.add(loan.id);
      return { kind: it.kind, loan_id: loan.id, id: await insertEntry(db, { loan_id: loan.id, person_id: loan.person_id, date: it.date, kind: 'disbursement', amount: it.amount, note, source }) };
    }
    let personId = it.person_id;
    if (!personId && str(it.new_person_name, 120)) {
      const name = str(it.new_person_name, 120);
      personId = (await db.get('SELECT id FROM khaata.people WHERE lower(name) = lower(?) AND NOT archived', name))?.id
        ?? await db.insert('INSERT INTO khaata.people(name) VALUES(?)', name);
    }
    if (!(await db.get('SELECT 1 FROM khaata.people WHERE id = ?', personId ?? null))) throw bad('person is required');
    const terms = parseTerms({ rate_percent: 3, ...(it.terms || {}), direction });
    const loanId = await createLoan(db, { personId, startDate: it.date, amount: it.amount, terms, note, source });
    touched.add(loanId);
    return { kind: it.kind, loan_id: loanId };
  }
  throw bad('unknown kind');
}
