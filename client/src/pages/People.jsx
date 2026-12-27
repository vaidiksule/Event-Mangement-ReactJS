import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Button, Page, Loading, ErrorBox, Empty, Modal, Field, useLoad, useToast, initials } from '../ui.jsx';
import { money } from '../format.js';

export function NewPersonModal({ onClose, onCreated }) {
  const { t } = useI18n();
  const toast = useToast();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const p = await api('/people', { method: 'POST', body: { name, phone } });
      onCreated(p);
    } catch (err) {
      setBusy(false);
      toast(err.status === 409 ? t('person_exists') : t('err_generic'), 'err');
    }
  };
  return (
    <Modal title={t('new_person')} onClose={onClose}>
      <form onSubmit={save}>
        <Field label={t('name')}><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={t('phone')}><input className="input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Button busy={busy} disabled={!name.trim()}>{t('save')}</Button>
      </form>
    </Modal>
  );
}

export default function People() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const { data, error, loading, reload } = useLoad('/people');

  const list = (data || []).filter((p) => p.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <Page title={t('nav_people')} action={<button className="iconbtn" aria-label={t('new_person')} onClick={() => setAdding(true)}><Plus /></button>}>
      <input className="input" type="search" aria-label={t('search')} placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="card">
        {loading && !data ? <Loading /> : error ? <ErrorBox error={error} retry={reload} /> : list.length === 0 ? (
          <Empty>{data.length === 0 ? t('no_people') : t('no_match')}</Empty>
        ) : (
          <div className="list">
            {list.map((p) => (
              <Link key={p.id} to={`/people/${p.id}`}>
                <div className="avatar">{initials(p.name)}</div>
                <div className="grow">
                  <strong>{p.name}</strong>
                  <div className="small muted">
                    {p.lent > 0 && t('owes_you')}
                    {p.lent > 0 && p.borrowed > 0 && ` · ${t('you_owe')} ${money(p.borrowed)}`}
                    {p.lent <= 0 && p.borrowed > 0 && t('you_owe')}
                    {p.lent <= 0 && p.borrowed <= 0 && (p.loanCount ? t('settled') : t('no_loans'))}
                  </div>
                </div>
                <div className="right">
                  {(p.lent > 0 || p.borrowed > 0) && <strong className="num">{money(p.lent > 0 ? p.lent : p.borrowed)}</strong>}
                  {p.overdue && <div><span className="badge bad">{t('overdue')}</span></div>}
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
      {adding && <NewPersonModal onClose={() => setAdding(false)} onCreated={(p) => navigate(`/people/${p.id}`)} />}
    </Page>
  );
}
