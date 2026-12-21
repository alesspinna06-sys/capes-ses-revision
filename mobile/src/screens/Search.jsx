import { useEffect, useMemo, useState } from 'react';
import Icon from '../../../src/components/Icon.jsx';
import { getCards, getCourses, useDb } from '../../../src/lib/db.js';
import { speakable } from '../../../src/components/ReadAloud.jsx';
import { Page, useNav } from '../nav.jsx';
import { Group } from '../ui.jsx';
import { norm } from '../util.js';

/** Extrait autour du mot trouvé : { before, hit, after }. `norm` garde la longueur du texte composé (NFC). */
function snippet(text, q) {
  const t = text.normalize('NFC');
  const f = norm(t);
  const i = f.indexOf(q);
  if (i < 0) return null;
  const exact = f.length === t.length;
  if (!exact) return { before: '', hit: '', after: t.slice(Math.max(0, i - 40), i + 90) };
  const a = Math.max(0, i - 45);
  return { before: `${a ? '…' : ''}${t.slice(a, i)}`, hit: t.slice(i, i + q.length), after: `${t.slice(i + q.length, i + q.length + 80)}…` };
}
const count = (f, q) => { let n = 0; for (let i = f.indexOf(q); i !== -1; i = f.indexOf(q, i + q.length)) n += 1; return n; };

/** Recherche dans tous les cours : titres, texte, synthèses, glossaire, flashcards. Toucher = ouvrir au passage. */
export default function Search({ q: q0 = '' }) {
  const nav = useNav();
  const courses = useDb(getCourses, []);
  const cards = useDb(() => getCards(), []);
  const [text, setText] = useState(q0);
  const [q, setQ] = useState(norm(q0).trim());
  useEffect(() => { const t = setTimeout(() => setQ(norm(text).replace(/\s+/g, ' ').trim()), 180); return () => clearTimeout(t); }, [text]);
  // Texte nettoyé une fois par version du cours : la frappe reste fluide
  const index = useMemo(() => (courses || []).map((c) => {
    const cours = speakable(c.summary || ''); const synthese = speakable(c.synthesis || '');
    return { c, cours, synthese, fc: norm(cours), fs: norm(synthese) };
  }), [courses]);

  const res = useMemo(() => {
    if (q.length < 2) return null;
    const passages = []; const words = [];
    for (const x of index) {
      const title = norm(x.c.title).includes(q);
      const nc = count(x.fc, q); const ns = count(x.fs, q);
      if (nc || title) passages.push({ c: x.c, tab: 'cours', n: nc, w: nc + (title ? 1000 : 0), s: nc ? snippet(x.cours, q) : null });
      else if (ns) passages.push({ c: x.c, tab: 'synthese', n: ns, w: ns, s: snippet(x.synthese, q) });
      for (const t of x.c.keyTerms || []) if (t?.term && norm(t.term).includes(q)) words.push({ c: x.c, t });
    }
    const byId = new Map(index.map((x) => [x.c.id, x.c]));
    const fl = (cards || []).filter((k) => byId.has(k.courseId) && norm(`${k.front} ${k.back}`).includes(q)).slice(0, 20).map((k) => ({ k, c: byId.get(k.courseId) }));
    return { passages: passages.sort((a, b) => b.w - a.w).slice(0, 40), words: words.slice(0, 12), cards: fl };
  }, [q, index, cards]);
  const open = (c, props) => nav.push('course', { id: c.id, title: c.title, ...props });
  const empty = res && !res.passages.length && !res.words.length && !res.cards.length;

  return (
    <Page title="Rechercher" noTabs>
      <label className="m-search"><Icon name="search" size={17} /><input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Une notion, un auteur, une date…" type="search" enterKeyHint="search" /></label>
      {!res && <div className="hint">Cherche dans tous tes cours, synthèses, glossaires et flashcards.</div>}
      {empty && <div className="empty"><div className="em">🔍</div>Rien trouvé pour « {text.trim()} ».</div>}
      {res?.words.length > 0 && <Group title="Glossaire">{res.words.map(({ c, t }, i) => (
        <button key={i} className="row-i plain" onClick={() => open(c, { find: t.term })}><span className="main"><span className="t">{t.term}</span><span className="s" style={{ display: 'block' }}>{(t.definition || '').slice(0, 160)}</span><span className="srch-c">{c.title}</span></span></button>
      ))}</Group>}
      {res?.passages.length > 0 && <Group title="Dans les cours">{res.passages.map(({ c, tab, n, s }) => (
        <button key={c.id} className="row-i plain" onClick={() => open(c, { tab, find: n ? text.trim() : undefined })}><span className="main"><span className="t">{c.title}</span>
          {s && <span className="s" style={{ display: 'block' }}>{s.before}<mark className="srch">{s.hit}</mark>{s.after}</span>}
          {n > 0 && <span className="srch-c">{n} passage{n > 1 ? 's' : ''}{tab === 'synthese' ? ' · synthèse' : ''}</span>}</span></button>
      ))}</Group>}
      {res?.cards.length > 0 && <Group title="Flashcards">{res.cards.map(({ k, c }) => (
        <button key={k.id} className="row-i plain" onClick={() => open(c, { tab: 'cartes', card: k.id })}><span className="main"><span className="t">{k.front}</span><span className="s" style={{ display: 'block' }}>{(k.back || '').slice(0, 140)}</span><span className="srch-c">{c.title}</span></span></button>
      ))}</Group>}
    </Page>
  );
}
