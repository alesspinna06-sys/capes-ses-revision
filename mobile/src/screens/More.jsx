import { useEffect, useState } from 'react';
import Icon from '../../../src/components/Icon.jsx';
import { getCourses, useDb } from '../../../src/lib/db.js';
import { useSettings } from '../../../src/lib/settings.jsx';
import { PALETTES } from '../../../src/lib/themes.js';
import { COURSE_STYLES } from '../../../src/lib/courseStyle.js';
import { api } from '../../../src/lib/bridge.js';
import { Page, useNav } from '../nav.jsx';
import { Group, Row, Seg, useToast, ago } from '../ui.jsx';
import { useSync } from '../sync.js';
import { appVersion } from '../native.js';

const REPO = 'alesspinna06-sys/capes-ses-revision';
const newer = (a, b) => { const x = a.split('.').map(Number); const y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

/** Dernière version de l'app publiée sur GitHub (fichier .apk de la page Releases). */
async function checkUpdate() {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=10`, { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error(r.status === 403 ? 'GitHub limite les vérifications : réessaie dans une heure.' : 'Impossible de joindre GitHub.');
  for (const rel of await r.json()) {
    const apk = (rel.assets || []).find((a) => /\.apk$/i.test(a.name));
    if (apk && !rel.draft) return { version: String(rel.tag_name || '').replace(/^v/, ''), url: apk.browser_download_url, size: apk.size, page: rel.html_url };
  }
  return null;
}

export default function More() {
  const nav = useNav();
  const toast = useToast();
  const sync = useSync();
  const courses = useDb(getCourses, []) || [];
  const [version, setVersion] = useState('');
  const [upd, setUpd] = useState(null);
  const [checking, setChecking] = useState(false);
  const podcasts = courses.filter((c) => c.podcast).length;

  useEffect(() => { appVersion().then(setVersion); }, []);

  const check = async () => {
    setChecking(true);
    try {
      const u = await checkUpdate();
      if (!u) toast({ text: 'Aucune version Android publiée pour le moment.' });
      else if (newer(u.version, version)) setUpd(u);
      else { setUpd(null); toast({ type: 'success', text: `Tu as la dernière version (${version}).` }); }
    } catch (e) { toast({ type: 'error', text: e.message }); }
    finally { setChecking(false); }
  };

  return (
    <Page title="Plus">
      <Group>
        <Row icon="phone" color={sync.pair ? '#22c55e' : '#0ea5e9'} title={sync.pair ? `Associé à ${sync.pair.host || 'ton PC'}` : 'Associer au PC'}
          sub={sync.pair ? `Synchronisé ${ago(sync.pair.lastAt)}` : 'Récupérer et partager tes cours'} onClick={() => nav.push('pair', { title: 'Associer au PC' })} />
        <Row icon="plus" color="#8b5cf6" title="Ajouter un cours" sub="Photos, fichier ou texte" onClick={() => nav.push('add', { title: 'Ajouter un cours' })} />
        <Row icon="chart" color="#f59e0b" title="Statistiques" sub="Série, cartes maîtrisées, QCM" onClick={() => nav.push('stats', { title: 'Statistiques' })} />
        <Row icon="mic" color="#ec4899" title="Podcasts" sub={podcasts ? `${podcasts} épisode${podcasts > 1 ? 's' : ''}` : 'Écouter les podcasts du PC'} onClick={() => nav.push('podcasts', { title: 'Podcasts' })} />
        <Row icon="settings" color="#64748b" title="Réglages" sub="Clé Gemini, apparence" onClick={() => nav.push('settings', { title: 'Réglages' })} />
      </Group>

      <Group title="Application">
        <Row icon="download" color="#4f46e5" title={upd ? `Nouvelle version ${upd.version}` : checking ? 'Vérification…' : 'Rechercher une mise à jour'}
          sub={upd ? `${Math.round(upd.size / 1048576)} Mo · toucher pour télécharger` : `Version installée : ${version || '…'}`}
          onClick={upd ? () => window.open(upd.url, '_blank') : checking ? undefined : check} chevron={!!upd} />
      </Group>
      {upd && <div className="hint">Une fois téléchargé, ouvre le fichier et touche « Mettre à jour » : tes cours restent sur le téléphone.</div>}
      <div className="hint" style={{ textAlign: 'center', marginTop: 26 }}>CAPES SES Révision · Android<br />Tes données restent sur ce téléphone et sur ton PC.</div>
    </Page>
  );
}

export function Settings() {
  const toast = useToast();
  const { settings, update } = useSettings();
  const [key, setKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  useEffect(() => { api.key.status().then((s) => setHasKey(!!s.hasKey)).catch(() => {}); }, []);

  const saveKey = async () => {
    const k = key.trim();
    // Google donne des clés « AIza… » et maintenant aussi « AQ.… » : on vérifie seulement qu'il n'y a ni espace ni texte trop court
    if (k && !/^[\w.\-]{20,}$/.test(k)) { toast({ type: 'error', text: "Cette clé semble incomplète : copie-la de nouveau en entier depuis aistudio.google.com (sans espace)." }); return; }
    await api.key.set(k);
    setHasKey(!!k); setKey('');
    toast({ type: 'success', text: k ? 'Clé Gemini enregistrée sur ce téléphone ✓' : 'Clé retirée.' });
  };

  return (
    <Page title="Réglages" noTabs>
      <div className="group-title">Clé Gemini</div>
      <div className="card">
        <div className="hint" style={{ marginTop: 0 }}>
          {hasKey ? <span className="pill ok">✓ Clé enregistrée</span> : 'Facultative : sans elle, c\'est ton PC qui rédige les cours ajoutés ici.'}
        </div>
        <input className="field" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={hasKey ? 'Remplacer la clé…' : 'Colle ta clé (aistudio.google.com)'} />
        <div className="btn-row" style={{ marginTop: 10 }}>
          <button className="mbtn sm" disabled={!key.trim()} onClick={saveKey}>Enregistrer</button>
          {hasKey && <button className="mbtn sm danger" onClick={() => { setKey(''); api.key.set('').then(() => { setHasKey(false); toast({ text: 'Clé retirée.' }); }); }}>Retirer</button>}
        </div>
        <div className="hint">Gardée uniquement sur ce téléphone, jamais envoyée au PC.</div>
      </div>

      <div className="group-title">Thème</div>
      <Seg value={settings.palette && settings.palette !== 'default' ? 'pal' : settings.theme} onChange={(v) => v !== 'pal' && update({ theme: v, palette: 'default' })}
        options={[{ value: 'system', label: 'Auto' }, { value: 'light', label: 'Clair' }, { value: 'dark', label: 'Sombre' }, ...(settings.palette && settings.palette !== 'default' ? [{ value: 'pal', label: 'Palette' }] : [])]} />
      <div className="chips" style={{ flexWrap: 'wrap', margin: 0, padding: 0 }}>
        {PALETTES.map((p) => (
          <button key={p.id} className={`mchip ${(settings.palette || 'default') === p.id ? 'on' : ''}`} onClick={() => update({ palette: p.id })}>
            <i style={{ background: p.accent, boxShadow: `0 0 0 3px ${p.bg}` }} />{p.label}
          </button>
        ))}
      </div>

      <div className="group-title">Apparence des cours</div>
      <Seg value={settings.courseStyle || 'sobre'} onChange={(v) => update({ courseStyle: v })} options={COURSE_STYLES.map((s) => ({ value: s.id, label: s.label }))} />
      <div className="hint" style={{ marginTop: -8 }}>{COURSE_STYLES.find((s) => s.id === (settings.courseStyle || 'sobre'))?.desc}</div>

      <div className="group-title">Animations</div>
      <Seg value={settings.motion === 'off' ? 'off' : 'on'} onChange={(v) => update({ motion: v === 'off' ? 'off' : 'full' })} options={[{ value: 'on', label: 'Fluides' }, { value: 'off', label: 'Réduites' }]} />
    </Page>
  );
}
