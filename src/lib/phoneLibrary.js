// Réponses aux demandes du téléphone (Réglages › Téléphone) : liste des cours et contenu d'un cours.
// Le HTML vient de renderMarkdown (texte échappé) ; les schémas sont des images (SVG nettoyé ou photo).
import { api } from './bridge.js';
import { getCourses, getCourse, getFolders, getMedia, updateCourse, syncApply, syncSnapshot, syncSnapshotPage } from './db.js';
import { ocrImages, ocrPdf } from './ai.js';
import { enqueue } from './jobs.js';
import { renderMarkdown } from './markdown.js';
import { svgSrc } from '../components/Markdown.jsx';

const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const words = (s) => (String(s || '').match(/\S+/g) || []).length;

function figure(d) {
  if (!d) return '';
  let src = '';
  if (d.image && /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(d.image)) src = d.image;
  else if (d.svg) src = svgSrc(d.svg);
  if (!src) return '';
  return `<figure><img src="${esc(src)}" alt="${esc(d.title)}" loading="lazy">${d.title ? `<figcaption>${esc(d.title)}</figcaption>` : ''}</figure>`;
}

/** Cours mis en forme pour le téléphone, schémas compris (même découpage que Markdown.jsx). */
export function courseHtml(md = '', diagrams = []) {
  const byId = new Map((diagrams || []).map((d) => [Number(d.id), d]));
  const placed = new Set();
  let out = '';
  String(md).split(/[ \t]*(?:[-*•][ \t]+)?\[\[schema:(\d+)\]\][ \t]*/).forEach((chunk, i) => {
    if (i % 2 === 1) { placed.add(Number(chunk)); out += figure(byId.get(Number(chunk))); }
    else if (chunk.trim()) out += renderMarkdown(chunk).replace(/ tabindex="0"/g, '');
  });
  (diagrams || []).forEach((d) => { if (!placed.has(Number(d.id))) out += figure(d); });
  return out;
}

const podcastInfo = (c) => (c.podcast ? { title: c.podcast.title || c.title, seconds: c.podcast.seconds || 0, at: c.podcast.at || 0 } : null);

export async function answer(type, payload) {
  if (type === 'list') {
    const [courses, folders] = await Promise.all([getCourses(), getFolders()]);
    return {
      folders: folders.map((f) => ({ id: f.id, name: f.name, color: f.color })),
      courses: courses
        .filter((c) => c.summary)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .map((c) => ({
          id: c.id, title: c.title, subject: c.subject || '', folderId: c.folderId || null,
          hasSynthesis: !!c.synthesis, minutes: Math.max(1, Math.round(words(c.summary) / 200)), podcast: podcastInfo(c),
        })),
    };
  }
  if (type === 'course') {
    const c = await getCourse(payload && payload.id);
    if (!c || !c.summary) return null;
    return {
      id: c.id, title: c.title, subject: c.subject || '',
      html: courseHtml(c.summary, c.diagrams),
      synthesisHtml: c.synthesis ? courseHtml(c.synthesis, []) : '',
      podcast: podcastInfo(c),
    };
  }
  if (type === 'sync' && payload?.phase === 'push') {
    // App Android (1.13+) : ses changements arrivent par paquets, déjà remis à l'heure du PC ;
    // un cours modifié des deux côtés depuis la dernière synchronisation est fusionné.
    const p = payload;
    const applied = await syncApply(p.changes || {}, { since: Math.max(0, Number(p.since) || 0) });
    const asked = (p.changes?.courses || []).map((c) => c && c.id).filter(Boolean);
    writeForPhone(asked).catch((e) => console.warn('Cours du téléphone :', e));
    return { ok: true, applied };
  }
  if (type === 'sync' && payload?.phase === 'pull') {
    const p = payload;
    const now = Number(p.now) || Date.now();
    const r = await syncSnapshotPage(Math.max(0, Number(p.since) || 0), Math.max(0, Number(p.page) || 0));
    return { now, ...r };
  }
  if (type === 'sync') {
    // Ancienne app Android (≤ 1.12) : tout en un seul échange
    const p = payload || {};
    const now = Date.now();
    const applied = await syncApply(p.changes || {});
    // Cours ajoutés sur le téléphone sans être rédigés : le PC s'en charge (Gemini du PC), sans faire attendre le téléphone
    const asked = (p.changes?.courses || []).map((c) => c && c.id).filter(Boolean);
    writeForPhone(asked).catch((e) => console.warn('Cours du téléphone :', e));
    const changes = await syncSnapshot(Math.max(0, Number(p.since) || 0));
    return { now, applied, changes };
  }
  throw new Error('Demande inconnue.');
}

/** Photos prises sur le téléphone : le PC lit le texte (OCR), puis rédige le cours. */
async function writeForPhone(ids) {
  for (const id of ids) {
    const c = await getCourse(id);
    if (!c || c.summary || !c.genOnPc || c.status === 'generating') continue;
    if (!c.text && c.mediaCount) {
      try {
        await updateCourse(id, { status: 'generating', error: '' });
        const media = await getMedia(id);
        const toBlob = async (m) => (await fetch(`data:${m.mimeType};base64,${m.data}`)).blob();
        const imgs = []; const parts = [];
        for (const m of media) {
          if (m.mimeType === 'application/pdf') parts.push(await ocrPdf(await toBlob(m)));
          else if (/^image\//.test(m.mimeType || '')) imgs.push(await toBlob(m));
        }
        if (imgs.length) parts.unshift(await ocrImages(imgs));
        const text = parts.join('\n\n').trim();
        if (!text) throw new Error("Aucun texte n'a été reconnu sur les photos.");
        await updateCourse(id, { text, status: 'idle' });
      } catch (e) {
        await updateCourse(id, { status: 'error', error: e.message || String(e) });
        continue;
      }
    }
    enqueue(id);
  }
}

/** Podcasts faits avant le minutage : on retrouve le début de chaque réplique (sous-titres exacts sur le téléphone). */
async function backfillPodcastMarks() {
  if (!api.podcast?.marks) return;
  for (const c of await getCourses()) {
    const p = c.podcast;
    if (!p || p.marks || !p.lines?.length || !p.voices) continue;
    const r = await api.podcast.marks({ lines: p.lines, voices: p.voices, engine: p.engine || 'eleven', model: p.model }).catch(() => null);
    if (r?.ok && r.marks?.length) await updateCourse(c.id, { podcast: { ...p, marks: r.marks } });
  }
}

let started = false;
/** À appeler une fois au démarrage : le logiciel répond au serveur du téléphone. */
export function startPhoneLibrary() {
  if (started || !api.library) return;
  started = true;
  setTimeout(() => backfillPodcastMarks().catch(() => {}), 6000);
  api.library.onRequest(({ id, type, payload }) => {
    answer(type, payload).then(
      (data) => api.library.reply(id, true, data),
      (err) => api.library.reply(id, false, null, err.message || String(err)),
    );
  });
}
