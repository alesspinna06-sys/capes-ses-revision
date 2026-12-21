import { memo, useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../../src/components/Icon.jsx';
import { getCourse, getCards, getQuestions, setAcquired, uid, updateCourse, useDb } from '../../../src/lib/db.js';
import { headings } from '../../../src/lib/markdown.js';
import { courseHtml } from '../../../src/lib/phoneLibrary.js';
import { sheetClass } from '../../../src/lib/courseStyle.js';
import { useSettings } from '../../../src/lib/settings.jsx';
import { enqueue, useJobs } from '../../../src/lib/jobs.js';
import { getReadPos, saveReadPos } from '../../../src/lib/readPos.js';
import { dueCards } from '../../../src/lib/pick.js';
import { mastery } from '../../../src/lib/srs.js';
import { normTerm } from '../../../src/lib/terms.js';
import { api } from '../../../src/lib/bridge.js';
import { Page, useNav } from '../nav.jsx';
import { Sheet, Group, Row, Bar, useToast, plural } from '../ui.jsx';
import { syncNow, syncSoon, useSync } from '../sync.js';
import { TermSheet } from '../term.jsx';
import { AskSheet } from '../ask.jsx';
import { CardSheet } from '../cardedit.jsx';
import { canMake } from '../phonePodcast.js';
import { findRanges, paint, scrollToRange, flash } from '../find.js';

const SCALE_KEY = 'm-read-scale';
const loadScale = () => { try { return Math.min(1.6, Math.max(0.8, Number(localStorage.getItem(SCALE_KEY)) || 1)); } catch { return 1; } };
const MARK_HEX = { yellow: '#eab308', green: '#22c55e', blue: '#3b82f6', violet: '#a855f7', pink: '#ec4899', orange: '#f97316' };
const words = (s) => (String(s || '').match(/\S+/g) || []).length;
const BLOCKS = 'p, li, h2, h3, h4, blockquote, td, th';

/** Texte du cours, rendu une seule fois par contenu : les surlignages (Range) restent valables entre deux rendus. */
const Html = memo(({ html }) => <div className="prose-body" dangerouslySetInnerHTML={{ __html: html }} />, (a, b) => a.html === b.html);

/** Onglets qui défilent, avec une pastille qui glisse sous l'onglet actif. */
function Tabs({ value, onChange, options }) {
  const ref = useRef(null);
  const [pill, setPill] = useState(null);
  useEffect(() => {
    const el = ref.current?.querySelector('[aria-selected="true"]');
    if (!el) return;
    setPill({ x: el.offsetLeft, w: el.offsetWidth });
    // Défilement horizontal seulement : la page ne doit pas remonter
    ref.current.scrollTo({ left: el.offsetLeft - (ref.current.clientWidth - el.offsetWidth) / 2, behavior: 'smooth' });
  }, [value, options.length]);
  return (
    <div className="ctabs" ref={ref} role="tablist">
      {pill && <span className="ctabs-pill" style={{ transform: `translate3d(${pill.x}px,0,0)`, width: pill.w }} />}
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={o.value === value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}{o.n != null && <span className="ctabs-n">{o.n}</span>}
        </button>
      ))}
    </div>
  );
}

export default function Course({ id, tab: tab0 = 'cours', find: find0, card: card0 }) {
  const nav = useNav();
  const toast = useToast();
  const { settings } = useSettings();
  const course = useDb(() => getCourse(id), [id]);
  const cards = useDb(() => getCards(id), [id]) || [];
  const questions = useDb(() => getQuestions(id), [id]) || [];
  const jobs = useJobs();
  const sync = useSync();
  const job = jobs.get(id);
  const [tab, setTab] = useState(tab0);
  const [toc, setToc] = useState(false);
  const [scale, setScale] = useState(loadScale);
  const [hasKey, setHasKey] = useState(false);
  const [term, setTerm] = useState(null);         // { term, ctx }
  const [sel, setSel] = useState(null);           // mot sélectionné : { text, ctx }
  const [find, setFind] = useState(null);         // { q, i, n }
  const [gq, setGq] = useState('');
  const [openCard, setOpenCard] = useState(card0 || null);
  const [editCard, setEditCard] = useState(null);
  const [ask, setAsk] = useState(null);           // question à Gemini : { quote?, paragraph?, heading? }
  const [mark, setMark] = useState(null);         // marque-page : { quote, blockText, heading, color, note, id? }
  const lastY = useRef(0);
  const scrolls = useRef({});                     // position de lecture de chaque onglet
  const scrollRef = useRef(null);
  const proseRef = useRef(null);
  const barRef = useRef(null);
  const findRef = useRef([]);
  const restored = useRef(false);
  const saveT = useRef(0);

  useEffect(() => { api.key.status().then((s) => setHasKey(!!s.hasKey)).catch(() => {}); }, []);
  useEffect(() => { try { localStorage.setItem(SCALE_KEY, String(scale)); } catch { /* */ } }, [scale]);

  const reading = tab === 'cours' || tab === 'synthese';
  const md = tab === 'synthese' ? course?.synthesis || '' : course?.summary || '';
  const html = useMemo(() => (reading && md ? courseHtml(md, tab === 'synthese' ? [] : course?.diagrams) : ''), [md, tab, reading, course?.diagrams]);
  const toc0 = useMemo(() => (reading ? headings(md, 2) : []), [md, reading]);
  const glossary = useMemo(() => [...(course?.keyTerms || [])].filter((t) => t?.term).sort((a, b) => a.term.localeCompare(b.term, 'fr')), [course?.keyTerms]);
  const marks = (course?.marks || []).filter((m) => m.quote);

  // Marque-pages faits sur le PC : surlignés en couleur dans le texte
  useEffect(() => {
    const root = proseRef.current;
    const keys = Object.keys(MARK_HEX);
    if (!root || tab !== 'cours') { keys.forEach((k) => paint(`mk-${k}`, [])); return undefined; }
    const t = setTimeout(() => {
      const by = {};
      for (const m of marks) { const r = findRanges(root, m.quote, 1)[0]; if (r) (by[m.color] ||= []).push(r); }
      keys.forEach((k) => paint(`mk-${k}`, by[k] || []));
    }, 120);
    return () => clearTimeout(t);
  }, [html, tab, course?.marks]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { Object.keys(MARK_HEX).forEach((k) => paint(`mk-${k}`, [])); paint('find', []); paint('find-cur', []); }, []);

  // Reprendre là où on s'était arrêté
  useEffect(() => {
    if (restored.current || tab !== 'cours' || !html || !scrollRef.current) return;
    restored.current = true;
    if (find0) return; // ouvert depuis la recherche : on va au passage trouvé
    const pos = getReadPos(id);
    if (pos?.ratio > 0.02 && pos.ratio < 0.97) {
      requestAnimationFrame(() => {
        const el = scrollRef.current; if (!el) return;
        el.scrollTop = pos.ratio * (el.scrollHeight - el.clientHeight);
        toast({ text: `Reprise là où tu t'étais arrêté (${Math.round(pos.ratio * 100)} %)` });
      });
    }
  }, [html, tab, id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ouvert depuis la recherche globale : va directement au passage
  const found0 = useRef(false);
  useEffect(() => {
    if (!find0 || found0.current || !html) return;
    found0.current = true;
    setTimeout(() => runFind(find0, 0), 520); // après l'arrivée de l'écran
  }, [html]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (card0 && cards.length) setTimeout(() => scrollRef.current?.querySelector('.card-item.open')?.scrollIntoView({ block: 'center' }), 480); }, [cards.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sélection dans le texte → « Définir » (mot), « Demander », « Marquer » (mot ou passage)
  useEffect(() => {
    if (!reading) return undefined;
    let t = 0;
    const onSel = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const s = window.getSelection();
        const text = s && !s.isCollapsed ? s.toString().replace(/\s+/g, ' ').trim() : '';
        const node = s?.anchorNode;
        if (!text || text.length < 2 || text.length > 600 || !proseRef.current?.contains(node)) { setSel(null); return; }
        setSel({ text: text.length > 60 ? text : text.replace(/^[«"'(\s]+|[»"'),.;:!?\s]+$/g, ''), ctx: ctxOf(node) });
      }, 250);
    };
    document.addEventListener('selectionchange', onSel);
    return () => { clearTimeout(t); document.removeEventListener('selectionchange', onSel); };
  }, [reading]); // eslint-disable-line react-hooks/exhaustive-deps

  const ctxOf = (node) => {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    const block = el?.closest?.(BLOCKS);
    let heading = ''; let headingId = '';
    proseRef.current?.querySelectorAll('h2, h3, h4').forEach((h) => { if (block && (h === block || (h.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING))) { if (h.tagName !== 'H4') heading = h.textContent; headingId = h.id; } });
    return { paragraph: block?.textContent || '', heading, headingId };
  };

  // Toucher un mot surligné → sa définition
  const onProseClick = (e) => {
    const m = e.target.closest?.('mark[data-t]');
    if (!m) return;
    e.preventDefault();
    setTerm({ term: m.dataset.t || m.textContent, ctx: ctxOf(m) });
  };

  /** Partie en cours de lecture (dernier titre passé en haut de l'écran). */
  const readingNow = () => {
    let heading = '';
    scrollRef.current?.querySelectorAll('.prose h2, .prose h3').forEach((h) => { if (h.getBoundingClientRect().top < 220) heading = h.textContent; });
    return { heading };
  };
  /** Changer la taille du texte sans perdre la ligne qu'on lisait. */
  const zoom = (delta) => {
    const el = scrollRef.current;
    const top = 130;
    const at = el && [...el.querySelectorAll('.prose p, .prose li, .prose h2, .prose h3')].find((n) => n.getBoundingClientRect().bottom > top);
    const before = at?.getBoundingClientRect().top;
    setScale((s) => Math.min(1.6, Math.max(0.8, +(s + delta).toFixed(2))));
    if (at) requestAnimationFrame(() => requestAnimationFrame(() => { el.scrollTop += at.getBoundingClientRect().top - before; }));
  };
  /** Changer d'onglet en gardant la position de lecture de chacun. */
  const goTabC = (v) => {
    if (v === tab) { scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    clearTimeout(saveT.current);
    scrolls.current[tab] = scrollRef.current?.scrollTop || 0;
    setTab(v); setSel(null);
    requestAnimationFrame(() => requestAnimationFrame(() => { if (scrollRef.current) scrollRef.current.scrollTop = scrolls.current[v] || 0; }));
  };
  const saveMark = async (remove) => {
    const m = mark; setMark(null);
    const fresh = await getCourse(id);
    const rest = (fresh?.marks || []).filter((x) => x.id !== m.id);
    await updateCourse(id, { marks: remove ? rest : [...rest, { id: m.id || uid(), color: m.color, note: (m.note || '').trim(), quote: m.quote, blockText: m.blockText, heading: m.heading, createdAt: m.createdAt || Date.now() }] });
    toast({ type: 'success', text: remove ? 'Marque-page retiré.' : 'Marque-page posé : il apparaîtra aussi sur le PC.' });
    syncSoon();
  };

  const onScroll = (el) => {
    const r = Math.min(1, el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight));
    barRef.current?.style.setProperty('--rp', r.toFixed(3));
    // Onglets : rangés quand on lit vers le bas, de retour dès qu'on remonte un peu
    const dy = el.scrollTop - lastY.current;
    if (Math.abs(dy) > 6 || el.scrollTop < 80) { el.classList.toggle('reading-down', dy > 0 && el.scrollTop > 160); lastY.current = el.scrollTop; }
    if (tab !== 'cours') return;
    clearTimeout(saveT.current);
    saveT.current = setTimeout(() => {
      let headingText = '';
      el.querySelectorAll('.prose h2').forEach((h) => { if (h.getBoundingClientRect().top < 140) headingText = h.textContent; });
      saveReadPos(id, { ratio: r, headingText });
    }, 400);
  };

  const goTo = (hid) => {
    setToc(false);
    setTimeout(() => {
      const el = scrollRef.current?.querySelector(`#${CSS.escape(hid)}`);
      if (el) { const range = document.createRange(); range.selectNode(el); scrollToRange(scrollRef.current, range, 70); }
    }, 250);
  };
  const showInCourse = (quote) => {
    setToc(false);
    if (tab !== 'cours') goTabC('cours');
    setTimeout(() => { if (!flash(scrollRef.current, proseRef.current, quote)) toast({ text: 'Passage introuvable dans le cours.' }); }, tab !== 'cours' ? 420 : 260);
  };

  // Recherche dans le texte
  const runFind = (q, i = 0) => {
    const ranges = findRanges(proseRef.current, q);
    findRef.current = ranges;
    const k = ranges.length ? ((i % ranges.length) + ranges.length) % ranges.length : 0;
    paint('find', ranges);
    paint('find-cur', ranges.length ? [ranges[k]] : []);
    if (ranges.length) scrollToRange(scrollRef.current, ranges[k]);
    setFind({ q, i: k, n: ranges.length });
  };
  const closeFind = () => { paint('find', []); paint('find-cur', []); setFind(null); };
  useEffect(() => { if (find?.q) setTimeout(() => runFind(find.q, 0), 60); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!find && !toc) return undefined;
    const h = (e) => { if (find) { e.preventDefault(); closeFind(); } };
    window.addEventListener('m-back', h);
    return () => window.removeEventListener('m-back', h);
  }, [find, toc]); // eslint-disable-line react-hooks/exhaustive-deps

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
                    : 'Choisis qui le rédige : ce téléphone (avec ta clé Gemini) ou ton PC.'}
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
  opts.push({ value: 'glossaire', label: 'Glossaire', n: glossary.length || null });
  opts.push({ value: 'cartes', label: 'Flashcards', n: due.length || null });
  opts.push({ value: 'qcm', label: 'QCM' });

  const gList = glossary.filter((t) => !gq || normTerm(`${t.term} ${t.definition}`).includes(normTerm(gq)));
  const counts = cards.reduce((a, c) => { a[mastery(c)] += 1; return a; }, { new: 0, learning: 0, mastered: 0 });
  const qSeen = questions.filter((q) => q.stats?.seen);
  const qRate = qSeen.length ? Math.round((100 * qSeen.reduce((s, q) => s + (q.stats.right || 0), 0)) / Math.max(1, qSeen.reduce((s, q) => s + q.stats.seen, 0))) : null;

  return (
    <Page title={course.title} right={right} noTabs scrollRef={scrollRef} onScroll={onScroll}>
      <div className="read-progress" ref={barRef} style={{ position: 'fixed', top: 'calc(var(--safe-t) + 49px)', zIndex: 31 }} />
      <div className="course-meta">
        {course.subject && <span>{course.subject}</span>}
        <span>≈ {Math.max(1, Math.round(words(course.summary) / 200))} min de lecture</span>
        {course.acquired && <span className="pill ok">✓ Acquis</span>}
      </div>
      <Tabs value={tab} onChange={goTabC} options={opts} />

      {reading && (
        <div className="reader" style={{ '--read-scale': scale }}>
          <div className={sheetClass(settings)}>
            <div className="prose selectable terms-on" ref={proseRef} onClick={onProseClick}><Html html={html} /></div>
          </div>
          {tab === 'cours' && glossary.length > 0 && <div className="hint" style={{ textAlign: 'center' }}>Touche un mot surligné pour voir sa définition · sélectionne un mot pour l'ajouter.</div>}
        </div>
      )}

      {tab === 'glossaire' && (
        <div className="rise" key="g">
          {glossary.length > 6 && <label className="m-search"><Icon name="search" size={17} /><input value={gq} onChange={(e) => setGq(e.target.value)} placeholder="Chercher un mot" type="search" /></label>}
          {!glossary.length && <div className="empty"><div className="em">📖</div>Pas encore de mots dans ce glossaire.<br />Dans l'onglet Cours, sélectionne un mot pour l'ajouter.</div>}
          {gList.map((t) => (
            <div key={t.term} className="gloss-item">
              <div className="gloss-head">
                <b>{t.term}</b>
                {t.manual && <span className="pill">ajouté par toi</span>}
                <button className="nav-btn" style={{ marginLeft: 'auto', width: 34, height: 34 }} aria-label={`Voir « ${t.term} » dans le cours`} onClick={() => showInCourse(t.term)}><Icon name="book" size={17} /></button>
              </div>
              <div className="selectable">{t.definition || <i className="faint">Pas de définition</i>}</div>
            </div>
          ))}
        </div>
      )}

      {tab === 'cartes' && (
        <div className="rise" key="c">
          <div className="mastery">
            <div><b>{counts.new}</b><span>nouvelles</span></div>
            <div><b>{counts.learning}</b><span>en cours</span></div>
            <div><b>{counts.mastered}</b><span>maîtrisées</span></div>
          </div>
          <div className="btn-row" style={{ marginBottom: 6 }}>
            <button className="mbtn" disabled={!cards.length} onClick={() => nav.push('flash', { title: 'Flashcards', cardIds: (due.length ? due : cards.filter((c) => !c.suspended)).map((c) => c.id) })}>
              <Icon name="play" size={17} /> {due.length ? `Réviser ${plural(due.length, 'carte')}` : 'Tout revoir'}
            </button>
          </div>
          {!cards.length && <div className="empty"><div className="em">🃏</div>Pas encore de flashcards pour ce cours.</div>}
          {cards.length > 0 && <div className="group-title">Toutes les cartes · {cards.length}</div>}
          {cards.map((c) => (
            <div key={c.id} className={c.suspended ? 'card-off' : undefined}>
              <button className={`card-item ${openCard === c.id ? 'open' : ''}`} aria-expanded={openCard === c.id} onClick={() => setOpenCard(openCard === c.id ? null : c.id)}>
                <span className={`dot m-${mastery(c)}`} />
                <span className="q">{c.front}{c.suspended && <span className="pill" style={{ marginLeft: 6 }}>de côté</span>}</span>
                {openCard === c.id && <span className="a">{c.back}</span>}
              </button>
              {openCard === c.id && <button className="mbtn plain sm card-edit" onClick={() => setEditCard(c)}><Icon name="pen" size={15} /> Modifier</button>}
            </div>
          ))}
        </div>
      )}

      {tab === 'qcm' && (
        <div className="rise" key="q">
          <div className="mastery">
            <div><b>{questions.length}</b><span>questions</span></div>
            <div><b>{qSeen.length}</b><span>déjà faites</span></div>
            <div><b>{qRate == null ? '—' : `${qRate} %`}</b><span>réussite</span></div>
          </div>
          {!questions.length ? <div className="empty"><div className="em">📝</div>Pas encore de QCM pour ce cours.</div> : (
            <Group>
              {[5, 10, 20].filter((n, i) => i === 0 || questions.length > [5, 10, 20][i - 1]).map((n) => (
                <Row key={n} icon="quiz" color="#f59e0b" title={`QCM de ${Math.min(n, questions.length)} questions`} sub="Mélangées" onClick={() => nav.push('quiz', { title: 'QCM', courseId: id, n: Math.min(n, questions.length) })} />
              ))}
              {qSeen.some((q) => q.stats.right / q.stats.seen < 0.7) && <Row icon="flame" color="#ef4444" title="Mes points faibles" sub="Les questions souvent ratées" onClick={() => nav.push('quiz', { title: 'Points faibles', courseId: id, n: 10, mode: 'weak' })} />}
            </Group>
          )}
          <Group title="Podcast">
            {course.podcast && <Row icon="mic" color="#ec4899" title={course.podcast.title || course.title} sub="Podcast du PC" onClick={() => nav.push('podcasts', { title: 'Podcasts', play: id })} />}
            {canMake() && <Row icon="plus" color="#8b5cf6" title="Créer un podcast sur le téléphone" sub="Avec la voix du téléphone, à écouter partout" onClick={() => nav.push('podcastNew', { title: 'Nouveau podcast', courseId: id })} />}
          </Group>
        </div>
      )}

      {/* Barre de recherche dans le texte */}
      {reading && find && (
        <div className="find-bar glass">
          <Icon name="search" size={17} />
          <input autoFocus value={find.q} placeholder="Chercher dans le texte" onChange={(e) => runFind(e.target.value, 0)} onKeyDown={(e) => { if (e.key === 'Enter') runFind(find.q, find.i + 1); }} enterKeyHint="search" />
          <span className="find-n">{find.q.length > 1 ? (find.n ? `${find.i + 1}/${find.n}` : '0') : ''}</span>
          <button onClick={() => runFind(find.q, find.i - 1)} disabled={!find.n} aria-label="Précédent"><Icon name="left" size={18} style={{ transform: 'rotate(90deg)' }} /></button>
          <button onClick={() => runFind(find.q, find.i + 1)} disabled={!find.n} aria-label="Suivant"><Icon name="right" size={18} style={{ transform: 'rotate(90deg)' }} /></button>
          <button onClick={closeFind} aria-label="Fermer la recherche"><Icon name="x" size={18} /></button>
        </div>
      )}

      {/* Mot sélectionné → l'ajouter au glossaire */}
      {reading && sel && !term && (
        <div className="sel-fab glass">
          {sel.text.length <= 60 && <button onClick={() => { setTerm({ term: sel.text, ctx: sel.ctx }); window.getSelection()?.removeAllRanges(); setSel(null); }}>
            <Icon name="book" size={17} /> Définir
          </button>}
          <button className="alt" onClick={() => { setAsk({ quote: sel.text, paragraph: sel.ctx.paragraph, heading: sel.ctx.heading }); window.getSelection()?.removeAllRanges(); setSel(null); }}><Icon name="sparkles" size={17} /> Demander</button>
          {tab === 'cours' && <button className="alt" onClick={() => { setMark({ quote: sel.text.slice(0, 300), blockText: sel.ctx.paragraph.replace(/\s+/g, ' ').trim().slice(0, 80), heading: sel.ctx.headingId || '', color: 'yellow', note: '' }); window.getSelection()?.removeAllRanges(); setSel(null); }}><Icon name="bookmark" size={17} /> Marquer</button>}
        </div>
      )}

      {reading && !find && !sel && (
        <div className="reader-tools glass">
          <button onClick={() => setFind({ q: '', i: 0, n: 0 })} aria-label="Chercher dans le texte"><Icon name="search" size={19} /></button>
          {(toc0.length > 1 || marks.length > 0) && <button onClick={() => setToc(true)} aria-label="Sommaire"><Icon name="list" size={20} /></button>}
          <button onClick={() => setAsk(readingNow())} aria-label="Poser une question à Gemini"><Icon name="sparkles" size={19} /></button>
          <button onClick={() => zoom(-0.1)} aria-label="Texte plus petit">A−</button>
          <button onClick={() => zoom(0.1)} aria-label="Texte plus grand">A+</button>
        </div>
      )}

      <Sheet open={toc} onClose={() => setToc(false)} title="Sommaire">
        {toc0.map((h) => <button key={h.id} className={`toc-item l${h.level}`} onClick={() => goTo(h.id)}>{h.text}</button>)}
        {tab === 'cours' && marks.length > 0 && (
          <>
            <div className="group-title" style={{ margin: '18px 4px 6px' }}>Marque-pages · {marks.length}</div>
            {marks.map((m) => (
              <div key={m.id} className="mk-line">
                <button className="toc-item mk" onClick={() => showInCourse(m.quote)}>
                  <i style={{ background: MARK_HEX[m.color] || MARK_HEX.yellow }} />
                  <span><span className="mk-q">« {m.quote.slice(0, 90)}{m.quote.length > 90 ? '…' : ''} »</span>{m.note && <span className="mk-n">{m.note}</span>}</span>
                </button>
                <button className="nav-btn" onClick={() => { setToc(false); setMark({ ...m }); }} aria-label="Modifier le marque-page"><Icon name="pen" size={17} /></button>
              </div>
            ))}
          </>
        )}
      </Sheet>

      <Sheet open={!!mark} onClose={() => setMark(null)} title="Marque-page">
        {mark && (
          <>
            <div className="ask-focus">« {mark.quote.slice(0, 180)}{mark.quote.length > 180 ? '…' : ''} »</div>
            <div className="mk-colors">{Object.entries(MARK_HEX).map(([k, hex]) => <button key={k} className={mark.color === k ? 'on' : ''} style={{ background: hex }} onClick={() => setMark((m) => ({ ...m, color: k }))} aria-label={k} />)}</div>
            <textarea className="field" style={{ minHeight: 70 }} value={mark.note || ''} onChange={(e) => setMark((m) => ({ ...m, note: e.target.value }))} placeholder="Une note (facultatif)" />
            <div className="btn-row" style={{ marginTop: 12 }}>
              <button className="mbtn" onClick={() => saveMark(false)}><Icon name="check" size={17} /> Enregistrer</button>
              {mark.id && <button className="mbtn danger" onClick={() => saveMark(true)}><Icon name="trash" size={17} /> Retirer</button>}
            </div>
          </>
        )}
      </Sheet>
      <AskSheet course={course} focus={ask} open={!!ask} onClose={() => setAsk(null)} onSettings={() => nav.push('settings', { title: 'Réglages' })} />
      <CardSheet card={editCard} open={!!editCard} onClose={() => setEditCard(null)} />
      <TermSheet course={course} open={!!term} term={term?.term} ctx={term?.ctx} onClose={() => setTerm(null)} onGlossary={() => { setTab('glossaire'); setGq(''); }} />
    </Page>
  );
}
