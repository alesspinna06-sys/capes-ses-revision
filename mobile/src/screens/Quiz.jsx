import { useEffect, useRef, useState } from 'react';
import Icon from '../../../src/components/Icon.jsx';
import { getQuestions, putQuestion, addHistory, refreshViews } from '../../../src/lib/db.js';
import { pickQuestions } from '../../../src/lib/pick.js';
import { markActivity } from '../../../src/lib/srs.js';
import { emitStudy } from '../../../src/lib/studyEvents.js';
import { Page, useNav } from '../nav.jsx';
import { Bar } from '../ui.jsx';
import { syncSoon } from '../sync.js';

const L = 'ABCDEFGH';
const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

function Ring({ value }) {
  const [v, setV] = useState(0);
  useEffect(() => { const t = setTimeout(() => setV(value), 60); return () => clearTimeout(t); }, [value]);
  const r = 62; const c = 2 * Math.PI * r;
  return (
    <div className="ring">
      <svg width="150" height="150" viewBox="0 0 150 150">
        <circle cx="75" cy="75" r={r} stroke="var(--chip)" />
        <circle className="fg" cx="75" cy="75" r={r} stroke="var(--accent)" strokeDasharray={c} strokeDashoffset={c * (1 - v)} />
      </svg>
      <div className="val">{Math.round(value * 100)} %</div>
    </div>
  );
}

export default function Quiz({ courseId, n = 10, mode = 'mix', title }) {
  const nav = useNav();
  const [qs, setQs] = useState(null);
  const [i, setI] = useState(0);
  const [sel, setSel] = useState([]);
  const [checked, setChecked] = useState(false);
  const [results, setResults] = useState([]);

  useEffect(() => { getQuestions(courseId || undefined).then((all) => setQs(pickQuestions(all.filter((q) => q.options?.length), n, mode))); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const q = qs?.[i];
  const done = qs && i >= qs.length;
  const multi = q && q.correct.length > 1;
  const ok = checked && q && same(sel, q.correct);

  useEffect(() => {
    if (!done || !qs.length) return;
    const score = results.filter(Boolean).length;
    addHistory({ type: 'quiz', courseId: courseId || null, score, total: results.length, title: title || 'QCM' });
    refreshViews(); syncSoon(1500);
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  // Quitter en cours de route : les statistiques affichées doivent suivre
  const answered = useRef(false);
  useEffect(() => () => { if (answered.current) { refreshViews(); syncSoon(1500); } }, []);

  const check = () => {
    answered.current = true;
    const good = same(sel, q.correct);
    setChecked(true);
    setResults((r) => [...r, good]);
    putQuestion({ ...q, stats: { seen: (q.stats?.seen || 0) + 1, right: (q.stats?.right || 0) + (good ? 1 : 0), last: Date.now() } }, { silent: true });
    markActivity();
    emitStudy('question', { ok: good, questionId: q.id, courseId: q.courseId });
    syncSoon(15000);
    navigator.vibrate?.(good ? 10 : [12, 60, 12]);
  };
  const next = () => { setSel([]); setChecked(false); setI((x) => x + 1); };
  const toggle = (k) => { if (checked) return; setSel((s) => (multi ? (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]) : [k])); };

  if (!qs) return <Page title="QCM" large={false} noTabs />;
  if (!qs.length) return <Page title="QCM" large={false} noTabs><div className="empty"><div className="em">📝</div>Pas encore de questions.</div></Page>;

  if (done) {
    const score = results.filter(Boolean).length;
    const r = score / results.length;
    return (
      <Page title="Résultat" large={false} noTabs>
        <div className="done rise" style={{ paddingTop: 16 }}>
          <Ring value={r} />
          <h2 style={{ margin: '0 0 4px' }}>{score} / {results.length}</h2>
          <p className="hint">{r === 1 ? 'Parfait, rien à redire 👏' : r >= 0.7 ? 'Très bon niveau, continue comme ça !' : 'Relis les corrections et refais un essai.'}</p>
          <div className="btn-row" style={{ flexDirection: 'column', marginTop: 18 }}>
            <button className="mbtn" onClick={() => { setQs(pickQuestions(qs, qs.length, 'mix')); setI(0); setResults([]); }}><Icon name="refresh" size={18} /> Recommencer</button>
            <button className="mbtn plain" onClick={nav.pop}>Terminer</button>
          </div>
        </div>
      </Page>
    );
  }

  return (
    <Page title={`Question ${i + 1} / ${qs.length}`} large={false} noTabs>
      <div className="fc-top"><Bar value={i / qs.length} />{multi && <span className="pill">Plusieurs réponses</span>}</div>
      <div key={q.id} className="rise">
        <div>
          {q.context && <div className="q-ctx selectable">{q.context}</div>}
          <div className="q-text selectable">{q.question}</div>
          {q.options.map((o, k) => {
            const cls = checked ? (q.correct.includes(k) ? 'right' : sel.includes(k) ? 'wrong' : '') : sel.includes(k) ? 'sel' : '';
            return <button key={k} className={`opt ${cls}`} onClick={() => toggle(k)}><span className="l">{L[k]}</span><span className="selectable">{o}</span></button>;
          })}
          {checked && (
            <div className={`explain ${ok ? 'ok' : 'ko'}`}>
              <b><Icon name={ok ? 'check' : 'x'} size={17} /> {ok ? 'Bonne réponse !' : `Réponse attendue : ${q.correct.map((c) => L[c]).join(', ')}`}</b>
              {q.explanation && <span className="selectable">{q.explanation}</span>}
            </div>
          )}
        </div>
      </div>
      <div className="sticky-foot">
        {checked ? <button className="mbtn" onClick={next}>{i + 1 < qs.length ? 'Question suivante' : 'Voir le résultat'}</button>
          : <button className="mbtn" disabled={!sel.length} onClick={check}>Valider</button>}
      </div>
    </Page>
  );
}
