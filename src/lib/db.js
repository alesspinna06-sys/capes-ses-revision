// Base locale IndexedDB : rapide, sans serveur, sans dépendance lourde.
import { openDB } from './idb-lite.js';
import { useEffect, useState } from 'react';
import { emitStudy } from './studyEvents.js';
import { normTerm, highlightTerm } from './terms.js';

const dbp = openDB('capes-ses', 5, {
  upgrade(db, oldVersion) {
    if (oldVersion < 1) {
      db.createObjectStore('courses', { keyPath: 'id' });
      db.createObjectStore('flashcards', { keyPath: 'id' }).createIndex('courseId', 'courseId');
      db.createObjectStore('questions', { keyPath: 'id' }).createIndex('courseId', 'courseId');
      db.createObjectStore('history', { keyPath: 'id' });
      db.createObjectStore('works', { keyPath: 'id' });   // copies : dissertations, épreuves appliquées, oraux
      db.createObjectStore('authors', { keyPath: 'id' }); // fiches auteurs / notions
    }
    if (oldVersion < 2) {
      db.createObjectStore('folders', { keyPath: 'id' });  // dossiers de cours
      db.createObjectStore('media', { keyPath: 'id' }).createIndex('courseId', 'courseId'); // schémas des documents
    }
    if (oldVersion < 3) {
      db.createObjectStore('trash', { keyPath: 'id' }); // corbeille : cours supprimés ou fusionnés (30 jours)
      db.createObjectStore('refs', { keyPath: 'id' });  // fiches de référence (tests de bilan, chiffres clés…)
      db.createObjectStore('sims', { keyPath: 'id' });  // sessions de patient simulé
    }
    if (oldVersion < 4) {
      db.createObjectStore('quest', { keyPath: 'id' }); // ancien jeu « La Quête » (retiré le 1er novembre 2026) ; store gardé car la base ne peut pas redescendre de version
    }
    if (oldVersion < 5) {
      db.createObjectStore('tombstones', { keyPath: 'id' }); // suppressions à transmettre au téléphone / au PC (synchronisation)
    }
  },
});

// --- Petit système d'abonnement : les vues se rafraîchissent après chaque écriture
const listeners = new Set();
let emitTimer = null;
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() {
  clearTimeout(emitTimer);
  emitTimer = setTimeout(() => listeners.forEach((f) => f()), 16); // regroupe les écritures rapprochées
}

/** Force le rafraîchissement des vues (après une série d'écritures silencieuses). */
export const refreshViews = () => emit();

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

// --- Suppressions mémorisées (synchronisation entre le PC et le téléphone) ------------
async function tomb(store, ids, at = Date.now()) {
  if (!ids?.length) return;
  const db = await dbp;
  const tx = db.transaction('tombstones', 'readwrite');
  ids.forEach((rid) => tx.store.put({ id: `${store}:${rid}`, store, rid, at }));
  await tx.done;
}
async function untomb(store, ids) {
  if (!ids?.length) return;
  const db = await dbp;
  const tx = db.transaction('tombstones', 'readwrite');
  ids.forEach((rid) => tx.store.delete(`${store}:${rid}`));
  await tx.done;
}

/** Hook : charge des données et se met à jour automatiquement. */
export function useDb(loader, deps = []) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let alive = true;
    const run = () => loader().then((d) => alive && setData(d)).catch(console.error);
    run();
    const un = subscribe(run);
    return () => { alive = false; un(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return data;
}

// --- Dossiers -----------------------------------------------------------------------
export const FOLDER_COLORS = ['#4f46e5', '#8b5cf6', '#ec4899', '#ef4444', '#f59e0b', '#22c55e', '#06b6d4', '#64748b'];

export async function getFolders() {
  const all = await (await dbp).getAll('folders');
  return all.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}
export async function getFolder(id) { return (await dbp).get('folders', id); }
export async function addFolder({ name, color }) {
  const now = Date.now();
  const folder = { id: uid(), name: name.trim() || 'Nouveau dossier', color: color || FOLDER_COLORS[0], createdAt: now, updatedAt: now };
  await (await dbp).put('folders', folder);
  emit();
  return folder;
}
export async function updateFolder(id, patch) {
  const db = await dbp;
  const f = await db.get('folders', id);
  if (!f) return null;
  const next = { ...f, ...patch, updatedAt: Date.now() };
  await db.put('folders', next);
  emit();
  return next;
}
/** Supprimer un dossier ne supprime pas ses cours : ils reviennent à la racine. */
export async function deleteFolder(id) {
  const db = await dbp;
  const linked = (await db.getAll('courses')).filter((c) => c.folderId === id);
  for (const c of linked) await db.put('courses', { ...c, folderId: null, updatedAt: Date.now() });
  await db.delete('folders', id);
  await tomb('folders', [id]);
  emit();
}

/**
 * Fusionne plusieurs cours dans `targetId`. Rien n'est perdu : les textes sont mis bout à bout,
 * les flashcards (avec leur progression), les QCM, les images et l'historique passent au cours cible.
 * Les flashcards et questions en double (même recto, même énoncé) ne sont gardées qu'une fois. Les autres cours sont supprimés.
 */
export async function mergeCourses(targetId, otherIds) {
  const db = await dbp;
  const target = await db.get('courses', targetId);
  const others = (await Promise.all(otherIds.filter((id) => id !== targetId).map((id) => db.get('courses', id)))).filter(Boolean);
  if (!target || !others.length) return null;
  const all = [target, ...others];
  const key = (t = '') => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

  const seenTerms = new Set();
  const keyTerms = all.flatMap((c) => c.keyTerms || []).filter((k) => {
    const t = key(k.term);
    if (!t || seenTerms.has(t)) return false;
    seenTerms.add(t);
    return true;
  });
  let nextId = 1001;
  const generated = all.flatMap((c) => (c.diagrams || []).filter((d) => d.generated)).map((d) => ({ ...d, id: nextId++ }));

  const tx = db.transaction(['courses', 'flashcards', 'questions', 'media', 'history', 'trash'], 'readwrite');
  // Copie de sécurité : la fusion peut être annulée depuis la corbeille pendant 30 jours
  const bundles = [];
  for (const c of all) bundles.push(await bundleOf(tx, c.id));
  tx.objectStore('trash').put({
    id: uid(), kind: 'merge', targetId, deletedAt: Date.now(),
    title: `Fusion de ${all.length} cours : ${all.map((c) => c.title).join(' + ')}`, bundles,
  });
  // Doublons : même recto de flashcard, ou même énoncé de question
  const seen = {
    flashcards: new Set((await tx.objectStore('flashcards').index('courseId').getAll(targetId)).map((c) => key(c.front))),
    questions: new Set((await tx.objectStore('questions').index('courseId').getAll(targetId)).map((q) => key(q.question))),
  };
  const otherSet = new Set(others.map((o) => o.id));
  for (const o of others) {
    for (const store of ['flashcards', 'questions', 'media']) {
      const items = await tx.objectStore(store).index('courseId').getAll(o.id);
      for (const it of items) {
        if (seen[store]) {
          const k = key(store === 'flashcards' ? it.front : it.question);
          if (seen[store].has(k)) { tx.objectStore(store).delete(it.id); continue; }
          seen[store].add(k);
        }
        tx.objectStore(store).put({ ...it, courseId: targetId });
      }
    }
    tx.objectStore('courses').delete(o.id);
  }
  for (const h of await tx.objectStore('history').getAll()) {
    if (otherSet.has(h.courseId)) tx.objectStore('history').put({ ...h, courseId: targetId });
  }
  const merged = {
    ...target,
    text: all.map((c) => `# ${c.title}\n\n${(c.text || '').trim()}`).join('\n\n---\n\n'),
    keyTerms,
    diagrams: [...(target.diagrams || []).filter((d) => !d.generated), ...generated],
    sourceName: `Fusion de ${all.length} cours`,
    mergedFrom: [...(target.mergedFrom || []), ...others.map((o) => ({ id: o.id, title: o.title, sourceName: o.sourceName || '' }))],
    mediaCount: all.reduce((n, c) => n + (c.mediaCount || 0), 0),
    titleLocked: false,
    updatedAt: Date.now(),
  };
  tx.objectStore('courses').put(merged);
  await tx.done;
  await tomb('courses', others.map((o) => o.id));
  emit();
  return merged;
}

// --- Médias : schémas et pages des documents d'origine (envoyés à l'IA pour la fiche) --
export async function getMedia(courseId) {
  return (await dbp).getAllFromIndex('media', 'courseId', courseId);
}
export async function addMedia(courseId, list) {
  if (!list?.length) return;
  const db = await dbp;
  const tx = db.transaction('media', 'readwrite');
  list.forEach((m) => tx.store.put({ id: uid(), courseId, ...m }));
  await tx.done;
}
/** Remplace les médias d'un cours (ajout des schémas à un cours déjà importé). */
export async function replaceMedia(courseId, list) {
  const db = await dbp;
  const tx = db.transaction('media', 'readwrite');
  const keys = await tx.store.index('courseId').getAllKeys(courseId);
  keys.forEach((k) => tx.store.delete(k));
  list.forEach((m) => tx.store.put({ id: uid(), courseId, ...m }));
  await tx.done;
  await updateCourse(courseId, { mediaCount: list.length });
}

// --- Cours ------------------------------------------------------------------------
export async function getCourses() {
  const all = await (await dbp).getAll('courses');
  return all.sort((a, b) => b.createdAt - a.createdAt);
}
export async function getCourse(id) { return (await dbp).get('courses', id); }
export async function addCourse(data) {
  const now = Date.now();
  const course = {
    id: uid(), title: 'Nouveau cours', subject: '', text: '', summary: '', keyTerms: [], diagrams: [],
    folderId: null, sourceType: 'text', sourceName: '', status: 'idle', error: '', createdAt: now, updatedAt: now, ...data,
  };
  await (await dbp).put('courses', course);
  emit();
  return course;
}
export async function updateCourse(id, patch) {
  const db = await dbp;
  const c = await db.get('courses', id);
  if (!c) return null;
  const next = { ...c, ...patch, updatedAt: Date.now() };
  await db.put('courses', next);
  emit();
  return next;
}
/** Copie complète d'un cours (pour la corbeille). */
async function bundleOf(tx, id) {
  const bundle = { course: await tx.objectStore('courses').get(id) };
  for (const store of ['flashcards', 'questions', 'media']) bundle[store] = await tx.objectStore(store).index('courseId').getAll(id);
  return bundle;
}
async function removeCourseIn(tx, id) {
  tx.objectStore('courses').delete(id);
  for (const store of ['flashcards', 'questions', 'media']) {
    const keys = await tx.objectStore(store).index('courseId').getAllKeys(id);
    keys.forEach((k) => tx.objectStore(store).delete(k));
  }
}
/** Supprime un cours : il part dans la corbeille (récupérable 30 jours), avec ses cartes, QCM et schémas. */
export async function deleteCourse(id, opts = {}) {
  const db = await dbp;
  const tx = db.transaction(['courses', 'flashcards', 'questions', 'media', 'trash'], 'readwrite');
  const bundle = await bundleOf(tx, id);
  if (bundle.course) {
    tx.objectStore('trash').put({ id: uid(), kind: 'course', title: bundle.course.title, deletedAt: Date.now(), bundles: [bundle] });
    await removeCourseIn(tx, id);
  }
  await tx.done;
  if (opts.tombstone !== false) await tomb('courses', [id]);
  emit();
}

// --- Corbeille ---------------------------------------------------------------------
export const TRASH_DAYS = 30;
export async function getTrash() {
  const all = await (await dbp).getAll('trash');
  return all.sort((a, b) => b.deletedAt - a.deletedAt);
}
/** Restaure un élément de la corbeille. Pour une fusion : le cours fusionné est remplacé par les cours d'origine. */
export async function restoreTrash(entryId) {
  const db = await dbp;
  const entry = await db.get('trash', entryId);
  if (!entry) return;
  const tx = db.transaction(['courses', 'flashcards', 'questions', 'media', 'trash'], 'readwrite');
  if (entry.kind === 'merge' && entry.targetId) await removeCourseIn(tx, entry.targetId);
  const back = [];
  for (const b of entry.bundles || []) {
    if (!b.course) continue;
    back.push(b.course.id);
    tx.objectStore('courses').put({ ...b.course, updatedAt: Date.now() }); // plus récent que la suppression : il revient aussi sur l'autre appareil
    for (const store of ['flashcards', 'questions', 'media']) (b[store] || []).forEach((it) => tx.objectStore(store).put(it));
  }
  tx.objectStore('trash').delete(entryId);
  await tx.done;
  await untomb('courses', back);
  if (entry.kind === 'merge' && entry.targetId) await tomb('courses', [entry.targetId]);
  emit();
}
export async function deleteTrash(entryId) { await (await dbp).delete('trash', entryId); emit(); }
export async function emptyTrash() {
  const db = await dbp;
  const tx = db.transaction('trash', 'readwrite');
  await tx.store.clear();
  await tx.done;
  emit();
}
/** Vide automatiquement ce qui est dans la corbeille depuis plus de 30 jours. */
export async function purgeTrash() {
  const limit = Date.now() - TRASH_DAYS * 86400000;
  const old = (await getTrash()).filter((e) => e.deletedAt < limit);
  for (const e of old) await (await dbp).delete('trash', e.id);
  if (old.length) emit();
}

// --- Fiches de référence (tests de bilan, chiffres clés…) et sessions -------------
export async function getRefs(kind) {
  const all = await (await dbp).getAll('refs');
  return (kind ? all.filter((r) => r.kind === kind) : all).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'fr'));
}
export async function putRef(r) { await (await dbp).put('refs', { updatedAt: Date.now(), ...r }); emit(); return r; }
export async function putRefs(list) {
  const db = await dbp;
  const tx = db.transaction('refs', 'readwrite');
  list.forEach((r) => tx.store.put(r));
  await tx.done;
  emit();
}
export async function deleteRef(id) { await (await dbp).delete('refs', id); emit(); }
export async function getSims() {
  const all = await (await dbp).getAll('sims');
  return all.sort((a, b) => b.createdAt - a.createdAt);
}
export async function getSim(id) { return (await dbp).get('sims', id); }
export async function putSim(x) { await (await dbp).put('sims', { ...x, updatedAt: Date.now() }); emit(); return x; }
export async function deleteSim(id) { await (await dbp).delete('sims', id); emit(); }

// --- Flashcards -------------------------------------------------------------------
export async function getCards(courseId) {
  const db = await dbp;
  return courseId ? db.getAllFromIndex('flashcards', 'courseId', courseId) : db.getAll('flashcards');
}
export async function addCards(cards) {
  const db = await dbp;
  const tx = db.transaction('flashcards', 'readwrite');
  cards.forEach((c) => tx.store.put(c));
  await tx.done;
  emit();
}
export async function getCard(id) { return (await dbp).get('flashcards', id); }
export async function putCard(card, { silent = false } = {}) {
  await (await dbp).put('flashcards', card);
  if (!silent) emit();
}
export async function deleteCard(id) { await (await dbp).delete('flashcards', id); await tomb('flashcards', [id]); emit(); }

// --- Questions (QCM & études de documents) ----------------------------------------------
export async function getQuestions(courseId) {
  const db = await dbp;
  return courseId ? db.getAllFromIndex('questions', 'courseId', courseId) : db.getAll('questions');
}
export async function addQuestions(list) {
  const db = await dbp;
  const tx = db.transaction('questions', 'readwrite');
  list.forEach((q) => tx.store.put(q));
  await tx.done;
  emit();
}
export async function putQuestion(q, { silent = false } = {}) {
  await (await dbp).put('questions', q);
  if (!silent) emit();
}
export async function deleteQuestion(id) { await (await dbp).delete('questions', id); await tomb('questions', [id]); emit(); }

// --- Historique ---------------------------------------------------------------------
export async function addHistory(entry) {
  await (await dbp).put('history', { id: uid(), date: Date.now(), ...entry });
  emit();
}
export async function getHistory() {
  const all = await (await dbp).getAll('history');
  return all.sort((a, b) => b.date - a.date);
}

// --- Travaux (copies écrites, oraux) & fiches auteurs -----------------------------
export async function getWorks(type) {
  const all = await (await dbp).getAll('works');
  return all.filter((w) => !type || w.type === type).sort((a, b) => b.createdAt - a.createdAt);
}
export async function getWork(id) { return (await dbp).get('works', id); }
export async function putWork(w) { await (await dbp).put('works', { updatedAt: Date.now(), ...w }); emit(); return w; }
export async function deleteWork(id) { await (await dbp).delete('works', id); emit(); }
export async function getAuthors() {
  const all = await (await dbp).getAll('authors');
  return all.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}
export async function putAuthor(a) { await (await dbp).put('authors', a); emit(); return a; }
export async function deleteAuthor(id) { await (await dbp).delete('authors', id); emit(); }

// --- Temps passé (un enregistrement par jour dans « history », type « time ») ---------------
const addTo = (o = {}, add = {}) => { Object.entries(add).forEach(([k, v]) => { o[k] = (o[k] || 0) + v; }); return o; };
export async function addTime(day, delta) {
  const db = await dbp;
  const id = `time-${day}`;
  const cur = (await db.get('history', id)) || { id, type: 'time', day, date: new Date(`${day}T12:00:00`).getTime(), total: 0, byCourse: {}, byView: {}, byTab: {} };
  await db.put('history', {
    ...cur,
    total: cur.total + (delta.total || 0),
    byCourse: addTo(cur.byCourse, delta.byCourse),
    byView: addTo(cur.byView, delta.byView),
    byTab: addTo(cur.byTab, delta.byTab),
  });
  // pas d'emit() : écrire toutes les 30 s ne doit pas redessiner les écrans
}
export async function getTimes() {
  const all = await (await dbp).getAll('history');
  return all.filter((h) => h.type === 'time').sort((a, b) => a.day.localeCompare(b.day));
}
export async function clearTimes() {
  const db = await dbp;
  for (const h of await db.getAll('history')) if (h.type === 'time') await db.delete('history', h.id);
  emit();
}
/** Coche / décoche un cours « acquis ». */
export async function setAcquired(id, acquired) {
  const before = await getCourse(id);
  const r = await updateCourse(id, { acquired: !!acquired, acquiredAt: acquired ? Date.now() : null });
  if (acquired && !before?.acquired) emitStudy('acquired', { courseId: id });
  return r;
}

// --- Sauvegarde / restauration ---------------------------------------------------
const STORES = ['folders', 'courses', 'media', 'flashcards', 'questions', 'history', 'works', 'authors', 'refs', 'sims'];
export async function exportAll() {
  const db = await dbp;
  const out = { app: 'capes-ses', version: 2, exportedAt: new Date().toISOString() };
  for (const s of STORES) out[s] = await db.getAll(s);
  return out;
}
export async function importAll(data, { replace = false } = {}) {
  if (data?.app !== 'capes-ses') throw new Error("Ce fichier n'est pas une sauvegarde CAPES SES.");
  const db = await dbp;
  const stores = STORES;
  const tx = db.transaction(stores, 'readwrite');
  for (const s of stores) {
    if (replace) await tx.objectStore(s).clear();
    for (const item of data[s] || []) tx.objectStore(s).put(item);
  }
  await tx.done;
  emit();
}
export async function clearAll() {
  await emptyTrash();
  const db = await dbp;
  const stores = STORES;
  const tx = db.transaction(stores, 'readwrite');
  stores.forEach((s) => tx.objectStore(s).clear());
  await tx.done;
  emit();
}

// --- Synchronisation PC ↔ téléphone ------------------------------------------------------
// Chaque élément porte sa date de dernière modification (updatedAt, ou la dernière révision d'une carte / question) ;
// à la fusion, le plus récent gagne. Les suppressions voyagent sous forme de « tombstones ».
export const SYNC_STORES = ['folders', 'courses', 'flashcards', 'questions'];
export const modTime = (r) => Math.max(r?.updatedAt || 0, r?.createdAt || 0, r?.srs?.last || 0, r?.stats?.last || 0);

/** Tout ce qui a changé depuis `since` (horloge de cet appareil), prêt à être envoyé. */
export async function syncSnapshot(since = 0) {
  const db = await dbp;
  const out = {};
  for (const s of SYNC_STORES) out[s] = (await db.getAll(s)).filter((r) => modTime(r) > since);
  // Images des cours pas encore rédigés (photos prises sur le téléphone : l'IA du PC en a besoin)
  const pending = new Set(out.courses.filter((c) => !c.summary).map((c) => c.id));
  out.media = pending.size ? (await db.getAll('media')).filter((m) => pending.has(m.courseId)) : [];
  out.tombstones = (await db.getAll('tombstones')).filter((t) => t.at > since);
  return out;
}

/** Décale les dates de modification d'un lot (horloges différentes entre le PC et le téléphone). */
export function shiftTimes(data = {}, delta = 0) {
  if (!delta) return data;
  const sh = (v) => (v ? v + delta : v);
  const out = { ...data };
  for (const s of [...SYNC_STORES, 'media']) {
    if (!Array.isArray(data[s])) continue;
    out[s] = data[s].map((r) => {
      if (!r) return r;
      const x = { ...r, updatedAt: sh(r.updatedAt), createdAt: sh(r.createdAt) };
      if (r.srs?.last) x.srs = { ...r.srs, last: r.srs.last + delta };
      if (r.stats?.last) x.stats = { ...r.stats, last: r.stats.last + delta };
      return x;
    });
  }
  if (Array.isArray(data.tombstones)) out.tombstones = data.tombstones.map((t) => (t ? { ...t, at: t.at + delta } : t));
  return out;
}

const unionBy = (a = [], b = [], key) => {
  const seen = new Set(a.map(key));
  return [...a, ...b.filter((x) => x && !seen.has(key(x)))];
};
/**
 * Un cours modifié des deux côtés depuis la dernière synchronisation : on part de la version la plus récente
 * et on garde ce que l'autre a ajouté (mots du glossaire, marque-pages, repères, cours acquis, texte rédigé).
 */
export function mergeCourse(a, b) {
  const [newer, older] = modTime(a) >= modTime(b) ? [a, b] : [b, a];
  const m = { ...newer };
  const nk = (t) => normTerm(t?.term || '');
  m.keyTerms = unionBy(newer.keyTerms || [], (older.keyTerms || []).filter((t) => t?.manual), nk);
  // Mot ajouté de l'autre côté : surligné aussi dans le texte gardé
  for (const t of (older.keyTerms || []).filter((x) => x?.manual && !(newer.keyTerms || []).some((y) => nk(y) === nk(x)))) {
    if (m.summary) m.summary = highlightTerm(m.summary, t.term);
  }
  m.marks = unionBy(newer.marks || [], older.marks || [], (x) => x?.id);
  m.reperes = unionBy(newer.reperes || [], older.reperes || [], (x) => x?.id);
  if (!m.summary && older.summary) { m.summary = older.summary; m.diagrams = older.diagrams; m.status = older.status; }
  if (!m.synthesis && older.synthesis) { m.synthesis = older.synthesis; m.synthesisAt = older.synthesisAt; }
  if ((older.acquiredAt || 0) > (newer.acquiredAt || 0)) { m.acquired = older.acquired; m.acquiredAt = older.acquiredAt; }
  if ((older.podcast?.at || 0) > (newer.podcast?.at || 0)) m.podcast = older.podcast;
  if (!m.marks.length) delete m.marks;
  if (!m.reperes.length) delete m.reperes;
  return m;
}

/**
 * Applique les changements reçus de l'autre appareil. Renvoie le nombre d'éléments ajoutés, mis à jour et supprimés.
 * `opts.since` (horloge de cet appareil) : un cours modifié ici depuis la dernière synchronisation ET reçu modifié est fusionné.
 */
export async function syncApply(data = {}, opts = {}) {
  const db = await dbp;
  const n = { added: 0, updated: 0, deleted: 0, newCourses: [] };
  const tombs = new Map((await db.getAll('tombstones')).map((t) => [t.id, t]));
  for (const s of SYNC_STORES) {
    const list = data[s] || [];
    if (!list.length) continue;
    const tx = db.transaction(s, 'readwrite');
    for (const r of list) {
      if (!r || !r.id) continue;
      const t = tombs.get(`${s}:${r.id}`);
      if (t && t.at >= modTime(r)) continue; // supprimé ici après sa dernière modification là-bas
      const local = await tx.store.get(r.id);
      if (!local) { tx.store.put(r); n.added += 1; if (s === 'courses') n.newCourses.push(r.id); }
      else if (s === 'courses' && opts.since != null && modTime(local) > opts.since && modTime(local) !== modTime(r)) {
        // Modifié des deux côtés : fusion, datée de maintenant pour repartir vers l'autre appareil
        tx.store.put({ ...mergeCourse(local, r), updatedAt: Date.now() }); n.updated += 1; n.merged = (n.merged || 0) + 1;
      } else if (modTime(r) > modTime(local)) { tx.store.put(r); n.updated += 1; }
    }
    await tx.done;
  }
  if (data.media?.length) {
    const tx = db.transaction('media', 'readwrite');
    for (const m of data.media) if (m?.id && !(await tx.store.get(m.id))) tx.store.put(m);
    await tx.done;
  }
  for (const t of data.tombstones || []) {
    if (!t?.store || !SYNC_STORES.includes(t.store) || !t.rid) continue;
    const local = await db.get(t.store, t.rid);
    if (local && modTime(local) <= t.at) {
      if (t.store === 'courses') await deleteCourse(t.rid, { tombstone: false }); // part dans la corbeille : récupérable 30 jours
      else await db.delete(t.store, t.rid);
      n.deleted += 1;
    }
    const known = tombs.get(t.id);
    if (!known || known.at < t.at) await db.put('tombstones', { id: `${t.store}:${t.rid}`, store: t.store, rid: t.rid, at: t.at });
  }
  emit();
  return n;
}

/**
 * Changements depuis `since`, découpés en paquets d'environ `budget` caractères (images comprises),
 * pour que la première synchronisation d'une grosse bibliothèque ne passe pas en un seul bloc.
 * `page` = numéro du paquet ; renvoie { changes, next } (next = null quand c'est fini).
 */
let snapshot = null; // photo prise au premier paquet : une modification faite entre deux paquets ne décale rien
export async function syncSnapshotPage(since = 0, page = 0, budget = 6e6) {
  if (page === 0 || !snapshot || snapshot.since !== since) {
    const all = await syncSnapshot(since);
    const pages = [[]]; let size = 0;
    for (const s of [...SYNC_STORES, 'media', 'tombstones']) for (const r of all[s] || []) {
      const n = JSON.stringify(r).length;
      if (size && size + n > budget) { pages.push([]); size = 0; }
      pages[pages.length - 1].push([s, r]); size += n;
    }
    snapshot = { since, pages };
  }
  const { pages } = snapshot;
  const changes = {};
  for (const s of [...SYNC_STORES, 'media', 'tombstones']) changes[s] = [];
  for (const [s, r] of pages[page] || []) changes[s].push(r);
  const next = page + 1 < pages.length ? page + 1 : null;
  const total = pages.length;
  if (next == null) snapshot = null;
  return { changes, next, pages: total };
}
