import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { audit, getSetting, setSetting, tx } from './db.js';
import {
  pinIsSet, setPin, claimPin, validPinFormat, checkPin, login, logout, logoutAll, newSession, requireAuth, sameSecret, startAttempt, clearAttempts,
} from './auth.js';
import {
  todayStr, getLoan, entriesByLoan, insertEntry, syncLoan, syncAll, freezeHistory, loansWithSummary, loanDetail, getCategories, dashboard,
} from './ledger.js';
import { monthStatement } from './engine.js';
import { exportData, restoreData, validBackup } from './backup.js';
import { parseQuickEntry } from './parse.js';
import { ImportError } from './statements/util.js';
import { review, remember } from './importer.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST = path.resolve(here, '../../client/dist');

import { HttpError, bad, isDate, isMonth, posInt, str, parseTerms, createLoan, commitDraft } from './drafts.js';

const LOAN_ENTRY_KINDS = ['disbursement', 'payment', 'waiver', 'penalty', 'interest'];

const TERM_COLUMNS = [
  'direction', 'rate_percent', 'rate_period', 'interest_type', 'interest_basis', 'expected_monthly',
  'penalty_type', 'penalty_value', 'allocation', 'grace_days', 'notes',
];

// Vercel refuses bodies over 4.5 MB before they reach this code.
const UPLOAD_LIMIT = '4400kb';

/** Who is calling, for the wrong-PIN limit. Only Vercel's own header is trusted; anyone can send the others. */
const clientIp = (req) => (process.env.VERCEL && (req.get('x-vercel-forwarded-for') || req.get('x-real-ip'))) || req.socket?.remoteAddress || 'unknown';

/**
 * setupCode: secret needed to choose the first PIN, so a stranger who finds the address cannot claim the app.
 * cronSecret: lets Vercel's daily job add the month's interest.
 */
export function createApp(db, {
  today = todayStr, serveClient = true, setupCode = process.env.SETUP_CODE, setupCodeRequired = !!process.env.VERCEL, cronSecret = process.env.CRON_SECRET,
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  const api = express.Router();
  const json = express.json({ limit: '1mb' });
  // Backups are sent gzipped; the limit applies to the unpacked size.
  const bigJson = express.json({ limit: '60mb' });
  api.use((req, res, next) => {
    res.set('cache-control', 'no-store');
    (req.path === '/restore' ? next : json.bind(null, req, res, next))();
  });
  api.use((req, res, next) => { req.body ??= {}; next(); });

  // ----- auth (open) -----
  const needCode = () => !!setupCode || setupCodeRequired;
  api.get('/auth/status', async (req, res) => {
    const pinSet = await pinIsSet(db);
    res.json({ pinSet, setupCode: !pinSet && needCode() });
  });
  api.post('/auth/setup', async (req, res) => {
    if (await pinIsSet(db)) throw new HttpError(403, 'PIN already set');
    if (needCode()) {
      const attempt = await startAttempt(db, clientIp(req));
      if (attempt.locked) return res.status(429).json({ error: 'locked', retryInSeconds: attempt.locked });
      if (!setupCode || !sameSecret(req.body.code, setupCode)) throw new HttpError(401, 'setup code is wrong');
      await clearAttempts(db, clientIp(req));
    }
    if (!validPinFormat(req.body.pin)) throw bad('PIN must be 6 to 12 digits');
    if (!(await claimPin(db, req.body.pin))) throw new HttpError(403, 'PIN already set');
    await audit(db, 'setup', 'auth', null);
    res.json({ token: await newSession(db) });
  });
  api.post('/auth/login', async (req, res) => {
    const r = await login(db, req.body.pin, clientIp(req));
    if (r.error) return res.status(r.error === 'locked' ? 429 : 401).json(r);
    res.json(r);
  });

  // Called once a day by Vercel (see vercel.json) so interest is posted even if nobody opens the app.
  api.get('/cron/daily', async (req, res) => {
    if (!cronSecret || !sameSecret(req.get('authorization'), `Bearer ${cronSecret}`)) throw new HttpError(401, 'unauthorized');
    res.json({ loansChecked: await syncAll(db, today()) });
  });

  // ----- everything below needs a session -----
  api.use(requireAuth(db));

  api.post('/auth/logout', async (req, res) => {
    await logout(db, req.token);
    res.json({ ok: true });
  });
  api.post('/auth/change-pin', async (req, res) => {
    if (!validPinFormat(req.body.newPin)) throw bad('PIN must be 6 to 12 digits');
    const check = await checkPin(db, req.body.oldPin, clientIp(req));
    if (check.error === 'locked') return res.status(429).json(check);
    if (check.error) throw new HttpError(401, 'Current PIN is wrong');
    await setPin(db, req.body.newPin);
    await logoutAll(db);
    await audit(db, 'change_pin', 'auth', null);
    res.json({ token: await newSession(db) });
  });

  api.get('/meta', async (req, res) => {
    const [categories, language, defaults] = await Promise.all([getCategories(db), getSetting(db, 'language', 'en'), getSetting(db, 'loan_defaults', {})]);
    res.json({ today: today(), categories, settings: { language, defaults } });
  });

  api.put('/settings', async (req, res) => {
    const { language, categories, defaults } = req.body;
    if (language !== undefined) {
      if (!['en', 'hi'].includes(language)) throw bad('language must be en or hi');
      await setSetting(db, 'language', language);
    }
    if (categories !== undefined) {
      if (!Array.isArray(categories) || categories.some((c) => typeof c !== 'string' || !c.trim())) throw bad('categories must be a list of names');
      await setSetting(db, 'categories', [...new Set(categories.map((c) => c.trim()))]);
    }
    if (defaults !== undefined) await setSetting(db, 'loan_defaults', defaults);
    res.json({ ok: true });
  });

  // ----- people -----
  api.get('/people', async (req, res) => {
    const [people, loans] = await Promise.all([
      db.all('SELECT * FROM khaata.people WHERE NOT archived ORDER BY lower(name), id'),
      loansWithSummary(db, today()),
    ]);
    res.json(
      people.map((p) => {
        const mine = loans.filter((l) => l.person_id === p.id);
        const sum = (dir, f) => mine.filter((l) => l.direction === dir && l.status === 'active').reduce((a, l) => a + l.summary[f], 0);
        return {
          ...p,
          lent: sum('lent', 'totalOwed'),
          borrowed: sum('borrowed', 'totalOwed'),
          dues: sum('lent', 'dues'),
          overdue: mine.some((l) => l.direction === 'lent' && l.status === 'active' && l.summary.overdue),
          loanCount: mine.length,
        };
      }),
    );
  });

  api.post('/people', async (req, res) => {
    const name = str(req.body.name, 120);
    if (!name) throw bad('name is required');
    const exists = await db.get('SELECT id FROM khaata.people WHERE lower(name) = lower(?) AND NOT archived', name);
    if (exists && !req.body.allowDuplicate) throw new HttpError(409, 'A person with this name already exists');
    const id = await db.insert('INSERT INTO khaata.people(name, phone, notes) VALUES(?,?,?)', name, str(req.body.phone, 40), str(req.body.notes, 1000));
    await audit(db, 'create', 'person', id, { name });
    res.status(201).json(await db.get('SELECT * FROM khaata.people WHERE id = ?', id));
  });

  api.get('/people/:id', async (req, res) => {
    const person = await db.get('SELECT * FROM khaata.people WHERE id = ?', req.params.id);
    if (!person) throw new HttpError(404, 'Person not found');
    const loans = await loansWithSummary(db, today(), 'person_id = ?', person.id);
    res.json({ ...person, loans });
  });

  api.patch('/people/:id', async (req, res) => {
    const person = await db.get('SELECT * FROM khaata.people WHERE id = ?', req.params.id);
    if (!person) throw new HttpError(404, 'Person not found');
    const name = req.body.name !== undefined ? str(req.body.name, 120) : person.name;
    if (!name) throw bad('name is required');
    await db.run(
      'UPDATE khaata.people SET name = ?, phone = ?, notes = ?, archived = ? WHERE id = ?',
      name,
      req.body.phone !== undefined ? str(req.body.phone, 40) : person.phone,
      req.body.notes !== undefined ? str(req.body.notes, 1000) : person.notes,
      req.body.archived !== undefined ? !!req.body.archived : person.archived,
      person.id,
    );
    await audit(db, 'update', 'person', person.id, req.body);
    res.json(await db.get('SELECT * FROM khaata.people WHERE id = ?', person.id));
  });

  // ----- loans -----
  api.get('/loans', async (req, res) => {
    res.json(req.query.person_id ? await loansWithSummary(db, today(), 'person_id = ?', req.query.person_id) : await loansWithSummary(db, today()));
  });

  api.post('/loans', async (req, res) => {
    const person = await db.get('SELECT id FROM khaata.people WHERE id = ?', req.body.person_id ?? null);
    if (!person) throw bad('person_id is invalid');
    if (!isDate(req.body.start_date)) throw bad('start_date must be YYYY-MM-DD');
    if (!posInt(req.body.amount)) throw bad('amount must be paise > 0');
    const t = parseTerms(req.body);
    const id = await tx(db, (t0) => createLoan(t0, { personId: person.id, startDate: req.body.start_date, amount: req.body.amount, terms: t, note: str(req.body.note), source: str(req.body.source, 20) ?? 'manual' }));
    await syncLoan(db, id, today());
    res.status(201).json(await loanDetail(db, await getLoan(db, id), today()));
  });

  api.get('/loans/:id', async (req, res) => {
    const loan = await getLoan(db, req.params.id);
    if (!loan) throw new HttpError(404, 'Loan not found');
    await syncLoan(db, loan.id, today());
    res.json(await loanDetail(db, loan, today()));
  });

  api.patch('/loans/:id', async (req, res) => {
    const loan = await getLoan(db, req.params.id);
    if (!loan) throw new HttpError(404, 'Loan not found');
    if (req.body.status !== undefined && !['active', 'closed'].includes(req.body.status)) throw bad('status must be active or closed');
    const t = parseTerms(req.body, loan);
    const status = req.body.status ?? loan.status;
    const closedOn = status === 'active' ? null : loan.status === 'closed' ? loan.closed_on : today();
    await tx(db, async (t0) => {
      await freezeHistory(t0, loan.id); // changing terms never rewrites charges that were already made
      await t0.run(
        `UPDATE khaata.loans SET ${TERM_COLUMNS.map((c) => `${c} = ?`).join(', ')}, status = ?, closed_on = ? WHERE id = ?`,
        ...TERM_COLUMNS.map((c) => t[c]),
        status,
        closedOn,
        loan.id,
      );
      await audit(t0, 'update', 'loan', loan.id, { before: loan, changes: req.body });
    });
    await syncLoan(db, loan.id, today());
    res.json(await loanDetail(db, await getLoan(db, loan.id), today()));
  });

  api.post('/loans/:id/recalculate', async (req, res) => {
    const loan = await getLoan(db, req.params.id);
    if (!loan) throw new HttpError(404, 'Loan not found');
    // Unlock edited charges so they are recomputed from the loan's current terms.
    await syncLoan(db, loan.id, today(), { recalculate: true });
    await audit(db, 'recalculate', 'loan', loan.id);
    res.json(await loanDetail(db, await getLoan(db, loan.id), today()));
  });

  // ----- entries -----
  api.get('/entries', async (req, res) => {
    const { from, to, kind, category, person_id, loan_id, q } = req.query;
    const where = ['NOT e.voided'];
    const args = [];
    if (from) { where.push('e.date >= ?'); args.push(from); }
    if (to) { where.push('e.date <= ?'); args.push(to); }
    if (kind) { where.push('e.kind = ANY(?::text[])'); args.push(String(kind).split(',')); }
    if (category) { where.push('e.category = ?'); args.push(category); }
    if (person_id) { where.push('e.person_id = ?'); args.push(person_id); }
    if (loan_id) { where.push('e.loan_id = ?'); args.push(loan_id); }
    if (q) { where.push('(e.note ILIKE ? OR p.name ILIKE ? OR e.category ILIKE ?)'); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    const rows = await db.all(
        `SELECT e.*, p.name AS person_name, l.direction AS direction FROM khaata.entries e
         LEFT JOIN khaata.people p ON p.id = e.person_id LEFT JOIN khaata.loans l ON l.id = e.loan_id
         WHERE ${where.join(' AND ')} ORDER BY e.date DESC, e.id DESC LIMIT 1000`,
        ...args);
    res.json(rows);
  });

  api.post('/entries', async (req, res) => {
    const b = req.body;
    if (!isDate(b.date)) throw bad('date must be YYYY-MM-DD');
    if (!posInt(b.amount)) throw bad('amount must be paise > 0');
    const kind = b.kind;
    let id;
    let loanId = null;
    if (LOAN_ENTRY_KINDS.includes(kind)) {
      const loan = await getLoan(db, b.loan_id);
      if (!loan) throw bad('loan_id is required for this kind of entry');
      if (kind === 'disbursement' && b.date < loan.start_date) throw bad('A top-up cannot be before the loan start date');
      id = await insertEntry(db, { loan_id: loan.id, person_id: loan.person_id, date: b.date, kind, amount: b.amount, note: str(b.note), source: str(b.source, 20) ?? 'manual' });
      loanId = loan.id;
    } else if (kind === 'expense' || kind === 'income') {
      const category = str(b.category, 80) ?? (kind === 'expense' ? 'Other' : 'Income');
      id = await insertEntry(db, { date: b.date, kind, amount: b.amount, category, note: str(b.note), source: str(b.source, 20) ?? 'manual' });
    } else {
      throw bad('unknown kind');
    }
    await audit(db, 'create', 'entry', id, b);
    if (loanId) await syncLoan(db, loanId, today());
    res.status(201).json(await db.get('SELECT * FROM khaata.entries WHERE id = ?', id));
  });

  api.patch('/entries/:id', async (req, res) => {
    const e = await db.get('SELECT * FROM khaata.entries WHERE id = ? AND NOT voided', req.params.id);
    if (!e) throw new HttpError(404, 'Entry not found');
    const b = req.body;
    if (b.date !== undefined && !isDate(b.date)) throw bad('date must be YYYY-MM-DD');
    if (b.amount !== undefined && !posInt(b.amount)) throw bad('amount must be paise > 0');
    await db.run(
      'UPDATE khaata.entries SET date = ?, amount = ?, note = ?, category = ?, locked = locked OR system, updated_at = now() WHERE id = ?',
      b.date ?? e.date,
      b.amount ?? e.amount,
      b.note !== undefined ? str(b.note) : e.note,
      b.category !== undefined ? str(b.category, 80) : e.category,
      e.id,
    );
    await audit(db, 'update', 'entry', e.id, { before: e, changes: b });
    if (e.loan_id) await syncLoan(db, e.loan_id, today());
    res.json(await db.get('SELECT * FROM khaata.entries WHERE id = ?', e.id));
  });

  api.delete('/entries/:id', async (req, res) => {
    const e = await db.get('SELECT * FROM khaata.entries WHERE id = ? AND NOT voided', req.params.id);
    if (!e) throw new HttpError(404, 'Entry not found');
    // Entries are never destroyed. Automatic charges stay voided + locked so they are not recreated.
    await db.run('UPDATE khaata.entries SET voided = true, locked = locked OR system, updated_at = now() WHERE id = ?', e.id);
    await audit(db, 'void', 'entry', e.id, e);
    if (e.loan_id) await syncLoan(db, e.loan_id, today());
    res.json({ ok: true });
  });


  const activeLoansBrief = async () =>
    (await loansWithSummary(db, today(), "status = 'active'")).map((l) => ({
      id: l.id, person_id: l.person_id, direction: l.direction, status: l.status, start_date: l.start_date, totalOwed: l.summary.totalOwed,
    }));

  // ----- quick entry: free text -> drafts -> confirmed entries -----
  api.post('/parse', async (req, res) => {
    const text = typeof req.body.text === 'string' ? req.body.text.slice(0, 2000) : '';
    if (!text.trim()) throw bad('text is required');
    const people = await db.all('SELECT id, name FROM khaata.people WHERE NOT archived');
    const loans = await activeLoansBrief();
    res.json(parseQuickEntry(text, { people, loans, categories: await getCategories(db), today: today() }));
  });

  api.post('/quick/commit', async (req, res) => {
    const list = req.body.items;
    if (!Array.isArray(list) || list.length === 0 || list.length > 50) throw bad('items must be a list of 1-50 entries');
    const categories = await getCategories(db);
    const touched = new Set();
    const results = await tx(db, async (t) => {
      const out = [];
      for (const it of list) out.push(await commitDraft(t, it, { categories, touched, source: 'quick' }));
      return out;
    });
    await audit(db, 'quick_commit', 'entry', null, { text: str(req.body.text, 2000), count: results.length });
    for (const id of touched) await syncLoan(db, id, today());
    res.status(201).json({ results });
  });

  // ----- statement import (bank / PhonePe / Paytm files) -----
  api.post('/import/parse', express.raw({ type: () => true, limit: UPLOAD_LIMIT }), async (req, res) => {
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    let mapping;
    try { mapping = req.query.mapping ? JSON.parse(String(req.query.mapping)) : undefined; } catch { throw bad('mapping must be JSON'); }
    try {
      const { parseStatement } = await import('./statements/index.js'); // only when needed: keeps the first start quick
      const parsed = await parseStatement({ buffer, filename: String(req.query.filename || ''), password: req.get('x-statement-password') || undefined, mapping });
      const people = await db.all('SELECT id, name FROM khaata.people WHERE NOT archived');
      const r = await review(db, parsed.txns, { people, loans: await activeLoansBrief(), categories: await getCategories(db) });
      res.json({ format: parsed.format, warnings: parsed.warnings, skippedLines: parsed.skipped ?? 0, total: parsed.txns.length, alreadyImported: r.alreadyImported, rows: r.rows });
    } catch (err) {
      if (err instanceof ImportError) return res.status(422).json({ error: err.code, headers: err.headers, sample: err.sample });
      throw err;
    }
  });

  const DIRECTION_KINDS = { in: ['receive', 'borrow', 'income', 'ignore'], out: ['repay', 'lend', 'expense', 'ignore'] };

  api.post('/import/commit', async (req, res) => {
    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0 || items.length > 3000) throw bad('items must be a list of 1-3000 lines');
    const categories = await getCategories(db);
    const account = str(req.body.account, 60);
    const touched = new Set();
    const summary = await tx(db, async (t) => {
      await t.run('SELECT pg_advisory_xact_lock(7203112)'); // two imports of the same file take turns
      const importId = await t.insert('INSERT INTO khaata.imports(filename, account, format, row_count) VALUES(?,?,?,?)', str(req.body.filename, 200), account, str(req.body.format, 30), items.length);
      const out = { saved: 0, ignored: 0, skipped: 0 };
      for (const it of items) {
        if (typeof it.fingerprint !== 'string' || !/^[0-9a-f]{24}(\.\d+)?$/.test(it.fingerprint)) throw bad('bad fingerprint');
        if (!['in', 'out'].includes(it.direction)) throw bad('direction must be in or out');
        if (!DIRECTION_KINDS[it.direction].includes(it.kind)) throw bad(`a payment ${it.direction === 'in' ? 'received' : 'made'} cannot be saved as ${it.kind}`);
        if (await t.get('SELECT 1 FROM khaata.imported_txns WHERE fingerprint = ?', it.fingerprint)) { out.skipped++; continue; }
        if (!isDate(it.date) || !posInt(it.amount)) throw bad('bad date or amount');
        const description = str(it.description, 200) ?? '';
        let result = null;
        if (it.kind === 'ignore') out.ignored++;
        else {
          const note = str(it.note) ?? str(`${account ? `${account}: ` : ''}${description}`, 200);
          result = await commitDraft(t, { ...it, note }, { categories, touched, source: 'import' });
          out.saved++;
        }
        await t.run(
          'INSERT INTO khaata.imported_txns(fingerprint, import_id, entry_id, loan_id, txn_date, amount, direction, description, action) VALUES(?,?,?,?,?,?,?,?,?)',
          it.fingerprint, importId, result?.id ?? null, result?.loan_id ?? null, it.date, it.amount, it.direction, description, it.kind,
        );
        if (it.remember && it.key) {
          const personId = it.person_id || (result?.loan_id ? (await getLoan(t, result.loan_id))?.person_id : null);
          await remember(t, str(it.key, 80), it.kind, { person_id: personId, category: str(it.category, 80) });
        }
      }
      await t.run('UPDATE khaata.imports SET saved_count = ? WHERE id = ?', out.saved, importId);
      await audit(t, 'import', 'import', importId, { ...out, account, filename: str(req.body.filename, 200) });
      return out;
    });
    for (const id of touched) await syncLoan(db, id, today());
    res.status(201).json(summary);
  });

  api.get('/imports', async (req, res) => {
    res.json(await db.all('SELECT * FROM khaata.imports ORDER BY id DESC LIMIT 20'));
  });

  // ----- reports -----
  api.get('/dashboard', async (req, res) => {
    const month = isMonth(req.query.month) ? req.query.month : today().slice(0, 7);
    await syncAll(db, today());
    res.json(await dashboard(db, month, today()));
  });

  api.get('/register', async (req, res) => {
    const month = isMonth(req.query.month) ? req.query.month : today().slice(0, 7);
    await syncAll(db, today());
    const loans = await db.all('SELECT * FROM khaata.loans');
    const entries = await entriesByLoan(db);
    const people = new Map((await db.all('SELECT id, name FROM khaata.people')).map((p) => [p.id, p.name]));
    const rows = loans
      .map((loan) => ({ loan, st: monthStatement(loan, entries.get(loan.id) ?? [], month) }))
      .filter(({ st }) => st.opening !== 0 || st.rows.length > 0 || st.closing !== 0)
      .map(({ loan, st }) => ({
        loan_id: loan.id,
        person_id: loan.person_id,
        person: people.get(loan.person_id),
        direction: loan.direction,
        rate_percent: loan.rate_percent,
        rate_period: loan.rate_period,
        opening: st.opening,
        disbursed: st.disbursed,
        interest: st.interest,
        penalty: st.penalty,
        paid: st.paid,
        waived: st.waived,
        closing: st.closing,
        entries: st.rows.map((r) => ({ id: r.id, date: r.date, kind: r.kind, amount: r.amount, note: r.note, alloc: r.alloc })),
      }))
      .sort((a, b) => a.person.localeCompare(b.person));
    res.json({ month, rows });
  });

  api.post('/close', async (req, res) => {
    const n = await syncAll(db, today());
    res.json({ loansChecked: n });
  });

  // ----- backup: the phone keeps copies of this file, and /restore loads one back -----
  api.get('/backup', async (req, res) => {
    const body = zlib.gzipSync(JSON.stringify(await exportData(db)));
    res.set({ 'content-type': 'application/json', 'content-encoding': 'gzip' }).send(body);
  });

  api.post('/restore', bigJson, async (req, res) => {
    if (!validBackup(req.body)) throw bad('not a Sule Khaata backup');
    try {
      res.json({ restored: await restoreData(db, req.body) });
    } catch (err) {
      if (/^2[23]/.test(err.code ?? '')) throw bad('this backup is damaged'); // bad value or broken link between rows
      throw err;
    }
  });

  api.use((req, res) => res.status(404).json({ error: 'not found' }));
  app.use('/api', api);

  if (serveClient && fs.existsSync(CLIENT_DIST)) {
    app.use(express.static(CLIENT_DIST, { index: false, maxAge: '1h' }));
    app.get('/{*path}', (req, res) => res.sendFile(path.join(CLIENT_DIST, 'index.html')));
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'too_big' });
    if (['22P02', '22003', '22007', '22008'].includes(err.code)) return res.status(400).json({ error: 'invalid value' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid JSON' });
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });

  return app;
}
