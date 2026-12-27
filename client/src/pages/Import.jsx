import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CircleHelp, FileUp, Lock, TriangleAlert } from 'lucide-react';
import { api, uploadStatement } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { useMeta } from '../meta.js';
import { Button, ErrorBox, Page, Field, Loading, useLoad, useToast } from '../ui.jsx';
import { money, fmtShort } from '../format.js';

const KINDS_IN = ['receive', 'borrow', 'income', 'ignore'];
const KINDS_OUT = ['repay', 'lend', 'expense', 'ignore'];
const LOAN_KINDS = ['receive', 'repay', 'lend', 'borrow'];
const DIRECTION = { receive: 'lent', repay: 'borrowed', lend: 'lent', borrow: 'borrowed' };
const MAP_FIELDS = ['date', 'desc', 'debit', 'credit', 'amount', 'type'];

const toRow = (r) => ({
  ...r,
  kind: r.suggestion.kind,
  person_id: r.suggestion.person_id ? String(r.suggestion.person_id) : '',
  loan_id: r.suggestion.loan_id ? String(r.suggestion.loan_id) : '',
  topup_loan_id: '',
  category: r.suggestion.category || '',
  remember: r.suggestion.reason !== 'rule',
  selected: r.selected,
});

function problem(r) {
  if (!r.selected || r.kind === 'ignore') return null;
  if (['receive', 'repay'].includes(r.kind) && !r.loan_id) return 'loan';
  if (['lend', 'borrow'].includes(r.kind) && !r.person_id) return 'person';
  if (r.kind === 'expense' && !r.category) return 'category';
  return null;
}

export default function Import() {
  const { t, lang } = useI18n();
  const { meta } = useMeta();
  const toast = useToast();
  const navigate = useNavigate();
  const fileRef = useRef(null);
  const [file, setFile] = useState(null);
  const [password, setPassword] = useState('');
  const [mapping, setMapping] = useState({});
  const [need, setNeed] = useState(null); // 'password' | { headers, sample }
  const [result, setResult] = useState(null);
  const [rows, setRows] = useState(null);
  const [account, setAccount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const people = useLoad('/people');
  const loans = useLoad('/loans');

  const read = async (f, opts = {}) => {
    setBusy(true);
    setError(null);
    try {
      const r = await uploadStatement(f, opts);
      setResult(r);
      setRows(r.rows.map(toRow));
      setNeed(null);
    } catch (err) {
      const code = err.data?.error || err.message;
      if (code === 'password_required' || code === 'password_wrong') { setNeed('password'); setError(code === 'password_wrong' ? 'password_wrong' : null); }
      else if (code === 'needs_mapping') { setNeed({ headers: err.data.headers || [], sample: err.data.sample || [] }); setMapping({}); }
      else setError(['xls_unsupported', 'no_transactions', 'bad_file', 'too_big'].includes(code) ? code : 'generic');
    }
    setBusy(false);
  };

  const pick = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFile(f);
    setPassword('');
    setRows(null);
    setNeed(null);
    read(f);
  };

  const patch = (fp, p) => setRows((rs) => rs.map((r) => (r.fingerprint === fp ? { ...r, ...p } : r)));
  const chosen = rows ? rows.filter((r) => r.selected) : [];
  const blocked = chosen.filter((r) => problem(r)).length;

  const save = async () => {
    setBusy(true);
    try {
      const out = await api('/import/commit', {
        method: 'POST',
        body: {
          filename: file?.name, account: account.trim() || undefined, format: result?.format,
          items: chosen.map((r) => ({
            fingerprint: r.fingerprint, date: r.date, amount: r.amount, direction: r.direction, description: r.description,
            kind: r.kind,
            person_id: r.person_id ? Number(r.person_id) : undefined,
            loan_id: r.loan_id && ['receive', 'repay'].includes(r.kind) ? Number(r.loan_id) : undefined,
            topup_loan_id: r.topup_loan_id ? Number(r.topup_loan_id) : undefined,
            category: r.category || undefined,
            key: r.suggestion.key || undefined, remember: r.remember,
            terms: { ...(meta.settings.defaults || {}) },
          })),
        },
      });
      toast(t('imp_saved', { n: out.saved, m: out.ignored }));
      navigate('/');
    } catch { setBusy(false); toast(t('err_generic'), 'err'); }
  };

  const failed = (!people.data && people.error) || (!loans.data && loans.error);
  if (failed) return <Page title={t('imp_title')} back="/add"><ErrorBox error={failed} retry={() => { people.reload(); loans.reload(); }} /></Page>;
  if (!people.data || !loans.data) return <Page title={t('imp_title')} back="/add"><Loading /></Page>;

  return (
    <Page title={t('imp_title')} back="/add">
      {!rows && (
        <>
          <div className="card small">{t('imp_intro')}</div>
          <input ref={fileRef} type="file" hidden accept=".csv,.xlsx,.pdf,.txt,text/csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={pick} />
          <Button busy={busy} busyText={t('imp_reading')} onClick={() => fileRef.current?.click()}><FileUp /> {t('imp_choose')}</Button>
          {file && <div className="small muted">{file.name}</div>}
          {error && error !== 'password_wrong' && <div className="card bad">{t(`imp_err_${error}`)}</div>}

          {need === 'password' && (
            <section className="card stack">
              <strong><Lock /> {t('imp_password')}</strong>
              <div className="small muted">{t('imp_password_hint')}</div>
              {error === 'password_wrong' && <div className="small bad">{t('imp_err_password_wrong')}</div>}
              <input className="input" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} aria-label={t('imp_password')} />
              <button className="btn" disabled={busy || !password} onClick={() => read(file, { password })}>{t('imp_open')}</button>
            </section>
          )}

          {need && need !== 'password' && (
            <section className="card stack">
              <strong>{t('imp_map_title')}</strong>
              <div className="small muted">{t('imp_map_hint')}</div>
              {MAP_FIELDS.map((f) => (
                <label key={f} className="stack" style={{ gap: 4 }}>
                  <span className="small">{t(`imp_col_${f}`)}</span>
                  <select className="input" value={mapping[f] ?? ''} onChange={(e) => setMapping((m) => ({ ...m, [f]: e.target.value === '' ? undefined : Number(e.target.value) }))}>
                    <option value="">—</option>
                    {need.headers.map((h, i) => <option key={i} value={i}>{h || `#${i + 1}`}</option>)}
                  </select>
                </label>
              ))}
              <button className="btn" disabled={busy || mapping.date === undefined || (mapping.debit === undefined && mapping.credit === undefined && mapping.amount === undefined)} onClick={() => read(file, { mapping })}>{t('imp_open')}</button>
            </section>
          )}
        </>
      )}

      {rows && (
        <>
          <div className="card small">
            <div>{t('imp_found', { n: result.total })}{result.alreadyImported > 0 && ` · ${t('imp_already', { n: result.alreadyImported })}`}</div>
            {result.warnings.includes('direction_guessed') && <div className="warn"><TriangleAlert /> {t('imp_warn_direction')}</div>}
            <div className="muted">{t('imp_review_hint')}</div>
          </div>
          <Field label={t('imp_account')} hint={t('imp_account_hint')}>
            <input className="input" value={account} maxLength={60} onChange={(e) => setAccount(e.target.value)} placeholder="HDFC / PhonePe" />
          </Field>
          {rows.length === 0 && <div className="card">{t('imp_nothing_new')}</div>}
          {rows.map((r) => (
            <Row key={r.fingerprint} r={r} people={people.data} loans={loans.data} categories={meta.categories} onChange={(p) => patch(r.fingerprint, p)} t={t} lang={lang} />
          ))}
          <div className="stack">
            <Button busy={busy} disabled={chosen.length === 0 || blocked > 0} onClick={save}>{t('imp_save', { n: chosen.length })}</Button>
            {blocked > 0 && <div className="small warn">{t('imp_blocked', { n: blocked })}</div>}
            <button className="btn secondary" onClick={() => { setRows(null); setResult(null); setFile(null); }}>{t('imp_other_file')}</button>
          </div>
        </>
      )}
    </Page>
  );
}

function Row({ r, people, loans, categories, onChange, t, lang }) {
  const inbound = r.direction === 'in';
  const kinds = inbound ? KINDS_IN : KINDS_OUT;
  const direction = DIRECTION[r.kind];
  const personLoans = useMemo(
    () => (loans || []).filter((l) => l.status === 'active' && l.direction === direction && String(l.person_id) === r.person_id),
    [loans, direction, r.person_id],
  );
  const options = useMemo(() => {
    const ids = new Set(r.suggestion.candidates.map((c) => c.id));
    const list = ids.size ? people.filter((p) => ids.has(p.id)) : people;
    return list.length ? list : people;
  }, [people, r.suggestion.candidates]);
  const prob = problem(r);
  const loanLabel = (l) => `${fmtShort(l.start_date, lang)} · ${money(l.summary.totalOwed)}`;

  const setPerson = (person_id) => {
    const ls = (loans || []).filter((l) => l.status === 'active' && l.direction === direction && String(l.person_id) === person_id);
    onChange({ person_id, loan_id: ls.length === 1 ? String(ls[0].id) : '', topup_loan_id: '' });
  };
  const setKind = (kind) => {
    const dir = DIRECTION[kind];
    const ls = (loans || []).filter((l) => l.status === 'active' && l.direction === dir && String(l.person_id) === r.person_id);
    onChange({
      kind, loan_id: ls.length === 1 && ['receive', 'repay'].includes(kind) ? String(ls[0].id) : '', topup_loan_id: '',
      category: kind === 'expense' ? r.category || categories[categories.length - 1] : kind === 'income' ? r.category || 'Income' : r.category,
    });
  };
  const border = !r.selected ? 'var(--line)' : prob ? 'var(--warn)' : 'var(--good)';

  return (
    <section className="card stack" style={{ borderColor: border, opacity: r.selected ? 1 : 0.7 }}>
      <label className="row tick">
        <input type="checkbox" checked={r.selected} onChange={(e) => onChange({ selected: e.target.checked })} aria-label={t('imp_include')} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <strong className={inbound ? 'good' : ''}>{inbound ? '+' : '−'}{money(r.amount)}</strong>
          <span className="small muted"> · {fmtShort(r.date, lang)}</span>
          <div className="small" style={{ overflowWrap: 'anywhere' }}>{r.description || r.counterparty}</div>
        </span>
      </label>

      {r.duplicate && (
        <div className="small warn"><TriangleAlert /> {t('imp_dup', { d: fmtShort(r.duplicate.date, lang), who: r.duplicate.person_name || r.duplicate.category || t(`k_${r.duplicate.kind}`) })}</div>
      )}
      {r.suggestion.candidates.length > 0 && !r.person_id && <div className="small warn"><CircleHelp /> {t('i_person_ambiguous', { name: '' })}</div>}
      {r.suggestion.issues.includes('unknown_sender') && <div className="small muted">{t('imp_unknown_sender')}</div>}

      {r.selected && (
        <>
          <select className="input" value={r.kind} onChange={(e) => setKind(e.target.value)} aria-label={t('q_type')}>
            {kinds.map((k) => <option key={k} value={k}>{k === 'ignore' ? t('imp_ignore') : t(`t_${k}`)}</option>)}
          </select>
          {LOAN_KINDS.includes(r.kind) && (
            <>
              <select className="input" value={r.person_id} onChange={(e) => setPerson(e.target.value)} aria-label={t('person')}>
                <option value="">{t('choose')}</option>
                {options.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              {['receive', 'repay'].includes(r.kind) && r.person_id && (
                <select className="input" value={r.loan_id} onChange={(e) => onChange({ loan_id: e.target.value })} aria-label={t('loan')}>
                  <option value="">{personLoans.length ? t('choose') : t('q_no_loan')}</option>
                  {personLoans.map((l) => <option key={l.id} value={l.id}>{loanLabel(l)}</option>)}
                </select>
              )}
              {['lend', 'borrow'].includes(r.kind) && personLoans.length > 0 && (
                <select className="input" value={r.topup_loan_id} onChange={(e) => onChange({ topup_loan_id: e.target.value })} aria-label={t('loan')}>
                  <option value="">{t('q_new_loan')}</option>
                  {personLoans.map((l) => <option key={l.id} value={l.id}>{t('q_add_to_loan', { l: loanLabel(l) })}</option>)}
                </select>
              )}
            </>
          )}
          {r.kind === 'expense' && (
            <select className="input" value={r.category} onChange={(e) => onChange({ category: e.target.value })} aria-label={t('category')}>
              <option value="">{t('choose')}</option>
              {categories.map((c) => <option key={c}>{c}</option>)}
            </select>
          )}
          {r.kind === 'income' && <input className="input" placeholder={t('category')} value={r.category} onChange={(e) => onChange({ category: e.target.value })} />}
          {r.suggestion.key && (
            <label className="small row tick">
              <input type="checkbox" checked={r.remember} onChange={(e) => onChange({ remember: e.target.checked })} />
              {t('imp_remember', { who: r.suggestion.key.toLowerCase() })}
            </label>
          )}
        </>
      )}
    </section>
  );
}
