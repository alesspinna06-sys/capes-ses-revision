import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../../src/components/Icon.jsx';
import { getCards, putCard, refreshViews } from '../../../src/lib/db.js';
import { schedule, previewLabel, markActivity } from '../../../src/lib/srs.js';
import { emitStudy } from '../../../src/lib/studyEvents.js';
import { Page, useNav } from '../nav.jsx';
import { Bar } from '../ui.jsx';
import { syncSoon } from '../sync.js';

const GRADES = [
  { g: 0, label: 'À revoir' }, { g: 1, label: 'Difficile' }, { g: 2, label: 'Bien' }, { g: 3, label: 'Facile' },
];

/**
 * Révision des flashcards : toucher pour retourner, puis noter.
 * Glisser la carte retournée : à gauche = « À revoir », à droite = « Bien ».
 */
export default function Flash({ cardIds = [] }) {
  const nav = useNav();
  const [deck, setDeck] = useState(null);
  const [i, setI] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [fly, setFly] = useState('');
  const [tally, setTally] = useState([0, 0, 0, 0]);
  const cardRef = useRef(null);
  const drag = useRef(null);

  useEffect(() => {
    getCards().then((all) => {
      const byId = new Map(all.map((c) => [c.id, c]));
      setDeck(cardIds.map((id) => byId.get(id)).filter(Boolean));
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const card = deck?.[i];
  const done = deck && i >= deck.length;
  useEffect(() => { if (done && deck.length) { refreshViews(); syncSoon(1500); } }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  const grade = (g, dir) => {
    if (!card || fly) return;
    const updated = { ...card, srs: schedule(card.srs || undefined, g) };
    putCard(updated, { silent: true });
    markActivity();
    emitStudy('card', { grade: g, cardId: card.id, courseId: card.courseId });
    syncSoon(15000);
    setTally((t) => t.map((x, k) => (k === g ? x + 1 : x)));
    // Carte ratée : elle revient en fin de paquet
    if (g === 0) setDeck((d) => [...d, updated]);
    setFly(dir || (g === 0 ? 'fly-l' : g >= 2 ? 'fly-r' : 'fly-u'));
    navigator.vibrate?.(8);
    setTimeout(() => { setFly(''); setFlipped(false); setI((x) => x + 1); }, 380);
  };

  // Glisser la carte (seulement une fois retournée)
  const onDown = (e) => { if (!flipped || fly) return; drag.current = { x0: e.clientX, y0: e.clientY, dx: 0, moved: false }; cardRef.current.style.transition = 'none'; };
  const onMove = (e) => {
    const d = drag.current; if (!d) return;
    d.dx = e.clientX - d.x0;
    if (Math.abs(d.dx) > 6) d.moved = true;
    const el = cardRef.current;
    el.style.transform = `translate3d(${d.dx}px, ${Math.abs(d.dx) * 0.06}px, 0) rotate(${d.dx / 22}deg)`;
    el.querySelector('.fc-stamp.left').style.opacity = String(Math.min(1, Math.max(0, -d.dx / 90)));
    el.querySelector('.fc-stamp.right').style.opacity = String(Math.min(1, Math.max(0, d.dx / 90)));
  };
  const onUp = () => {
    const d = drag.current; if (!d) return; drag.current = null;
    const el = cardRef.current;
    const reset = () => { el.style.transition = ''; el.style.transform = ''; el.querySelectorAll('.fc-stamp').forEach((s) => { s.style.opacity = ''; }); };
    if (d.dx < -110) { reset(); grade(0, 'fly-l'); }
    else if (d.dx > 110) { reset(); grade(2, 'fly-r'); }
    else { el.style.transition = 'transform .45s cubic-bezier(.34,1.56,.64,1)'; el.style.transform = ''; el.querySelectorAll('.fc-stamp').forEach((s) => { s.style.opacity = ''; }); setTimeout(() => { if (el) el.style.transition = ''; }, 460); }
    d.wasDrag = d.moved;
    drag.last = d;
  };
  const onTap = () => { if (drag.last?.wasDrag) { drag.last = null; return; } if (!fly) setFlipped((f) => !f); };

  const total = deck?.length || 0;
  const remaining = useMemo(() => (deck ? deck.length - i : 0), [deck, i]);

  if (!deck) return <Page title="Flashcards" large={false} noTabs />;
  if (!deck.length) return <Page title="Flashcards" large={false} noTabs><div className="empty"><div className="em">🃏</div>Aucune carte à revoir.</div></Page>;

  if (done) {
    const seen = tally.reduce((a, b) => a + b, 0);
    return (
      <Page title="Bravo !" large={false} noTabs>
        <div className="done rise" style={{ paddingTop: 30 }}>
          <div className="em">🎉</div>
          <h2 style={{ margin: '10px 0 4px' }}>Session terminée</h2>
          <p className="hint">{seen} réponse{seen > 1 ? 's' : ''} · {tally[2] + tally[3]} bien ou facile · {tally[0]} à revoir</p>
          <div className="btn-row" style={{ flexDirection: 'column', marginTop: 20 }}>
            <button className="mbtn" onClick={nav.pop}>Terminer</button>
          </div>
        </div>
      </Page>
    );
  }

  return (
    <Page title={`${Math.min(i + 1, total)} / ${total}`} large={false} noTabs>
      <div className="fc-top"><Bar value={i / total} /><span className="pill">{remaining} restante{remaining > 1 ? 's' : ''}</span></div>
      <div className="fc-stage">
        {remaining > 1 && <div className="fc-behind" />}
        <div key={`${card.id}-${i}`} ref={cardRef} className={`fc in ${flipped ? 'flipped' : ''} ${fly}`}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onClick={onTap}>
          <span className="fc-stamp left">À REVOIR</span><span className="fc-stamp right">BIEN</span>
          <div className="fc-inner">
            <div className="fc-face front glass">
              {card.category && <span className="pill cat">{card.category}</span>}
              <div className="selectable">{card.front}</div>
              <div className="tap">Touche pour voir la réponse</div>
            </div>
            <div className="fc-face back glass">
              <div className="q-mini">{card.front}</div>
              <div className="selectable" style={{ whiteSpace: 'pre-wrap' }}>{card.back}</div>
            </div>
          </div>
        </div>
      </div>
      {flipped ? (
        <>
          <div className="grades rise">
            {GRADES.map((x) => (
              <button key={x.g} className={`grade g${x.g}`} onClick={() => grade(x.g)}>{x.label}<small>{previewLabel(card.srs || undefined, x.g)}</small></button>
            ))}
          </div>
          <div className="swipe-hint">Ou glisse la carte : ← à revoir · bien →</div>
        </>
      ) : (
        <button className="mbtn soft" onClick={() => setFlipped(true)}><Icon name="rotate" size={18} /> Voir la réponse</button>
      )}
    </Page>
  );
}
