import { useState } from 'react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Button } from '../ui.jsx';

export default function Login({ mode, needCode, onDone }) {
  const { t, lang, setLang } = useI18n();
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const setup = mode === 'setup';

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (setup && pin !== pin2) return setError(t('pin_mismatch'));
    setBusy(true);
    try {
      const r = await api(setup ? '/auth/setup' : '/auth/login', { method: 'POST', body: { pin, ...(setup && needCode ? { code: code.trim() } : {}) } });
      await onDone(r.token);
    } catch (err) {
      setBusy(false);
      if (err.status === 429) setError(t('pin_locked', { s: err.data?.retryInSeconds ?? 60 }));
      else if (err.status === 401) setError(setup ? t('code_wrong') : t('pin_wrong'));
      else if (err.status === 403) setError(t('pin_already_set'));
      else if (err.status === 400) setError(t('pin_format'));
      else setError(t('err_generic'));
      setPin('');
    }
  };

  return (
    <form className="login stack" onSubmit={submit}>
      <img className="logo" src="/icon.svg" alt="" />
      <h1>Sule Khaata</h1>
      <p className="muted">{setup ? t('setup_intro') : t('login_intro')}</p>
      <input className="input pin" type="password" inputMode="numeric" autoComplete="off" maxLength={12} autoFocus
        placeholder="PIN" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} aria-label="PIN" />
      {setup && (
        <input className="input pin" type="password" inputMode="numeric" autoComplete="off" maxLength={12}
          placeholder={t('pin_repeat')} value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, ''))} aria-label={t('pin_repeat')} />
      )}
      {setup && needCode && (
        <input className="input" autoComplete="off" autoCapitalize="none" placeholder={t('setup_code')} value={code} onChange={(e) => setCode(e.target.value)} aria-label={t('setup_code')} />
      )}
      {error && <div className="bad" role="alert">{error}</div>}
      <Button busy={busy} busyText={t('opening_khaata')} disabled={pin.length < 6 || (setup && needCode && !code.trim())}>{setup ? t('set_pin') : t('unlock')}</Button>
      <button type="button" className="linkbtn" onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}>
        {lang === 'en' ? 'हिन्दी' : 'English'}
      </button>
    </form>
  );
}
