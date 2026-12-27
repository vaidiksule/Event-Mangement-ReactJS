import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { useMeta } from '../meta.js';
import { Page, MonthNav, Loading, ErrorBox, Empty, Modal, Field, AmountInput, useLoad, useToast } from '../ui.jsx';
import { money, fmtDay, parseRupees, toRupeeText } from '../format.js';
import { monthBoundsOf } from './Reports.jsx';

export default function Expenses() {
  const { t, lang } = useI18n();
  const { meta } = useMeta();
  const navigate = useNavigate();
  const [month, setMonth] = useState(meta.today.slice(0, 7));
  const [cat, setCat] = useState('');
  const [editing, setEditing] = useState(null);
  const { first, last } = monthBoundsOf(month);
  const { data, error, loading, reload } = useLoad(`/entries?kind=expense&from=${first}&to=${last}`);

  const rows = useMemo(() => (data || []).filter((e) => !cat || e.category === cat), [data, cat]);
  const total = rows.reduce((a, e) => a + e.amount, 0);
  const cats = useMemo(() => [...new Set((data || []).map((e) => e.category))], [data]);
  const byDay = useMemo(() => {
    const m = new Map();
    for (const e of rows) m.set(e.date, [...(m.get(e.date) || []), e]);
    return [...m.entries()];
  }, [rows]);

  return (
    <Page title={t('nav_expenses')} action={<button className="iconbtn" aria-label={t('t_expense')} onClick={() => navigate('/add?type=expense')}><Plus /></button>}>
      <MonthNav month={month} onChange={setMonth} />
      <div className="card row between">
        <span className="muted">{t('total_spent')}</span>
        <strong className="num figure">{money(total)}</strong>
      </div>
      {cats.length > 1 && (
        <select className="input" value={cat} onChange={(e) => setCat(e.target.value)} aria-label={t('category')}>
          <option value="">{t('all_categories')}</option>
          {cats.map((c) => <option key={c}>{c}</option>)}
        </select>
      )}
      {loading && !data ? <Loading /> : error ? <ErrorBox error={error} retry={reload} /> : byDay.length === 0 ? <Empty>{t('no_expenses')}</Empty> : (
        byDay.map(([day, list]) => (
          <section className="card" key={day}>
            <div className="row between small muted"><span>{fmtDay(day, lang)}</span><span className="num">{money(list.reduce((a, e) => a + e.amount, 0))}</span></div>
            <div className="list">
              {list.map((e) => (
                <button type="button" className="item" key={e.id} onClick={() => setEditing(e)}>
                  <div className="grow"><strong>{e.category}</strong>{e.note && <div className="small muted">{e.note}</div>}</div>
                  <strong className="num">{money(e.amount)}</strong>
                </button>
              ))}
            </div>
          </section>
        ))
      )}
      {editing && <EditExpense entry={editing} categories={meta.categories} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </Page>
  );
}

function EditExpense({ entry, categories, onClose, onSaved }) {
  const { t } = useI18n();
  const toast = useToast();
  const [amount, setAmount] = useState(toRupeeText(entry.amount));
  const [date, setDate] = useState(entry.date);
  const [category, setCategory] = useState(entry.category);
  const [note, setNote] = useState(entry.note || '');
  const save = async (e) => {
    e.preventDefault();
    const paise = parseRupees(amount);
    if (!paise) return toast(t('enter_amount'), 'err');
    try { await api(`/entries/${entry.id}`, { method: 'PATCH', body: { amount: paise, date, category, note } }); onSaved(); } catch { toast(t('err_generic'), 'err'); }
  };
  const remove = async () => {
    if (!window.confirm(t('confirm_delete'))) return;
    try { await api(`/entries/${entry.id}`, { method: 'DELETE' }); onSaved(); } catch { toast(t('err_generic'), 'err'); }
  };
  const options = categories.includes(category) ? categories : [category, ...categories];
  return (
    <Modal title={t('t_expense')} onClose={onClose}>
      <form onSubmit={save}>
        <AmountInput label={t('amount')} value={amount} onChange={setAmount} />
        <Field label={t('category')}><select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>{options.map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label={t('date')}><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label={t('note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <div className="stack"><button className="btn">{t('save')}</button><button type="button" className="btn secondary" onClick={remove}>{t('delete')}</button></div>
      </form>
    </Modal>
  );
}
