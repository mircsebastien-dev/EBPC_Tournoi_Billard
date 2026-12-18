// 247 — Suite de NON-RÉGRESSION read-only.
// Tourne contre un serveur local (BASE=http://127.0.0.1:4100) OU contre l'app déployée
// (BASE=https://ebpc-tournoi-billard-test.fly.dev, lancé en CI après le deploy).
// Aucun POST mutatif : seuls des GET + des appels qui échouent 401 AVANT toute écriture.
// Objectif : attraper toute régression de contrat d'API, de page servie, de service worker ou de fuite de champ
// (ex. « nullnull » -> wrapper 232, fuite du champ source de l'annuaire -> 238, agent sans compte -> 240).
// 254 : sécurité read-only (injection SQL/XSS en query, id NaN, body > 256ko -> 413, headers sécu), routes agent 401,
// isolation club (?club= et X-Club), parité i18n des 4 dictionnaires de common.js, PWA plateforme (manifest + icône).
const BASE = (process.env.BASE || 'http://127.0.0.1:3000').replace(/\/$/, '');
let ok = 0, ko = 0;
function check(name, cond, detail) {
  if (cond) { ok++; console.log('  OK  ' + name); }
  else { ko++; console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
async function get(path, headers) {
  const r = await fetch(BASE + path, { headers: headers || {} });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch (e) {}
  return { status: r.status, data, text };
}
(async () => {
  // ---------- contrats API ----------
  const health = await get('/api/health');
  check('GET /api/health -> 200 { ok: true }', health.status === 200 && health.data && health.data.ok === true, health.status + ' ' + health.text.slice(0, 80));

  const pf = await get('/api/plateforme');
  check('GET /api/plateforme -> 200, clubs non vide, annuaire_total >= 750, tournois tableau',
    pf.status === 200 && pf.data && Array.isArray(pf.data.clubs) && pf.data.clubs.length > 0 && typeof pf.data.annuaire_total === 'number' && pf.data.annuaire_total >= 750 && Array.isArray(pf.data.tournois),
    pf.status + ' annuaire_total=' + (pf.data && pf.data.annuaire_total));

  const an = await get('/api/annuaire');
  const rowsAn = (an.data && an.data.clubs) || [];
  check('GET /api/annuaire -> 200, total >= 750, chaque salle géocodée (lat/lon nombres) + disciplines + flags ffb/salle_commerciale, AUCUN champ « source » (238)',
    an.status === 200 && an.data && an.data.total >= 750 && rowsAn.length > 0 && rowsAn.every(r => typeof r.lat === 'number' && typeof r.lon === 'number' && r.disciplines && typeof r.disciplines === 'object' && 'ffb' in r && 'salle_commerciale' in r && !('source' in r)),
    an.status + ' total=' + (an.data && an.data.total) + ' rows=' + rowsAn.length);

  const anQ = await get('/api/annuaire?q=' + encodeURIComponent('Toulouse'));
  check('GET /api/annuaire?q=Toulouse -> 200 tableau', anQ.status === 200 && anQ.data && Array.isArray(anQ.data.clubs), anQ.status);

  const anGeo = await get('/api/annuaire?lat=43.6047&lon=1.4442&rayon=25&limit=20');
  const rowsGeo = (anGeo.data && anGeo.data.clubs) || [];
  const triGeo = rowsGeo.every((r, i) => i === 0 || rowsGeo[i - 1].distance_km <= r.distance_km);
  check('GET /api/annuaire?lat&lon&rayon -> distance_km nombre sur chaque ligne, tri croissant',
    anGeo.status === 200 && rowsGeo.length > 0 && rowsGeo.every(r => typeof r.distance_km === 'number') && triGeo,
    anGeo.status + ' rows=' + rowsGeo.length);

  const clubs = await get('/api/clubs');
  const clubsRows = (clubs.data && clubs.data.clubs) || [];
  check('GET /api/clubs -> 200 { clubs: [...] }, chaque club a slug + nom',
    clubs.status === 200 && Array.isArray(clubsRows) && clubsRows.length > 0 && clubsRows.every(c => c.slug && c.nom), clubs.status);

  const etat = await get('/api/etat');
  const etatOk = etat.status === 200 && etat.data && 'actif' in etat.data && 'amical' in etat.data && 'historique' in etat.data && 'club' in etat.data
    && (!etat.data.actif || (etat.data.actif.tournoi && typeof etat.data.actif.tournoi.id === 'number' && typeof etat.data.actif.tournoi.nom === 'string' && Array.isArray(etat.data.actif.matchs) && etat.data.actif.matchs.every(m => (typeof m.id === 'number' || typeof m.id === 'string') && typeof m.etat === 'string'))); // id string = match virtuel « vN » accepté
  check('GET /api/etat -> 200, clés actif/amical/historique/club ; si actif : tournoi {id,nom} + matchs [{id,etat}]', etatOk, etat.status);

  const bogus = await get('/api/etat', { 'X-Club': 'zz-bogus-247' });
  check('GET /api/etat avec X-Club inconnu -> 404 « Club inconnu » (isolation)', bogus.status === 404 && bogus.data && /Club inconnu/.test(String(bogus.data.error)), bogus.status + ' ' + (bogus.data && bogus.data.error));

  const agGet = await get('/api/agent/messages');
  check('GET /api/agent/messages sans compte -> 401', agGet.status === 401, agGet.status);
  const agPost = await fetch(BASE + '/api/agent/message', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  await agPost.text();
  check('POST /api/agent/message sans compte -> 401 (avant toute écriture)', agPost.status === 401, agPost.status);

  const nf = await get('/api/nope-247');
  check('GET /api/nope-247 -> 404 JSON { error }', nf.status === 404 && nf.data && typeof nf.data.error === 'string', nf.status);

  // ---------- pages servies ----------
  const pages = ['/', '/tv.html', '/match.html', '/tableau.html', '/agent.html', '/annuaire.html', '/confidentialite.html', '/admin.html', '/aide.html', '/joueurs.html', '/defis.html', '/dispos.html', '/sw.js', '/common.js', '/admin-common.js', '/compte-vues.js', '/push-client.js', '/style.css', '/manifest.webmanifest', '/favicon.svg'];
  const pagesRes = await Promise.all(pages.map(p => get(p)));
  const pagesKo = pages.filter((p, i) => pagesRes[i].status !== 200);
  check('Pages statiques -> 200 (' + pages.length + ' pages : hub, tv, match, tableau, agent, annuaire, admin, sw, common…)', pagesKo.length === 0, 'KO: ' + pagesKo.join(', '));

  // ---------- service worker : version + precache complet ----------
  const sw = pagesRes[pages.indexOf('/sw.js')];
  const vApp = sw.text.match(/tpc-app-v(\d+)/), vApi = sw.text.match(/tpc-api-v(\d+)/);
  check('sw.js : tpc-app-vNNN et tpc-api-vNNN même version + /agent.html et /annuaire.html en precache',
    !!(vApp && vApi && vApp[1] === vApi[1]) && sw.text.includes("'/agent.html'") && sw.text.includes("'/annuaire.html'"),
    (vApp && vApp[0]) + ' / ' + (vApi && vApi[0]));

  const mShell = sw.text.match(/SHELL_175\s*=\s*\[([\s\S]*?)\]/);
  const shellEntries = mShell ? [...mShell[1].matchAll(/'([^']+)'/g)].map(x => x[1]).filter(s => s.startsWith('/')) : [];
  const shellRes = await Promise.all(shellEntries.map(p => get(p)));
  const shellKo = shellEntries.filter((p, i) => shellRes[i].status !== 200);
  check('SHELL_175 (' + shellEntries.length + ' entrées extraites du sw.js) : chaque fichier du precache -> 200', shellEntries.length >= 15 && shellKo.length === 0, 'KO: ' + shellKo.join(', '));

  // ---------- gardes anti-régression connues ----------
  const idx = pagesRes[pages.indexOf('/')];
  check('index.html servi avec le wrapper DOM 232 (__patch232) + gardes txt187(tn.categorie) — anti « nullnull »',
    idx.status === 200 && idx.text.includes('__patch232') && idx.text.includes('txt187(tn.categorie)'), idx.status);

  const cjs = pagesRes[pages.indexOf('/common.js')];
  check('common.js servi avec txt187 + monterPanneauAgent240 + normalisation body objet (242)',
    cjs.text.includes('function txt187(') && cjs.text.includes('function monterPanneauAgent240(') && cjs.text.includes("typeof opts.body !== 'string'"), '');

  const att = await get('/admin-tournoi.html');
  check('admin-tournoi.html : bouton agent btn-agent-242 en globalThis.t (pas de TDZ — 243)', att.status === 200 && att.text.includes('btn-agent-242') && att.text.includes("globalThis.t('Assistant')"), att.status);

  const adm = await get('/admin.html');
  check('admin.html : raccourci agent href /agent.html (243)', adm.status === 200 && adm.text.includes("href: '/agent.html'"), adm.status);

  const man = pagesRes[pages.indexOf('/manifest.webmanifest')];
  check('manifest hub (sans club) -> 200, name « The Pool Corner », start_url hub, icônes >= 2',
    man.status === 200 && man.data && man.data.name === 'The Pool Corner' && String(man.data.start_url).includes('hub=1') && Array.isArray(man.data.icons) && man.data.icons.length >= 2,
    man.status + ' ' + (man.data && man.data.name));


  // ---------- 254. sécurité read-only : injection, ids NaN, gros payload, headers ----------
  const inj = await get('/api/annuaire?q=' + encodeURIComponent("' OR 1=1 --"));
  check('254 GET /api/annuaire?q=<injection SQL> -> 200 JSON tableau (requête paramétrée, jamais de 500)', inj.status === 200 && inj.data && Array.isArray(inj.data.clubs), inj.status);

  const xssR = await fetch(BASE + '/api/annuaire?q=' + encodeURIComponent('<script>alert(1)</script>'));
  const xssT = await xssR.text(); let xssD = null; try { xssD = JSON.parse(xssT); } catch (e) {}
  check('254 GET /api/annuaire?q=<script> -> 200 + Content-Type application/json + body JSON (jamais du HTML rendu)',
    xssR.status === 200 && xssD && Array.isArray(xssD.clubs) && String(xssR.headers.get('content-type') || '').includes('application/json'),
    xssR.status + ' ct=' + xssR.headers.get('content-type'));

  const bigQ = await get('/api/annuaire?q=' + 'a'.repeat(5000));
  check('254 GET /api/annuaire?q=5000 cars -> < 500 (jamais de 500)', bigQ.status < 500, bigQ.status);

  const nanMatch = await get('/api/match/abc/stats');
  check('254 GET /api/match/abc/stats (id NaN) -> 404 JSON { error }, pas de 500', nanMatch.status === 404 && nanMatch.data && typeof nanMatch.data.error === 'string', nanMatch.status);

  const nanEtat = await get('/api/etat?tournoi_id=abc');
  check('254 GET /api/etat?tournoi_id=abc -> < 500 (repli sur le tournoi actif)', nanEtat.status < 500, nanEtat.status);

  const bigPost = await fetch(BASE + '/api/joueur', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pseudo: 'x'.repeat(300 * 1024) }) });
  await bigPost.text();
  check('254 POST /api/joueur avec un body > 256ko -> 413 (refusé au parse, aucune écriture)', bigPost.status === 413, bigPost.status);

  const hdrs = await fetch(BASE + '/api/health');
  await hdrs.text();
  check('254 headers de sécurité sur /api/health : nosniff + CSP default-src self + X-Frame-Options DENY',
    hdrs.headers.get('x-content-type-options') === 'nosniff' && String(hdrs.headers.get('content-security-policy') || '').includes("default-src 'self'") && hdrs.headers.get('x-frame-options') === 'DENY',
    'XCTO=' + hdrs.headers.get('x-content-type-options') + ' XFO=' + hdrs.headers.get('x-frame-options'));

  const agExec = await fetch(BASE + '/api/agent/exec', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  await agExec.text();
  check('254 POST /api/agent/exec sans compte -> 401 (avant toute exécution)', agExec.status === 401, agExec.status);

  const agDel = await fetch(BASE + '/api/agent/messages', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  await agDel.text();
  check('254 DELETE /api/agent/messages sans compte -> 401 (246)', agDel.status === 401, agDel.status);

  const clubQ = await get('/api/etat?club=zz-bogus-254');
  check('254 GET /api/etat?club=inconnu -> 404 Club inconnu (isolation)', clubQ.status === 404 && clubQ.data && /Club inconnu/.test(String(clubQ.data.error)), clubQ.status);

  const clubOk = clubsRows[0] ? await get('/api/etat', { 'X-Club': clubsRows[0].slug }) : { status: 0 };
  check('254 GET /api/etat avec X-Club valide (1er slug de /api/clubs) -> 200', clubOk.status === 200, clubOk.status);

  // ---------- 254. i18n : parité des 4 dictionnaires de common.js ----------
  function dictKeys254(src, name) {
    const i = src.indexOf('const ' + name + ' = {');
    if (i < 0) return -1;
    const j = src.indexOf('\n};', i);
    return (src.slice(i, j).match(/\n  "[^"]+"/g) || []).length;
  }
  const kEN = dictKeys254(cjs.text, 'I18N'), kES = dictKeys254(cjs.text, 'I18N_ES'), kIT = dictKeys254(cjs.text, 'I18N_IT'), kDE = dictKeys254(cjs.text, 'I18N_DE');
  check('254 i18n common.js : I18N / I18N_ES / I18N_IT / I18N_DE présents et même nb de clés (> 100)', kEN > 100 && kEN === kES && kES === kIT && kIT === kDE, [kEN, kES, kIT, kDE].join('/'));

  // ---------- 254. PWA plateforme (226) ----------
  const manP = await get('/manifest-plateforme.webmanifest');
  check('254 GET /manifest-plateforme.webmanifest -> 200 name The Pool Corner', manP.status === 200 && manP.data && manP.data.name === 'The Pool Corner', manP.status);
  const icP = await get('/icon-plateforme-192.png');
  check('254 GET /icon-plateforme-192.png -> 200', icP.status === 200, icP.status);

  console.log('\n=== ' + ok + ' OK / ' + ko + ' ÉCHEC — BASE=' + BASE + ' ===');
  process.exit(ko ? 1 : 0);
})().catch(e => { console.error('FATALE', e); process.exit(2); });
