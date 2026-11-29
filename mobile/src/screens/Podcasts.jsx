import { useEffect, useMemo } from 'react';
import Icon from '../../../src/components/Icon.jsx';
import { getCourses, useDb } from '../../../src/lib/db.js';
import { Page } from '../nav.jsx';
import { Group, Row } from '../ui.jsx';
import { usePlayer, fmtTime } from '../player.jsx';
import { useSync } from '../sync.js';

const RATES = [0.9, 1, 1.25, 1.5, 1.75];

export default function Podcasts({ play: autoplay }) {
  const p = usePlayer();
  const sync = useSync();
  const courses = useDb(getCourses, []) || [];
  const list = useMemo(() => courses.filter((c) => c.podcast).sort((a, b) => (b.podcast.at || 0) - (a.podcast.at || 0)), [courses]);
  const total = list.reduce((s, c) => s + (c.podcast.seconds || 0), 0);

  useEffect(() => {
    if (!autoplay || !list.length || p.cur?.id === autoplay) return;
    const c = list.find((x) => x.id === autoplay);
    if (c) p.play(c.id, c.podcast.title || c.title);
  }, [autoplay, list.length]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Page title="Podcasts" sub={list.length ? `${list.length} épisode${list.length > 1 ? 's' : ''} · ${Math.round(total / 60)} min` : undefined} noTabs>
      {p.cur && (
        <div className="card glass rise">
          <div className="pod-hero">
            <div className="pod-art"><Icon name="mic" size={28} /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <b style={{ display: 'block', lineHeight: 1.3 }}>{p.cur.title}</b>
              <span className="hint" style={{ margin: 0 }}>{p.loading ? 'Chargement depuis le PC…' : `${fmtTime(p.time.t)} / ${fmtTime(p.time.d)}`}</span>
            </div>
          </div>
          <input className="range" type="range" min="0" max={p.time.d || 1} step="1" value={p.time.t} onChange={(e) => p.seek(Number(e.target.value))} aria-label="Position" style={{ margin: '14px 0 6px' }} />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 18 }}>
            <button className="round ghost" onClick={() => p.skip(-15)} aria-label="Reculer de 15 s"><Icon name="rotate" size={20} /></button>
            <button className="round" style={{ width: 60, height: 60 }} onClick={p.toggle} aria-label={p.playing ? 'Pause' : 'Lecture'}><Icon name={p.playing ? 'pause' : 'play'} size={26} /></button>
            <button className="round ghost" onClick={() => p.skip(30)} aria-label="Avancer de 30 s" style={{ fontWeight: 700, fontSize: 13 }}>+30</button>
          </div>
          <div className="chips" style={{ justifyContent: 'center', margin: '12px 0 0', padding: 0 }}>
            {RATES.map((r) => <button key={r} className={`mchip ${p.rate === r ? 'on' : ''}`} onClick={() => p.setRate(r)}>×{String(r).replace('.', ',')}</button>)}
          </div>
        </div>
      )}

      {!sync.pair && <div className="hint">Les podcasts se lisent depuis ton PC : associe d'abord l'app (Plus › Associer au PC).</div>}
      {!list.length ? (
        <div className="empty"><div className="em">🎧</div>Aucun podcast pour l'instant. Crée-les sur le PC (bouton « Podcast » d'un cours) : ils apparaîtront ici.</div>
      ) : (
        <Group title="Épisodes">
          {list.map((c) => {
            const on = p.cur?.id === c.id;
            return (
              <Row key={c.id} icon={on && p.playing ? 'pause' : 'play'} color={on ? 'var(--accent)' : '#ec4899'} title={c.podcast.title || c.title}
                sub={`${c.podcast.seconds ? `${Math.max(1, Math.round(c.podcast.seconds / 60))} min · ` : ''}${c.title}`} chevron={false}
                onClick={() => p.play(c.id, c.podcast.title || c.title)} />
            );
          })}
        </Group>
      )}
      <div className="hint">Lecture en direct : le PC doit être allumé, le logiciel ouvert.</div>
    </Page>
  );
}
