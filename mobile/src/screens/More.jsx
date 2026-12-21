import { useEffect, useRef, useState } from 'react';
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
import { useTask } from '../../../src/lib/tasks.js';
import { checkUpdate, installUpdate, newer } from '../update.js';
import { AZURE_REGIONS, azureCred, azureVoices, setAzureCred } from '../azure.js';
import { autoPodcasts, getReminder, lastBackup, restoreBackup, saveBackup, setAutoPodcasts, setReminder } from '../device.js';

export default function More() {
  const nav = useNav();
  const toast = useToast();
  const sync = useSync();
  const courses = useDb(getCourses, []) || [];
  const [version, setVersion] = useState('');
  const [upd, setUpd] = useState(null);
  const [checking, setChecking] = useState(false);
  const dl = useTask('maj');
  const busy = dl?.status === 'running';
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
        <Row icon="search" color="#6366f1" title="Rechercher partout" sub="Cours, synthèses, glossaires, flashcards" onClick={() => nav.push('search', { title: 'Rechercher' })} />
        <Row icon="plus" color="#8b5cf6" title="Ajouter un cours" sub="Photos, fichier ou texte" onClick={() => nav.push('add', { title: 'Ajouter un cours' })} />
        <Row icon="chart" color="#f59e0b" title="Statistiques" sub="Série, cartes maîtrisées, QCM" onClick={() => nav.push('stats', { title: 'Statistiques' })} />
        <Row icon="mic" color="#ec4899" title="Podcasts" sub={podcasts ? `${podcasts} épisode${podcasts > 1 ? 's' : ''}` : 'Écouter les podcasts du PC'} onClick={() => nav.push('podcasts', { title: 'Podcasts' })} />
        <Row icon="settings" color="#64748b" title="Réglages" sub="Clés, rappel, sauvegarde, apparence" onClick={() => nav.push('settings', { title: 'Réglages' })} />
      </Group>

      <Group title="Application">
        <Row icon="download" color="#4f46e5" title={busy ? dl.label || 'Téléchargement…' : upd ? `Nouvelle version ${upd.version}` : checking ? 'Vérification…' : 'Rechercher une mise à jour'}
          sub={upd ? `${Math.round(upd.size / 1048576)} Mo · toucher pour installer` : `Version installée : ${version || '…'}`}
          onClick={busy ? undefined : upd ? () => installUpdate(upd).catch((e) => toast({ type: 'error', text: e.message })) : checking ? undefined : check} chevron={!!upd} />
      </Group>
      {upd && <div className="hint">Android te demandera de confirmer : touche « Mettre à jour ». Tes cours restent sur le téléphone.</div>}
      <div className="hint" style={{ textAlign: 'center', marginTop: 26 }}>CAPES SES Révision · Android<br />Tes données restent sur ce téléphone et sur ton PC.</div>
    </Page>
  );
}

export function Settings() {
  const toast = useToast();
  const { settings, update } = useSettings();
  const [key, setKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [auto, setAuto] = useState(autoPodcasts);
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

      <AzureCard />
      <ReminderCard />

      <div className="group-title">Podcasts du PC</div>
      <Seg value={auto ? 'on' : 'off'} onChange={(v) => { setAutoPodcasts(v === 'on'); setAuto(v === 'on'); }} options={[{ value: 'on', label: 'Téléchargés tout seuls' }, { value: 'off', label: 'À la demande' }]} />
      <div className="hint" style={{ marginTop: -8 }}>Uniquement sur le Wi-Fi de la maison, après une synchronisation : ils s'écoutent ensuite PC éteint.</div>

      <BackupCard />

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
      <div className="group-title">Effet verre</div>
      <Seg value={settings.liteMode ? 'off' : 'on'} onChange={(v) => update({ liteMode: v === 'off' })} options={[{ value: 'on', label: 'Liquid Glass' }, { value: 'off', label: 'Simple (plus rapide)' }]} />
    </Page>
  );
}

/** Voix Azure pour les podcasts créés sur le téléphone. */
function AzureCard() {
  const toast = useToast();
  const [cred, setCred] = useState(azureCred);
  const [key, setKey] = useState('');
  const [region, setRegion] = useState(cred?.region || 'westeurope');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const k = key.trim() || cred?.key;
    setBusy(true);
    try {
      await azureVoices({ key: k, region }); // vérifie la clé et la région avant de l'enregistrer
      setAzureCred(k, region); setCred(azureCred()); setKey('');
      toast({ type: 'success', text: 'Voix Azure prêtes pour tes podcasts ✓' });
    } catch (e) { toast({ type: 'error', text: /fetch|network|résolu|host/i.test(e.message) ? 'Azure injoignable : vérifie la région et ta connexion.' : e.message }); }
    finally { setBusy(false); }
  };
  return (
    <>
      <div className="group-title">Voix Azure</div>
      <div className="card">
        <div className="hint" style={{ marginTop: 0 }}>{cred ? <span className="pill ok">✓ Clé enregistrée</span> : 'Facultatif : des voix bien plus naturelles pour les podcasts créés ici.'}</div>
        <input className="field" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={cred ? 'Remplacer la clé…' : 'Clé Azure Speech'} aria-label="Clé Azure" />
        <select className="field" style={{ marginTop: 8 }} value={region} onChange={(e) => setRegion(e.target.value)} aria-label="Région Azure">{AZURE_REGIONS.map((r) => <option key={r}>{r}</option>)}</select>
        <div className="btn-row" style={{ marginTop: 10 }}>
          <button className="mbtn sm" disabled={busy || (!key.trim() && (!cred || cred.region === region))} onClick={save}>{busy ? 'Vérification…' : 'Vérifier et enregistrer'}</button>
          {cred && <button className="mbtn sm danger" onClick={() => { setAzureCred(''); setCred(null); toast({ text: 'Clé Azure retirée.' }); }}>Retirer</button>}
        </div>
      </div>
    </>
  );
}

/** Rappel quotidien, coupé par défaut ; rien n'est envoyé les jours où l'on a déjà révisé. */
function ReminderCard() {
  const toast = useToast();
  const [r, setR] = useState(getReminder);
  const save = (patch) => { const n = { ...r, ...patch }; setR(n); setReminder(n).catch((e) => toast({ type: 'error', text: e.message || String(e) })); };
  const pad = (n) => String(n).padStart(2, '0');
  return (
    <>
      <div className="group-title">Rappel du jour</div>
      <Seg value={r.enabled ? 'on' : 'off'} onChange={(v) => save({ enabled: v === 'on' })} options={[{ value: 'off', label: 'Aucun' }, { value: 'on', label: 'Une fois par jour' }]} />
      {r.enabled && <label className="remind"><span>Vers</span><input className="field" type="time" value={`${pad(r.hour)}:${pad(r.minute)}`} onChange={(e) => { const [h, m] = e.target.value.split(':').map(Number); if (Number.isFinite(h)) save({ hour: h, minute: m || 0 }); }} /></label>}
      <div className="hint" style={{ marginTop: r.enabled ? 8 : -8 }}>Discret : rien les jours où tu as déjà révisé.</div>
    </>
  );
}

function BackupCard() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState(lastBackup);
  const input = useRef(null);
  const run = async (f) => { setBusy(true); try { await f(); } catch (e) { toast({ type: 'error', text: e.message || String(e) }); } finally { setBusy(false); setAt(lastBackup()); } };
  return (
    <>
      <div className="group-title">Sauvegarde</div>
      <div className="card">
        <div className="hint" style={{ marginTop: 0 }}>Une copie part chaque semaine dans <b>Téléchargements › CAPES SES</b> (les 3 dernières sont gardées). {at ? `Dernière : ${ago(at)}.` : 'Pas encore de copie.'} Tes clés n'y figurent jamais.</div>
        <div className="btn-row">
          <button className="mbtn sm" disabled={busy} onClick={() => run(async () => { const r = await saveBackup(); toast({ type: 'success', text: `Sauvegardé dans ${r.where}.` }); })}><Icon name="download" size={16} /> Sauvegarder</button>
          <button className="mbtn sm plain" disabled={busy} onClick={() => input.current.click()}><Icon name="upload" size={16} /> Restaurer</button>
        </div>
        <input ref={input} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) run(async () => { const r = await restoreBackup(f); toast({ type: 'success', text: `Restauré : ${r.added} ajouté${r.added > 1 ? 's' : ''}, ${r.updated} mis à jour. Rien de plus récent n'a été remplacé.` }); }); }} />
      </div>
    </>
  );
}
