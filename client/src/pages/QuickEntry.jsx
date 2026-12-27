import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { useMeta } from '../meta.js';
import { Page, Field, Loading, useLoad, useToast } from '../ui.jsx';
import { DEFAULT_TERMS, termsToPayload } from '../TermsForm.jsx';
import { money, parseRupees, toRupeeText, fmtShort } from '../format.js';

const KINDS = ['receive', 'repay', 'lend', 'borrow', 'expense', 'income'];
const LOAN_KINDS = ['receive', 'repay', 'lend', 'borrow'];
const DIRECTION = { receive: 'lent', repay: 'borrowed', lend: 'lent', borrow: 'borrowed' };

let seq = 0;
const toDraft = (it) => ({
  key: ++seq,
  kind: it.kind,
  amount: toRupeeText(it.amount),
  date: it.date,
  person_id: it.person_id ? String(it.person_id) : '',
  new_person_name: it.new_person_name || '',
  candidates: it.candidates || [],
  loan_id: it.loan_id ? String(it.loan_id) : '',
  topup_loan_id: '',
  category: it.category || '',
  issues: it.issues || [],
  clause: it.clause,
});

function problem(d) {
  if (!parseRupees(d.amount)) return 'amount';
  if (['receive', 'repay'].includes(d.kind) && !d.loan_id) return 'loan';
  if (['lend', 'borrow'].includes(d.kind) && !d.person_id && !d.new_person_name.trim()) return 'person';
  if (d.kind === 'expense' && !d.category) return 'category';
  return null;
}

export default function QuickEntry() {
  const { t, lang } = useI18n();
  const { meta } = useMeta();
  const toast = useToast();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [drafts, setDrafts] = useState(null);
  const [ignored, setIgnored] = useState([]);
  const [busy, setBusy] = useState(false);
  const people = useLoad(() => api('/people'));
  const loans = useLoad(() => api('/loans'));

  const understand = async () => {
    setBusy(true);
    try {
      const r = await api('/parse', { method: 'POST', body: { text } });
      setDrafts(r.items.map(toDraft));
      setIgnored(r.ignored);
    } catch { toast(t('err_generic'), 'err'); }
    setBusy(false);
  };

  const patch = (key, p) => setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...p } : d)));
  const remove = (key) => setDrafts((ds) => ds.filter((d) => d.key !== key));
  const allOk = drafts && drafts.length > 0 && drafts.every((d) => !problem(d));

  const save = async () => {
    setBusy(true);
    const terms = termsToPayload({ ...DEFAULT_TERMS, ...(meta.settings.defaults || {}) });
    try {
      await api('/quick/commit', {
        method: 'POST',
        body: {
          text,
          items: drafts.map((d) => ({
            kind: d.kind,
            amount: parseRupees(d.amount),
            date: d.date,
            person_id: d.person_id ? Number(d.person_id) : undefined,
            new_person_name: !d.person_id && d.new_person_name.trim() ? d.new_person_name.trim() : undefined,
            loan_id: d.loan_id ? Number(d.loan_id) : undefined,
            topup_loan_id: d.topup_loan_id ? Number(d.topup_loan_id) : undefined,
            category: d.category || undefined,
            terms,
          })),
        },
      });
      toast(t('q_saved', { n: drafts.length }));
      navigate('/');
    } catch (err) {
      setBusy(false);
      toast(err.status === 400 ? t('err_generic') : t('err_generic'), 'err');
    }
  };

  if (people.loading || loans.loading) return <Page title={t('q_title')} back="/add"><Loading /></Page>;

  return (
    <Page title={t('q_title')} back="/add">
      {!drafts ? (
        <>
          <Field label={t('q_what')} hint={t('q_hint')}>
            <textarea className="input" rows={5} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={t('q_example')} />
          </Field>
          <button className="btn" disabled={busy || !text.trim()} onClick={understand}>{t('q_understand')}</button>
        </>
      ) : (
        <>
          <div className="card small muted">“{text}”</div>
          {drafts.length === 0 && <div className="card bad">{t('q_nothing')}</div>}
          {drafts.map((d) => (
            <DraftCard key={d.key} d={d} people={people.data} loans={loans.data} categories={meta.categories}
              onChange={(p) => patch(d.key, p)} onRemove={() => remove(d.key)} t={t} lang={lang} />
          ))}
          {ignored.length > 0 && (
            <div className="card small">
              <strong>{t('q_ignored')}</strong>
              {ignored.map((c) => <div key={c} className="muted">“{c}”</div>)}
            </div>
          )}
          <div className="stack">
            <button className="btn" disabled={busy || !allOk} onClick={save}>{t('q_save_all', { n: drafts.length })}</button>
            <button className="btn secondary" onClick={() => setDrafts(null)}>{t('q_edit_text')}</button>
          </div>
        </>
      )}
    </Page>
  );
}

function DraftCard({ d, people, loans, categories, onChange, onRemove, t, lang }) {
  const direction = DIRECTION[d.kind];
  const personLoans = useMemo(
    () => (loans || []).filter((l) => l.status === 'active' && l.direction === direction && String(l.person_id) === d.person_id),
    [loans, direction, d.person_id],
  );
  const options = useMemo(() => {
    const ids = new Set(d.candidates.map((c) => c.id));
    const list = d.candidates.length ? people.filter((p) => ids.has(p.id)) : people;
    return list.length ? list : people;
  }, [people, d.candidates]);
  const prob = problem(d);

  const setPerson = (person_id) => {
    const ls = (loans || []).filter((l) => l.status === 'active' && l.direction === direction && String(l.person_id) === person_id);
    onChange({ person_id, new_person_name: '', loan_id: ls.length === 1 ? String(ls[0].id) : '', topup_loan_id: '' });
  };
  const setKind = (kind) => {
    const dir = DIRECTION[kind];
    const ls = (loans || []).filter((l) => l.status === 'active' && l.direction === dir && String(l.person_id) === d.person_id);
    onChange({ kind, loan_id: ls.length === 1 && ['receive', 'repay'].includes(kind) ? String(ls[0].id) : '', topup_loan_id: '', category: kind === 'expense' ? d.category || categories[0] : d.category });
  };
  const loanLabel = (l) => `${fmtShort(l.start_date, lang)} · ${money(l.summary.totalOwed)}`;

  return (
    <section className="card stack" style={{ borderColor: prob ? 'var(--warn)' : 'var(--good)' }}>
      <div className="row between">
        <span className="small muted">“{d.clause}”</span>
        <button className="iconbtn" aria-label={t('q_remove')} onClick={onRemove}>✕</button>
      </div>

      {d.issues.filter((i) => i !== 'category_guess' || !d.category).map((i) => (
        <div key={i} className="small warn">❓ {t(`i_${i}`, { name: d.new_person_name })}</div>
      ))}

      <select className="input" value={d.kind} onChange={(e) => setKind(e.target.value)} aria-label={t('q_type')}>
        {KINDS.map((k) => <option key={k} value={k}>{t(`t_${k}`)}</option>)}
      </select>

      {LOAN_KINDS.includes(d.kind) && (
        <>
          <select className="input" value={d.person_id} onChange={(e) => setPerson(e.target.value)} aria-label={t('person')}>
            <option value="">{d.new_person_name ? `＋ ${t('new_person')}: ${d.new_person_name}` : t('choose')}</option>
            {options.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {['receive', 'repay'].includes(d.kind) && d.person_id && (
            <select className="input" value={d.loan_id} onChange={(e) => onChange({ loan_id: e.target.value })} aria-label={t('loan')}>
              <option value="">{personLoans.length ? t('choose') : t('q_no_loan')}</option>
              {personLoans.map((l) => <option key={l.id} value={l.id}>{loanLabel(l)}</option>)}
            </select>
          )}
          {['lend', 'borrow'].includes(d.kind) && personLoans.length > 0 && (
            <select className="input" value={d.topup_loan_id} onChange={(e) => onChange({ topup_loan_id: e.target.value })} aria-label={t('loan')}>
              <option value="">{t('q_new_loan')}</option>
              {personLoans.map((l) => <option key={l.id} value={l.id}>{t('q_add_to_loan', { l: loanLabel(l) })}</option>)}
            </select>
          )}
        </>
      )}

      {d.kind === 'expense' && (
        <select className="input" value={d.category} onChange={(e) => onChange({ category: e.target.value })} aria-label={t('category')}>
          <option value="">{t('choose')}</option>
          {categories.map((c) => <option key={c}>{c}</option>)}
        </select>
      )}
      {d.kind === 'income' && <input className="input" placeholder={t('category')} value={d.category} onChange={(e) => onChange({ category: e.target.value })} />}

      <div className="grid2">
        <input className="input" inputMode="decimal" aria-label={t('amount')} value={d.amount} onChange={(e) => onChange({ amount: e.target.value.replace(/[^\d.,]/g, '') })} />
        <input className="input" type="date" aria-label={t('date')} value={d.date} onChange={(e) => onChange({ date: e.target.value })} />
      </div>
    </section>
  );
}
