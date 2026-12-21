// Ce que l'app confie au téléphone : widget d'accueil, rappel quotidien, sauvegardes, podcasts téléchargés tout seuls, fluidité.
import { exportAll, importAll, getCards, getCourses, subscribe, syncApply, SYNC_STORES } from '../../src/lib/db.js';
import { dueCards } from '../../src/lib/pick.js';
import { streak } from '../../src/lib/srs.js';
import { lastRead } from '../../src/lib/readPos.js';
import { PodcastAudio, canMake, downloadPcPodcast, phonePodcasts } from './phonePodcast.js';
import { getPair, onAfterSync } from './sync.js';
import { today } from './util.js';

const audio = () => window.__fakePodcastAudio || PodcastAudio;
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } };

// ---------- Widget et rappel ----------
export async function updateWidget() {
  if (!canMake()) return;
  const [cards, courses] = await Promise.all([getCards(), getCourses()]);
  const last = lastRead(courses.filter((c) => c.summary));
  const days = read('capes-ses-activity', []);
  await audio().setWidget({
    due: dueCards(cards, { newLimit: 20 }).length, streak: streak(), studied: days.includes(today()) ? today() : '',
    course: last?.course.title || '', courseId: last?.course.id || '', part: last?.pos.headingText || '',
  });
}
/** Garde le widget à jour (après chaque changement de données, et quand on quitte l'app). */
export function startWidget() {
  let t = 0;
  const later = (ms) => { clearTimeout(t); t = setTimeout(() => updateWidget().catch(() => {}), ms); };
  const off = subscribe(() => later(3000));
  const vis = () => { if (document.visibilityState === 'hidden') updateWidget().catch(() => {}); };
  document.addEventListener('visibilitychange', vis);
  later(2500);
  return () => { clearTimeout(t); off(); document.removeEventListener('visibilitychange', vis); };
}
export const getReminder = () => ({ enabled: false, hour: 19, minute: 0, ...read('m-reminder', {}) });
export async function setReminder(r) { write('m-reminder', r); if (canMake()) await audio().setReminder(r); }

// ---------- Sauvegarde ----------
/** Tout sauf les photos d'origine (gardées sur le PC) et sauf les clés, qui ne quittent jamais le téléphone. */
async function backupText() {
  const data = await exportAll();
  delete data.media;
  return JSON.stringify({ ...data, from: 'android' });
}
export async function saveBackup({ auto = false } = {}) {
  const text = await backupText();
  const name = `CAPES SES ${auto ? 'auto' : 'sauvegarde'} ${today()}.json`;
  if (!canMake()) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click();
    return { where: 'Téléchargements' };
  }
  const r = await audio().saveFile({ name, data: text });
  if (auto) {
    // Les 3 dernières sauvegardes automatiques seulement
    const list = [...read('m-backups', []), r.uri].filter(Boolean);
    for (const uri of list.slice(0, -3)) await audio().remove({ uri }).catch(() => {});
    write('m-backups', list.slice(-3));
  }
  write('m-backup-at', Date.now());
  return r;
}
export const lastBackup = () => read('m-backup-at', 0);
export async function weeklyBackup() {
  if (!canMake() || Date.now() - lastBackup() < 7 * 86400000) return;
  if (!(await getCourses()).length) return;
  await saveBackup({ auto: true });
}
/** Restaure sans rien écraser de plus récent : pour chaque élément, la version la plus récente gagne. */
export async function restoreBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Error("Ce fichier n'est pas une sauvegarde lisible."); }
  if (data?.app !== 'capes-ses') throw new Error("Ce fichier n'est pas une sauvegarde CAPES SES.");
  const main = Object.fromEntries(SYNC_STORES.map((s) => [s, Array.isArray(data[s]) ? data[s] : []]));
  const r = await syncApply(main);
  const rest = { app: 'capes-ses' };
  for (const s of ['history', 'works', 'authors', 'refs', 'sims', 'media']) if (Array.isArray(data[s])) rest[s] = data[s];
  await importAll(rest);
  return r;
}

// ---------- Podcasts du PC téléchargés tout seuls ----------
export const autoPodcasts = () => read('m-auto-podcasts', true);
export const setAutoPodcasts = (v) => write('m-auto-podcasts', !!v);
let fetching = false;
async function fetchPodcasts() {
  const p = getPair();
  // Seulement sur le Wi-Fi de la maison (adresse directe du PC), jamais par Tailscale en 4G
  if (fetching || !canMake() || !autoPodcasts() || !p?.lan || p.via !== p.lan) return;
  fetching = true;
  try {
    const mine = phonePodcasts();
    const skip = read('m-podcast-skip', {});
    const list = (await getCourses()).filter((c) => c.podcast && (mine[`pc:${c.id}`]?.pcAt || 0) < (c.podcast.at || 0) && skip[c.id] !== c.podcast.at);
    for (const c of list.slice(0, 5)) { if (!(await downloadPcPodcast(c))) break; } // échec ou arrêt : on n'insiste pas
  } finally { fetching = false; }
}
export const startAutoPodcasts = () => onAfterSync(() => { setTimeout(() => fetchPodcasts().catch(() => {}), 800); });
/** Podcast supprimé exprès : ne pas le retélécharger tout seul. */
export function skipPodcast(courseId, at) { write('m-podcast-skip', { ...read('m-podcast-skip', {}), [courseId]: at }); }

// ---------- Fluidité ----------
/** Mesure une seule fois les images par seconde ; renvoie true si le verre est trop lourd pour ce téléphone. */
export function measureOnce() {
  if (read('m-fps', 0)) return Promise.resolve(false);
  return new Promise((done) => {
    let n = 0; let t0 = 0; let prev = 0; let long = 0;
    // Un léger défilement invisible force le téléphone à recalculer le flou
    const el = document.createElement('div');
    el.className = 'glass'; el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:fixed;left:0;right:0;top:0;height:45vh;opacity:.02;pointer-events:none;z-index:1';
    document.body.appendChild(el);
    const step = (t) => {
      if (document.visibilityState !== 'visible') { el.remove(); done(false); return; }
      if (!t0) t0 = t; else { n += 1; if (t - prev > 40) long += 1; }
      prev = t;
      el.style.transform = `translate3d(0,${Math.sin(t / 90) * 30}px,0)`;
      if (t - t0 < 1500) { requestAnimationFrame(step); return; }
      el.remove();
      const fps = Math.round((n * 1000) / (t - t0));
      write('m-fps', fps);
      done(fps < 45 && long > 4);
    };
    requestAnimationFrame(step);
  });
}
