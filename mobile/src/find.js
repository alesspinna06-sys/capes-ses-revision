// Recherche dans le texte affiché d'un cours, sans tenir compte des accents ni des majuscules.
// Les résultats sont des Range ; le surlignage passe par l'API CSS Custom Highlight (::highlight(m-find)).

const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Index du texte de `root` : texte « plié » + correspondance vers les nœuds d'origine. */
function indexText(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const map = []; let text = '';
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const v = n.nodeValue;
    for (let i = 0; i < v.length; i++) {
      const f = fold(v[i]);
      for (let k = 0; k < f.length; k++) { text += /\s/.test(f[k]) ? ' ' : f[k]; map.push([n, i]); }
    }
  }
  return { text, map };
}

/** Toutes les occurrences de `query` (au plus `max`). */
export function findRanges(root, query, max = 400) {
  const q = fold(String(query || '')).replace(/\s+/g, ' ').trim();
  if (!root || q.length < 2) return [];
  const { text, map } = indexText(root);
  const out = [];
  for (let i = text.indexOf(q); i !== -1 && out.length < max; i = text.indexOf(q, i + q.length)) {
    const [sn, so] = map[i]; const [en, eo] = map[i + q.length - 1];
    const r = document.createRange();
    r.setStart(sn, so); r.setEnd(en, eo + 1);
    out.push(r);
  }
  return out;
}

const hasHL = () => typeof CSS !== 'undefined' && CSS.highlights && typeof window.Highlight === 'function';

export function paint(name, ranges) {
  if (!hasHL()) return;
  if (!ranges || !ranges.length) CSS.highlights.delete(name);
  else CSS.highlights.set(name, new window.Highlight(...ranges));
}

/** Fait défiler le conteneur pour montrer la plage, sous la barre du haut. */
export function scrollToRange(scroller, range, offset = 130) {
  if (!scroller || !range) return;
  const r = range.getBoundingClientRect();
  const s = scroller.getBoundingClientRect();
  scroller.scrollTo({ top: scroller.scrollTop + r.top - s.top - offset, behavior: 'smooth' });
}

/** Montre un passage un instant (marque-page, mot du glossaire). */
export function flash(scroller, root, quote) {
  let ranges = findRanges(root, quote, 1);
  if (!ranges.length && quote.length > 40) ranges = findRanges(root, quote.slice(0, 40), 1);
  if (!ranges.length) return false;
  scrollToRange(scroller, ranges[0]);
  paint('m-flash', ranges);
  setTimeout(() => paint('m-flash', []), 2600);
  return true;
}
