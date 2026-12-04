// Mots surlignés : définition dans une feuille du bas (toucher un mot), ajout d'un « mot important » depuis une sélection.
// Mêmes données que sur le PC : course.keyTerms[{term, definition, sources?, manual?}].
import { useEffect, useState } from 'react';
import Icon from '../../src/components/Icon.jsx';
import { normTerm } from '../../src/lib/terms.js';
import { defineTerm } from '../../src/lib/ai-extra.js';
import { saveTerm } from '../../src/lib/bgTasks.js';
import { getCourse } from '../../src/lib/db.js';
import { api } from '../../src/lib/bridge.js';
import { Sheet, useToast } from './ui.jsx';
import { syncSoon } from './sync.js';

/** Définition d'un mot du cours (exacte, sinon variante proche : pluriel, article…). */
export function findTerm(keyTerms = [], term = '') {
  const k = normTerm(term);
  if (!k) return null;
  const list = (keyTerms || []).filter((t) => t?.term);
  const exact = list.find((t) => normTerm(t.term) === k);
  if (exact) return exact;
  if (k.length > 3) return list.find((t) => { const n = normTerm(t.term); return n.length > 3 && (k.includes(n) || n.includes(k)); }) || null;
  return null;
}

/**
 * `term` = mot touché ou sélectionné ; `ctx` = { paragraph, heading } pour choisir le bon sens.
 * Si le mot a déjà une définition, elle s'affiche ; sinon Gemini la propose (clé du téléphone) ou on l'écrit soi-même.
 */
export function TermSheet({ course, term, ctx, open, onClose, onGlossary }) {
  const toast = useToast();
  const known = open && term ? findTerm(course?.keyTerms, term) : null;
  const [def, setDef] = useState('');
  const [sources, setSources] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [edit, setEdit] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDef(''); setSources([]); setErr(''); setEdit(false);
    api.key.status().then((s) => setHasKey(!!s.hasKey)).catch(() => setHasKey(false));
  }, [open, term]);

  const ask = async (web = false) => {
    setBusy(true); setErr('');
    try {
      const fresh = (await getCourse(course.id)) || course;
      const r = await defineTerm(fresh, term, { ...ctx, web });
      setDef(r.definition || ''); setSources(r.sources || []);
      if (!r.definition) setErr('Aucune définition trouvée : écris-la toi-même.');
    } catch (e) { setErr(e.message || String(e)); }
    finally { setBusy(false); }
  };
  useEffect(() => { if (open && term && !known && hasKey && !def && !busy) ask(); }, [open, term, hasKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    try {
      const msg = await saveTerm(course.id, term, def.trim(), sources);
      toast({ type: 'success', text: `« ${term} » : ${msg}.` });
      syncSoon(); onClose();
    } catch (e) { toast({ type: 'error', text: e.message }); }
  };

  const shown = known && !edit;
  return (
    <Sheet open={open} onClose={onClose} title={known?.term || term}>
      {shown ? (
        <div className="term-def">
          <p className="selectable">{known.definition || <i className="faint">Pas encore de définition.</i>}</p>
          {known.sources?.length > 0 && (
            <div className="term-src">Sources : {known.sources.map((s, i) => <a key={i} href={s.url} target="_blank" rel="noreferrer">{s.title || s.url}</a>)}</div>
          )}
          <div className="btn-row" style={{ marginTop: 14 }}>
            {onGlossary && <button className="mbtn soft sm" onClick={() => { onClose(); onGlossary(); }}><Icon name="list" size={16} /> Glossaire</button>}
            <button className="mbtn plain sm" onClick={() => { setDef(known.definition || ''); setSources(known.sources || []); setEdit(true); }}><Icon name="pen" size={16} /> Modifier</button>
          </div>
        </div>
      ) : (
        <div className="term-def">
          {!known && <div className="hint" style={{ marginTop: 0 }}>Ce mot n'a pas encore de définition. Elle sera ajoutée au glossaire du cours, surlignée dans le texte et transformée en flashcard.</div>}
          {busy && <div className="status-card" style={{ margin: '6px 0 10px' }}><span className="spinner" /><span className="hint" style={{ margin: 0 }}>Gemini cherche la définition dans ton cours…</span></div>}
          <textarea className="field" style={{ minHeight: 120 }} value={def} onChange={(e) => setDef(e.target.value)} placeholder={hasKey ? 'La définition apparaîtra ici…' : 'Écris la définition…'} disabled={busy} />
          {sources.length > 0 && <div className="term-src">Sources : {sources.map((s, i) => <a key={i} href={s.url} target="_blank" rel="noreferrer">{s.title || s.url}</a>)}</div>}
          {err && <div className="hint" style={{ color: 'var(--danger)' }}>{err}</div>}
          <div className="btn-row" style={{ marginTop: 12 }}>
            <button className="mbtn" disabled={busy || !def.trim()} onClick={save}><Icon name="check" size={17} /> Enregistrer</button>
          </div>
          {hasKey && !busy && <button className="mbtn plain sm" style={{ width: '100%', marginTop: 8 }} onClick={() => ask(true)}><Icon name="search" size={15} /> Chercher sur internet</button>}
          {!hasKey && <div className="hint">Astuce : avec ta clé Gemini (Plus › Réglages), la définition est proposée toute seule.</div>}
        </div>
      )}
    </Sheet>
  );
}
