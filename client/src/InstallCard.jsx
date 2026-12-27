import { useEffect, useState } from 'react';
import { Smartphone, TriangleAlert } from 'lucide-react';
import { useI18n } from './i18n.jsx';

const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isSecure = () => window.isSecureContext;

/** Explains how to put the app on the home screen, and offers a one-tap install when the browser allows. */
export default function InstallCard() {
  const { t } = useI18n();
  const [canPrompt, setCanPrompt] = useState(!!window.__installPrompt);
  useEffect(() => {
    const h = () => setCanPrompt(true);
    window.addEventListener('sk-installable', h);
    return () => window.removeEventListener('sk-installable', h);
  }, []);

  const install = async () => {
    const e = window.__installPrompt;
    if (!e) return;
    e.prompt();
    await e.userChoice;
    window.__installPrompt = null;
    setCanPrompt(false);
  };

  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  return (
    <section className="card stack">
      <h2>{t('install_title')}</h2>
      {isStandalone() ? (
        <div className="good">✓ {t('install_done')}</div>
      ) : (
        <>
          {canPrompt && <button className="btn" onClick={install}><Smartphone /> {t('install_button')}</button>}
          <div className="small">{ios ? t('install_ios') : t('install_android')}</div>
          {!isSecure() && <div className="small warn"><TriangleAlert /> {t('install_http')}</div>}
        </>
      )}
    </section>
  );
}
