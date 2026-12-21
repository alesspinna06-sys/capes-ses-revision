// Podcasts fabriqués sur le téléphone (voix du téléphone) et podcasts du PC téléchargés.
// Les fichiers sont rangés dans Musique/CAPES SES : on peut les écouter dans n'importe quel lecteur, hors de l'app.
import { registerPlugin, Capacitor } from '@capacitor/core';
import { getCourse } from '../../src/lib/db.js';
import { podcastScript } from '../../src/lib/ai-extra.js';
import { speakable } from '../../src/components/ReadAloud.jsx';
import { runTask } from '../../src/lib/tasks.js';
import { podcastUrl } from './sync.js';
import { estimateStarts, alignToSilences, toCues } from './align.js';
import { azureCred } from './azure.js';

export const PodcastAudio = registerPlugin('PodcastAudio');
export const canMake = () => Capacitor.isNativePlatform() || !!window.__fakePodcastAudio;
const audio = () => window.__fakePodcastAudio || PodcastAudio;

const KEY = 'm-podcasts';
const listeners = new Set();
export function phonePodcasts() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
function save(map) { try { localStorage.setItem(KEY, JSON.stringify(map)); } catch { /* */ } listeners.forEach((f) => f(map)); }
export function onPodcasts(f) { listeners.add(f); return () => listeners.delete(f); }
function setEntry(courseId, entry) { const m = phonePodcasts(); if (entry) m[courseId] = entry; else delete m[courseId]; save(m); }

/** Adresse lisible par le lecteur de l'app (fichier du téléphone). */
export const fileSrc = (e) => (e?.path ? Capacitor.convertFileSrc(e.path) : "");

export const SOURCES = [
  { id: 'dialogue', label: 'Dialogue', desc: 'Deux voix qui discutent du cours, écrit par Gemini (clé du téléphone)' },
  { id: 'synthese', label: 'Synthèse lue', desc: 'La synthèse lue d\'une seule voix, sans IA' },
  { id: 'cours', label: 'Cours lu', desc: 'Le cours complet lu d\'une seule voix, sans IA (long)' },
];

export async function phoneVoices() {
  const r = await audio().voices();
  const list = (r.voices || []).sort((a, b) => (a.network === b.network ? (b.quality || 0) - (a.quality || 0) : a.network ? 1 : -1));
  return { voices: list, maxLength: r.maxLength || 3900 };
}
export const voiceLabel = (v, i) => `Voix ${i + 1}${v.locale && v.locale !== 'fr-FR' ? ` (${v.locale})` : ''}${v.network ? ' · en ligne' : ''}`;

function cut(text, max) {
  const out = [];
  let rest = text.trim();
  while (rest.length > max) {
    let i = rest.lastIndexOf('. ', max);
    if (i < max * 0.5) i = rest.lastIndexOf(' ', max);
    if (i <= 0) i = max;
    out.push(rest.slice(0, i + 1).trim());
    rest = rest.slice(i + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** Répliques à lire : dialogue de Gemini ou texte du cours / de la synthèse. */
async function linesFor(course, source, length) {
  if (source === 'dialogue') return podcastScript(course, { length });
  const md = source === 'synthese' ? course.synthesis : course.summary;
  if (!md) throw new Error(source === 'synthese' ? "Ce cours n'a pas encore de synthèse." : "Ce cours n'est pas encore rédigé.");
  const paras = speakable(md).split(/\n+/).map((p) => p.trim()).filter(Boolean);
  return { title: `${course.title}${source === 'synthese' ? ' — synthèse' : ''}`, lines: [{ speaker: 'A', text: course.title + '.' }, ...paras.map((text) => ({ speaker: 'A', text }))] };
}

export const podcastKey = (courseId) => `phonepod:${courseId}`;

/** Fabrique le podcast en arrière-plan (tâche suivie dans l'app). */
export function makePhonePodcast(courseId, title, opts) {
  return runTask({
    key: podcastKey(courseId), kind: 'podcast', title: `Podcast « ${title} »`, courseId,
    onCancel: () => audio().stop().catch(() => {}),
    run: async (ctx) => {
      const course = await getCourse(courseId);
      ctx.progress(0.02, opts.source === 'dialogue' ? 'Gemini écrit le dialogue…' : 'Préparation du texte…');
      const script = await linesFor(course, opts.source, opts.length);
      ctx.check();
      const azure = opts.engine === 'azure' ? azureCred() : null;
      if (opts.engine === 'azure' && !azure) throw new Error('Ajoute ta clé Azure dans Réglages › Voix Azure.');
      const { maxLength } = azure ? { maxLength: 2600 } : await phoneVoices().catch(() => ({ maxLength: 3900 }));
      const parts = [];
      script.lines.forEach((l) => cut(l.text, Math.min(3500, maxLength - 100)).forEach((t) => parts.push({ ...l, text: t })));
      const files = [];
      for (let i = 0; i < parts.length; i++) {
        ctx.check();
        ctx.progress(0.05 + 0.85 * (i / parts.length), `${azure ? 'Voix Azure' : 'Voix du téléphone'} : ${i + 1} / ${parts.length}`);
        const p = parts[i];
        const b = p.speaker === 'B';
        const r = azure ? await audio().azureToFile({
          key: azure.key, region: azure.region, text: p.text, name: `${courseId}-${i}`,
          voice: b && opts.source === 'dialogue' ? opts.azureB || 'fr-FR-HenriNeural' : opts.azureA || 'fr-FR-DeniseNeural',
        }) : await audio().toFile({
          text: p.text, name: `${courseId}-${i}`,
          voice: b ? opts.voiceB || opts.voiceA || '' : opts.voiceA || '',
          rate: opts.rate || 1, pitch: b && (!opts.voiceB || opts.voiceB === opts.voiceA) ? 0.86 : 1,
        });
        files.push(r.path);
      }
      ctx.check();
      ctx.progress(0.93, 'Assemblage du fichier audio…');
      const old = phonePodcasts()[courseId];
      if (old) await audio().remove({ path: old.path, uri: old.uri }).catch(() => {});
      const fileName = `${script.title}`.slice(0, 80);
      const res = await audio().build({ files, pauseMs: opts.source === 'dialogue' ? 350 : 650, fileName, title: script.title });
      // Sous-titres : début de chaque partie (renvoyé par l'assemblage)
      const m = res.marks || [];
      const cues = [];
      for (let k = 0; k + 1 < m.length; k += 2) { const pt = parts[m[k]]; if (pt) cues.push({ t: m[k + 1], s: pt.speaker, x: pt.text }); }
      setEntry(courseId, {
        cues, courseId, title: script.title, at: Date.now(), seconds: res.seconds || 0, bytes: res.bytes || 0,
        path: res.path, uri: res.uri, mime: res.mime || 'audio/x-wav', kind: 'phone', source: opts.source, engine: azure ? 'azure' : 'phone',
      });
      return 'prêt, aussi dans Musique › CAPES SES';
    },
  });
}

/** Podcast du PC → téléphone (écoute sans le PC, rangé dans Musique). */
export function downloadPcPodcast(course) {
  return runTask({
    key: `${podcastKey(course.id)}:pc`, kind: 'podcast', title: `Podcast « ${course.podcast.title || course.title} »`, courseId: course.id,
    run: async (ctx) => {
      const url = podcastUrl(course.id);
      if (!url) throw new Error("Associe d'abord l'app à ton PC.");
      ctx.progress(null, 'Téléchargement depuis le PC…');
      const h = await audio().addListener?.('download', (p) => { if (p.total > 0) ctx.progress(p.done / p.total, `Téléchargement : ${Math.round(p.done / 1048576)} / ${Math.round(p.total / 1048576)} Mo`); });
      try {
        const old = phonePodcasts()[`pc:${course.id}`];
        if (old) await audio().remove({ path: old.path, uri: old.uri }).catch(() => {});
        const title = course.podcast.title || course.title;
        const res = await audio().download({ url, fileName: title.slice(0, 80), title });
        setEntry(`pc:${course.id}`, { lines: course.podcast.lines || null, marks: course.podcast.marks || null, courseId: course.id, title, at: Date.now(), seconds: course.podcast.seconds || 0, bytes: res.bytes || 0, path: res.path, uri: res.uri, mime: res.mime || 'audio/mpeg', kind: 'pc', pcAt: course.podcast.at || 0 });
      } finally { h?.remove?.(); }
      ctx.progress(null, 'Calage des sous-titres…');
      await refineCues(`pc:${course.id}`).catch(() => {});
      return 'téléchargé, aussi dans Musique › CAPES SES';
    },
  });
}

/**
 * Sous-titres exacts pour un podcast du PC téléchargé : le téléphone repère les silences du fichier
 * et y recale le début de chaque réplique. Renvoie le nombre de répliques recalées.
 */
export async function refineCues(key) {
  const e = phonePodcasts()[key];
  const lines = (e?.lines || []).filter((l) => l?.text);
  if (!e?.path || lines.length < 2) return 0;
  const r = await audio().analyze({ path: e.path });
  const duration = r.duration || e.seconds;
  const est = estimateStarts(lines, duration, e.marks);
  const starts = alignToSilences(est, r.silences || [], duration);
  const cur = phonePodcasts()[key];
  if (!cur || cur.path !== e.path) return 0;
  setEntry(key, { ...cur, cues: toCues(lines, starts), seconds: duration || cur.seconds, aligned: Date.now() });
  return lines.length;
}

/** Recale en arrière-plan les podcasts du PC déjà téléchargés sans sous-titres calés (une fois). */
let refining = false;
export async function refineAllCues() {
  if (refining || !canMake()) return;
  refining = true;
  try {
    for (const [k, e] of Object.entries(phonePodcasts())) {
      if (e.kind === 'pc' && !e.aligned && e.lines?.length) {
        try { await refineCues(k); } catch { setEntry(k, { ...phonePodcasts()[k], aligned: -1 }); }
      }
    }
  } finally { refining = false; }
}

export async function openInPlayer(e) { await audio().open({ uri: e.uri, mime: e.mime }); }
/** `key` = id du cours (podcast fait sur le téléphone) ou « pc:<id> » (podcast du PC téléchargé). */
export async function removePhonePodcast(key) {
  const e = phonePodcasts()[key];
  if (e) await audio().remove({ path: e.path, uri: e.uri }).catch(() => {});
  setEntry(key, null);
}
export async function sayTest(voice, rate) { await audio().say({ text: 'Bonjour ! Voici la voix de ton podcast.', voice, rate }); }
