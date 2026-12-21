import { useEffect, useMemo, useState } from 'react';
import Icon from '../../../src/components/Icon.jsx';
import { getCourses, useDb } from '../../../src/lib/db.js';
import { useTasks, cancelTask } from '../../../src/lib/tasks.js';
import { PODCAST_LENGTHS } from '../../../src/lib/ai-extra.js';
import { api } from '../../../src/lib/bridge.js';
import { Page, useNav } from '../nav.jsx';
import { Group, Row, Seg, Bar, useToast, Sheet } from '../ui.jsx';
import { usePlayer, fmtTime } from '../player.jsx';
import { useSync } from '../sync.js';
import {
  phonePodcasts, onPodcasts, fileSrc, canMake, SOURCES, phoneVoices, voiceLabel, makePhonePodcast,
  downloadPcPodcast, openInPlayer, removePhonePodcast, sayTest, podcastKey, refineCues, refineAllCues, PodcastAudio,
} from '../phonePodcast.js';
import { Capacitor } from '@capacitor/core';
import { skipPodcast } from '../device.js';
import { azureCred, azureVoices, azureLabel } from '../azure.js';

const RATES = [0.9, 1, 1.25, 1.5, 1.75];

/** Ligne d'épisode : toucher = lire ; bouton à droite séparé (pas de bouton dans un bouton). */
function PodRow({ icon, color, title, sub, onPlay, action }) {
  return (
    <div className="row-i pod-row">
      <button className="pod-main" onClick={onPlay}>
        <span className="ic" style={{ background: color }}><Icon name={icon} size={18} /></span>
        <span className="main"><span className="t">{title}</span><span className="s" style={{ display: 'block' }}>{sub}</span></span>
      </button>
      {action}
    </div>
  );
}
const SPEEDS = [0.85, 1, 1.15, 1.3];
const mins = (s) => (s ? `${Math.max(1, Math.round(s / 60))} min` : '');

function usePhonePodcasts() {
  const [m, setM] = useState(phonePodcasts);
  useEffect(() => onPodcasts(setM), []);
  return m;
}

/** Tâches de podcast en cours (fabrication ou téléchargement), par cours. */
function usePodTasks() {
  const tasks = useTasks();
  return new Map(tasks.filter((t) => t.kind === 'podcast' && t.status === 'running' && t.courseId).map((t) => [t.courseId, t]));
}

export default function Podcasts({ play: autoplay }) {
  const p = usePlayer();
  const nav = useNav();
  const toast = useToast();
  const sync = useSync();
  const courses = useDb(getCourses, []) || [];
  const mine = usePhonePodcasts();
  const running = usePodTasks();
  const [menu, setMenu] = useState(null); // podcast du téléphone dont on ouvre les actions
  const byId = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);
  const local = Object.entries(mine).map(([id, e]) => ({ id, e, c: byId.get(e.courseId || id) })).sort((a, b) => b.e.at - a.e.at);
  const pc = courses.filter((c) => c.podcast).sort((a, b) => (b.podcast.at || 0) - (a.podcast.at || 0));

  useEffect(() => { const t = setTimeout(() => refineAllCues().catch(() => {}), 1500); return () => clearTimeout(t); }, []);
  const artistOf = (cid) => { const c = byId.get(cid); return c ? c.title : undefined; };
  const localOpts = (id, e) => ({ path: e.path, artist: artistOf(e.courseId || id), cues: e.cues, lines: e.lines, marks: (e.kind === 'pc' && byId.get(e.courseId)?.podcast?.marks) || e.marks, seconds: e.seconds, mode: e.kind === 'pc' || e.source === 'dialogue' ? 'dialogue' : 'lecture' });
  const playLocal = (id, e) => p.play(`phone:${id}`, e.title, fileSrc(e), localOpts(id, e));
  const pcOpts = (c) => ({ artist: c.title, lines: c.podcast.lines, marks: c.podcast.marks, seconds: c.podcast.seconds });
  const later = (item) => { if (p.enqueue(item)) toast({ type: 'success', text: `« ${item.title} » suivra.` }); };
  const qBtn = ({ item }) => (p.cur && p.cur.id !== item.id
    ? <button className="nav-btn" onClick={() => later(item)} aria-label="Écouter à la suite"><Icon name={p.queue.some((x) => x.id === item.id) ? 'check' : 'plus'} size={18} /></button> : null);
  useEffect(() => {
    if (!autoplay || p.cur) return;
    if (mine[autoplay]) playLocal(autoplay, mine[autoplay]);
    else if (mine[`pc:${autoplay}`]) playLocal(`pc:${autoplay}`, mine[`pc:${autoplay}`]);
    else { const c = byId.get(autoplay); if (c?.podcast) p.play(c.id, c.podcast.title || c.title, '', { artist: c.title, lines: c.podcast.lines, marks: c.podcast.marks, seconds: c.podcast.seconds }); }
  }, [autoplay, courses.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const outside = async (e) => { try { await openInPlayer(e); } catch (err) { toast({ type: 'error', text: err.message || String(err) }); } };

  return (
    <Page title="Podcasts" noTabs
      right={canMake() ? <button className="nav-btn" onClick={() => nav.push('podcastNew', { title: 'Nouveau podcast' })} aria-label="Créer un podcast"><Icon name="plus" size={24} /></button> : null}>
      {p.cur && (
        <div className="card glass rise">
          <div className="pod-hero">
            <button className="pod-art" onClick={p.openStudio} aria-label="Plein écran"><Icon name="expand" size={26} /></button>
            <div style={{ flex: 1, minWidth: 0 }}>
              <b style={{ display: 'block', lineHeight: 1.3 }}>{p.cur.title}</b>
              <span className="hint" style={{ margin: 0 }}>{p.loading ? 'Chargement…' : `${fmtTime(p.time.t)} / ${fmtTime(p.time.d)}`}</span>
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

      {canMake() && !local.length && !running.size && (
        <button className="big-pick" style={{ marginBottom: 6 }} onClick={() => nav.push('podcastNew', { title: 'Nouveau podcast' })}>
          <Icon name="mic" size={32} />Créer un podcast sur le téléphone<small>Avec la voix du téléphone · à écouter partout, même sans l'app</small>
        </button>
      )}

      {running.size > 0 && (
        <Group title="En préparation">
          {[...running.values()].map((t) => (
            <div key={t.id} className="row-i plain" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="spin-sm" />
                <span className="main"><span className="t">{t.title}</span><span className="s" style={{ display: 'block' }}>{t.label}</span></span>
                <button className="nav-btn" onClick={() => cancelTask(t.id)} aria-label="Arrêter"><Icon name="x" size={18} /></button>
              </div>
              <Bar value={t.progress || 0} />
            </div>
          ))}
        </Group>
      )}

      {local.length > 0 && (
        <>
          <Group title="Sur ce téléphone">
            {local.map(({ id, e }) => {
              const on = p.cur?.id === `phone:${id}`;
              return (
                <PodRow key={id} icon={on && p.playing ? 'pause' : 'play'} color={on ? 'var(--accent)' : e.kind === 'pc' ? '#0ea5e9' : '#8b5cf6'} title={e.title}
                  sub={`${[mins(e.seconds), e.kind === 'pc' ? 'du PC' : e.source === 'dialogue' ? 'dialogue' : 'lecture'].filter(Boolean).join(' · ')} · sans internet`}
                  onPlay={() => playLocal(id, e)}
                  action={<>{qBtn({ item: { id: `phone:${id}`, title: e.title, src: fileSrc(e), opts: localOpts(id, e) } })}<button className="nav-btn" onClick={() => setMenu({ id, e })} aria-label="Plus d'actions"><Icon name="list" size={18} /></button></>} />
              );
            })}
          </Group>
          <div className="hint">Ces podcasts sont aussi dans <b>Musique › CAPES SES</b> : tu peux les écouter avec ton lecteur de musique, écran éteint ou dans une autre app.</div>
        </>
      )}

      {pc.length > 0 && (
        <Group title="Sur le PC">
          {pc.map((c) => {
            const on = p.cur?.id === c.id;
            const dl = mine[`pc:${c.id}`];
            const have = !!dl && (dl.pcAt || 0) >= (c.podcast.at || 0);
            return (
              <PodRow key={c.id} icon={on && p.playing ? 'pause' : 'play'} color={on ? 'var(--accent)' : '#ec4899'} title={c.podcast.title || c.title}
                sub={have ? 'téléchargé sur ce téléphone ✓' : `${mins(c.podcast.seconds) ? `${mins(c.podcast.seconds)} · ` : ''}lecture depuis le PC`}
                onPlay={() => (have ? playLocal(`pc:${c.id}`, dl) : p.play(c.id, c.podcast.title || c.title, '', { artist: c.title, lines: c.podcast.lines, marks: c.podcast.marks, seconds: c.podcast.seconds }))}
                action={canMake() && !have && !running.size ? (
                  <>{qBtn({ item: { id: c.id, title: c.podcast.title || c.title, src: '', opts: pcOpts(c) } })}<button className="nav-btn" aria-label="Télécharger sur le téléphone" onClick={() => downloadPcPodcast(c).catch(() => {})}><Icon name="download" size={18} /></button></>
                ) : null} />
            );
          })}
        </Group>
      )}
      {pc.length > 0 && !sync.pair && <div className="hint">Pour écouter ou télécharger les podcasts du PC, associe d'abord l'app (Plus › Associer au PC).</div>}
      {!pc.length && !local.length && !canMake() && <div className="empty"><div className="em">🎧</div>Aucun podcast pour l'instant.</div>}

      <Sheet open={!!menu} onClose={() => setMenu(null)} title={menu?.e.title}>
        {menu && (
          <div className="btn-row" style={{ flexDirection: 'column' }}>
            <button className="mbtn" onClick={() => { outside(menu.e); setMenu(null); }}><Icon name="expand" size={17} /> Ouvrir dans mon lecteur</button>
            {menu.e.kind === 'pc' && menu.e.lines?.length > 1 && <button className="mbtn soft" onClick={async () => { const m = menu; setMenu(null); toast({ text: 'Calage des sous-titres sur la voix…' }); try { await refineCues(m.id); toast({ text: 'Sous-titres calés sur le fichier.' }); } catch (e) { toast({ type: 'error', text: e.message || String(e) }); } }}><Icon name="text" size={17} /> Recaler les sous-titres</button>}
            {menu.e.kind === 'phone' && byId.get(menu.id) && <button className="mbtn soft" onClick={() => { nav.push('podcastNew', { title: 'Nouveau podcast', courseId: menu.id }); setMenu(null); }}><Icon name="refresh" size={17} /> Refaire ce podcast</button>}
            <button className="mbtn danger" onClick={async () => { if (p.cur?.id === `phone:${menu.id}`) p.close(); await removePhonePodcast(menu.id); if (menu.e.kind === 'pc') skipPodcast(menu.e.courseId, menu.e.pcAt); toast({ text: 'Podcast supprimé du téléphone.' }); setMenu(null); }}><Icon name="trash" size={17} /> Supprimer du téléphone</button>
          </div>
        )}
      </Sheet>
    </Page>
  );
}

const SETTINGS_KEY = 'm-podcast-make';
const loadOpts = () => { try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); } catch { return {}; } };

/** Créer un podcast avec la voix du téléphone ou une voix Azure. */
export function PodcastNew({ courseId: initial }) {
  const nav = useNav();
  const toast = useToast();
  const courses = (useDb(getCourses, []) || []).filter((c) => c.summary);
  const [opts, setOpts] = useState(() => ({ source: 'dialogue', length: 'court', rate: 1, voiceA: '', voiceB: '', engine: azureCred() ? 'azure' : 'phone', azureA: 'fr-FR-DeniseNeural', azureB: 'fr-FR-HenriNeural', ...loadOpts() }));
  const [azVoices, setAzVoices] = useState(null);
  const az = azureCred();
  const engine = az ? opts.engine : 'phone';
  useEffect(() => { if (az && engine === 'azure' && !azVoices) azureVoices(az).then(setAzVoices).catch((e) => { setAzVoices([]); toast({ type: 'error', text: e.message }); }); }, [engine]); // eslint-disable-line react-hooks/exhaustive-deps
  const azTest = async (voice) => {
    try {
      const r = await PodcastAudio.azureToFile({ key: az.key, region: az.region, voice, text: 'Bonjour ! Voici la voix de ton podcast.', name: 'essai-azure' });
      new Audio(Capacitor.convertFileSrc(r.path)).play();
    } catch (e) { toast({ type: 'error', text: e.message || String(e) }); }
  };
  const [courseId, setCourseId] = useState(initial || null);
  const [voices, setVoices] = useState(null);
  const [vErr, setVErr] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [pick, setPick] = useState(!initial);
  const set = (patch) => setOpts((o) => { const n = { ...o, ...patch }; try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(n)); } catch { /* */ } return n; });

  useEffect(() => {
    api.key.status().then((s) => setHasKey(!!s.hasKey)).catch(() => {});
    phoneVoices().then(({ voices: v }) => {
      setVoices(v);
      if (v.length && !v.some((x) => x.name === opts.voiceA)) set({ voiceA: v[0].name, voiceB: (v[1] || v[0]).name });
    }).catch((e) => { setVoices([]); setVErr(e.message || String(e)); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const course = courses.find((c) => c.id === courseId);
  const needKey = opts.source === 'dialogue' && !hasKey;
  const noSynth = opts.source === 'synthese' && course && !course.synthesis;

  const go = () => {
    if (!course) return;
    makePhonePodcast(course.id, course.title, { ...opts, engine }).catch(() => {});
    toast({ text: 'Podcast en préparation : tu peux continuer à réviser, il apparaîtra dans Podcasts.' });
    nav.pop();
  };
  const vSelect = (key, label) => (
    <div className="voice-row">
      <span className="label" style={{ margin: 0, minWidth: 92 }}>{label}</span>
      <select className="field" value={opts[key]} onChange={(e) => set({ [key]: e.target.value })}>
        {(voices || []).map((v, i) => <option key={v.name} value={v.name}>{voiceLabel(v, i)}</option>)}
      </select>
      <button className="nav-btn" aria-label="Essayer cette voix" onClick={() => sayTest(opts[key], opts.rate).catch((e) => toast({ type: 'error', text: e.message }))}><Icon name="play" size={18} /></button>
    </div>
  );

  return (
    <Page title="Nouveau podcast" noTabs>
      <div className="label" style={{ marginTop: 0 }}>Cours</div>
      {course && !pick ? (
        <Group><Row icon="book" title={course.title} sub="Toucher pour changer" onClick={() => setPick(true)} /></Group>
      ) : (
        <Group>
          {courses.slice(0, 60).map((c) => <Row key={c.id} icon={c.id === courseId ? 'check' : 'book'} title={c.title} sub={c.synthesis ? 'cours + synthèse' : 'cours'} chevron={false} onClick={() => { setCourseId(c.id); setPick(false); }} />)}
          {!courses.length && <Row title="Aucun cours rédigé pour l'instant" />}
        </Group>
      )}

      <div className="label">Contenu</div>
      <Seg value={opts.source} onChange={(v) => set({ source: v })} options={SOURCES.map((s) => ({ value: s.id, label: s.label }))} />
      <div className="hint" style={{ marginTop: -8 }}>{SOURCES.find((s) => s.id === opts.source)?.desc}</div>
      {needKey && <div className="hint" style={{ color: 'var(--danger)' }}>Le dialogue demande ta clé Gemini (Plus › Réglages). Sans clé, choisis « Synthèse lue » ou « Cours lu ».</div>}
      {noSynth && <div className="hint" style={{ color: 'var(--danger)' }}>Ce cours n'a pas encore de synthèse.</div>}

      {opts.source === 'dialogue' && (
        <>
          <div className="label">Durée</div>
          <div className="chips" style={{ margin: 0, padding: 0 }}>
            {PODCAST_LENGTHS.map((l) => <button key={l.id} className={`mchip ${opts.length === l.id ? 'on' : ''}`} onClick={() => set({ length: l.id })}>{l.label} · ≈ {l.minutes} min</button>)}
          </div>
        </>
      )}

      {az && (
        <>
          <div className="label">Voix</div>
          <Seg value={engine} onChange={(v) => set({ engine: v })} options={[{ value: 'azure', label: 'Azure (naturelle)' }, { value: 'phone', label: 'Téléphone' }]} />
        </>
      )}
      {engine === 'azure' ? (
        <div className="card" style={{ padding: 12 }}>
          {azVoices === null ? <div className="hint"><span className="spin-sm" /> Voix Azure…</div> : [['azureA', opts.source === 'dialogue' ? 'Animatrice' : 'Voix'], ...(opts.source === 'dialogue' ? [['azureB', 'Experte']] : [])].map(([k, label]) => (
            <div className="voice-row" key={k}>
              <span className="label" style={{ margin: 0, minWidth: 92 }}>{label}</span>
              <select className="field" value={opts[k]} onChange={(e) => set({ [k]: e.target.value })}>
                {!azVoices.some((v) => v.id === opts[k]) && <option value={opts[k]}>{opts[k]}</option>}
                {azVoices.map((v) => <option key={v.id} value={v.id}>{azureLabel(v)}</option>)}
              </select>
              <button className="nav-btn" aria-label="Essayer cette voix" onClick={() => azTest(opts[k])}><Icon name="play" size={18} /></button>
            </div>
          ))}
          <div className="hint">Lu par Azure avec ta clé (Réglages › Voix Azure) : compte sur ton quota gratuit de 500 000 caractères par mois.</div>
        </div>
      ) : <>
      <div className="label">Voix du téléphone</div>
      {voices === null ? <div className="hint"><span className="spin-sm" /> Recherche des voix…</div>
        : vErr ? <div className="hint" style={{ color: 'var(--danger)' }}>{vErr}</div>
          : !voices.length ? <div className="hint">Aucune voix française trouvée : installe-la dans Réglages Android › Système › Langues › Synthèse vocale (« Services vocaux de Google » › Français).</div>
            : (
              <div className="card" style={{ padding: 12 }}>
                {vSelect('voiceA', opts.source === 'dialogue' ? 'Animatrice' : 'Voix')}
                {opts.source === 'dialogue' && vSelect('voiceB', 'Experte')}
                <div className="voice-row">
                  <span className="label" style={{ margin: 0, minWidth: 92 }}>Vitesse</span>
                  <div className="chips" style={{ margin: 0, padding: 0, flex: 1 }}>
                    {SPEEDS.map((r) => <button key={r} className={`mchip ${opts.rate === r ? 'on' : ''}`} onClick={() => set({ rate: r })}>×{String(r).replace('.', ',')}</button>)}
                  </div>
                </div>
                {opts.source === 'dialogue' && voices.length < 2 && <div className="hint">Une seule voix sur ce téléphone : l'experte sera plus grave pour les distinguer.</div>}
              </div>
            )}
      </>}

      <div className="sticky-foot" style={{ marginTop: 16 }}>
        <button className="mbtn" disabled={!course || needKey || noSynth || (engine === 'phone' && !voices?.length)} onClick={go}><Icon name="mic" size={18} /> Créer le podcast</button>
      </div>
      <div className="hint">Le fichier est rangé dans <b>Musique › CAPES SES</b> du téléphone : écoute-le dans l'app ou dans ton lecteur de musique.</div>
    </Page>
  );
}
