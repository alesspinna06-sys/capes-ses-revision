// Essais de l'app Android : npm run build:mobile && node mobile/tests/run.cjs
// Vrai serveur du PC (electron/libraryServer.cjs), vraie app compilée (dist-mobile), Chromium en taille de téléphone.
// Le code Android et Gemini sont simulés. SHOTS=<dossier> enregistre des captures.
const http = require('http'); const fs = require('fs'); const path = require('path'); const os = require('os');
const assert = require('assert/strict');
const { chromium, devices } = require('playwright');
const esbuild = require('esbuild');
const root = path.join(__dirname, '..', '..');
const lib = require(path.join(root, 'electron', 'libraryServer.cjs'));
const PORT = 47831; const TOKEN = 'jeton-test-123';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const shots = process.env.SHOTS;

const long = (n) => Array.from({ length: n }, (_, i) => `Paragraphe ${i + 1} sur le marché, les prix et les quantités échangées par les agents économiques, avec assez de mots pour remplir plusieurs lignes à l'écran.`).join('\n\n');
const COURSE = {
  id: 'c1', title: 'Le marché', subject: 'Économie', status: 'ready',
  summary: `## 1. L'offre et la demande\n\nLe ==marché concurrentiel== confronte l'offre et la demande.\n\n${long(12)}\n\n## 2. L'équilibre\n\nLe commissaire-priseur walrasien fixe un prix d'équilibre.\n\n${long(12)}`,
  synthesis: `## L'essentiel\n\nLe marché fixe un prix.\n\n${long(8)}`,
  keyTerms: [{ term: 'marché concurrentiel', definition: "Lieu de rencontre de l'offre et de la demande." }],
  podcast: { title: 'Podcast marché', at: 1000, seconds: 60, lines: [
    { speaker: 'A', text: "Bonjour ! Aujourd'hui on parle du marché, un mot qu'on entend partout sans toujours savoir le définir." },
    { speaker: 'B', text: "Oui, et c'est justement le piège : pour un économiste, le marché est le lieu, parfois abstrait, où se rencontrent une offre et une demande, et où se forme un prix qui les équilibre toutes les deux. Pense à une petite annonce en ligne : personne ne se croise vraiment, et pourtant le vendeur et l'acheteur finissent par tomber d'accord sur un montant précis." },
    { speaker: 'A', text: "D'accord, donc si je résume bien, il n'y a pas besoin d'une place de village avec des étals : ce qui compte, c'est la rencontre des intentions, et le prix qui en sort. Merci beaucoup, on continue demain !" }] },
};
const COURSE2 = { id: 'c2', title: 'La socialisation', subject: 'Sociologie', status: 'ready', summary: '## 1. Normes\n\nBourdieu parle de l’habitus, produit de la socialisation primaire.', podcast: { title: 'Podcast habitus', at: 1000, seconds: 40, lines: [{ speaker: 'A', text: "L'habitus ?" }, { speaker: 'B', text: 'Des dispositions durables.' }] } };

/** Faux code Android : garde la trace des appels, joue des événements à la demande. */
function fakeAndroid() {
  const L = {}; const calls = (window.__calls = []);
  const rec = (name, ret = {}) => async (a) => { calls.push([name, a]); return typeof ret === 'function' ? ret(a) : ret; };
  window.__emit = (e, p) => (L[e] || []).forEach((f) => f(p));
  window.__fakePodcastAudio = {
    addListener: async (e, f) => { (L[e] ||= []).push(f); return { remove() { L[e] = L[e].filter((x) => x !== f); } }; },
    voices: rec('voices', { voices: [{ name: 'fr-a', locale: 'fr-FR', quality: 400 }], maxLength: 3900 }),
    download: rec('download', { path: '/m/a.mp3', uri: 'content://media/1', bytes: 9, mime: 'audio/mpeg' }),
    // Voix 0–8 s, silence, 8,8–40 s, silence, 41–60 s (avec une petite pause au milieu d'une phrase)
    analyze: rec('analyze', { duration: 60, silences: [8, 8.8, 22, 22.3, 40, 41] }),
    remove: rec('remove'), open: rec('open'), stop: rec('stop'),
    saveFile: rec('saveFile', () => ({ where: 'Téléchargements › CAPES SES', uri: `content://media/dl/${calls.length}` })),
    setWidget: rec('setWidget'), setReminder: rec('setReminder'),
    play: rec('play'), setNext: rec('setNext'), setSleep: rec('setSleep'), setRate: rec('setRate'), seek: rec('seek'),
    toggle: rec('toggle'), close: rec('close'), state: rec('state', { active: false }),
  };
  localStorage.setItem('m-fps', '60');
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'capes-'));
  esbuild.buildSync({ entryPoints: [path.join(__dirname, 'pc.js')], bundle: true, outfile: path.join(tmp, 'pc.js'), jsx: 'automatic', format: 'iife', loader: { '.css': 'empty' }, external: ['*?url'], logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' } });
  fs.writeFileSync(path.join(tmp, 'pc.html'), '<meta charset="utf-8"><script src="pc.js"></script>');
  const serve = (dir) => new Promise((ok) => {
    const s = http.createServer((q, r) => {
      let f = path.join(dir, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (f.endsWith(path.sep)) f += 'index.html';
      if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
    }).listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${s.address().port}`, close: () => s.close() }));
  });
  const app = await serve(path.join(root, 'dist-mobile')); const pcs = await serve(tmp);
  const browser = await chromium.launch();
  const pc = await (await browser.newContext()).newPage();
  await pc.goto(`${pcs.url}/pc.html`);
  await pc.evaluate(async ([a, b]) => {
    const { db } = window.pc; const now = Date.now() - 1e6;
    await db.addCourse({ ...a, createdAt: now, updatedAt: now }); await db.addCourse({ ...b, createdAt: now, updatedAt: now });
    await db.addCards(['un', 'deux', 'trois'].map((x, i) => ({ id: `k${i}`, courseId: 'c1', front: `Question ${x}`, back: `Réponse ${x}`, category: 'Notion', srs: null, createdAt: now })));
  }, [COURSE, COURSE2]);
  await lib.start({ port: PORT, token: TOKEN, appName: 'CAPES', podcastDir: tmp, ask: (t, p) => pc.evaluate(([x, y]) => window.pc.answer(x, y), [t, p]) });

  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'fr-FR' });
  await ctx.addInitScript(fakeAndroid);
  await ctx.addInitScript(([port, token]) => {
    if (!localStorage.getItem('capes-mobile-pair')) localStorage.setItem('capes-mobile-pair', JSON.stringify({ lan: `http://127.0.0.1:${port}`, ts: '', token, host: 'PC', via: `http://127.0.0.1:${port}`, lastRemote: 0, lastLocal: 0, lastAt: 0 }));
    localStorage.setItem('capes-ses-gemini-key', 'cle-factice-pour-les-essais');
  }, [PORT, TOKEN]);
  await ctx.route('https://generativelanguage.googleapis.com/**', (r) => {
    const body = r.request().postData() || '';
    const text = body.includes('flashcard') && body.includes('responseSchema') ? JSON.stringify({ front: 'Prix ?', back: "Valeur d'échange.", category: 'Notion' }) : 'Réponse simulée de **Gemini**.';
    r.fulfill({ json: { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] } });
  });
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  const shot = async (n) => { if (shots) { await p.waitForTimeout(450); await p.screenshot({ path: path.join(shots, `${n}.png`) }); } };
  const top = () => p.locator('.m-tab:not(.off) .scr:not(.below):not(.leave)').last();
  const btn = (name, exact) => top().getByRole('button', { name, exact }).first();
  const back = async () => { await btn('Retour').or(top().locator('.nav-back')).first().click(); await p.waitForTimeout(550); };
  const tab = async (n) => { await p.locator('.tabbar .tab', { hasText: n }).click(); await p.waitForTimeout(350); };
  const db = (store, id) => p.evaluate(([s, i]) => new Promise((ok) => { const r = indexedDB.open('capes-ses'); r.onsuccess = () => { const q = r.result.transaction(s).objectStore(s).get(i); q.onsuccess = () => { r.result.close(); ok(q.result); }; }; }), [store, id]);
  const sync = async () => { await tab('Accueil'); const at = Date.now(); await p.getByText(/^Synchroniser maintenant/).click(); await p.waitForFunction((t) => JSON.parse(localStorage.getItem('capes-mobile-pair')).lastAt >= t, at, { timeout: 15000 }); await p.waitForTimeout(200); };
  const calls = (n) => p.evaluate((x) => window.__calls.filter((c) => c[0] === x).map((c) => c[1]), n);
  const select = (text) => p.evaluate((t) => {
    const w = document.createTreeWalker([...document.querySelectorAll('.prose-body')].pop(), NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) { const i = n.nodeValue.indexOf(t); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + t.length); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return true; } }
    return false;
  }, text);
  let n = 0; const only = process.argv[2];
  const step = async (name, f) => { try { await f(); n += 1; console.log(`✓ ${name}`); } catch (e) { if (shots) await p.screenshot({ path: path.join(shots, 'echec.png') }); console.error(`✗ ${name}\n${e.stack}\nErreurs de page : ${errors.join(' | ')}`); process.exit(1); } };

  await p.goto(`${app.url}/`);
  await step('première synchronisation automatique', async () => {
    await p.waitForFunction(() => JSON.parse(localStorage.getItem('capes-mobile-pair')).lastAt > 0, null, { timeout: 15000 });
    assert.equal((await db('courses', 'c1')).title, 'Le marché'); await shot('accueil');
  });
  await step('podcasts du PC téléchargés tout seuls, sous-titres calés sur les silences', async () => {
    await p.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('m-podcasts') || '{}')).filter((e) => e.aligned).length === 2, null, { timeout: 15000 });
    const cues = await p.evaluate(() => JSON.parse(localStorage.getItem('m-podcasts'))['pc:c1'].cues.map((c) => c.t));
    assert.ok(Math.abs(cues[1] - 8.72) < 0.02, `réplique 2 à ${cues[1]}`);
    assert.ok(Math.abs(cues[2] - 40.92) < 0.02, `réplique 3 à ${cues[2]}`);
  });
  await step('widget alimenté', async () => { await p.waitForFunction(() => window.__calls.some((c) => c[0] === 'setWidget' && c[1].due === 3), null, { timeout: 8000 }); });

  await step('fusion : cours modifié des deux côtés', async () => {
    await pc.evaluate(async () => { const c = await window.pc.db.getCourse('c1'); await window.pc.db.updateCourse('c1', { marks: [{ id: 'mpc', color: 'green', note: 'du PC', quote: 'commissaire-priseur walrasien' }], title: c.title }); });
    await tab('Cours'); await btn(/Le marché/).click(); await p.waitForTimeout(700);
    assert.ok(await select("prix d'équilibre") || await select('prix d’équilibre'));
    await p.getByRole('button', { name: 'Marquer', exact: true }).click(); await shot('marque-page');
    await p.getByPlaceholder('Une note (facultatif)').fill('à revoir'); await p.getByRole('button', { name: 'Enregistrer' }).last().click(); await p.waitForTimeout(500);
    await back(); await sync();
    const here = (await db('courses', 'c1')).marks; const there = await pc.evaluate(async () => (await window.pc.db.getCourse('c1')).marks);
    assert.equal(here.length, 2); assert.equal(there.length, 2);
  });
  await step('modification du PC reçue', async () => {
    await pc.evaluate(() => window.pc.db.updateCourse('c2', { title: 'Socialisation (PC)' }));
    await sync(); assert.equal((await db('courses', 'c2')).title, 'Socialisation (PC)');
  });
  await step('téléphone en retard d’une heure : sa modification plus récente gagne quand même', async () => {
    const c2 = await browser.newContext({ ...devices['Pixel 7'] });
    await c2.addInitScript(() => { const now = Date.now.bind(Date); Date.now = () => now() - 3600000; });
    await c2.addInitScript(([port, token]) => { if (!localStorage.getItem('capes-mobile-pair')) localStorage.setItem('capes-mobile-pair', JSON.stringify({ lan: `http://127.0.0.1:${port}`, ts: '', token, via: `http://127.0.0.1:${port}`, lastRemote: 0, lastLocal: 0, lastAt: 0 })); localStorage.setItem('m-fps', '60'); }, [PORT, TOKEN]);
    const q = await c2.newPage(); await q.goto(`${app.url}/`);
    const last = () => q.evaluate(() => JSON.parse(localStorage.getItem('capes-mobile-pair')).lastAt);
    const wait = async (t) => { for (let i = 0; i < 80 && (await last()) <= t; i++) await q.waitForTimeout(100); await q.waitForTimeout(300); };
    await wait(0);
    await pc.evaluate(() => window.pc.db.updateCourse('c2', { acquired: false })); // le PC touche au cours…
    await q.locator('.tabbar .tab', { hasText: 'Cours' }).click(); await q.getByRole('button', { name: /Socialisation/ }).first().click();
    await q.getByRole('button', { name: 'Marquer comme acquis' }).click(); // … puis le téléphone, avec une heure de retard
    const t = await last(); await wait(t);
    assert.equal(await pc.evaluate(async () => (await window.pc.db.getCourse('c2')).acquired), true); await c2.close();
  });
  await step('synchronisation en paquets : rien ne se perd si le PC change entre deux paquets', async () => {
    const r = await pc.evaluate(async () => {
      const { db } = window.pc; const seen = new Set(); let page = 0;
      while (page != null) { const x = await db.syncSnapshotPage(0, page, 900); x.changes.courses.concat(x.changes.flashcards).forEach((c) => seen.add(c.id)); if (page === 0) await db.deleteCard('k0'); page = x.next; }
      await db.addCards([{ id: 'k0', courseId: 'c1', front: 'Question un', back: 'Réponse un', category: 'Notion', srs: null, createdAt: Date.now() + 5 }]);
      return [...seen].sort();
    });
    assert.deepEqual(r, ['c1', 'c2', 'k0', 'k1', 'k2']);
  });

  await step('lecture : position gardée quand on change d’onglet ou de taille', async () => {
    await tab('Cours'); await btn(/Le marché/).click(); await p.waitForTimeout(700);
    const sc = top().locator('.page-scroll'); await sc.evaluate((e) => { e.scrollTop = 1540; }); await p.waitForTimeout(300); await sc.evaluate((e) => { e.scrollTop = 1500; }); await p.waitForTimeout(700);
    await p.getByRole('tab', { name: 'Synthèse' }).last().click(); await p.waitForTimeout(700);
    await p.getByRole('tab', { name: 'Cours', exact: true }).last().click(); await p.waitForTimeout(700);
    const y = await sc.evaluate((e) => e.scrollTop); assert.ok(Math.abs(y - 1500) < 5, `retour à ${y}`);
    const line = () => p.evaluate(() => [...document.querySelectorAll('.prose p')].find((x) => x.getBoundingClientRect().bottom > 130).textContent.slice(0, 16));
    const before = await line(); await btn('Texte plus grand').click(); await btn('Texte plus grand').click(); await p.waitForTimeout(400);
    assert.equal(await line(), before); await shot('lecture');
  });
  await step('demander à Gemini sur un passage, puis flashcard', async () => {
    assert.ok(await select('quantités échangées par les agents économiques, avec assez de mots'));
    assert.equal(await p.getByRole('button', { name: 'Définir' }).count(), 0);
    await p.getByRole('button', { name: 'Demander', exact: true }).click();
    await p.getByRole('button', { name: 'Explique ce passage simplement' }).click();
    await p.getByText('Réponse simulée de').waitFor(); await shot('question');
    await p.getByRole('button', { name: 'En faire une flashcard' }).click(); await p.getByText('Flashcard ajoutée', { exact: true }).waitFor();
    assert.equal((await db('courses', 'c1')).chat.length, 2);
    await p.mouse.click(200, 30); await p.waitForTimeout(500); await back();
  });
  await step('recherche dans tous les cours, ouverture au passage', async () => {
    await tab('Accueil'); await btn('Rechercher partout').click(); await p.waitForTimeout(600);
    await p.getByPlaceholder(/Une notion/).fill('HABITUS'); await p.locator('mark.srch').first().waitFor(); await shot('recherche');
    await btn(/Socialisation \(PC\)/).click(); await p.waitForTimeout(1300);
    assert.equal(await p.locator('.find-n').last().textContent(), '1/1');
    await btn('Fermer la recherche').click(); await back(); await back();
  });
  await step('flashcards : annuler, modifier, mettre de côté', async () => {
    await tab('Réviser'); await btn('Réviser').click(); await p.waitForTimeout(600);
    const front = await p.locator('.fc-face.front .selectable').last().textContent();
    await btn('Voir la réponse').click(); await btn(/^Bien/).click(); await p.waitForTimeout(600);
    assert.notEqual(await p.locator('.fc-face.front .selectable').last().textContent(), front);
    await btn('Annuler la dernière note').click(); await p.waitForTimeout(300);
    assert.equal(await p.locator('.fc-face.front .selectable').last().textContent(), front);
    const all = await Promise.all(['k0', 'k1', 'k2'].map((k) => db('flashcards', k))); assert.ok(all.every((k) => !k.srs?.reps));
    await btn('Modifier la carte').click(); await p.getByLabel('Question', { exact: true }).fill('Question corrigée'); await shot('carte');
    await p.getByRole('button', { name: 'Enregistrer' }).last().click(); await p.waitForTimeout(500);
    assert.equal(await p.locator('.fc-face.front .selectable').last().textContent(), 'Question corrigée');
    await btn('Modifier la carte').click(); await p.getByRole('button', { name: 'Mettre de côté' }).click(); await p.waitForTimeout(500);
    assert.notEqual(await p.locator('.fc-face.front .selectable').last().textContent(), 'Question corrigée');
    await back();
  });
  await step('podcasts : file d’écoute, minuterie, glisser une réplique', async () => {
    await tab('Plus'); await btn(/^Podcasts/).click(); await p.waitForTimeout(600);
    await btn(/^Podcast marché/).click(); await p.waitForTimeout(700);
    await p.evaluate(() => window.__emit('player', { playing: true, position: 9.5, duration: 60 })); await p.waitForTimeout(300); await shot('studio');
    assert.match(await p.locator('.st-cue').textContent(), /justement le piège/);
    const b = await p.locator('.st-subs').boundingBox();
    await p.mouse.move(b.x + b.width * 0.8, b.y + 60); await p.mouse.down(); await p.mouse.move(b.x + b.width * 0.3, b.y + 62); await p.mouse.up();
    assert.ok((await calls('seek')).length === 1);
    await p.getByRole('button', { name: "File d'écoute et minuterie" }).click(); await p.getByRole('button', { name: '20 min' }).click(); await shot('minuterie');
    assert.equal((await calls('setSleep')).at(-1).seconds, 1200);
    await p.mouse.click(200, 30); await p.waitForTimeout(500); await p.getByRole('button', { name: 'Réduire' }).click(); await p.waitForTimeout(600);
    await btn('Écouter à la suite').click(); await p.waitForTimeout(300);
    assert.equal((await calls('setNext')).at(-1).title, 'Podcast habitus');
    await p.evaluate(() => window.__emit('player', { playing: false, position: 60, duration: 60, ended: true })); await p.waitForTimeout(300);
    assert.equal((await calls('play')).length, 1); // Android a enchaîné lui-même
    assert.match(await p.locator('.pod-hero b').textContent(), /habitus/);
    assert.equal((await calls('setNext')).at(-1).url, '');
    await back();
  });
  await step('réglages : rappel, sauvegarde sans clé, restauration sans rien écraser', async () => {
    await btn(/^Réglages/).click(); await p.waitForTimeout(600);
    await p.getByRole('tab', { name: 'Une fois par jour' }).click(); assert.equal((await calls('setReminder')).at(-1).enabled, true);
    await btn('Sauvegarder').scrollIntoViewIfNeeded(); await shot('reglages'); await btn('Sauvegarder').click(); await p.waitForTimeout(500);
    const f = (await calls('saveFile')).at(-1); assert.ok(!f.data.includes('cle-factice')); assert.ok(!('media' in JSON.parse(f.data)));
    const old = JSON.parse(f.data); old.courses.find((c) => c.id === 'c2').title = 'Vieux titre'; old.courses.find((c) => c.id === 'c2').updatedAt = 5; old.courses.push({ ...COURSE2, id: 'c3', title: 'Cours retrouvé', createdAt: 6, updatedAt: 6 });
    const file = path.join(tmp, 's.json'); fs.writeFileSync(file, JSON.stringify(old));
    await p.locator('input[type=file][accept*=json]').setInputFiles(file); await p.getByText(/^Restauré : 1 ajouté/).waitFor();
    assert.equal((await db('courses', 'c2')).title, 'Socialisation (PC)'); assert.equal((await db('courses', 'c3')).title, 'Cours retrouvé');
    await back();
  });
  await step('statistiques et tablette', async () => {
    await btn(/^Statistiques/).click(); await p.waitForTimeout(600); await shot('stats'); await back();
    await p.setViewportSize({ width: 1100, height: 800 }); await tab('Cours'); await shot('tablette');
    assert.ok((await p.locator('.tabbar').boundingBox()).width <= 562);
  });
  await step('aucune erreur dans la page', async () => assert.deepEqual(errors, []));
  console.log(`${n} essais réussis.`);
  await browser.close(); lib.stop(); app.close(); pcs.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
