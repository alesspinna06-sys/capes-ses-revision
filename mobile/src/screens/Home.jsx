import { useMemo } from 'react';
import Icon from '../../../src/components/Icon.jsx';
import { getCourses, getCards, useDb } from '../../../src/lib/db.js';
import { dueCards } from '../../../src/lib/pick.js';
import { streak } from '../../../src/lib/srs.js';
import { lastRead } from '../../../src/lib/readPos.js';
import { useJobs } from '../../../src/lib/jobs.js';
import { Page, useNav } from '../nav.jsx';
import { Group, Row, useToast, plural, ago } from '../ui.jsx';
import { syncNow, useSync } from '../sync.js';

const hello = () => { const h = new Date().getHours(); return h < 5 ? 'Bonne nuit' : h < 18 ? 'Bonjour' : 'Bonsoir'; };

export default function Home({ goTab }) {
  const nav = useNav();
  const toast = useToast();
  const courses = useDb(getCourses, []) || [];
  const cards = useDb(() => getCards(), []) || [];
  const jobs = useJobs();
  const sync = useSync();
  const due = useMemo(() => dueCards(cards, { newLimit: 20 }), [cards]);
  const resume = useMemo(() => lastRead(courses.filter((c) => c.summary)), [courses]);
  const pending = courses.filter((c) => !c.summary);
  const acquired = courses.filter((c) => c.acquired).length;
  const s = streak();
  const date = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

  const doSync = async () => {
    try {
      const r = await syncNow();
      toast({ type: 'success', text: r.received || r.sent ? `Synchronisé : ${plural(r.received, 'élément reçu', 'éléments reçus')}, ${plural(r.sent, 'envoyé')}.` : 'Tout est déjà à jour.' });
    } catch (e) { toast({ type: 'error', text: e.message }); }
  };

  return (
    <Page title={hello()} sub={date.charAt(0).toUpperCase() + date.slice(1)} onRefresh={sync.pair ? doSync : undefined}
      right={<><button className="nav-btn" onClick={() => nav.push('search', { title: 'Rechercher' })} aria-label="Rechercher partout"><Icon name="search" size={22} /></button><button className="nav-btn" onClick={() => nav.push('add', { title: 'Ajouter un cours' })} aria-label="Ajouter un cours"><Icon name="plus" size={24} /></button></>}>
      <div className="rise">
        <div className="hero">
          <div className="big">{due.length}</div>
          <div className="lbl">{due.length ? `${due.length > 1 ? 'cartes' : 'carte'} à revoir aujourd'hui` : 'Aucune carte à revoir : bravo !'}</div>
          <button className="hbtn" disabled={!due.length} onClick={() => nav.push('flash', { title: 'Révision du jour', cardIds: due.map((c) => c.id) })}>
            <Icon name="play" size={16} /> {due.length ? 'Commencer' : 'Rien pour le moment'}
          </button>
        </div>

        <div className="stats" role="button" onClick={() => nav.push('stats', { title: 'Statistiques' })}>
          <div className="stat"><b>{s}🔥</b><span>{s > 1 ? 'jours de suite' : 'jour de suite'}</span></div>
          <div className="stat"><b>{courses.filter((c) => c.summary).length}</b><span>cours</span></div>
          <div className="stat"><b>{acquired}</b><span>{acquired > 1 ? 'acquis' : 'acquis'}</span></div>
        </div>

        {resume && (
          <Group title="Continuer la lecture">
            <Row icon="book" title={resume.course.title} sub={`${Math.round(resume.pos.ratio * 100)} % lu${resume.pos.headingText ? ` · ${resume.pos.headingText}` : ''}`}
              onClick={() => nav.push('course', { id: resume.course.id, title: resume.course.title })} />
          </Group>
        )}

        {pending.length > 0 && (
          <Group title="En cours de rédaction">
            {pending.slice(0, 5).map((c) => {
              const j = jobs.get(c.id);
              return (
                <Row key={c.id} icon="sparkles" color="#8b5cf6" title={c.title}
                  sub={j ? j.label : c.status === 'error' ? `Échec : ${c.error || 'à relancer'}` : c.genOnPc ? 'Sera rédigé par le PC à la prochaine synchronisation' : 'En attente'}
                  onClick={() => nav.push('course', { id: c.id, title: c.title })} />
              );
            })}
          </Group>
        )}

        <Group title="Synchronisation avec le PC">
          {sync.pair ? (
            <Row icon="refresh" color="#0ea5e9" title={sync.busy ? sync.progress?.label || 'Synchronisation…' : 'Synchroniser maintenant'}
              sub={sync.error ? sync.error : `${sync.pair.host || 'PC'} · ${ago(sync.pair.lastAt)}`}
              onClick={sync.busy ? undefined : doSync} chevron={false} end={sync.busy ? <span className="spin-sm" /> : null} />
          ) : (
            <Row icon="phone" color="#0ea5e9" title="Associer l'app à ton PC" sub="Pour retrouver tous tes cours ici et partager tes révisions" onClick={() => nav.push('pair', { title: 'Associer au PC' })} />
          )}
        </Group>
      </div>
    </Page>
  );
}
