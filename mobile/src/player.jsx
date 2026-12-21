// Lecteur de podcasts : sur Android, c'est le lecteur du système (Now Bar, écran verrouillé, écran éteint) ;
// dans un navigateur, un <audio>.
// Le mini-lecteur en verre reste au-dessus des onglets ; la position de chaque épisode est retenue.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import Icon from '../../src/components/Icon.jsx';
import { podcastUrl } from './sync.js';
import { PodcastAudio, canMake } from './phonePodcast.js';

const Ctx = createContext(null);
export const usePlayer = () => useContext(Ctx);
const POS = 'm-podcast-pos';
const loadPos = () => { try { return JSON.parse(localStorage.getItem(POS) || '{}'); } catch { return {}; } };

/** Pochette « moderne » dessinée pour la Now Bar et l'écran verrouillé : dégradé de la palette, ondes, titre. */
export function coverArt(title, sub = 'CAPES SES · Podcast') {
  try {
    const css = getComputedStyle(document.documentElement);
    const a1 = css.getPropertyValue('--accent').trim() || '#4f46e5';
    const a2 = css.getPropertyValue('--accent-2').trim() || '#a855f7';
    const N = 512; const c = document.createElement('canvas'); c.width = N; c.height = N;
    const g = c.getContext('2d');
    const bg = g.createLinearGradient(0, 0, N, N); bg.addColorStop(0, a1); bg.addColorStop(1, a2);
    g.fillStyle = bg; g.fillRect(0, 0, N, N);
    const glow = (x, y, r, col) => { const rg = g.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, col); rg.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = rg; g.fillRect(0, 0, N, N); };
    glow(N * 0.85, N * 0.1, N * 0.55, 'rgba(255,255,255,.38)');
    glow(N * 0.05, N * 0.95, N * 0.5, 'rgba(0,0,0,.22)');
    // Ondes sonores
    g.fillStyle = 'rgba(255,255,255,.9)';
    const bars = [0.35, 0.6, 0.9, 0.55, 1, 0.7, 0.4, 0.8, 0.5, 0.3];
    bars.forEach((h, i) => { const w = 16; const x = 56 + i * 26; const H = 120 * h; const y = 150 - H / 2; g.beginPath(); g.roundRect ? g.roundRect(x, y, w, H, 8) : g.rect(x, y, w, H); g.fill(); });
    // Titre
    g.fillStyle = '#fff'; g.font = '800 46px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'; g.textBaseline = 'alphabetic';
    const words = String(title || 'Podcast').split(/\s+/); const lines = []; let line = '';
    for (const w of words) { const t = line ? `${line} ${w}` : w; if (g.measureText(t).width > N - 112 && line) { lines.push(line); line = w; } else line = t; }
    if (line) lines.push(line);
    const shown = lines.slice(0, 4); if (lines.length > 4) shown[3] = `${shown[3].replace(/\s+\S*$/, '')}…`;
    shown.forEach((l, i) => g.fillText(l, 56, N - 80 - (shown.length - 1 - i) * 54));
    g.font = '600 24px system-ui, -apple-system, Roboto, sans-serif'; g.fillStyle = 'rgba(255,255,255,.82)';
    g.fillText(sub.toUpperCase(), 56, N - 40);
    return { art: c.toDataURL('image/jpeg', 0.9), color: a1 };
  } catch { return { art: '', color: '#4f46e5' }; }
}

// Essais : un faux lecteur (window.__fakePodcastAudio.play) remplace celui d'Android
const native = () => canMake() && (!window.__fakePodcastAudio || !!window.__fakePodcastAudio.play);
const nat = () => window.__fakePodcastAudio || PodcastAudio;

export function PlayerProvider({ children, onError }) {
  const audio = useRef(null);
  const [cur, setCur] = useState(null);       // { id, title, native }
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState({ t: 0, d: 0 });
  const [rate, setRate] = useState(() => { try { return Number(localStorage.getItem('m-podcast-rate')) || 1; } catch { return 1; } });
  const [loading, setLoading] = useState(false);
  const curRef = useRef(null); curRef.current = cur;
  const timeRef = useRef(time); timeRef.current = time;

  const savePos = (t = timeRef.current.t, d = timeRef.current.d) => {
    const c = curRef.current; if (!c) return;
    const all = loadPos();
    if (d && t > d - 5) delete all[c.id]; else all[c.id] = Math.floor(t);
    try { localStorage.setItem(POS, JSON.stringify(all)); } catch { /* */ }
  };

  // File d'écoute et minuterie de sommeil
  const [queue, setQueue] = useState([]);        // [{ id, title, src, opts }]
  const queueRef = useRef(queue); queueRef.current = queue;
  const [sleep, setSleepState] = useState(null); // null | { end: true } | { until }
  const sleepRef = useRef(sleep); sleepRef.current = sleep;
  const curOf = (id, title, opts, onAndroid) => ({ id, title, native: onAndroid, cues: opts.cues || null, lines: opts.lines || null, mode: opts.mode || 'dialogue', artist: opts.artist || '', seconds: opts.seconds || 0, marks: opts.marks || null });
  const upNext = () => (sleepRef.current?.end ? null : queueRef.current[0] || null);
  /** Fin d'un épisode : passe au suivant de la file (sur Android, le lecteur natif a déjà enchaîné). */
  const advance = () => {
    const c = curRef.current;
    if (c) { const all = loadPos(); delete all[c.id]; try { localStorage.setItem(POS, JSON.stringify(all)); } catch { /* */ } }
    if (sleepRef.current?.end) setSleepState(null);
    const n = upNext();
    if (!n) return;
    setQueue((q) => q.filter((x) => x.id !== n.id));
    const pos = loadPos()[n.id] || 0;
    setTime({ t: pos, d: 0 }); setLoading(true);
    const nc = curOf(n.id, n.title, n.opts || {}, native()); curRef.current = nc; setCur(nc);
    if (!native()) {
      const a = audio.current; a.src = n.src || podcastUrl(n.id);
      a.onloadedmetadata = () => { if (pos && pos < a.duration - 5) a.currentTime = pos; a.playbackRate = rateRef.current; };
      a.play().catch(() => {});
    }
  };
  const advanceRef = useRef(advance); advanceRef.current = advance;
  const rateRef = useRef(rate); rateRef.current = rate;
  useEffect(() => {
    if (!native() || !cur) return;
    const n = upNext();
    if (!n) { nat().setNext({ url: '' }).catch(() => {}); return; }
    const o = n.opts || {};
    const { art } = coverArt(n.title, o.artist ? `${o.artist} · podcast` : undefined);
    nat().setNext({ url: o.path || n.src || podcastUrl(n.id), title: n.title, artist: o.artist || 'CAPES SES Révision', start: loadPos()[n.id] || 0, art }).catch(() => {});
  }, [queue, sleep, cur?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!sleep?.until) return undefined;
    const ms = Math.max(0, sleep.until - Date.now());
    const t = setTimeout(() => { setSleepState(null); if (!curRef.current?.native) audio.current?.pause(); }, ms);
    return () => clearTimeout(t);
  }, [sleep]);
  /** minutes, 'end' (fin de l'épisode) ou 0 (annuler). */
  const setSleep = (v) => {
    setSleepState(!v ? null : v === 'end' ? { end: true } : { until: Date.now() + v * 60000 });
    if (curRef.current?.native) nat().setSleep({ seconds: typeof v === 'number' ? v * 60 : 0 }).catch(() => {});
  };
  const enqueue = (item) => {
    if (curRef.current?.id === item.id) return false;
    setQueue((q) => (q.some((x) => x.id === item.id) ? q : [...q, item]));
    return true;
  };

  // Lecteur d'Android : événements de la session média (Now Bar, écran verrouillé, casque)
  useEffect(() => {
    if (!native()) return undefined;
    const h = nat().addListener('player', (s) => {
      if (!curRef.current?.native) return;
      if (s.error) { setLoading(false); setPlaying(false); onError?.(s.error); return; }
      if (s.ended) { setPlaying(false); setLoading(false); advanceRef.current(); return; }
      setPlaying(!!s.playing);
      if (s.duration > 0) setLoading(false);
      setTime({ t: s.position || 0, d: s.duration || 0 });
      if (!s.playing || Math.floor(s.position) % 10 === 0) savePos(s.position, s.duration);
    });
    // Retour dans l'app : on reprend l'état du lecteur d'Android
    nat().state().then((s) => { if (!s.active) return; setTime({ t: s.position, d: s.duration }); setPlaying(s.playing); }).catch(() => {});
    return () => { h.then((x) => x.remove()).catch(() => {}); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    try { localStorage.setItem('m-podcast-rate', String(rate)); } catch { /* */ }
    if (curRef.current?.native) nat().setRate({ rate }).catch(() => {});
    else if (audio.current) audio.current.playbackRate = rate;
  }, [rate, cur]);

  /** `src` : adresse lisible par la page ; `opts.path` : fichier du téléphone (lecteur d'Android) ; `opts.artist` : sous-titre. */
  const play = useCallback((id, title, src, opts = {}) => {
    const c = curRef.current;
    if (c?.id === id) { value.toggle(); return; }
    const url = src || podcastUrl(id);
    if (!url) { onError?.("Associe d'abord l'app à ton PC pour écouter les podcasts."); return; }
    if (c) savePos();
    setQueue((q) => q.filter((x) => x.id !== id));
    const pos = loadPos()[id] || 0;
    setLoading(true); setTime({ t: pos, d: 0 });
    if (opts.studio !== false) setStudio(true);
    if (native()) {
      audio.current?.pause();
      const { art, color } = coverArt(title, opts.artist ? `${opts.artist} · podcast` : undefined);
      setCur(curOf(id, title, opts, true));
      nat().play({ url: opts.path || url, title, artist: opts.artist || 'CAPES SES Révision', start: pos, rate, art, color })
        .catch((e) => { setLoading(false); onError?.(e.message || String(e)); });
      return;
    }
    const a = audio.current;
    setCur(curOf(id, title, opts, false));
    a.src = url;
    a.onloadedmetadata = () => { if (pos && pos < a.duration - 5) a.currentTime = pos; a.playbackRate = rate; };
    a.play().catch(() => {});
  }, [rate, onError]); // eslint-disable-line react-hooks/exhaustive-deps

  const isNat = () => !!curRef.current?.native;
  const [studio, setStudio] = useState(false);
  const value = {
    cur, playing, time, rate, loading, play, studio, openStudio: () => setStudio(true), closeStudio: () => setStudio(false),
    toggle: () => {
      if (!curRef.current) return;
      if (isNat()) { nat().toggle().catch(() => {}); return; }
      const a = audio.current; if (!a.src) return; if (a.paused) a.play().catch(() => {}); else a.pause();
    },
    seek: (t) => {
      if (isNat()) { nat().seek({ seconds: t }).catch(() => {}); setTime((x) => ({ ...x, t })); return; }
      audio.current.currentTime = Math.max(0, Math.min(t, audio.current.duration || t));
    },
    skip: (sec) => {
      const t = Math.max(0, Math.min(timeRef.current.t + sec, timeRef.current.d || Infinity));
      value.seek(t);
    },
    setRate,
    queue, enqueue, dequeue: (id) => setQueue((q) => q.filter((x) => x.id !== id)), sleep, setSleep,
    skipToNext: () => { const n = queueRef.current[0]; if (n) play(n.id, n.title, n.src, { ...n.opts, studio: false }); },
    close: () => {
      setQueue([]); setSleep(0);
      savePos();
      if (isNat()) nat().close().catch(() => {});
      else { const a = audio.current; a.pause(); a.removeAttribute('src'); a.load(); }
      setCur(null); setPlaying(false); setStudio(false);
    },
  };

  return (
    <Ctx.Provider value={value}>
      {children}
      <audio ref={audio} preload="metadata"
        onPlay={() => setPlaying(true)} onPause={() => { setPlaying(false); savePos(); }}
        onPlaying={() => setLoading(false)} onWaiting={() => setLoading(true)}
        onTimeUpdate={(e) => { const a = e.currentTarget; setTime({ t: a.currentTime, d: Number.isFinite(a.duration) ? a.duration : 0 }); if (Math.floor(a.currentTime) % 10 === 0) savePos(a.currentTime, a.duration); }}
        onEnded={() => { setPlaying(false); advance(); }}
        onError={() => { if (!cur || cur.native) return; setLoading(false); setPlaying(false); onError?.(String(cur.id).startsWith('phone:') ? 'Fichier audio introuvable sur le téléphone : recrée le podcast.' : 'Podcast injoignable : le PC doit être allumé, logiciel ouvert (Réglages › Téléphone activé).'); }} />
    </Ctx.Provider>
  );
}

export const fmtTime = (s) => { if (!Number.isFinite(s)) return '—'; s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function MiniPlayer({ hidden }) {
  const p = usePlayer();
  if (!p.cur || hidden || p.studio) return null;
  return (
    <div className={`mini-player glass ${p.playing ? '' : 'paused'}`} onClick={p.openStudio} role="button" aria-label="Ouvrir le lecteur en plein écran">
      <span className="eq"><i /><i /><i /></span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="t">{p.cur.title}</div>
        <div className="s" style={{ fontSize: 12.5, color: 'var(--text-2)' }}>{p.loading ? 'Chargement…' : `${fmtTime(p.time.t)} / ${fmtTime(p.time.d)}`}</div>
      </div>
      <button className="round ghost" onClick={(e) => { e.stopPropagation(); p.skip(-15); }} aria-label="Reculer de 15 secondes"><Icon name="rotate" size={18} /></button>
      <button className="round" onClick={(e) => { e.stopPropagation(); p.toggle(); }} aria-label={p.playing ? 'Pause' : 'Lecture'}><Icon name={p.playing ? 'pause' : 'play'} size={18} /></button>
      <button className="round ghost" onClick={(e) => { e.stopPropagation(); p.close(); }} aria-label="Fermer"><Icon name="x" size={18} /></button>
      <div className="bar"><i style={{ '--p': p.time.d ? p.time.t / p.time.d : 0 }} /></div>
    </div>
  );
}
