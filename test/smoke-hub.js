// 230: smoke test du hub — rejoue le VRAI renderCalendrier172 extrait du index.html servi,
// avec le VRAI el/txt187/t du common.js servi, le patch DOM 232 (appliquerPatchDom232 + wrapper var el)
// et les VRAIES données de /api/plateforme, PLUS un fixture avec categorie/evenement/lieu = null.
// Le DOM simulé est fidèle : append(null) rend "null" (comme un vrai navigateur) — le moindre
// "null"/"undefined" rendu fait échouer (exit 1). Usage : BASE=http://127.0.0.1:PORT node test/smoke-hub.js
const vm = require('vm');

const BASE = (process.env.BASE || 'http://127.0.0.1:4106').replace(/\/$/, '');

function extractFn(src, marker) {
  const i = src.indexOf(marker);
  if (i < 0) return null;
  let p = src.indexOf('(', i), d = 0, k = p;
  while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; }
  const j = src.indexOf('{', k);
  let b = 0, m = j;
  while (m < src.length) {
    if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; }
    m++;
  }
  return src.slice(i, m + 1);
}

(async () => {
  const ih = await (await fetch(BASE + '/index.html?hub=1')).text();
  const cj = await (await fetch(BASE + '/common.js')).text();
  const apiRes = await fetch(BASE + '/api/plateforme');
  const pf = apiRes.status === 200 ? await apiRes.json() : { tournois: [] };
  const live = pf.tournois || [];
  // fixture "vieux serveur" : champs null en JSON
  const fixture = [{ id: 999999, nom: 'Tournoi Démo', statut: 'en_cours', taille: 32, date_heure: '2026-12-08 20:00', lieu: null, categorie: null, evenement: null, club_slug: 'dmo', club_nom: 'Démo', inscrits: 17 }];

  // DOM fidèle (232) : append(null) -> texte "null", comme le vrai DOM avant le patch 232
  function Element() {}
  Element.prototype.append = function (...cs) { for (const c of cs) this.children.push((c && c.nodeType) ? c : { nodeType: 3, textContent: String(c) }); };
  Element.prototype.appendChild = function (c) { this.append(c); return c; };
  Element.prototype.prepend = function (...cs) { for (const c of cs) this.children.unshift((c && c.nodeType) ? c : { nodeType: 3, textContent: String(c) }); };
  const mkEl = (tag) => {
    const e = Object.create(Element.prototype);
    e.nodeType = 1; e.tagName = String(tag).toUpperCase(); e.children = []; e.attrs = {}; e.className = '';
    e.setAttribute = (k, v) => { e.attrs[k] = String(v); if (k === 'class') e.className = String(v); };
    e.addEventListener = () => {};
    Object.defineProperty(e, 'textContent', { get() { return e.children.map(c => c.nodeType === 3 ? c.textContent : (c.textContent || '')).join(''); }, set(v) { e.children = [{ nodeType: 3, textContent: String(v) }]; } });
    Object.defineProperty(e, 'innerHTML', { get() { return ''; }, set(v) { if (v === '') e.children = []; } });
    return e;
  };
  const sb = { console, LANG: 'fr', URLSearchParams, Promise, JSON, Math, Date, Intl, Array, Object, String, Number, Boolean, RegExp, Error, Set, Map, Element,
    document: { createElement: mkEl, createTextNode: (s) => ({ nodeType: 3, textContent: String(s) }) } };
  vm.createContext(sb);
  for (const fn of ['t', 'txt187', 'el', 'appliquerPatchDom232']) {
    const code = extractFn(cj, 'function ' + fn + '(');
    if (!code) { console.error('ECHEC: fonction ' + fn + ' absente du common.js servi'); process.exit(1); }
    vm.runInContext(code, sb);
  }
  // wrapper var el de index.html (232) — couvre un vieux common.js en cache
  const wi = ih.indexOf('var __elBase232 = el;');
  if (wi < 0) { console.error('ECHEC: wrapper 232 (var __elBase232) absent du index.html servi'); process.exit(1); }
  const wend = ih.indexOf('\n', ih.indexOf('var el = (...a232)', wi));
  vm.runInContext(ih.slice(wi, wend), sb);
  vm.runInContext('appliquerPatchDom232();', sb); // patch Element.prototype.append/appendChild/prepend (filtre null/false)

  const rc = extractFn(ih, 'const renderCalendrier172');
  if (!rc) { console.error('ECHEC: renderCalendrier172 absent du index.html servi'); process.exit(1); }

  const renderOnce = (tt) => vm.runInContext(`
    (function () {
      const listeT20a = this.__liste, tt20a = ${JSON.stringify(tt)}, filtre172 = { checked: false }, favSlug172 = new Set();
      const grouperParJour168 = (arr) => [{ label: 'jeu. 08/12', tns: arr }], fmtDateHeure = (s) => String(s);
      ${rc.replace('const renderCalendrier172', 'var renderCalendrier172')}
      this.__liste.innerHTML = '';
      renderCalendrier172();
    }).call(this);
  `, sb);

  const collect = () => {
    const texts = [];
    const walk = (e) => { for (const c of (e.children || [])) { if (c.nodeType === 3) texts.push(c.textContent); else walk(c); } };
    walk(sb.__liste);
    return texts;
  };

  let bad = 0;
  sb.__liste = mkEl('div');
  renderOnce(live);
  let texts = collect();
  console.log('--- hub, données live /api/plateforme (' + live.length + ' tournoi(s)) ---');
  console.log(texts.join(' | '));
  let hits = texts.filter(t => /null|undefined/i.test(t));
  if (hits.length) { bad++; console.error('NULL TROUVÉ (live): ' + JSON.stringify(hits)); } else console.log('✓ live: aucun "null"/"undefined" rendu');

  sb.__liste = mkEl('div');
  renderOnce(fixture);
  texts = collect();
  console.log('--- hub, fixture categorie/evenement/lieu = null (vieux serveur) ---');
  console.log(texts.join(' | '));
  hits = texts.filter(t => /null|undefined/i.test(t));
  if (hits.length) { bad++; console.error('NULL TROUVÉ (fixture null): ' + JSON.stringify(hits)); } else console.log('✓ fixture null: aucun "null"/"undefined" rendu');

  if (bad) { console.error('SMOKE HUB: ÉCHEC'); process.exit(1); }
  console.log('SMOKE HUB: PASS');
})().catch(e => { console.error('SMOKE HUB: ERREUR', e); process.exit(2); });
