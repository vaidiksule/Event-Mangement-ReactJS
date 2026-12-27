import { useEffect, useState, useCallback, createContext, useContext } from 'react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from './i18n.jsx';
import { monthLabel, shiftMonth, parseRupees } from './format.js';

// ----- toast -----
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }) {
  const [toast, setToast] = useState(null);
  const show = useCallback((message, kind = 'ok') => setToast({ message, kind, id: Date.now() }), []);
  useEffect(() => {
    if (!toast) return undefined;
    const id = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(id);
  }, [toast]);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {toast && <div className={`toast ${toast.kind === 'err' ? 'err' : ''}`} role="status" onClick={() => setToast(null)}>{toast.message}</div>}
    </ToastCtx.Provider>
  );
}

// ----- layout -----
export function Page({ title, back, action, children }) {
  const navigate = useNavigate();
  return (
    <>
      <header className="topbar">
        {back && <button className="iconbtn" aria-label="Back" onClick={() => (typeof back === 'string' ? navigate(back) : navigate(-1))}>←</button>}
        <h1>{title}</h1>
        {action}
      </header>
      <main className="page">{children}</main>
    </>
  );
}

export function Stat({ label, value, tone, hero, sub }) {
  return (
    <div className={`stat ${hero ? 'hero' : ''}`}>
      <div className="label">{label}</div>
      <div className={`value num ${tone || ''}`}>{value}</div>
      {sub && <div className="small muted">{sub}</div>}
    </div>
  );
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}

export function Loading() {
  const { t } = useI18n();
  return <div className="empty">{t('loading')}</div>;
}

export function ErrorBox({ error, retry }) {
  const { t } = useI18n();
  return (
    <div className="card stack">
      <div className="bad">{error?.status === 0 ? t('err_offline') : t('err_generic')}</div>
      {retry && <button className="btn secondary" onClick={retry}>{t('retry')}</button>}
    </div>
  );
}

// ----- forms -----
export function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <div className="hint">{hint}</div>}
    </label>
  );
}

export function AmountInput({ label, value, onChange, big, autoFocus, hint }) {
  const paise = parseRupees(value);
  const { t } = useI18n();
  return (
    <Field label={label} hint={hint ?? (paise ? t('amount_words', { v: (paise / 100).toLocaleString('en-IN') }) : undefined)}>
      <input
        className={`input ${big ? 'big' : ''}`}
        inputMode="decimal"
        autoFocus={autoFocus}
        placeholder="0"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ''))}
      />
    </Field>
  );
}

export function Segmented({ options, value, onChange }) {
  return (
    <div className="seg" role="tablist">
      {options.map((o) => (
        <button key={o.value} type="button" className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Modal({ title, onClose, children }) {
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="row between"><h2>{title}</h2><button className="iconbtn" aria-label="Close" onClick={onClose}>✕</button></div>
        {children}
      </div>
    </div>
  );
}

export function MonthNav({ month, onChange }) {
  const { lang } = useI18n();
  return (
    <div className="monthnav noprint">
      <button className="iconbtn" aria-label="Previous month" onClick={() => onChange(shiftMonth(month, -1))}>‹</button>
      <strong>{monthLabel(month, lang)}</strong>
      <button className="iconbtn" aria-label="Next month" onClick={() => onChange(shiftMonth(month, 1))}>›</button>
    </div>
  );
}

export function useLoad(loader, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const run = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: null }));
    loader().then(
      (data) => setState({ data, error: null, loading: false }),
      (error) => setState({ data: null, error, loading: false }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(run, [run]);
  return { ...state, reload: run };
}

export const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?';
