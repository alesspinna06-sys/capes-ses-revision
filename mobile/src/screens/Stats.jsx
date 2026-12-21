import { useMemo } from 'react';
import { getCards, getCourses, getQuestions, useDb } from '../../../src/lib/db.js';
import { mastery, streak } from '../../../src/lib/srs.js';
import { dueCards } from '../../../src/lib/pick.js';
import { Page, useNav } from '../nav.jsx';
import { Group, Row } from '../ui.jsx';

const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const activity = () => { try { return new Set(JSON.parse(localStorage.getItem('capes-ses-activity') || '[]')); } catch { return new Set(); } };

export default function Stats() {
  const nav = useNav();
  const courses = useDb(getCourses, []) || [];
  const cards = useDb(() => getCards(), []) || [];
  const questions = useDb(() => getQuestions(), []) || [];
  const s = streak();
  const days = useMemo(() => {
    const act = activity(); const out = [];
    for (let i = 13; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); out.push({ on: act.has(dayKey(d)), label: d.toLocaleDateString('fr-FR', { weekday: 'narrow' }), today: i === 0 }); }
    return out;
  }, []);
  // Révisions qui arrivent : cartes déjà vues, d'après leur prochaine date
  const coming = useMemo(() => {
    const out = [];
    for (let i = 0; i < 7; i++) { const d = new Date(); d.setDate(d.getDate() + i); out.push({ key: dayKey(d), label: i === 0 ? 'auj.' : d.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', ''), n: 0 }); }
    for (const c of cards) {
      if (c.suspended || !(c.srs?.reps > 0)) continue;
      const k = c.srs.due <= Date.now() ? out[0].key : dayKey(new Date(c.srs.due));
      const o = out.find((x) => x.key === k); if (o) o.n += 1;
    }
    return out;
  }, [cards]);
  const peak = Math.max(1, ...coming.map((x) => x.n));
  const m = cards.reduce((a, c) => { a[mastery(c)] += 1; return a; }, { new: 0, learning: 0, mastered: 0 });
  const total = cards.length || 1;
  const seen = questions.filter((q) => q.stats?.seen);
  const rate = seen.length ? Math.round((100 * seen.reduce((x, q) => x + (q.stats.right || 0), 0)) / seen.reduce((x, q) => x + q.stats.seen, 0)) : null;
  const written = courses.filter((c) => c.summary);
  const acquired = written.filter((c) => c.acquired).length;
  const perCourse = useMemo(() => written.map((c) => {
    const cc = cards.filter((k) => k.courseId === c.id);
    const mast = cc.filter((k) => mastery(k) === 'mastered').length;
    return { c, n: cc.length, p: cc.length ? mast / cc.length : 0, due: dueCards(cc, { newLimit: 999 }).length };
  }).filter((x) => x.n).sort((a, b) => a.p - b.p), [written, cards]);

  return (
    <Page title="Statistiques" noTabs>
      <div className="stats rise">
        <div className="stat"><b>{s}🔥</b><span>{s > 1 ? 'jours de suite' : 'jour de suite'}</span></div>
        <div className="stat"><b>{acquired}/{written.length}</b><span>cours acquis</span></div>
        <div className="stat"><b>{rate == null ? '—' : `${rate} %`}</b><span>réussite QCM</span></div>
      </div>
      <div className="card">
        <b>Tes 14 derniers jours</b>
        <div className="days">{days.map((d, i) => <span key={i} className={`${d.on ? 'on' : ''} ${d.today ? 'today' : ''}`} title={d.label}>{d.label}</span>)}</div>
        <div className="hint" style={{ margin: '8px 0 0' }}>Un jour est coché dès que tu révises sur ce téléphone.</div>
      </div>
      {coming.some((x) => x.n) && (
        <div className="card">
          <b>Cartes à revoir cette semaine</b>
          <div className="coming">{coming.map((x) => <div key={x.key}><b>{x.n || ''}</b><i style={{ height: `${Math.max(3, (x.n / peak) * 64)}px`, opacity: x.n ? 1 : 0.25 }} /><span>{x.label}</span></div>)}</div>
        </div>
      )}
      <div className="card">
        <b>Flashcards · {cards.length}</b>
        <div className="meter">
          <i style={{ width: `${(100 * m.mastered) / total}%`, background: 'var(--success)' }} />
          <i style={{ width: `${(100 * m.learning) / total}%`, background: 'var(--warning)' }} />
        </div>
        <div className="legend">
          <span style={{ '--c': 'var(--success)' }}>{m.mastered} maîtrisées</span>
          <span style={{ '--c': 'var(--warning)' }}>{m.learning} en cours</span>
          <span style={{ '--c': 'var(--text-3)' }}>{m.new} nouvelles</span>
        </div>
      </div>
      {perCourse.length > 0 && (
        <Group title="À reprendre en priorité">
          {perCourse.slice(0, 8).map((x) => (
            <Row key={x.c.id} icon="layers" color={x.p > 0.7 ? '#22c55e' : x.p > 0.3 ? '#f59e0b' : '#ef4444'} title={x.c.title}
              sub={`${Math.round(x.p * 100)} % maîtrisé · ${x.due} à revoir`} onClick={() => nav.push('course', { id: x.c.id, title: x.c.title, tab: 'cartes' })} />
          ))}
        </Group>
      )}
    </Page>
  );
}
