// 230: smoke test du hub — rejoue le VRAI renderCalendrier172 extrait du index.html servi,
// avec le VRAI el/txt187/t du common.js servi et les VRAIES données de /api/plateforme,
// PLUS un fixture avec categorie/evenement/lieu = null (simule un vieux serveur pré-228).
// Échoue (exit 1) si le moindre texte rendu contient "null" ou "undefined".
// Usage : BASE=http://127.0.0.1:PORT node test/smoke-hub.js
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

  const mkEl = (tag) => {
    const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, className: '', listeners: {},
      append(...cs) { for (const c of cs) { if (c == null || c === false) continue; e.children.push(c); } },
      setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'class') e.className = String(v); },
      getAttribute(k) { return (k in e.attrs) ? e.attrs[k] : null; },
      addEventListener(t, f) { (e.listeners[t] = e.listeners[t] || []).push(f); },
      set textContent(v) { e.children = [{ nodeType: 3, textContent: String(v) }]; },
      get textContent() { return e.children.map(c => c.nodeType === 3 ? c.textContent : (c.textContent || '')).join(''); },
      set innerHTML(v) { if (v === '') e.children = []; }, get innerHTML() { return ''; } };
    return e;
  };
  const sb = { console, LANG: 'fr', URLSearchParams, Promise, JSON, Math, Date, Intl, Array, Object, String, Number, Boolean, RegExp, Error, Set, Map,
    document: { createElement: mkEl, createTextNode: (s) => ({ nodeType: 3, textContent: String(s) }) } };
  vm.createContext(sb);
  for (const fn of ['t', 'txt187', 'el']) {
    const code = extractFn(cj, 'function ' + fn + '(');
    if (!code) { console.error('ECHEC: fonction ' + fn + ' absente du common.js servi'); process.exit(1); }
    vm.runInContext(code, sb);
  }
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
