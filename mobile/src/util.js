// Petits outils communs aux écrans de l'app Android.

/** Texte comparable : sans accents ni majuscules. */
export const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Range les cours par dossier, sinon par catégorie (matière) — comme sur le PC. Dossiers d'abord. */
export function groupCourses(list, folders) {
  const fById = new Map((folders || []).map((f) => [f.id, f]));
  const map = new Map();
  for (const c of list) {
    const f = c.folderId && fById.get(c.folderId);
    const key = f ? `f:${f.id}` : `s:${c.subject || ''}`;
    if (!map.has(key)) map.set(key, { key, name: f ? f.name : c.subject || 'Sans dossier', color: f?.color || null, items: [] });
    map.get(key).items.push(c);
  }
  return [...map.values()].sort((a, b) => (a.key.startsWith('f:') === b.key.startsWith('f:') ? a.name.localeCompare(b.name, 'fr') : a.key.startsWith('f:') ? -1 : 1));
}

/** Date du jour (AAAA-MM-JJ) dans le fuseau du téléphone. */
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
