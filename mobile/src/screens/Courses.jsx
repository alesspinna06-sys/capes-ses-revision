import { useMemo, useState } from 'react';
import Icon from '../../../src/components/Icon.jsx';
import { getCourses, getFolders, useDb } from '../../../src/lib/db.js';
import { Page, useNav } from '../nav.jsx';
import { Group, Row, useToast } from '../ui.jsx';
import { syncNow, useSync } from '../sync.js';

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const words = (s) => (String(s || '').match(/\S+/g) || []).length;

export default function Courses({ goTab }) {
  const nav = useNav();
  const toast = useToast();
  const sync = useSync();
  const courses = useDb(getCourses, []) || [];
  const folders = useDb(getFolders, []) || [];
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');

  const groups = useMemo(() => {
    const fById = new Map(folders.map((f) => [f.id, f]));
    const list = courses.filter((c) => {
      if (filter === 'todo' && c.acquired) return false;
      if (filter === 'done' && !c.acquired) return false;
      if (filter.startsWith('f:') && c.folderId !== filter.slice(2)) return false;
      return !q || norm(`${c.title} ${c.subject}`).includes(norm(q));
    });
    const map = new Map();
    for (const c of list) {
      const f = c.folderId && fById.get(c.folderId);
      const key = f ? `f:${f.id}` : `s:${c.subject || ''}`;
      if (!map.has(key)) map.set(key, { key, name: f ? f.name : c.subject || 'Sans dossier', color: f?.color || null, items: [] });
      map.get(key).items.push(c);
    }
    return [...map.values()].sort((a, b) => (a.key.startsWith('f:') === b.key.startsWith('f:') ? a.name.localeCompare(b.name, 'fr') : a.key.startsWith('f:') ? -1 : 1));
  }, [courses, folders, q, filter]);

  const refresh = sync.pair ? async () => { try { await syncNow(); } catch (e) { toast({ type: 'error', text: e.message }); } } : undefined;

  return (
    <Page title="Cours" onRefresh={refresh}
      right={<button className="nav-btn" onClick={() => nav.push('add', { title: 'Ajouter un cours' })} aria-label="Ajouter un cours"><Icon name="plus" size={24} /></button>}>
      <label className="m-search"><Icon name="search" size={17} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher un cours" type="search" /></label>
      <div className="chips">
        {[['all', 'Tous'], ['todo', 'À réviser'], ['done', 'Acquis']].map(([v, l]) => (
          <button key={v} className={`mchip ${filter === v ? 'on' : ''}`} onClick={() => setFilter(v)}>{l}</button>
        ))}
        {folders.map((f) => (
          <button key={f.id} className={`mchip ${filter === `f:${f.id}` ? 'on' : ''}`} onClick={() => setFilter(filter === `f:${f.id}` ? 'all' : `f:${f.id}`)}>
            <i style={{ background: f.color }} />{f.name}
          </button>
        ))}
      </div>

      {!courses.length && (
        <div className="empty">
          <div className="em">📚</div>
          <p>Aucun cours sur ce téléphone pour l'instant.</p>
          {!sync.pair && <button className="mbtn soft" onClick={() => nav.push('pair', { title: 'Associer au PC' })}><Icon name="phone" size={18} /> Récupérer mes cours du PC</button>}
        </div>
      )}
      {courses.length > 0 && !groups.length && <div className="empty"><div className="em">🔍</div>Aucun cours ne correspond.</div>}

      {groups.map((g) => (
        <Group key={g.key} title={`${g.name} · ${g.items.length}`} color={g.color}>
          {g.items.map((c) => (
            <Row key={c.id} icon={c.acquired ? 'check' : c.summary ? 'book' : 'sparkles'} color={c.acquired ? '#22c55e' : c.summary ? g.color || undefined : '#8b5cf6'}
              title={c.title}
              sub={c.summary ? `≈ ${Math.max(1, Math.round(words(c.summary) / 200))} min de lecture${c.synthesis ? ' · synthèse' : ''}${c.podcast ? ' · podcast' : ''}` : c.status === 'generating' ? 'Rédaction en cours…' : c.status === 'error' ? `Échec : ${c.error || 'à relancer'}` : c.genOnPc ? 'Sera rédigé par le PC' : 'Pas encore rédigé'}
              onClick={() => nav.push('course', { id: c.id, title: c.title })} />
          ))}
        </Group>
      ))}
    </Page>
  );
}
