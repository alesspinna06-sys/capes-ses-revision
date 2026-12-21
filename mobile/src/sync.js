// Synchronisation avec le logiciel du PC (Réglages › Téléphone sur le PC).
// Le téléphone envoie ce qui a changé chez lui depuis la dernière fois, le PC répond avec ce qui a changé chez lui.
// Pour chaque cours, carte, question ou dossier, la version la plus récente gagne ; les suppressions voyagent aussi.
import { useEffect, useState } from 'react';
import { syncSnapshot, syncApply, shiftTimes } from '../../src/lib/db.js';

const KEY = 'capes-mobile-pair';
const listeners = new Set();
let state = { busy: false, error: '', last: null };

const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
const save = (p) => { try { if (p) localStorage.setItem(KEY, JSON.stringify(p)); else localStorage.removeItem(KEY); } catch { /* stockage indisponible */ } };
const set = (patch) => { state = { ...state, ...patch }; listeners.forEach((f) => f(state)); };

export const getPair = () => load();
export function unpair() { save(null); set({ error: '', last: null }); }

/** Reconnaît le QR code du PC (capesses://pair?u=…&ts=…) ou un lien collé (http://…:47821/?t=…). */
export function parsePair(text = '') {
  const raw = String(text).trim();
  const one = (link) => {
    if (!link) return null;
    try {
      const u = new URL(link);
      const t = u.searchParams.get('t');
      if (!/^https?:$/.test(u.protocol) || !t) return null;
      return { base: u.origin, token: t };
    } catch { return null; }
  };
  if (/^capesses:/i.test(raw)) {
    const q = new URLSearchParams(raw.replace(/^capesses:\/*pair\/?\??/i, ''));
    const lan = one(q.get('u'));
    const ts = one(q.get('ts'));
    if (!lan && !ts) return null;
    return { lan: lan?.base || '', ts: ts?.base || '', token: (lan || ts).token };
  }
  const m = raw.match(/https?:\/\/\S+/);
  const l = m && one(m[0]);
  if (!l) return null;
  return /^http:\/\/100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(l.base) ? { lan: '', ts: l.base, token: l.token } : { lan: l.base, ts: '', token: l.token };
}

function withTimeout(promise, ms, msg) {
  let t;
  return Promise.race([promise, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(msg)), ms); })]).finally(() => clearTimeout(t));
}

async function request(p, path, { method = 'GET', body, timeout = 8000 } = {}) {
  const bases = [p.via, p.lan, p.ts].filter((b, i, a) => b && a.indexOf(b) === i);
  if (!bases.length) throw new Error("Aucune adresse du PC : associe de nouveau l'app.");
  let last = null;
  for (const base of bases) {
    try {
      const r = await withTimeout(fetch(`${base}${path}${path.includes('?') ? '&' : '?'}t=${encodeURIComponent(p.token)}`, {
        method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body,
      }), timeout, 'PC injoignable');
      if (r.status === 403) throw Object.assign(new Error("Le PC a refusé l'accès : le lien secret a changé. Associe de nouveau l'app (Plus › Associer au PC)."), { fatal: true });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(data.error || `Erreur du PC (${r.status})`), { fatal: true });
      return { data, base };
    } catch (e) {
      if (e.fatal) throw e;
      last = e;
    }
  }
  throw new Error(last && !/injoignable|Failed to fetch|network/i.test(last.message)
    ? last.message
    : "PC injoignable. Vérifie que le logiciel est ouvert sur le PC (Réglages › Téléphone activé) et que le téléphone est sur le même Wi-Fi, ou que Tailscale est allumé.");
}

/** Vérifie l'association et renvoie le nom du PC. */
export async function testPair(p) {
  const { data, base } = await request(p, '/api/ping', { timeout: 6000 });
  if (data.app !== 'capes-ses') throw new Error("Ce QR code n'est pas celui du logiciel CAPES SES Révision.");
  return { host: data.host || 'PC', base };
}

export async function pair(p) {
  const { host, base } = await testPair(p);
  const prev = load();
  // Même PC : on garde les dates de synchronisation ; sinon on repart de zéro (tout sera échangé une fois)
  const same = prev && prev.token === p.token;
  save({ ...p, host, via: base, lastRemote: same ? prev.lastRemote : 0, lastLocal: same ? prev.lastLocal : 0, lastAt: same ? prev.lastAt : 0 });
  set({ error: '' });
  return host;
}

let running = null;

/** Découpe un lot de changements en paquets d'environ `budget` caractères. */
function splitChanges(changes, budget = 5e6) {
  const keys = Object.keys(changes).filter((k) => Array.isArray(changes[k]));
  const out = []; let cur = {}; let size = 0; let empty = true;
  const flush = () => { if (!empty) out.push(cur); cur = {}; size = 0; empty = true; };
  for (const k of keys) for (const r of changes[k]) {
    const n = JSON.stringify(r).length;
    if (!empty && size + n > budget) flush();
    (cur[k] ||= []).push(r); size += n; empty = false;
  }
  flush();
  return out;
}
const countOf = (c) => ['courses', 'flashcards', 'questions', 'folders', 'tombstones'].reduce((a, k) => a + (c?.[k]?.length || 0), 0);

/** Synchronise maintenant (une seule à la fois). Renvoie le bilan ou lève une erreur lisible. */
export function syncNow({ quiet = false } = {}) {
  if (running) return running;
  const p = load();
  if (!p) return Promise.reject(new Error("L'app n'est pas encore associée à ton PC."));
  set({ busy: true, error: quiet ? state.error : '', progress: null });
  running = (async () => {
    const started = Date.now();
    // Écart d'horloge entre le PC et le téléphone (sinon « le plus récent gagne » peut se tromper)
    const t0 = Date.now();
    const { data: ping, base } = await request(p, '/api/ping', { timeout: 8000 });
    const t1 = Date.now();
    const raw = ping.at ? ping.at - (t0 + t1) / 2 : 0;
    const skew = Math.abs(raw) > 3000 ? Math.round(raw) : 0; // PC − téléphone
    const changes = await syncSnapshot(p.lastLocal || 0);
    const sent = countOf(changes);
    let got = { added: 0, updated: 0, deleted: 0 };
    let now;
    const pp = { ...p, via: base };
    if ((ping.sync || 0) >= 2) {
      // 1. Envoi par paquets, remis à l'heure du PC
      const parts = splitChanges(shiftTimes(changes, skew));
      for (let k = 0; k < parts.length; k++) {
        set({ progress: { label: `Envoi ${k + 1}/${parts.length}` } });
        await request(pp, '/api/sync', { method: 'POST', body: JSON.stringify({ phase: 'push', since: p.lastRemote || 0, changes: parts[k] }), timeout: 180000 });
      }
      // 2. Réception par paquets
      let page = 0;
      while (page != null) {
        const { data } = await request(pp, '/api/sync', { method: 'POST', body: JSON.stringify({ phase: 'pull', since: p.lastRemote || 0, page, now }), timeout: 180000 });
        now = data.now || now || Date.now();
        set({ progress: { label: data.pages > 1 ? `Réception ${page + 1}/${data.pages}` : 'Réception' } });
        const r = await syncApply(shiftTimes(data.changes || {}, -skew));
        got = { added: got.added + r.added, updated: got.updated + r.updated, deleted: got.deleted + r.deleted };
        page = data.next ?? null;
      }
    } else {
      // Logiciel du PC plus ancien : tout en un seul échange
      const big = (changes.media?.length || 0) > 0 || (p.lastRemote || 0) === 0;
      const { data } = await request(pp, '/api/sync', { method: 'POST', body: JSON.stringify({ since: p.lastRemote || 0, changes }), timeout: big ? 240000 : 90000 });
      got = await syncApply(data.changes || {});
      now = data.now;
    }
    const next = { ...load(), via: base, lastRemote: now || Date.now(), lastLocal: started, lastAt: Date.now(), skew };
    save(next);
    const result = { sent, received: got.added + got.updated, deleted: got.deleted, newCourses: got.added, at: next.lastAt };
    set({ busy: false, error: '', last: result, progress: null });
    afterSync.forEach((f) => { try { f(result); } catch { /* */ } });
    return result;
  })().catch((e) => { set({ busy: false, error: e.message, progress: null }); throw e; }).finally(() => { running = null; });
  return running;
}

/** Actions à lancer après chaque synchronisation réussie (ex. télécharger les nouveaux podcasts). */
const afterSync = new Set();
export const onAfterSync = (f) => { afterSync.add(f); return () => afterSync.delete(f); };

let soon = 0;
/** Synchronise un peu plus tard (après une révision, un ajout…), sans message en cas d'échec. */
export function syncSoon(ms = 4000) {
  if (!load()) return;
  clearTimeout(soon);
  soon = setTimeout(() => syncNow({ quiet: true }).catch(() => {}), ms);
}

export function useSync() {
  const [s, setS] = useState(state);
  useEffect(() => { listeners.add(setS); return () => listeners.delete(setS); }, []);
  return { ...s, pair: load() };
}

/** Adresse du podcast d'un cours, lu en direct depuis le PC. */
export function podcastUrl(courseId) {
  const p = load();
  const base = p && (p.via || p.lan || p.ts);
  return base ? `${base}/podcast?id=${encodeURIComponent(courseId)}&t=${encodeURIComponent(p.token)}` : '';
}
