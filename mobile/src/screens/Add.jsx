import { useEffect, useRef, useState } from 'react';
import Icon from '../../../src/components/Icon.jsx';
import { addCourse, addMedia, getFolders, useDb } from '../../../src/lib/db.js';
import { ACCEPTED, extractFile, buildMedia } from '../../../src/lib/extract.js';
import { ocrImages } from '../../../src/lib/ai.js';
import { enqueue } from '../../../src/lib/jobs.js';
import { api } from '../../../src/lib/bridge.js';
import { Page, useNav } from '../nav.jsx';
import { Seg, useToast } from '../ui.jsx';
import { syncNow, useSync } from '../sync.js';

let seq = 0;

export default function Add() {
  const nav = useNav();
  const toast = useToast();
  const folders = useDb(getFolders, []) || [];
  const [kind, setKind] = useState('photo');
  const [photos, setPhotos] = useState([]);
  const [file, setFile] = useState(null);
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [folderId, setFolderId] = useState(null);
  const [hasKey, setHasKey] = useState(false);
  const sync = useSync();
  const paired = !!sync.pair;
  const [whoPick, setWho] = useState(null);
  const who = whoPick || (paired ? 'pc' : 'phone');
  const [busy, setBusy] = useState('');
  const camRef = useRef(null);
  const galRef = useRef(null);
  const fileRef = useRef(null);

  useEffect(() => { api.key.status().then((s) => setHasKey(!!s.hasKey)).catch(() => {}); }, []);
  useEffect(() => () => photos.forEach((p) => URL.revokeObjectURL(p.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const addPhotos = (list) => setPhotos((p) => [...p, ...[...list].filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)).map((f) => ({ id: ++seq, file: f, url: URL.createObjectURL(f) }))]);
  const move = (k, d) => setPhotos((p) => { const a = p.slice(); const j = k + d; if (j < 0 || j >= a.length) return a; [a[k], a[j]] = [a[j], a[k]]; return a; });
  const ready = kind === 'photo' ? photos.length > 0 : kind === 'file' ? !!file : text.trim().length > 20;
  const canWrite = who === 'pc' ? paired : hasKey;

  const reset = () => { photos.forEach((p) => URL.revokeObjectURL(p.url)); setPhotos([]); setFile(null); setText(''); setTitle(''); };

  const create = async () => {
    if (!ready || busy) return;
    if (!canWrite) { toast({ type: 'error', text: who === 'pc' ? "Associe d'abord l'app à ton PC (Plus › Associer au PC)." : 'Ajoute ta clé Gemini dans Plus › Réglages, ou fais rédiger par le PC.' }); return; }
    const onPc = who === 'pc';
    try {
      let data; let items = [];
      const t = title.trim();
      if (kind === 'photo') {
        items = photos.map((p) => ({ kind: 'image', blob: p.file, name: p.file.name }));
        let txt = '';
        if (!onPc) { setBusy('Lecture des photos par Gemini…'); txt = await ocrImages(photos.map((p) => p.file), setBusy); if (!txt) throw new Error("Aucun texte n'a été reconnu sur les photos."); }
        data = { title: t || `Cours photographié du ${new Date().toLocaleDateString('fr-FR')}`, titleLocked: !!t, text: txt, sourceType: 'photo', sourceName: `${photos.length} photo(s)` };
      } else if (kind === 'file') {
        setBusy('Lecture du fichier…');
        const res = await extractFile(file);
        if (res.needsOcr) {
          if (!onPc) throw new Error('PDF scanné : fais-le rédiger par le PC (il lira les pages).');
          items = [{ kind: 'pdf', blob: file, name: file.name }];
          data = { title: t || res.title || file.name, titleLocked: !!t, text: '', sourceType: 'pdf', sourceName: file.name };
        } else {
          if (!res.text?.trim()) throw new Error('Aucun texte trouvé dans ce fichier.');
          items = res.mediaItems || [];
          data = { title: t || res.title, titleLocked: !!t, text: res.text, sourceType: res.sourceType, sourceName: file.name };
        }
      } else {
        data = { title: t || 'Notes du téléphone', titleLocked: !!t, text: text.trim(), sourceType: 'text' };
      }
      setBusy('Enregistrement…');
      const media = await buildMedia(items);
      const course = await addCourse({ ...data, folderId, mediaCount: media.length, genOnPc: onPc, from: 'mobile' });
      await addMedia(course.id, media);
      reset();
      if (onPc) {
        setBusy('Envoi au PC…');
        try { await syncNow(); toast({ type: 'success', text: 'Envoyé ! Ton PC rédige le cours, il arrivera ici à la prochaine synchronisation.' }); }
        catch { toast({ text: 'Cours gardé sur le téléphone : il partira au PC dès qu\'il sera joignable.' }); }
      } else {
        enqueue(course.id);
        toast({ type: 'success', text: 'Rédaction lancée avec Gemini. Garde l\'app ouverte.' });
      }
      nav.push('course', { id: course.id, title: course.title });
    } catch (e) {
      toast({ type: 'error', text: e.message || String(e) });
    } finally { setBusy(''); }
  };

  return (
    <Page title="Ajouter un cours" noTabs>
      <Seg value={kind} onChange={setKind} options={[{ value: 'photo', label: 'Photos' }, { value: 'file', label: 'Fichier' }, { value: 'text', label: 'Texte' }]} />

      {kind === 'photo' && (
        <div className="rise" key="p">
          {!photos.length ? (
            <button className="big-pick" onClick={() => camRef.current?.click()}><Icon name="camera" size={34} />Prendre les pages en photo<small>Une page par photo, dans l'ordre</small></button>
          ) : (
            <div className="photos">
              {photos.map((p, k) => (
                <div key={p.id} className="photo">
                  <img src={p.url} alt={`Page ${k + 1}`} />
                  <span className="n">{k + 1}</span>
                  <button className="x" onClick={() => { URL.revokeObjectURL(p.url); setPhotos((l) => l.filter((x) => x.id !== p.id)); }} aria-label="Retirer"><Icon name="x" size={14} /></button>
                  <div className="mv">
                    <button onClick={() => move(k, -1)} aria-label="Avant"><Icon name="left" size={14} /></button>
                    <button onClick={() => move(k, 1)} aria-label="Après"><Icon name="right" size={14} /></button>
                  </div>
                </div>
              ))}
              <button className="photo big-pick" style={{ minHeight: 0 }} onClick={() => camRef.current?.click()} aria-label="Ajouter une page"><Icon name="plus" size={26} /></button>
            </div>
          )}
          <button className="mbtn plain sm" style={{ marginTop: 10 }} onClick={() => galRef.current?.click()}><Icon name="image" size={16} /> Choisir dans la galerie</button>
          <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { addPhotos(e.target.files); e.target.value = ''; }} />
          <input ref={galRef} type="file" accept="image/*" multiple hidden onChange={(e) => { addPhotos(e.target.files); e.target.value = ''; }} />
        </div>
      )}

      {kind === 'file' && (
        <div className="rise" key="f">
          <button className="big-pick" onClick={() => fileRef.current?.click()}>
            <Icon name="file" size={34} />{file ? file.name : 'Choisir un fichier'}<small>{file ? `${Math.round(file.size / 1024)} Ko · toucher pour changer` : 'PowerPoint, Word, PDF, Excel, texte'}</small>
          </button>
          <input ref={fileRef} type="file" accept={ACCEPTED} hidden onChange={(e) => { setFile(e.target.files[0] || null); e.target.value = ''; }} />
        </div>
      )}

      {kind === 'text' && (
        <div className="rise" key="t">
          <textarea className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="Colle ou tape ton cours ici…" />
        </div>
      )}

      <div className="label">Titre (facultatif)</div>
      <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="L'IA en proposera un" maxLength={120} />

      {folders.length > 0 && (
        <>
          <div className="label">Dossier</div>
          <div className="chips">
            <button className={`mchip ${!folderId ? 'on' : ''}`} onClick={() => setFolderId(null)}>Aucun</button>
            {folders.map((f) => <button key={f.id} className={`mchip ${folderId === f.id ? 'on' : ''}`} onClick={() => setFolderId(f.id)}><i style={{ background: f.color }} />{f.name}</button>)}
          </div>
        </>
      )}

      <div className="label">Qui rédige le cours ?</div>
      <Seg value={who} onChange={setWho} options={[{ value: 'pc', label: 'Mon PC' }, { value: 'phone', label: 'Ce téléphone' }]} />
      <div className="hint" style={{ marginTop: -8 }}>
        {who === 'pc'
          ? paired ? "Le cours part au PC à la synchronisation ; son Gemini le rédige (avec fiche, flashcards et QCM) puis il revient ici. Le PC doit être allumé, logiciel ouvert." : "L'app n'est pas encore associée à ton PC : Plus › Associer au PC."
          : hasKey ? 'Gemini rédige le cours directement sur le téléphone. Garde l\'app ouverte pendant la rédaction (quelques minutes).' : 'Il faut ta clé Gemini : Plus › Réglages.'}
      </div>

      <div className="sticky-foot" style={{ marginTop: 18 }}>
        <button className="mbtn" disabled={!ready || !!busy} onClick={create}>
          {busy ? <><span className="spin-sm" style={{ borderTopColor: '#fff' }} /> {busy}</> : <><Icon name="sparkles" size={18} /> Créer le cours</>}
        </button>
      </div>
    </Page>
  );
}
