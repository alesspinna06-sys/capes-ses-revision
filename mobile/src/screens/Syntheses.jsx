import { useMemo, useState } from 'react';
import Icon from '../../../src/components/Icon.jsx';
import { getCourses, getFolders, useDb } from '../../../src/lib/db.js';
import { Page, useNav } from '../nav.jsx';
import { Group, Row } from '../ui.jsx';

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const words = (s) => (String(s || '').match(/\S+/g) || []).length;

/** Toutes les synthèses, rangées comme sur le PC : par dossier, sinon par catégorie. */
export default function Syntheses() {
  const nav = useNav();
  const courses = useDb(getCourses, []) || [];
  const folders = useDb(getFolders, []) || [];
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const fById = new Map(folders.map((f) => [f.id, f]));
    const map = new Map();
    for (const c of courses) {
      if (!c.synthesis || (q && !norm(`${c.title} ${c.subject} ${c.synthesis}`).includes(norm(q)))) continue;
      const f = c.folderId && fById.get(c.folderId);
      const key = f ? `f:${f.id}` : `s:${c.subject || ''}`;
      if (!map.has(key)) map.set(key, { key, name: f ? f.name : c.subject || 'Sans dossier', color: f?.color, items: [] });
      map.get(key).items.push(c);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [courses, folders, q]);
  const n = courses.filter((c) => c.synthesis).length;

  return (
    <Page title="Synthèses" sub={n ? `${n} synthèse${n > 1 ? 's' : ''} : l'essentiel de chaque cours` : undefined}>
      {n > 4 && <label className="m-search"><Icon name="search" size={17} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher dans les synthèses" type="search" /></label>}
      {!n && <div className="empty"><div className="em">📄</div>Aucune synthèse pour l'instant. Elles sont créées avec les cours, sur le PC.</div>}
      {groups.map((g) => (
        <Group key={g.key} title={`${g.name} · ${g.items.length}`} color={g.color}>
          {g.items.map((c) => (
            <Row key={c.id} icon="file" color={g.color || undefined} title={c.title}
              sub={`≈ ${Math.max(1, Math.round(words(c.synthesis) / 200))} min de lecture`}
              onClick={() => nav.push('course', { id: c.id, title: c.title, tab: 'synthese' })} />
          ))}
        </Group>
      ))}
    </Page>
  );
}
