// Mise à jour de l'app : dernier .apk publié sur GitHub, téléchargé et installé en un geste.
import { PodcastAudio, canMake } from './phonePodcast.js';
import { runTask } from '../../src/lib/tasks.js';

const REPO = 'alesspinna06-sys/capes-ses-revision';
const audio = () => window.__fakePodcastAudio || PodcastAudio;
export const newer = (a, b) => { const x = a.split('.').map(Number); const y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

export async function checkUpdate() {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=10`, { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error(r.status === 403 ? 'GitHub limite les vérifications : réessaie dans une heure.' : 'Impossible de joindre GitHub.');
  for (const rel of await r.json()) {
    const apk = (rel.assets || []).find((a) => /\.apk$/i.test(a.name));
    if (apk && !rel.draft) return { version: String(rel.tag_name || '').replace(/^v/, ''), url: apk.browser_download_url, size: apk.size };
  }
  return null;
}
export function installUpdate(u) {
  if (!canMake()) { window.open(u.url, '_blank'); return Promise.resolve(); }
  return runTask({
    key: 'maj', kind: 'update', title: `Version ${u.version}`, quiet: true,
    run: async (ctx) => {
      ctx.progress(0, 'Téléchargement…');
      const h = await audio().addListener?.('apk', (p) => { if (p.total > 0) ctx.progress(p.done / p.total, `Téléchargement : ${Math.round((100 * p.done) / p.total)} %`); });
      try { await audio().installApk({ url: u.url }); } catch (e) { throw new Error(String(e.message || e).replace(/^PERMISSION:\s*a/, 'A')); } finally { h?.remove?.(); }
      return 'prête à installer';
    },
  });
}
