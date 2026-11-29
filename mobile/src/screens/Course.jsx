import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../../src/components/Icon.jsx';
import { getCourse, getCards, getQuestions, setAcquired, updateCourse, useDb } from '../../../src/lib/db.js';
import { headings } from '../../../src/lib/markdown.js';
import { courseHtml } from '../../../src/lib/phoneLibrary.js';
import { sheetClass } from '../../../src/lib/courseStyle.js';
import { useSettings } from '../../../src/lib/settings.jsx';
import { enqueue, useJobs } from '../../../src/lib/jobs.js';
import { getReadPos, saveReadPos } from '../../../src/lib/readPos.js';
import { dueCards } from '../../../src/lib/pick.js';
import { api } from '../../../src/lib/bridge.js';
import { Page, useNav } from '../nav.jsx';
import { Seg, Sheet, Group, Row, Bar, useToast, plural } from '../ui.jsx';
import { syncNow, syncSoon, useSync } from '../sync.js';

const SCALE_KEY = 'm-read-scale';
const loadScale = () => { try { return Math.min(1.6, Math.max(0.8, Number(localStorage.getItem(SCALE_KEY)) || 1)); } catch { return 1; } };

export default function Course({ id }) {
  const nav = useNav();
  const toast = useToast();
  const { settings } = useSettings();
  const course = useDb(() => getCourse(id), [id]);
  const cards = useDb(() => getCards(id), [id]) || [];
  const questions = useDb(() => getQuestions(id), [id]) || [];
  const jobs = useJobs();
  const sync = useSync();
  const job = jobs.get(id);
  const [tab, setTab] = useState('cours');
  const [toc, setToc] = useState(false);
  const [scale, setScale] = useState(loadScale);
  const [hasKey, setHasKey] = useState(false);
  const scrollRef = useRef(null);
  const barRef = useRef(null);
  const restored = useRef(false);
  const saveT = useRef(0);

  useEffect(() => { api.key.status().then((s) => setHasKey(!!s.hasKey)).catch(() => {}); }, []);
  useEffect(() => { try { localStorage.setItem(SCALE_KEY, String(scale)); } catch { /* */ } }, [scale]);

  const md = tab === 'synthese' ? course?.synthesis || '' : course?.summary || '';
  const html = useMemo(() => (md ? courseHtml(md, tab === 'synthese' ? [] : course?.diagrams) : ''), [md, tab, course?.diagrams]);
  const toc0 = useMemo(() => headings(md, 2), [md]);

  // Reprendre là où on s'était arrêté (proportion du cours)
  useEffect(() => {
    if (restored.current || tab !== 'cours' || !html || !scrollRef.current) return;
    restored.current = true;
    const pos = getReadPos(id);
    if (pos?.ratio > 0.02 && pos.ratio < 0.97) {
      requestAnimationFrame(() => {
        const el = scrollRef.current; if (!el) return;
        el.scrollTop = pos.ratio * (el.scrollHeight - el.clientHeight);
        toast({ text: `Reprise là où tu t'étais arrêté (${Math.round(pos.ratio * 100)} %)` });
      });
    }
  }, [html, tab, id]); // eslint-disable-line react-hooks/exhaustive-deps

  const onScroll = (el) => {
    const r = Math.min(1, el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight));
    barRef.current?.style.setProperty('--rp', r.toFixed(3));
    if (tab !== 'cours') return;
    clearTimeout(saveT.current);
    saveT.current = setTimeout(() => {
      // Partie en cours : dernier titre au-dessus du haut de l'écran
      let headingText = '';
      el.querySelectorAll('.prose h2').forEach((h) => { if (h.getBoundingClientRect().top < 140) headingText = h.textContent; });
      saveReadPos(id, { ratio: r, headingText });
    }, 400);
  };

  const goTo = (hid) => {
    setToc(false);
    setTimeout(() => {
      const el = scrollRef.current?.querySelector(`#${CSS.escape(hid)}`);
      if (el) scrollRef.current.scrollTo({ top: el.offsetTop - 70, behavior: 'smooth' });
    }, 250);
  };

  if (!course) return <Page title="" large={false} noTabs />;
  const due = dueCards(cards, { newLimit: 999 });

  const right = (
    <button className="nav-btn" aria-label={course.acquired ? 'Cours acquis' : 'Marquer comme acquis'}
      style={course.acquired ? { color: 'var(--success)' } : undefined}
      onClick={async () => { await setAcquired(id, !course.acquired); toast({ type: 'success', text: course.acquired ? 'Cours remis à réviser' : 'Cours marqué acquis ✓' }); syncSoon(); }}>
      <Icon name={course.acquired ? 'check' : 'target'} size={22} />
    </button>
  );

  // Cours pas encore rédigé
  if (!course.summary) {
    const writeHere = () => { updateCourse(id, { genOnPc: false, status: 'idle', error: '' }).then(() => enqueue(id)); };
    return (
      <Page title={course.title} right={right} noTabs>
        <div className="card status-card">
          {(job || course.status === 'generating') && <span className="spinner" />}
          <div style={{ flex: 1 }}>
            <b>{job ? job.label : course.status === 'error' ? 'La rédaction a échoué' : course.genOnPc ? 'Rédaction par le PC' : 'Pas encore rédigé'}</b>
            <div className="hint" style={{ margin: '4px 0 0' }}>
              {job ? 'Garde l\'app ouverte pendant la rédaction.'
                : course.status === 'error' ? course.error || 'Erreur inconnue.'
                  : course.genOnPc ? 'Le cours est envoyé à ton PC à la prochaine synchronisation ; son Gemini le rédige, puis il revient ici tout seul.'
                    : "Choisis qui le rédige : ce téléphone (avec ta clé Gemini) ou ton PC."}
            </div>
            {job && <Bar value={job.total ? job.step / job.total : 0} />}
          </div>
        </div>
        {!job && (
          <div className="btn-row" style={{ flexDirection: 'column' }}>
            {sync.pair && <button className="mbtn" disabled={sync.busy} onClick={async () => {
              if (!course.genOnPc || course.status === 'error') await updateCourse(id, { genOnPc: true, status: 'idle', error: '' });
              try { await syncNow(); toast({ type: 'success', text: 'Envoyé au PC : il rédige le cours.' }); } catch (e) { toast({ type: 'error', text: e.message }); }
            }}><Icon name="refresh" size={18} /> {sync.busy ? 'Synchronisation…' : course.status === 'error' ? 'Relancer sur le PC' : course.genOnPc ? 'Synchroniser maintenant' : 'Faire rédiger par le PC'}</button>}
            {hasKey ? <button className={`mbtn ${sync.pair ? 'soft' : ''}`} onClick={writeHere}><Icon name="sparkles" size={18} /> Rédiger ici avec Gemini</button>
              : !sync.pair && <button className="mbtn soft" onClick={() => nav.push('settings', { title: 'Réglages' })}><Icon name="key" size={18} /> Ajouter ma clé Gemini</button>}
          </div>
        )}
        {course.text && <><div className="group-title">Texte importé</div><div className="card hint" style={{ whiteSpace: 'pre-wrap', maxHeight: 360, overflow: 'auto' }}>{course.text.slice(0, 4000)}</div></>}
      </Page>
    );
  }

  const opts = [{ value: 'cours', label: 'Cours' }];
  if (course.synthesis) opts.push({ value: 'synthese', label: 'Synthèse' });
  opts.push({ value: 'reviser', label: 'Réviser' });

  return (
    <Page title={course.title} right={right} noTabs scrollRef={scrollRef} onScroll={onScroll}>
      <div className="read-progress" ref={barRef} style={{ position: 'fixed', top: 'calc(var(--safe-t) + 49px)', zIndex: 31 }} />
      {course.subject && <div className="large-sub" style={{ marginTop: -8 }}>{course.subject}</div>}
      <Seg value={tab} onChange={(v) => { setTab(v); scrollRef.current?.scrollTo({ top: 0 }); }} options={opts} />

      {tab === 'reviser' ? (
        <div className="rise">
          <Group title="Flashcards">
            <Row icon="layers" title={due.length ? `${plural(due.length, 'carte')} à revoir` : 'Toutes les cartes sont à jour'} sub={`${plural(cards.length, 'carte')} dans ce cours`}
              onClick={cards.length ? () => nav.push('flash', { title: 'Flashcards', cardIds: (due.length ? due : cards).map((c) => c.id) }) : undefined} />
          </Group>
          <Group title="QCM">
            <Row icon="quiz" color="#f59e0b" title={questions.length ? 'Faire un QCM' : 'Pas encore de QCM'} sub={plural(questions.length, 'question')}
              onClick={questions.length ? () => nav.push('quiz', { title: 'QCM', courseId: id, n: Math.min(10, questions.length) }) : undefined} />
          </Group>
          {course.podcast && (
            <Group title="Podcast">
              <Row icon="mic" color="#ec4899" title={course.podcast.title || course.title} sub="Écouter (le PC doit être allumé)" onClick={() => nav.push('podcasts', { title: 'Podcasts', play: id })} />
            </Group>
          )}
        </div>
      ) : (
        <div className="reader" style={{ '--read-scale': scale }}>
          <div className={sheetClass(settings)}>
            <div className="prose selectable" dangerouslySetInnerHTML={{ __html: html }} />
          </div>
        </div>
      )}

      {tab !== 'reviser' && (
        <div className="reader-tools glass">
          {toc0.length > 1 && <button onClick={() => setToc(true)} aria-label="Sommaire"><Icon name="list" size={20} /></button>}
          <button onClick={() => setScale((s) => Math.max(0.8, +(s - 0.1).toFixed(2)))} aria-label="Texte plus petit">A−</button>
          <button onClick={() => setScale((s) => Math.min(1.6, +(s + 0.1).toFixed(2)))} aria-label="Texte plus grand">A+</button>
        </div>
      )}

      <Sheet open={toc} onClose={() => setToc(false)} title="Sommaire">
        {toc0.map((h) => <button key={h.id} className={`toc-item l${h.level}`} onClick={() => goTo(h.id)}>{h.text}</button>)}
      </Sheet>
    </Page>
  );
}
