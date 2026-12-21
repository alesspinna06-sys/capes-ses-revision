// « Demander » : question à Gemini sur le passage lu. La discussion est gardée dans le cours (onglet « Questions » du PC).
import { useEffect, useRef, useState } from 'react';
import Icon from '../../src/components/Icon.jsx';
import { askAbout, cardFromAnswer } from '../../src/lib/ai-extra.js';
import { CARD_CATEGORIES } from '../../src/lib/ai.js';
import { addCards, getCourse, uid, updateCourse } from '../../src/lib/db.js';
import { renderMarkdown } from '../../src/lib/markdown.js';
import { newSrs } from '../../src/lib/srs.js';
import { api } from '../../src/lib/bridge.js';
import { Sheet, useToast } from './ui.jsx';
import { syncSoon } from './sync.js';

const short = (s, n = 70) => (s.length > n ? `${s.slice(0, n).trim()}…` : s);

/** `focus` = { quote?, paragraph?, heading? } ; une nouvelle ouverture commence une nouvelle discussion. */
export function AskSheet({ course, focus, open, onClose, onSettings }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [thread, setThread] = useState([]);
  const [busy, setBusy] = useState(false);
  const [hasKey, setHasKey] = useState(true);
  const endRef = useRef(null);
  useEffect(() => {
    if (!open) return;
    setThread([]); setQ('');
    api.key.status().then((s) => setHasKey(!!s.hasKey)).catch(() => setHasKey(false));
  }, [open]);
  useEffect(() => { if (thread.length) endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }); }, [thread]);

  const f = focus || {};
  const ask = async (text = q) => {
    const question = text.trim();
    if (!question || busy) return;
    setBusy(true); setQ('');
    const id = uid();
    setThread((t) => [...t, { id, q: question }]);
    try {
      const c = (await getCourse(course.id)) || course;
      const a = await askAbout(c, c.chat || [], question, f);
      setThread((t) => t.map((x) => (x.id === id ? { ...x, a } : x)));
      const fresh = (await getCourse(course.id)) || c;
      const userText = f.quote ? `« ${short(f.quote, 200)} » — ${question}` : question;
      const now = Date.now();
      await updateCourse(course.id, { chat: [...(fresh.chat || []), { id: uid(), role: 'user', text: userText, at: now }, { id, role: 'assistant', text: a, at: now, q: userText }].slice(-60) });
      syncSoon();
    } catch (e) { setThread((t) => t.map((x) => (x.id === id ? { ...x, err: e.message || String(e) } : x))); }
    finally { setBusy(false); }
  };
  const makeCard = async (m) => {
    setThread((t) => t.map((x) => (x.id === m.id ? { ...x, card: 'busy' } : x)));
    try {
      const c = await cardFromAnswer(m.q, m.a, CARD_CATEGORIES);
      await addCards([{ id: uid(), courseId: course.id, ...c, srs: newSrs(), createdAt: Date.now(), fromChat: true }]);
      setThread((t) => t.map((x) => (x.id === m.id ? { ...x, card: 'done' } : x)));
      toast({ type: 'success', text: 'Flashcard ajoutée au cours.' }); syncSoon();
    } catch (e) { setThread((t) => t.map((x) => (x.id === m.id ? { ...x, card: '' } : x))); toast({ type: 'error', text: e.message }); }
  };
  const ideas = f.quote
    ? ['Explique ce passage simplement', 'Donne un exemple concret', 'Quel lien avec le reste du cours ?']
    : [f.heading ? `Résume la partie « ${short(f.heading, 40)} »` : 'Résume ce que je viens de lire', 'Explique cette partie plus simplement', 'Quels pièges éviter ici ?'];

  return (
    <Sheet open={open} onClose={onClose} title="Demander à Gemini">
      <div className="ask">
        {f.quote ? <div className="ask-focus">« {short(f.quote, 180)} »</div> : f.heading ? <div className="ask-focus">Partie lue : {f.heading}</div> : null}
        {!hasKey ? (
          <><div className="hint">Il faut ta clé Gemini sur ce téléphone pour poser une question.</div>
            <button className="mbtn soft" onClick={() => { onClose(); onSettings?.(); }}><Icon name="key" size={17} /> Ajouter ma clé</button></>
        ) : (
          <>
            {thread.map((m) => (
              <div key={m.id} className="ask-msg">
                <div className="ask-q">{m.q}</div>
                {m.a ? <div className="ask-a prose selectable" dangerouslySetInnerHTML={{ __html: renderMarkdown(m.a) }} />
                  : m.err ? <div className="hint" style={{ color: 'var(--danger)' }}>{m.err} <button className="mbtn plain sm" onClick={() => { setThread((t) => t.filter((x) => x.id !== m.id)); ask(m.q); }}>Réessayer</button></div>
                    : <div className="hint"><span className="spin-sm" /> Gemini relit ton cours…</div>}
                {m.a && <button className="mbtn plain sm" disabled={!!m.card} onClick={() => makeCard(m)}><Icon name={m.card === 'done' ? 'check' : 'layers'} size={15} /> {m.card === 'done' ? 'Flashcard ajoutée' : m.card ? 'Création…' : 'En faire une flashcard'}</button>}
              </div>
            ))}
            {!thread.length && <div className="chips" style={{ flexWrap: 'wrap', margin: '0 0 10px', padding: 0 }}>{ideas.map((x) => <button key={x} className="mchip" onClick={() => ask(x)}>{x}</button>)}</div>}
            <form className="ask-form" ref={endRef} onSubmit={(e) => { e.preventDefault(); ask(); }}>
              <input className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ta question…" enterKeyHint="send" />
              <button className="round" disabled={busy || !q.trim()} aria-label="Envoyer"><Icon name="right" size={20} /></button>
            </form>
          </>
        )}
      </div>
    </Sheet>
  );
}
