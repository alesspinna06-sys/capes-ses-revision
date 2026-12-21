// Lecteur plein écran « studio » : salle de podcast tamisée, deux animatrices en pixel art qui parlent,
// ondes animées, sous-titres synchronisés (karaoké), avancer / reculer, réplique précédente / suivante.
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../../src/components/Icon.jsx';
import { usePlayer, fmtTime } from './player.jsx';
import { Sheet } from './ui.jsx';
import { estimateStarts, toCues } from './align.js';

// ---------- Personnages en pixel art (16 × 16) ----------
// . vide · h cheveux · s peau · S ombre de peau · e œil · g lunettes · M bouche · c vêtement · C vêtement foncé · w blanc · p casque
const HOST = [ // Animatrice : queue de cheval, casque audio, sweat
  '.....hhhhhh.....',
  '....hhhhhhhh....',
  '...hhhhhhhhhh...',
  '..phhsssssssshp.',
  '..phsssssssshp..',
  '...hseessseesh..',
  '...hsssssssssh..',
  '...hsssMMMsssh..',
  '...hhSssssssShh.',
  '...hh.sSSSs.hh..',
  '..hhcccccccccc..',
  '.hhcccccwcccccc.',
  '..cccccwcccccc..',
  '.cccccccccccccc.',
  '.CccccccccccccC.',
  '.CCccccccccccCC.',
];
const GUEST = [ // Experte : cheveux courts, lunettes, veste et chemise
  '................',
  '....hhhhhhhh....',
  '...hhhhhhhhhh...',
  '...hhhhhhhhhhh..',
  '...hsssssssssh..',
  '...hgggsssgggh..',
  '...hgegsssgegh..',
  '...hsssssssssh..',
  '...hsssMMMsssh..',
  '....SsssssssS...',
  '.....sSSSs......',
  '...cccwwwwccc...',
  '..cccccwwccccc..',
  '..ccccccwcccccc.',
  '.cccccccccccccc.',
  '.CccccccccccccC.',
];
const PAL_HOST = { h: '#3b2a4a', s: '#f2c6a0', S: '#d9a27c', e: '#1c1c2b', g: '#1c1c2b', c: '#7c5cff', C: '#5b3fd6', w: '#f4f1ff', p: '#2b2b3a' };
const PAL_GUEST = { h: '#c46a2c', s: '#e9b48c', S: '#c98c66', e: '#1c1c2b', g: '#2a2f45', c: '#14b8a6', C: '#0f8c7e', w: '#f6f6f6', p: '#2b2b3a' };

const Pixel = memo(({ rows, pal, mouth, blink, flip }) => {
  const rects = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      let ch = row[x];
      if (ch === '.') continue;
      let col = pal[ch];
      if (ch === 'M') {
        // bouche : fermée = trait au milieu, ouverte = trois pixels rouge sombre
        if (mouth === 0) col = x === row.indexOf('M') + 1 ? '#8a4a48' : pal.s;
        else col = mouth === 2 ? '#5a1f2a' : (x === row.indexOf('M') + 1 ? '#5a1f2a' : '#8a4a48');
      }
      if (ch === 'e' && blink) col = pal.S;
      rects.push(<rect key={`${x}-${y}`} x={x} y={y} width="1.02" height="1.02" fill={col} />);
    }
  });
  return (
    <svg viewBox="0 0 16 16" className="px" shapeRendering="crispEdges" style={flip ? { transform: 'scaleX(-1)' } : undefined} aria-hidden="true">
      {rects}
    </svg>
  );
});

/** Bouche qui bouge quand le personnage parle ; clignement des yeux de temps en temps. */
function useTalk(active) {
  const [mouth, setMouth] = useState(0);
  const [blink, setBlink] = useState(false);
  useEffect(() => {
    if (!active) { setMouth(0); return undefined; }
    let t; const step = () => { setMouth([0, 1, 2, 1, 2, 0, 1][Math.floor(Math.random() * 7)]); t = setTimeout(step, 90 + Math.random() * 110); };
    step();
    return () => clearTimeout(t);
  }, [active]);
  useEffect(() => {
    let t; const loop = () => { t = setTimeout(() => { setBlink(true); setTimeout(() => setBlink(false), 140); loop(); }, 2200 + Math.random() * 2600); };
    loop();
    return () => clearTimeout(t);
  }, []);
  return { mouth, blink };
}

function Character({ who, speaking, playing, name }) {
  const { mouth, blink } = useTalk(speaking && playing);
  return (
    <div className={`st-char ${who} ${speaking && playing ? 'talk' : ''}`}>
      <div className="st-name">{name}</div>
      <div className="st-body">
        <Pixel rows={who === 'a' ? HOST : GUEST} pal={who === 'a' ? PAL_HOST : PAL_GUEST} mouth={mouth} blink={blink} flip={who === 'b'} />
      </div>
      <div className="st-mic" aria-hidden="true"><i /><b /></div>
    </div>
  );
}

// ---------- Sous-titres ----------
/** Répliques avec leur début : exactes (podcast fait sur le téléphone) ou estimées d'après la longueur du texte. */
function useCues(cur, duration) {
  return useMemo(() => {
    if (!cur) return [];
    if (cur.cues?.length) return cur.cues.map((c) => ({ t: c.t, s: c.s || 'A', x: c.x }));
    const lines = (cur.lines || []).filter((l) => l?.text);
    if (!lines.length || !duration) return [];
    return toCues(lines, estimateStarts(lines, duration, cur.marks));
  }, [cur, duration]);
}

const BARS = 28;
const OFF_KEY = 'm-sub-offset';
const loadOffsets = () => { try { return JSON.parse(localStorage.getItem(OFF_KEY) || '{}'); } catch { return {}; } };

export default function Studio() {
  const p = usePlayer();
  const [shown, setShown] = useState(p.studio);
  const [closing, setClosing] = useState(false);
  const [list, setList] = useState(false);
  const [scrub, setScrub] = useState(null);
  const listRef = useRef(null);
  useEffect(() => { setList(false); }, [p.cur?.id]);
  const [more, setMore] = useState(false); // file d'écoute et minuterie
  const moreRef = useRef(false); moreRef.current = more;
  const swipe = useRef(null);
  const drag = useRef(null);
  const sheetRef = useRef(null);

  useEffect(() => {
    if (p.studio) { setShown(true); setClosing(false); }
    else if (shown) { setClosing(true); const t = setTimeout(() => { setShown(false); setClosing(false); }, 380); return () => clearTimeout(t); }
    return undefined;
  }, [p.studio]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!p.studio) return undefined;
    const h = (e) => { if (e.defaultPrevented || moreRef.current) return; e.preventDefault(); p.closeStudio(); };
    window.addEventListener('m-back', h);
    return () => window.removeEventListener('m-back', h);
  }, [p.studio]); // eslint-disable-line react-hooks/exhaustive-deps

  const t = scrub ?? p.time.t;
  const offKey = p.cur?.id;
  const [offsets, setOffsets] = useState(loadOffsets);
  const offset = (offKey && offsets[offKey]) || 0;
  const shift = (dx) => setOffsets((o) => { const n = { ...o, [offKey]: Math.max(-30, Math.min(30, Math.round(((o[offKey] || 0) + dx) * 10) / 10)) }; try { localStorage.setItem(OFF_KEY, JSON.stringify(n)); } catch { /* */ } return n; });
  const d = p.time.d;
  const cues = useCues(p.cur, d || p.cur?.seconds || 0);
  // Réglage manuel de la synchro du texte (par podcast) : + = le texte avance
  const ts = t + offset;
  let i = -1;
  for (let k = 0; k < cues.length; k++) { if (cues[k].t <= ts + 0.05) i = k; else break; }
  const cue = cues[i];
  const next = cues[i + 1];
  const frac = cue ? Math.min(1, Math.max(0, (ts - cue.t) / Math.max(0.5, (next ? next.t : d || cue.t + 5) - cue.t))) : 0;
  const lecture = p.cur?.mode === 'lecture';
  const exact = !!(p.cur?.cues?.length || p.cur?.marks?.length);
  const speaker = cue?.s || 'A';

  useEffect(() => {
    if (!list || i < 0) return;
    listRef.current?.querySelector(`[data-i="${i}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [i, list]);

  if (!shown || !p.cur) return null;
  const goLine = (k) => { const c = cues[Math.max(0, Math.min(cues.length - 1, k))]; if (c) p.seek(Math.max(0, c.t - offset + 0.01)); };
  const rates = [0.9, 1, 1.25, 1.5, 1.75];
  const nextRate = () => p.setRate(rates[(rates.indexOf(p.rate) + 1) % rates.length] || 1);

  // Glisser vers le bas pour fermer
  const onDown = (e) => { drag.current = { y0: e.clientY, dy: 0 }; sheetRef.current.style.transition = 'none'; };
  const onMove = (e) => { const g = drag.current; if (!g) return; g.dy = Math.max(0, e.clientY - g.y0); sheetRef.current.style.transform = `translate3d(0,${g.dy}px,0)`; };
  const onUp = () => {
    const g = drag.current; drag.current = null; if (!g) return;
    sheetRef.current.style.transition = ''; sheetRef.current.style.transform = '';
    if (g.dy > 120) p.closeStudio();
  };

  return createPortal(
    <div className={`studio ${closing ? 'closing' : ''} ${p.playing ? 'is-playing' : 'is-paused'}`} ref={sheetRef} role="dialog" aria-label="Lecteur du podcast">
      <div className="st-head" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <button className="st-btn" onClick={p.closeStudio} aria-label="Réduire"><Icon name="left" size={22} style={{ transform: 'rotate(-90deg)' }} /></button>
        <div className="st-title"><b>{p.cur.title}</b>{p.cur.artist && <span>{p.cur.artist}</span>}</div>
        <button className={`st-btn ${list ? 'on' : ''}`} onClick={() => setList((x) => !x)} aria-label="Texte du podcast"><Icon name="text" size={20} /></button>
      </div>

      {/* La salle */}
      <div className="st-room">
        <div className="st-wall" />
        <div className="st-lamp" />
        <div className={`st-onair ${p.playing ? 'lit' : ''}`}>ON AIR</div>
        <div className="st-frame" />
        <div className="st-chars">
          <Character who="a" name={lecture ? 'Lecture' : 'Animatrice'} speaking={speaker === 'A'} playing={p.playing} />
          {!lecture && <Character who="b" name="Experte" speaking={speaker === 'B'} playing={p.playing} />}
        </div>
        <div className="st-desk"><span className="st-cup" /><span className="st-laptop" /></div>
        <div className="st-waves" aria-hidden="true">
          {Array.from({ length: BARS }, (_, k) => <i key={k} style={{ '--d': `${0.5 + ((k * 37) % 9) / 10}s`, '--o': `${-((k * 53) % 10) / 10}s`, '--h': 0.35 + (((k * 29) % 13) / 13) * 0.65 }} />)}
        </div>
      </div>

      {/* Sous-titres ou texte complet */}
      {list ? (
        <div className="st-list" ref={listRef}>
          {cues.length ? cues.map((c, k) => (
            <button key={k} data-i={k} className={`st-line ${k === i ? 'on' : ''} ${c.s === 'B' ? 'b' : 'a'}`} onClick={() => goLine(k)}>
              <small>{lecture ? fmtTime(c.t) : `${c.s === 'B' ? 'Experte' : 'Animatrice'} · ${fmtTime(c.t)}`}</small>{c.x}
            </button>
          )) : <div className="st-empty">Pas de texte pour ce podcast.</div>}
        </div>
      ) : (
        <div className="st-subs" aria-live="off"
          onPointerDown={(e) => { swipe.current = { x: e.clientX, y: e.clientY }; }}
          onPointerCancel={() => { swipe.current = null; }}
          onPointerUp={(e) => {
            // Glisser à gauche = réplique suivante, à droite = précédente
            const g = swipe.current; swipe.current = null; if (!g || !cues.length) return;
            const dx = e.clientX - g.x; if (Math.abs(dx) < 55 || Math.abs(e.clientY - g.y) > Math.abs(dx) * 0.8) return;
            navigator.vibrate?.(6); goLine(dx < 0 ? i + 1 : i - 1);
          }}>
          {cue ? (
            <>
              {!lecture && <span className={`st-who ${speaker === 'B' ? 'b' : 'a'}`}>{speaker === 'B' ? 'Experte' : 'Animatrice'}</span>}
              <p key={i} className={`st-cue ${cue.x.length > 260 ? 'xl' : cue.x.length > 160 ? 'l' : cue.x.length > 80 ? 'm' : ''}`}>
                {/* Karaoké : les mots déjà dits s'éclairent (proportion du temps de la réplique) */}
                {(() => { const words = cue.x.split(/(\s+)/); const n = words.filter((w) => w.trim()).length; let k = 0; const lit = Math.ceil(frac * n);
                  return words.map((w, j) => (w.trim() ? <span key={j} className={k++ < lit ? 'w on' : 'w'}>{w}</span> : w)); })()}
              </p>
              {next && <p className="st-next"><b>{lecture ? 'Ensuite' : next.s === 'B' ? 'Experte' : 'Animatrice'} · </b>{next.x}</p>}
            </>
          ) : <p className="st-cue idle">{p.loading ? 'Chargement…' : cues.length ? 'Ça commence…' : 'Sous-titres indisponibles pour ce podcast.'}</p>}
        </div>
      )}

      {/* Commandes */}
      <div className="st-ctrl">
        <input className="st-range" type="range" min="0" max={d || 1} step="0.5" value={Math.min(t, d || 1)} aria-label="Position"
          style={{ '--p': d ? t / d : 0 }}
          onChange={(e) => setScrub(Number(e.target.value))}
          onPointerUp={() => { if (scrub != null) { p.seek(scrub); setScrub(null); } }}
          onTouchEnd={() => { if (scrub != null) { p.seek(scrub); setScrub(null); } }}
          onKeyUp={() => { if (scrub != null) { p.seek(scrub); setScrub(null); } }} />
        <div className="st-times"><span>{fmtTime(t)}</span><span>-{fmtTime(Math.max(0, d - t))}</span></div>
        <div className="st-buttons">
          <button className="st-btn" onClick={() => p.skip(-15)} aria-label="Reculer de 15 secondes"><span className="st-skip">15</span><Icon name="rotate" size={26} /></button>
          <button className="st-btn" onClick={() => goLine(ts - (cue?.t || 0) > 2 ? i : i - 1)} disabled={!cues.length} aria-label="Réplique précédente"><Icon name="left" size={26} /></button>
          <button className="st-play" onClick={p.toggle} aria-label={p.playing ? 'Pause' : 'Lecture'}><Icon name={p.playing ? 'pause' : 'play'} size={32} /></button>
          <button className="st-btn" onClick={() => goLine(i + 1)} disabled={!cues.length || i >= cues.length - 1} aria-label="Réplique suivante"><Icon name="right" size={26} /></button>
          <button className="st-btn" onClick={() => p.skip(30)} aria-label="Avancer de 30 secondes"><span className="st-skip">30</span><Icon name="rotate" size={26} style={{ transform: 'scaleX(-1)' }} /></button>
        </div>
        <div className="st-foot">
          <button className="st-chip" onClick={nextRate} aria-label="Vitesse">×{String(p.rate).replace('.', ',')}</button>
          {cues.length > 0 && (
            <div className="st-sync" title="Si le texte est en retard sur la voix, appuie sur +">
              <button onClick={() => shift(-1)} aria-label="Texte plus tard">−</button>
              <span>Texte {offset === 0 ? 'synchro' : `${offset > 0 ? '+' : '−'}${Math.abs(offset)} s`}{exact ? '' : ' · estimé'}</span>
              <button onClick={() => shift(1)} aria-label="Texte plus tôt">+</button>
            </div>
          )}
          <button className={`st-chip ${p.sleep || p.queue.length ? 'on' : ''}`} onClick={() => setMore(true)} aria-label="File d'écoute et minuterie"><Icon name="clock" size={16} />{p.queue.length ? ` ${p.queue.length}` : ''}</button>
          <span className="st-hint">{cues.length ? `${Math.max(1, i + 1)} / ${cues.length}` : ''}</span>
        </div>
      </div>
      <Sheet open={more} onClose={() => setMore(false)} title="Minuterie et file d'écoute">
        <div className="label" style={{ marginTop: 0 }}>Arrêter la lecture {p.sleep?.until ? `à ${new Date(p.sleep.until).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : ''}</div>
        <div className="chips" style={{ flexWrap: 'wrap', margin: 0, padding: 0 }}>
          {[[0, 'Jamais'], [10, '10 min'], [20, '20 min'], [30, '30 min'], [45, '45 min'], ['end', "Fin de l'épisode"]].map(([v, l]) => (
            <button key={v} className={`mchip ${(v === 0 && !p.sleep) || (v === 'end' && p.sleep?.end) ? 'on' : ''}`} onClick={() => p.setSleep(v)}>{l}</button>
          ))}
        </div>
        <div className="label">À suivre</div>
        {p.queue.map((q) => (
          <div key={q.id} className="queue-i"><span>{q.title}</span><button className="nav-btn" onClick={() => p.dequeue(q.id)} aria-label={`Retirer « ${q.title} »`}><Icon name="x" size={18} /></button></div>
        ))}
        {p.queue.length > 0 ? <button className="mbtn soft" style={{ marginTop: 10 }} onClick={() => { p.skipToNext(); setMore(false); }}><Icon name="play" size={17} /> Passer au suivant</button>
          : <div className="hint" style={{ marginTop: 0 }}>Rien pour l'instant : dans Podcasts, touche + à côté d'un épisode pour l'écouter à la suite.</div>}
      </Sheet>
    </div>,
    document.body,
  );
}
