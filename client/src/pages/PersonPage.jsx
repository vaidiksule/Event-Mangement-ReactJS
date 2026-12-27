import { useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, Pencil, Phone } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Page, Loading, ErrorBox, Empty, Modal, Field, useLoad, useToast } from '../ui.jsx';
import { money, fmtDate } from '../format.js';

export default function PersonPage() {
  const { id } = useParams();
  const { t, lang } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useLoad(`/people/${id}`);
  const [editing, setEditing] = useState(false);

  return (
    <Page title={data?.name || '…'} back="/people" action={data && <button className="iconbtn" aria-label={t('edit')} onClick={() => setEditing(true)}><Pencil /></button>}>
      {loading && !data ? <Loading /> : error ? <ErrorBox error={error} retry={reload} /> : (
        <>
          {(data.phone || data.notes) && (
            <div className="card">
              {data.phone && <div><a href={`tel:${data.phone}`}><Phone /> {data.phone}</a></div>}
              {data.notes && <div className="muted" style={{ marginTop: 6 }}>{data.notes}</div>}
            </div>
          )}

          <div className="grid2">
            <button className="btn" onClick={() => navigate(`/add?type=lend&person=${data.id}`)}><ArrowUpRight /> {t('t_lend')}</button>
            <button className="btn secondary" onClick={() => navigate(`/add?type=borrow&person=${data.id}`)}><ArrowDownLeft /> {t('t_borrow')}</button>
          </div>

          <section className="card">
            <h2>{t('loans')}</h2>
            {data.loans.length === 0 ? <Empty>{t('no_loans')}</Empty> : (
              <div className="list">
                {data.loans.map((l) => (
                  <Link key={l.id} to={`/loans/${l.id}`}>
                    <div className="grow">
                      <div className="row">
                        <strong>{l.direction === 'lent' ? t('we_lent') : t('we_borrowed')}</strong>
                        {l.status === 'closed' || l.summary.settled ? <span className="badge good">{t('settled')}</span> : l.summary.overdue && l.direction === 'lent' ? <span className="badge bad">{t('overdue')}</span> : null}
                      </div>
                      <div className="small muted">
                        {t('since', { d: fmtDate(l.start_date, lang) })} · {l.rate_percent}% {l.rate_period === 'month' ? t('per_month') : t('per_year')}
                        {l.summary.nextDueDate && l.status === 'active' ? ` · ${t('next_due', { d: fmtDate(l.summary.nextDueDate, lang) })}` : ''}
                      </div>
                    </div>
                    <div className="right">
                      <div className="num"><strong>{money(l.summary.totalOwed)}</strong></div>
                      {l.summary.dues > 0 && <div className="small bad num">{t('dues', { v: money(l.summary.dues) })}</div>}
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {editing && data && (
        <EditPerson person={data} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); toast(t('saved')); }}
          onArchived={() => { toast(t('saved')); navigate('/people'); }} />
      )}
    </Page>
  );
}

function EditPerson({ person, onClose, onSaved, onArchived }) {
  const { t } = useI18n();
  const [f, setF] = useState({ name: person.name, phone: person.phone || '', notes: person.notes || '' });
  const toast = useToast();
  const save = async (e) => {
    e.preventDefault();
    try { await api(`/people/${person.id}`, { method: 'PATCH', body: f }); onSaved(); } catch { toast(t('err_generic'), 'err'); }
  };
  const archive = async () => {
    if (!window.confirm(t('confirm_archive'))) return;
    try { await api(`/people/${person.id}`, { method: 'PATCH', body: { archived: true } }); onArchived(); } catch { toast(t('err_generic'), 'err'); }
  };
  return (
    <Modal title={t('edit_person')} onClose={onClose}>
      <form onSubmit={save}>
        <Field label={t('name')}><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={t('phone')}><input className="input" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label={t('notes')}><textarea className="input" rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <div className="stack">
          <button className="btn" disabled={!f.name.trim()}>{t('save')}</button>
          <button type="button" className="btn secondary" onClick={archive}>{t('archive_person')}</button>
        </div>
      </form>
    </Modal>
  );
}
