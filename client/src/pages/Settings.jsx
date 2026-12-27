import { useEffect, useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { api, setToken } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { useMeta } from '../meta.js';
import { Page, Field, Segmented, useToast } from '../ui.jsx';
import TermsForm, { DEFAULT_TERMS } from '../TermsForm.jsx';
import InstallCard from '../InstallCard.jsx';
import { saveCopy, latestCopy, downloadCopy, restoreFile } from '../phoneBackup.js';
import { fmtDate } from '../format.js';

export default function Settings() {
  const { t, lang, setLang } = useI18n();
  const { meta, refreshMeta, logout } = useMeta();
  const toast = useToast();
  const [cats, setCats] = useState(meta.categories.join('\n'));
  const [defaults, setDefaults] = useState({ ...DEFAULT_TERMS, ...(meta.settings.defaults || {}) });
  const [pins, setPins] = useState({ oldPin: '', newPin: '' });

  const [copy, setCopy] = useState(null);
  const [busy, setBusy] = useState(false);
  const restoreRef = useRef(null);
  useEffect(() => { latestCopy().then(setCopy); }, []);

  const backupNow = async () => {
    setBusy(true);
    try { const c = await saveCopy(); setCopy(c); downloadCopy(c); } catch { toast(t('err_generic'), 'err'); }
    setBusy(false);
  };
  const restore = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !window.confirm(t('restore_confirm'))) return;
    setBusy(true);
    try {
      downloadCopy(await saveCopy()); // what is there now, in case the wrong file was picked
      await restoreFile(file);
      await refreshMeta();
      toast(t('restore_done'));
    } catch (err) { toast(err.status === 400 ? t('restore_bad') : t('err_generic'), 'err'); }
    setBusy(false);
  };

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
        <div className="small">{copy ? t('phone_copy', { d: fmtDate(copy.day, lang) }) : t('phone_copy_none')}</div>
        <button className="btn secondary" disabled={busy} onClick={backupNow}><Download /> {t('download_backup')}</button>
        <input ref={restoreRef} type="file" hidden accept=".json,.gz,application/json,application/gzip" onChange={restore} />
        <button className="btn secondary" disabled={busy} onClick={() => restoreRef.current?.click()}><Upload /> {t('restore')}</button>
        <button className="btn secondary" onClick={async () => { try { await api('/close', { method: 'POST' }); toast(t('saved')); } catch { toast(t('err_generic'), 'err'); } }}>{t('run_close')}</button>
      </section>

      <section className="card">
        <h2>{t('change_pin')}</h2>
        <form onSubmit={changePin}>
          <Field label={t('old_pin')}><input className="input" type="password" inputMode="numeric" maxLength={12} value={pins.oldPin} onChange={(e) => setPins({ ...pins, oldPin: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label={t('new_pin')}><input className="input" type="password" inputMode="numeric" maxLength={12} value={pins.newPin} onChange={(e) => setPins({ ...pins, newPin: e.target.value.replace(/\D/g, '') })} /></Field>
          <button className="btn" disabled={pins.oldPin.length < 6 || pins.newPin.length < 6}>{t('change_pin')}</button>
        </form>
      </section>

      <button className="btn secondary" onClick={logout}>{t('lock')}</button>
    </Page>
  );
}
