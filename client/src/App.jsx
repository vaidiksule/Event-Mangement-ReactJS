import { useEffect, useState, useCallback } from 'react';
import { Routes, Route, Navigate, NavLink, useLocation } from 'react-router-dom';
import { House, Users, Plus, ReceiptIndianRupee, ChartColumn, Settings2, Download } from 'lucide-react';
import { api, getToken, load, preload, setToken } from './api.js';
import { I18nProvider, useI18n } from './i18n.jsx';
import { Button, ToastProvider, TopProgress } from './ui.jsx';
import Login from './pages/Login.jsx';
import Home from './pages/Home.jsx';
import People from './pages/People.jsx';
import PersonPage from './pages/PersonPage.jsx';
import LoanPage from './pages/LoanPage.jsx';
import AddEntry from './pages/AddEntry.jsx';
import Import from './pages/Import.jsx';
import Expenses from './pages/Expenses.jsx';
import Reports from './pages/Reports.jsx';
import Register from './pages/Register.jsx';
import Settings from './pages/Settings.jsx';
import { MetaContext } from './meta.js';
import { dailyCopy, latestCopy, downloadCopy } from './phoneBackup.js';
import { todayIndia } from './format.js';

function Tabs() {
  const { t } = useI18n();
  const items = [
    ['/', House, t('nav_home'), true],
    ['/people', Users, t('nav_people')],
    ['/add', Plus, t('nav_add'), false, 'plus'],
    ['/expenses', ReceiptIndianRupee, t('nav_expenses')],
    ['/reports', ChartColumn, t('nav_reports')],
    ['/settings', Settings2, t('nav_settings'), false, 'wideonly'],
  ];
  return (
    <div className="tabs">
      <nav>
        <div className="brand"><img src="/icon.svg" alt="" /> Sule Khaata</div>
        {items.map(([to, Icon, label, end, cls]) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => `${cls || ''} ${isActive ? 'on' : ''}`}>
            <span className="ico"><Icon /></span>
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

function Shell() {
  const [phase, setPhase] = useState('loading'); // loading | setup | login | ready
  const [needCode, setNeedCode] = useState(false);
  const [meta, setMeta] = useState(null);
  const { setLang } = useI18n();
  const location = useLocation();

  const loadMeta = useCallback(async () => {
    const m = await load('/meta'); // changes empty what was kept, so this is never old
    setMeta(m);
    try {
      if (!localStorage.getItem('sk_lang')) setLang(m.settings.language);
    } catch { /* storage blocked */ }
    setPhase('ready');
    // Ready before they are needed. The backup copy waits so it does not slow the first screen.
    preload('/people', '/loans');
    setTimeout(dailyCopy, 4000);
  }, [setLang]);

  const boot = useCallback(async () => {
    try {
      if (getToken()) {
        // Already logged in on this phone: ask for everything the first screen needs in one go.
        const day = todayIndia();
        preload('/meta', `/dashboard?month=${day.slice(0, 7)}`, `/entries?from=${day}&to=${day}`);
        try { return await loadMeta(); } catch (err) { if (err.status !== 401) throw err; }
      }
      const status = await api('/auth/status');
      setNeedCode(!!status.setupCode);
      if (!status.pinSet) return setPhase('setup');
      setPhase('login');
    } catch (err) {
      setPhase(err.status === 401 ? 'login' : 'offline');
    }
  }, [loadMeta]);

  useEffect(() => {
    boot();
    const h = () => setPhase('login');
    window.addEventListener('sk-unauth', h);
    return () => window.removeEventListener('sk-unauth', h);
  }, [boot]);

  if (phase === 'loading') return <Splash />;
  if (phase === 'offline') return <OfflineScreen retry={boot} />;
  if (phase === 'setup' || phase === 'login') {
    return <Login mode={phase} needCode={needCode} onDone={async (token) => { setToken(token); await loadMeta(); }} />;
  }

  const logout = async () => {
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* already gone */ }
    setToken(null);
    setPhase('login');
  };

  return (
    <MetaContext.Provider value={{ meta, refreshMeta: loadMeta, logout }}>
      <div className="app">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/people" element={<People />} />
          <Route path="/people/:id" element={<PersonPage />} />
          <Route path="/loans/:id" element={<LoanPage />} />
          <Route path="/add" element={<AddEntry />} />
          <Route path="/quick" element={<Navigate to="/add" replace />} />
          <Route path="/import" element={<Import />} />
          <Route path="/expenses" element={<Expenses />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/register" element={<Register />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        {location.pathname !== '/register' && <Tabs />}
      </div>
    </MetaContext.Provider>
  );
}

function Splash() {
  const { t } = useI18n();
  return <div className="splash"><img src="/icon.svg" alt="" /><span className="spinner" role="status" aria-label={t('loading')} /></div>;
}

function OfflineScreen({ retry }) {
  const { t } = useI18n();
  const [copy, setCopy] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { latestCopy().then(setCopy); }, []);
  return (
    <div className="login stack">
      <h1>Sule Khaata</h1>
      <p className="muted">{t('err_offline')}</p>
      <Button busy={busy} busyText={t('connecting')} onClick={async () => { setBusy(true); await retry(); setBusy(false); }}>{t('retry')}</Button>
      {copy && <button className="btn secondary" onClick={() => downloadCopy(copy)}><Download /> {t('save_phone_copy', { d: copy.day })}</button>}
    </div>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <ToastProvider>
        <TopProgress />
        <Shell />
      </ToastProvider>
    </I18nProvider>
  );
}
