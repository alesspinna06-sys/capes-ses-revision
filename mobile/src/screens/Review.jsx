import { useMemo, useState } from 'react';
import Icon from '../../../src/components/Icon.jsx';
import { getCards, getCourses, getQuestions, useDb } from '../../../src/lib/db.js';
import { dueCards, weakCards } from '../../../src/lib/pick.js';
import { Page, useNav } from '../nav.jsx';
import { Seg, Group, Row, plural } from '../ui.jsx';

export default function Review() {
  const nav = useNav();
  const [tab, setTab] = useState('cards');
  const [n, setN] = useState(10);
  const [mode, setMode] = useState('mix');
  const courses = useDb(getCourses, []) || [];
  const cards = useDb(() => getCards(), []) || [];
  const questions = useDb(() => getQuestions(), []) || [];
  const due = useMemo(() => dueCards(cards, { newLimit: 20 }), [cards]);
  const weak = useMemo(() => weakCards(cards, 30), [cards]);

  const byCourse = useMemo(() => {
    const m = new Map();
    for (const c of cards) { const x = m.get(c.courseId) || { cards: [], q: 0 }; x.cards.push(c); m.set(c.courseId, x); }
    for (const q of questions) { const x = m.get(q.courseId) || { cards: [], q: 0 }; x.q += 1; m.set(q.courseId, x); }
    return courses.filter((c) => m.has(c.id)).map((c) => ({ c, ...m.get(c.id), due: dueCards(m.get(c.id).cards, { newLimit: 999 }) }));
  }, [courses, cards, questions]);
  const weakQ = questions.filter((q) => q.stats?.seen && q.stats.right / q.stats.seen < 0.7).length;

  return (
    <Page title="Réviser">
      <Seg value={tab} onChange={setTab} options={[{ value: 'cards', label: 'Flashcards' }, { value: 'qcm', label: 'QCM' }]} />
      {tab === 'cards' ? (
        <div className="rise" key="c">
          <div className="hero">
            <div className="big">{due.length}</div>
            <div className="lbl">{due.length > 1 ? 'cartes à revoir' : 'carte à revoir'} · {plural(cards.length, 'carte')} en tout</div>
            <button className="hbtn" disabled={!due.length} onClick={() => nav.push('flash', { title: 'Révision du jour', cardIds: due.map((c) => c.id) })}><Icon name="play" size={16} /> Réviser</button>
          </div>
          {weak.length > 0 && (
            <Group><Row icon="flame" color="#ef4444" title="Cartes difficiles" sub={`${plural(weak.length, 'carte')} souvent ratée${weak.length > 1 ? 's' : ''}`} onClick={() => nav.push('flash', { title: 'Cartes difficiles', cardIds: weak.map((c) => c.id) })} /></Group>
          )}
          <Group title="Par cours">
            {byCourse.filter((x) => x.cards.length).map((x) => (
              <Row key={x.c.id} icon="layers" title={x.c.title} sub={x.due.length ? `${x.due.length} à revoir sur ${x.cards.length}` : `${plural(x.cards.length, 'carte')} · à jour`}
                end={x.due.length ? <span className="pill warn">{x.due.length}</span> : <span className="pill ok">✓</span>}
                onClick={() => nav.push('flash', { title: x.c.title, cardIds: (x.due.length ? x.due : x.cards).map((c) => c.id) })} />
            ))}
            {!byCourse.some((x) => x.cards.length) && <Row title="Aucune flashcard pour l'instant" sub="Elles arrivent avec les cours du PC" />}
          </Group>
        </div>
      ) : (
        <div className="rise" key="q">
          <div className="card">
            <div className="label" style={{ marginTop: 0 }}>Nombre de questions</div>
            <div className="chips" style={{ margin: '0 0 6px', padding: 0 }}>
              {[5, 10, 20, 30].map((x) => <button key={x} className={`mchip ${n === x ? 'on' : ''}`} onClick={() => setN(x)}>{x}</button>)}
            </div>
            <div className="label">Questions</div>
            <div className="chips" style={{ margin: '0 0 14px', padding: 0 }}>
              <button className={`mchip ${mode === 'mix' ? 'on' : ''}`} onClick={() => setMode('mix')}>Mélangées</button>
              <button className={`mchip ${mode === 'weak' ? 'on' : ''}`} onClick={() => setMode('weak')} disabled={!weakQ}>Points faibles ({weakQ})</button>
            </div>
            <button className="mbtn" disabled={!questions.length} onClick={() => nav.push('quiz', { title: 'QCM', n, mode })}><Icon name="play" size={17} /> Lancer un QCM de tous les cours</button>
          </div>
          <Group title="Par cours">
            {byCourse.filter((x) => x.q).map((x) => (
              <Row key={x.c.id} icon="quiz" color="#f59e0b" title={x.c.title} sub={plural(x.q, 'question')}
                onClick={() => nav.push('quiz', { title: x.c.title, courseId: x.c.id, n: Math.min(n, x.q), mode: 'mix' })} />
            ))}
            {!byCourse.some((x) => x.q) && <Row title="Aucun QCM pour l'instant" sub="Ils arrivent avec les cours du PC" />}
          </Group>
        </div>
      )}
    </Page>
  );
}
