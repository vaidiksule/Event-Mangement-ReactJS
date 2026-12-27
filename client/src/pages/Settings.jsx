import { useState } from 'react';
import { api, downloadBackup, setToken } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { useMeta } from '../meta.js';
import { Page, Field, Segmented, useToast } from '../ui.jsx';
import TermsForm, { DEFAULT_TERMS } from '../TermsForm.jsx';
import InstallCard from '../InstallCard.jsx';

export default function Settings() {
  const { t, lang, setLang } = useI18n();
  const { meta, refreshMeta, logout } = useMeta();
  const toast = useToast();
  const [cats, setCats] = useState(meta.categories.join('\n'));
  const [defaults, setDefaults] = useState({ ...DEFAULT_TERMS, ...(meta.settings.defaults || {}) });
  const [pins, setPins] = useState({ oldPin: '', newPin: '' });

  const save = async (body, msg = t('saved')) => {
    try { await api('/settings', { method: 'PUT', body }); await refreshMeta(); toast(msg); } catch { toast(t('err_generic'), 'err'); }
  };
  const changeLang = (l) => { setLang(l); save({ language: l }); };
  const changePin = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/auth/change-pin', { method: 'POST', body: pins });
      setToken(r.token);
      setPins({ oldPin: '', newPin: '' });
      toast(t('pin_changed'));
    } catch (err) { toast(err.status === 401 ? t('pin_wrong') : t('pin_format'), 'err'); }
  };

  return (
    <Page title={t('nav_settings')} back="/">
      <InstallCard />

      <section className="card">
        <h2>{t('language')}</h2>
        <Segmented value={lang} onChange={changeLang} options={[{ value: 'en', label: 'English' }, { value: 'hi', label: 'हिन्दी' }]} />
      </section>

      <section className="card">
        <h2>{t('default_terms')}</h2>
        <div className="hint">{t('default_terms_hint')}</div>
        <TermsForm value={defaults} onChange={setDefaults} />
        <button className="btn" onClick={() => save({ defaults })}>{t('save')}</button>
      </section>

      <section className="card">
        <h2>{t('categories')}</h2>
        <Field label={t('categories_hint')}><textarea className="input" rows={8} value={cats} onChange={(e) => setCats(e.target.value)} /></Field>
        <button className="btn" onClick={() => save({ categories: cats.split('\n').map((c) => c.trim()).filter(Boolean) })}>{t('save')}</button>
      </section>

      <section className="card stack">
        <h2>{t('backup')}</h2>
        <div className="hint">{t('backup_hint')}</div>
        <button className="btn secondary" onClick={() => downloadBackup().catch(() => toast(t('err_generic'), 'err'))}>⬇️ {t('download_backup')}</button>
        <button className="btn secondary" onClick={async () => { try { await api('/close', { method: 'POST' }); toast(t('saved')); } catch { toast(t('err_generic'), 'err'); } }}>{t('run_close')}</button>
      </section>

      <section className="card">
        <h2>{t('change_pin')}</h2>
        <form onSubmit={changePin}>
          <Field label={t('old_pin')}><input className="input" type="password" inputMode="numeric" maxLength={8} value={pins.oldPin} onChange={(e) => setPins({ ...pins, oldPin: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label={t('new_pin')}><input className="input" type="password" inputMode="numeric" maxLength={8} value={pins.newPin} onChange={(e) => setPins({ ...pins, newPin: e.target.value.replace(/\D/g, '') })} /></Field>
          <button className="btn" disabled={pins.oldPin.length < 4 || pins.newPin.length < 4}>{t('change_pin')}</button>
        </form>
      </section>

      <button className="btn secondary" onClick={logout}>{t('lock')}</button>
    </Page>
  );
}
