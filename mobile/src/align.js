// Sous-titres des podcasts : début de chaque réplique.
// 1. estimation (minutage du PC s'il existe, sinon longueur du texte + pauses de ponctuation) ;
// 2. recalage sur les silences réellement entendus dans le fichier (analyse faite par le téléphone).

/** Débuts estimés (secondes) de chaque réplique. */
export function estimateStarts(lines, duration, marks) {
  if (!lines?.length || !duration) return [];
  if (marks?.length === lines.length) return marks.map((m) => m * duration);
  const w = lines.map((l) => (l.text || '').length + 9 * ((l.text || '').match(/[.!?;:…]/g) || []).length + 6);
  const sum = w.reduce((a, b) => a + b, 0) || 1;
  let acc = 0;
  return w.map((x) => { const t = (acc / sum) * duration; acc += x; return t; });
}

/**
 * Recale les débuts estimés sur les silences. Chaque frontière entre deux répliques peut tomber sur l'un des silences
 * proches de son estimation ; on choisit la suite (programmation dynamique) dont les durées de répliques collent le mieux
 * à la longueur des textes, en préférant les silences longs (changement de voix) aux pauses de phrase.
 * `silences` = [début, fin, début, fin…] en secondes.
 */
export function alignToSilences(est, silences, duration, { window = 14 } = {}) {
  const N = est.length;
  if (N < 2 || !silences?.length) return est.slice();
  const S = [];
  for (let k = 0; k + 1 < silences.length; k += 2) S.push({ t: Math.max(0, silences[k + 1] - 0.08), len: silences[k + 1] - silences[k] });
  const cands = est.map((e, i) => {
    if (i === 0) return [{ t: e, cost: 0 }];
    const win = window + 0.02 * e;
    const list = S.filter((x) => Math.abs(x.t - e) <= win && x.t < duration - 0.3).map((x) => ({ t: x.t, cost: ((x.t - e) / 15) ** 2 - 3.5 * Math.min(x.len, 1.2) }));
    list.push({ t: e, cost: 1.5 }); // aucun silence convenable : on garde l'estimation
    return list;
  });
  let prev = [0];
  const from = [];
  for (let i = 1; i < N; i++) {
    const expected = est[i] - est[i - 1];
    const tol = 0.5 + 0.13 * expected;
    const cost = []; const arg = [];
    for (const c of cands[i]) {
      let best = Infinity; let bk = 0;
      cands[i - 1].forEach((b, k) => {
        const dt = c.t - b.t;
        if (dt < 0.15) return;
        const v = prev[k] + 0.5 * ((dt - expected) / tol) ** 2;
        if (v < best) { best = v; bk = k; }
      });
      cost.push(best + c.cost); arg.push(bk);
    }
    from.push(arg); prev = cost;
  }
  let k = prev.reduce((m, v, x) => (v < prev[m] ? x : m), 0);
  if (!Number.isFinite(prev[k])) return est.slice();
  const out = new Array(N);
  for (let i = N - 1; i >= 0; i--) { out[i] = cands[i][k].t; if (i) k = from[i - 1][k]; }
  return out;
}

/** Répliques + débuts → sous-titres au format du lecteur. */
export function toCues(lines, starts) {
  return lines.map((l, i) => ({ t: starts[i] || 0, s: l.speaker === 'B' ? 'B' : 'A', x: l.text }));
}
