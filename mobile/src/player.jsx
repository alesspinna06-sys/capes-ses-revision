// Lecteur de podcasts : un seul <audio> pour toute l'app, lecture en direct depuis le PC.
// Le mini-lecteur en verre reste au-dessus des onglets ; la position de chaque épisode est retenue.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import Icon from '../../src/components/Icon.jsx';
import { podcastUrl } from './sync.js';

const Ctx = createContext(null);
export const usePlayer = () => useContext(Ctx);
const POS = 'm-podcast-pos';
const loadPos = () => { try { return JSON.parse(localStorage.getItem(POS) || '{}'); } catch { return {}; } };

export function PlayerProvider({ children, onError }) {
  const audio = useRef(null);
  const [cur, setCur] = useState(null);       // { id, title }
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState({ t: 0, d: 0 });
  const [rate, setRate] = useState(() => { try { return Number(localStorage.getItem('m-podcast-rate')) || 1; } catch { return 1; } });
  const [loading, setLoading] = useState(false);

  useEffect(() => { if (audio.current) audio.current.playbackRate = rate; try { localStorage.setItem('m-podcast-rate', String(rate)); } catch { /* */ } }, [rate, cur]);

  const play = useCallback((id, title, src) => {
    const a = audio.current;
    if (cur?.id === id) { if (a.paused) a.play().catch(() => {}); else a.pause(); return; }
    const url = src || podcastUrl(id);
    if (!url) { onError?.("Associe d'abord l'app à ton PC pour écouter les podcasts."); return; }
    setCur({ id, title }); setLoading(true);
    a.src = url;
    const pos = loadPos()[id];
    a.onloadedmetadata = () => { if (pos && pos < a.duration - 5) a.currentTime = pos; a.playbackRate = rate; };
    a.play().catch(() => {});
  }, [cur, rate, onError]);

  const savePos = () => {
    const a = audio.current; if (!cur || !a) return;
    const all = loadPos();
    if (a.duration && a.currentTime > a.duration - 5) delete all[cur.id]; else all[cur.id] = Math.floor(a.currentTime);
    try { localStorage.setItem(POS, JSON.stringify(all)); } catch { /* */ }
  };

  const value = {
    cur, playing, time, rate, loading, play,
    toggle: () => { const a = audio.current; if (!a.src) return; if (a.paused) a.play().catch(() => {}); else a.pause(); },
    seek: (t) => { audio.current.currentTime = Math.max(0, Math.min(t, audio.current.duration || t)); },
    skip: (s) => { const a = audio.current; a.currentTime = Math.max(0, Math.min(a.currentTime + s, a.duration || 0)); },
    setRate,
    close: () => { savePos(); const a = audio.current; a.pause(); a.removeAttribute('src'); a.load(); setCur(null); setPlaying(false); },
  };

  return (
    <Ctx.Provider value={value}>
      {children}
      <audio ref={audio} preload="metadata"
        onPlay={() => setPlaying(true)} onPause={() => { setPlaying(false); savePos(); }}
        onPlaying={() => setLoading(false)} onWaiting={() => setLoading(true)}
        onTimeUpdate={(e) => { const a = e.currentTarget; setTime({ t: a.currentTime, d: Number.isFinite(a.duration) ? a.duration : 0 }); if (Math.floor(a.currentTime) % 10 === 0) savePos(); }}
        onEnded={() => { savePos(); setPlaying(false); }}
        onError={() => { if (!cur) return; setLoading(false); setPlaying(false); onError?.(String(cur.id).startsWith('phone:') ? 'Fichier audio introuvable sur le téléphone : recrée le podcast.' : 'Podcast injoignable : le PC doit être allumé, logiciel ouvert (Réglages › Téléphone activé).'); }} />
    </Ctx.Provider>
  );
}

export const fmtTime = (s) => { if (!Number.isFinite(s)) return '—'; s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function MiniPlayer({ onOpen, hidden }) {
  const p = usePlayer();
  if (!p.cur || hidden) return null;
  return (
    <div className={`mini-player glass ${p.playing ? '' : 'paused'}`} onClick={onOpen} role="button" aria-label="Ouvrir le lecteur">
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
