import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from '../../src/components/Icon.jsx';
import { getCards, getCourse, useDb } from '../../src/lib/db.js';
import { dueCards } from '../../src/lib/pick.js';
import { setJobNotifier } from '../../src/lib/jobs.js';
import { setTaskNotifier } from '../../src/lib/tasks.js';
import { useSettings } from '../../src/lib/settings.jsx';
import { Stack } from './nav.jsx';
import { useToast } from './ui.jsx';
import { MiniPlayer, PlayerProvider } from './player.jsx';
import Studio from './studio.jsx';
import { getPair, parsePair, syncNow, syncSoon } from './sync.js';
import { onBackButton, onDeepLink, setBars } from './native.js';
import Home from './screens/Home.jsx';
import Courses from './screens/Courses.jsx';
import Course from './screens/Course.jsx';
import Review from './screens/Review.jsx';
import Flash from './screens/Flash.jsx';
import Quiz from './screens/Quiz.jsx';
import Add from './screens/Add.jsx';
import More, { Settings } from './screens/More.jsx';
import Pair from './screens/Pair.jsx';
import Podcasts, { PodcastNew } from './screens/Podcasts.jsx';
import Syntheses from './screens/Syntheses.jsx';
import Stats from './screens/Stats.jsx';
import Search from './screens/Search.jsx';
import { measureOnce, startAutoPodcasts, startWidget, weeklyBackup } from './device.js';

const TABS = [
  { id: 'home', label: 'Accueil', icon: 'home' },
  { id: 'courses', label: 'Cours', icon: 'book' },
  { id: 'syntheses', label: 'Synthèses', icon: 'file' },
  { id: 'review', label: 'Réviser', icon: 'layers' },
  { id: 'more', label: 'Plus', icon: 'settings' },
];
const SCREENS_WITHOUT_TABS = new Set(['course', 'flash', 'quiz', 'pair', 'podcasts', 'settings', 'stats', 'add', 'podcastNew', 'search']);

export default function App() {
  const toast = useToast();
  const { settings, update } = useSettings();
  const [tab, setTab] = useState(() => { try { return sessionStorage.getItem('m-tab') || 'home'; } catch { return 'home'; } });
  const [pairLink, setPairLink] = useState(null);
  const stacks = useRef({});
  const [topName, setTopName] = useState({});
  const cards = useDb(() => getCards(), []) || [];
  const due = dueCards(cards, { newLimit: 20 }).length;

  useEffect(() => { try { sessionStorage.setItem('m-tab', tab); } catch { /* */ } }, [tab]);
  useEffect(() => { setJobNotifier(toast); setTaskNotifier(toast); }, [toast]);

  // Widget d'accueil, podcasts du PC, sauvegarde de la semaine, et verre allégé si le téléphone peine
  useEffect(() => {
    const off1 = startWidget(); const off2 = startAutoPodcasts();
    const t1 = setTimeout(() => weeklyBackup().catch(() => {}), 20000);
    const t2 = setTimeout(() => measureOnce().then((slow) => {
      if (!slow || settings.liteMode) return;
      update({ liteMode: true });
      toast({ text: "Effet verre allégé pour rester fluide (réglable dans Plus › Réglages)." });
    }), 6000);
    return () => { off1(); off2(); clearTimeout(t1); clearTimeout(t2); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Barre d'état Android assortie au thème
  useEffect(() => {
    const t = setTimeout(() => {
      const dark = document.documentElement.dataset.theme === 'dark';
      setBars(dark, getComputedStyle(document.body).backgroundColor ? rgbToHex(getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()) : null);
    }, 50);
    return () => clearTimeout(t);
  }, [settings.theme, settings.palette]);

  // Synchronisation : au démarrage, puis à chaque retour dans l'app (au plus une fois par minute)
  useEffect(() => {
    if (getPair()) setTimeout(() => syncNow({ quiet: true }).catch(() => {}), 1200);
    let lastHide = 0;
    const vis = () => {
      if (document.visibilityState === 'hidden') { lastHide = Date.now(); return; }
      if (getPair() && Date.now() - lastHide > 60000) syncSoon(500);
    };
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, []);

  // Lien capesses://pair (appareil photo du téléphone) : ouvre l'association
  useEffect(() => onDeepLink((url) => {
    const o = /^capesses:\/\/open\/(\w+)(?:\?(.*))?$/i.exec(url); // widget et rappel
    if (o) {
      const cid = new URLSearchParams(o[2] || '').get('id');
      if (o[1] === 'course' && cid) getCourse(cid).then((c) => { if (!c) return; setTab('courses'); setTimeout(() => { const s = stacks.current.courses; s?.popToRoot?.(); setTimeout(() => s?.push?.('course', { id: c.id, title: c.title }), 60); }, 60); });
      else { const t = o[1] === 'review' ? 'review' : 'home'; stacks.current[t]?.popToRoot?.(); setTab(t); }
      return;
    }
    if (!parsePair(url)) return;
    setTab('more');
    setPairLink(url);
  }), []);
  useEffect(() => {
    if (!pairLink) return;
    const s = stacks.current.more;
    s?.popToRoot?.();
    setTimeout(() => { stacks.current.more?.push?.('pair', { title: 'Associer au PC', link: pairLink }); setPairLink(null); }, 60);
  }, [pairLink]);

  // Bouton Retour d'Android : fermer une feuille, sinon dépiler, sinon revenir à l'accueil
  useEffect(() => onBackButton(() => {
    const ev = new Event('m-back', { cancelable: true });
    if (!window.dispatchEvent(ev)) return true;
    const s = stacks.current[tab];
    if (s && s.depth > 1) { s.pop(); return true; }
    if (tab !== 'home') { setTab('home'); return true; }
    return false;
  }), [tab]);

  const register = useCallback((id) => (api) => {
    stacks.current[id] = { ...stacks.current[id], ...api };
  }, []);

  const goTab = useCallback((id) => {
    if (id === tab) stacks.current[id]?.popToRoot?.(); // toucher l'onglet actif = revenir à sa racine
    setTab(id);
  }, [tab]);

  const render = useCallback((s) => {
    const p = s.props || {};
    switch (s.name) {
      case 'home': return <Home goTab={goTab} />;
      case 'courses': return <Courses goTab={goTab} />;
      case 'review': return <Review />;
      case 'add': return <Add />;
      case 'syntheses': return <Syntheses />;
      case 'stats': return <Stats />;
      case 'more': return <More />;
      case 'course': return <Course id={p.id} tab={p.tab} find={p.find} card={p.card} />;
      case 'flash': return <Flash cardIds={p.cardIds} />;
      case 'quiz': return <Quiz courseId={p.courseId} n={p.n} mode={p.mode} title={p.title} />;
      case 'pair': return <Pair link={p.link} />;
      case 'podcasts': return <Podcasts play={p.play} />;
      case 'podcastNew': return <PodcastNew courseId={p.courseId} />;
      case 'search': return <Search q={p.q} />;
      case 'settings': return <Settings />;
      default: return null;
    }
  }, [goTab]);

  const onTop = useCallback((id, name) => setTopName((t) => (t[id] === name ? t : { ...t, [id]: name })), []);
  const hideTabs = SCREENS_WITHOUT_TABS.has(topName[tab]);
  const i = TABS.findIndex((t) => t.id === tab);

  return (
    <PlayerProvider onError={(text) => toast({ type: 'error', text })}>
      <div className="m-backdrop" />
      <div className="m-app">
        {TABS.map((t) => (
          <div key={t.id} className={`m-tab ${t.id === tab ? '' : 'off'}`} aria-hidden={t.id !== tab}>
            <Stack root={{ name: t.id, props: { title: t.label } }} render={render} active={t.id === tab}
              register={(api) => { register(t.id)(api); onTop(t.id, api.topName); }} />
          </div>
        ))}
      </div>
      <MiniPlayer hidden={hideTabs} />
      <Studio />
      <nav className={`tabbar glass ${hideTabs ? 'hide' : ''}`} style={{ '--i': i }} aria-label="Onglets">
        <span className="tab-pill" />
        {TABS.map((t) => (
          <button key={t.id} className={`tab ${t.id === tab ? 'on' : ''}`} onClick={() => goTab(t.id)} aria-current={t.id === tab ? 'page' : undefined}>
            <Icon name={t.icon} size={23} stroke={t.id === tab ? 2.3 : 1.9} />
            {t.label}
            {t.id === 'review' && due > 0 && <span className="badge">{due > 99 ? '99+' : due}</span>}
          </button>
        ))}
      </nav>
    </PlayerProvider>
  );
}

function rgbToHex(c) {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  const m = c.match(/\d+/g);
  return m && m.length >= 3 ? `#${m.slice(0, 3).map((x) => Number(x).toString(16).padStart(2, '0')).join('')}` : null;
}
