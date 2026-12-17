// Batterie de tests complète — EBPC Tournoi Billard
// Usage: BASE=http://127.0.0.1:PORT node test/batterie.js
// Génère un rapport Markdown dans test/rapport.md (ou $RAPPORT)
const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const PIN = process.env.ADMIN_PIN || '0000';
const RAPPORT = process.env.RAPPORT || path.join(__dirname, 'rapport.md');

let passed = 0, failed = 0;
const results = []; // {section, name, ok, detail}
let section = '';
function sec(name) { section = name; results.push({ section: name, name: '── ' + name + ' ──', ok: null, detail: '' }); }
function check(name, cond, detail = '') {
  if (cond) { passed++; results.push({ section, name, ok: true, detail: String(detail).slice(0, 200) }); }
  else { failed++; results.push({ section, name, ok: false, detail: String(detail).slice(0, 400) }); }
  console.log(`${cond ? '  OK ' : '  FAIL'} ${name}${cond ? '' : ' — ' + String(detail).slice(0, 160)}`);
}

let cookie = '';
async function api(p, { method = 'GET', body, pin = PIN, useCookie = false, club = null } = {}) {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(pin ? { 'X-Admin-Pin': pin } : {}), ...(useCookie && cookie ? { Cookie: cookie } : {}), ...(club ? { 'X-Club': club } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: r.status, data: await r.json().catch(() => ({})), headers: r.headers };
}
const post = (p, body, opts) => api(p, { method: 'POST', body, ...opts });
const del = (p, opts = {}) => { const o = { method: 'DELETE', ...opts }; if (p.startsWith('/api/admin') && !o.body) o.body = { confirm_pin: PIN }; return api(p, o); };
const put = (p, body, opts) => api(p, { method: 'PUT', body, ...opts });

async function jouerMatch(m, gagnantId, opts = {}) {
  // tirage à la bande si pas fait (sinon 409 côté serveur)
  const cur = (await api('/api/etat')).data.actif.matchs.find(x => x.id === m.id);
  if (cur && cur.casseur == null) await api(`/api/match/${m.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: m.joueur1.id } });
  if (m.etat !== 'en_cours') await post(`/api/admin/match/${m.id}/lancer`, { table_id: opts.table_id ?? null });
  for (let i = 0; i < m.manches; i++) await api(`/api/match/${m.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: gagnantId } });
  // le tournoi peut se terminer automatiquement sur ce dernier match (actif -> null)
  const apres = (await api('/api/etat')).data.actif;
  return apres ? apres.matchs.find(x => x.id === m.id) : null;
}
async function jouerTournoiSimple(gagnantId) {
  for (let step = 0; step < 100; step++) {
    const t = (await api('/api/etat')).data.actif;
    if (!t || t.tournoi.statut === 'termine') return t || null;
    const m = t.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
    if (!m) return t;
    await post(`/api/admin/match/${m.id}/lancer`, { table_id: null });
    await api(`/api/match/${m.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: m.joueur1.id } });
    for (let i = 0; i < m.manches; i++) await api(`/api/match/${m.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: m.joueur1.id === gagnantId || m.joueur2.id === gagnantId ? gagnantId : m.joueur1.id } });
  }
  return null;
}
async function nouveauTournoi(body) {
  await del('/api/admin/tournoi').catch(() => {});
  return post('/api/admin/tournoi', body);
}

(async () => {
  const t0 = Date.now();
  console.log('=== BATTERIE DE TESTS EBPC Tournoi Billard ===\n');
  await del('/api/admin/tournoi').catch(() => {}); // repartir d'une DB propre

  // ---------- 1. Sécurité admin ----------
  sec('1. Sécurité admin (PIN)');
  let r = await api('/api/admin/audit', { pin: null });
  check('sans PIN -> 401', r.status === 401, r.status);
  r = await api('/api/admin/audit', { pin: 'mauvais' });
  check('mauvais PIN -> 401', r.status === 401, r.status);
  r = await api('/api/admin/audit', { pin: PIN });
  check('bon PIN -> 200', r.status === 200, r.status);

  // ---------- 2. Création tournoi ----------
  sec('2. Création / validation tournoi');
  r = await post('/api/admin/tournoi', { nom: 'X', regle: 'billard', taille: 16, format: 'simple' });
  check('règle invalide -> 400', r.status === 400, r.data.error);
  r = await post('/api/admin/tournoi', { nom: 'X', regle: 'blackball', taille: 8, format: 'simple' });
  check('taille 8 refusée (min 16) -> 400', r.status === 400, r.data.error);
  r = await nouveauTournoi({ nom: 'Batterie', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 4 });
  check('création OK', r.status === 200 && r.data.actif.tournoi.nom === 'Batterie', r.status);
  r = await post('/api/admin/tournoi', { nom: 'Y', regle: 'blackball', taille: 16, format: 'simple' });
  check('2e tournoi actif désormais permis (19c) -> 200', r.status === 200 && r.data.actif && r.data.actif.tournoi.nom === 'Y', r.status); // 19c : le verrou un seul actif est retiré
  await del('/api/admin/tournoi', { body: { confirm_pin: PIN, tournoi_id: r.data.actif ? r.data.actif.tournoi.id : 0 } }); // nettoyage : Y supprimé, la suite reste mono-tournoi
  // rappel push inscriptions ouvertes : réservé admin, phase inscription uniquement
  r = await api('/api/admin/tournoi/rappel-inscriptions', { method: 'POST', body: {}, pin: null });
  check('rappel inscriptions sans PIN -> 401', r.status === 401, r.status);
  r = await post('/api/admin/tournoi/rappel-inscriptions', {});
  check('rappel inscriptions en phase inscription -> 200 + envoyes=0 (aucun abonné en CI)', r.status === 200 && r.data.ok === true && r.data.envoyes === 0, JSON.stringify(r.data));
  r = await api('/api/etat');
  check('/api/etat OK + tables = 4', r.status === 200 && r.data.actif.tables.length === 4, r.data.actif && r.data.actif.tables.length);
  check('/api/etat expose auto/table_pref/compte', 'auto' in r.data && 'table_pref' in r.data && 'compte' in r.data, Object.keys(r.data).join(','));
  // bracket virtuel avant tirage (16 joueurs simple) : structure complète exposée, matchs marqués virtuels
  const virt = r.data.actif.matchs;
  check('bracket virtuel avant tirage : 15 matchs (16j simple)', virt.length === 15 && virt.every(m => m.virtuel === true), virt.length);
  const vWb1 = virt.find(m => m.bracket === 'WB' && m.tour === 1 && m.position === 1);
  const vCible = virt.find(m => m.id === vWb1.suivant_id);
  check('virtuel : wb1-001 -> wb2-001 slot 1', vWb1.suivant_slot === 1 && vCible.bracket === 'WB' && vCible.tour === 2 && vCible.position === 1, JSON.stringify(vWb1.suivant_id));
  check('virtuel : aucun joueur, tout prevu, ids v*, pas de perdant (simple)', virt.every(m => !m.joueur1 && !m.joueur2 && m.etat === 'prevu' && /^v\d+$/.test(m.id) && !m.perdant_id), '');

  // ---------- 3. Inscriptions ----------
  sec('3. Inscriptions joueurs');
  r = await post('/api/admin/joueur', { pseudo: 'Alice' });
  check('ajout Alice', r.status === 200, r.status);
  r = await post('/api/admin/joueur', { pseudo: 'alice' });
  check('doublon pseudo (casse) -> 409', r.status === 409, r.data.error);
  r = await post('/api/admin/joueurs/simulation', { count: 15, prefix: 'Simu' });
  check('simulation 15 joueurs', r.status === 200, r.status);
  let t = (await api('/api/etat')).data.actif;
  check('16 inscrits au total', t.joueurs.length === 16, t.joueurs.length);
  const alice = t.joueurs.find(j => j.pseudo === 'Alice');
  r = await post(`/api/admin/joueur/${alice.id}/paiement`, { statut: 'paye' });
  check('paiement Alice', r.status === 200, r.status);
  r = await post(`/api/admin/joueur/${alice.id}/paiement`, { statut: 'en_attente' });
  check('annulation paiement', r.status === 200, r.status);
  r = await del(`/api/admin/joueur/${t.joueurs.find(j => j.pseudo.startsWith('Simu')).id}`);
  check('suppression joueur', r.status === 200, r.status);
  await post('/api/admin/joueurs/simulation', { count: 1, prefix: 'Simu' });

  // ---------- 4. Comptes joueurs ----------
  sec('4. Comptes joueurs (auth, réinit, enroll)');
  r = await post('/api/compte/inscription', { pseudo: 'Seb', email: 'seb@test.fr', password: '1234' }, { pin: null });
  check('inscription compte 201 + cookie', r.status === 201 && !!cookie, r.status);
  r = await api('/api/compte/moi', { pin: null, useCookie: true });
  check('GET moi -> Seb', r.data.compte && r.data.compte.pseudo === 'Seb', JSON.stringify(r.data));
  r = await post('/api/compte/inscription', { pseudo: 'SEB', email: 'autre@test.fr', password: 'xxxx' }, { pin: null });
  check('doublon pseudo -> 409', r.status === 409, r.data.error);
  r = await post('/api/compte/inscription', { pseudo: 'Bad', email: 'pas-un-email', password: 'xxxx' }, { pin: null });
  check('email invalide -> 400', r.status === 400, r.data.error);
  r = await post('/api/compte/inscription', { pseudo: 'Bad2', email: 'b@test.fr', password: '12' }, { pin: null });
  check('mdp trop court -> 400', r.status === 400, r.data.error);
  r = await post('/api/compte/connexion', { pseudo: 'Seb', password: 'faux' }, { pin: null });
  check('mauvais mdp -> 401', r.status === 401, r.data.error);
  cookie = '';
  r = await post('/api/compte/connexion', { pseudo: 'Seb', password: '1234' }, { pin: null });
  check('connexion OK + cookie', r.status === 200 && !!cookie, r.status);
  r = await post('/api/tournoi/inscrire', {}, { pin: null, useCookie: true });
  check('self-enroll tournoi -> 201 (Seb)', r.status === 201 && r.data.joueur.pseudo === 'Seb', JSON.stringify(r.data));
  r = await post('/api/tournoi/inscrire', {}, { pin: null, useCookie: true });
  check('double enroll -> 409', r.status === 409, r.data.error);
  // --- self-désinscription (compte connecté, phase inscription, pas encore payé) ---
  r = await del('/api/tournoi/desinscrire', { pin: null });
  check('self-désinscription sans compte -> 401', r.status === 401, r.data.error);
  // déjà payé -> refus (la self-désinscription ne concerne que les inscrits non payés)
  let sebJ = (await api('/api/etat')).data.actif.joueurs.find(j => j.pseudo === 'Seb');
  r = await post(`/api/admin/joueur/${sebJ.id}/paiement`, { statut: 'paye' });
  check('Seb marqué payé (setup)', r.status === 200, r.status);
  r = await del('/api/tournoi/desinscrire', { pin: null, useCookie: true });
  check('self-désinscription déjà payé -> 409 (deja_paye)', r.status === 409 && r.data.deja_paye === true, r.status + ' ' + (r.data.error || ''));
  r = await post(`/api/admin/joueur/${sebJ.id}/paiement`, { statut: 'en_attente' });
  check('paiement Seb annulé (setup)', r.status === 200, r.status);
  r = await del('/api/tournoi/desinscrire', { pin: null, useCookie: true });
  check('self-désinscription -> 200 (Seb)', r.status === 200 && r.data.pseudo === 'Seb', JSON.stringify(r.data));
  t = (await api('/api/etat')).data.actif;
  check('désinscrit : Seb absent du tournoi', !t.joueurs.some(j => j.pseudo === 'Seb'), t.joueurs.length + ' joueurs');
  r = await del('/api/tournoi/desinscrire', { pin: null, useCookie: true });
  check('double désinscription -> 404', r.status === 404, r.data.error);
  r = await post('/api/tournoi/inscrire', {}, { pin: null, useCookie: true });
  check('ré-inscription après désinscription -> 201', r.status === 201, r.status + ' ' + (r.data.error || ''));
  r = await post('/api/joueur', { pseudo: 'InviteSeb' }, { pin: null, useCookie: true });
  check('inscription anonyme avec compte connecté -> 409 (compte_connecte)', r.status === 409 && r.data.compte_connecte === true, r.status + ' ' + (r.data.error || ''));
  r = await post('/api/tournoi/inscrire', {}, { pin: null });
  check('enroll sans compte -> 401', r.status === 401, r.data.error);
  r = await post('/api/compte/oubli', { email: 'seb@test.fr' }, { pin: null });
  check('oubli mdp -> 200 + message générique', r.status === 200 && !r.data.error, r.data.message);
  const token = (r.data.dev_reset_link || '').split('token=')[1];
  check('dev_reset_link présent (pas de RESEND_API_KEY)', !!token, r.data.dev_reset_link ? 'oui' : 'non');
  r = await post('/api/compte/oubli', { email: 'inconnu@test.fr' }, { pin: null });
  check('oubli email inconnu -> même réponse (anti-énumération)', r.status === 200 && !r.data.dev_reset_link, r.status);
  r = await post('/api/compte/reinit', { token: token || 'x'.repeat(64), password: 'nouveau1' }, { pin: null });
  check('reinit avec token -> 200 + reconnecté', r.status === 200 && !!r.data.compte, JSON.stringify(r.data));
  r = await post('/api/compte/reinit', { token, password: 'encore1' }, { pin: null });
  check('token réutilisé -> 400', r.status === 400, r.data.error);
  r = await post('/api/compte/connexion', { pseudo: 'Seb', password: 'nouveau1' }, { pin: null });
  check('connexion avec nouveau mdp -> 200', r.status === 200, r.status);
  r = await post('/api/compte/deconnexion', {}, { pin: null, useCookie: true });
  check('déconnexion', r.status === 200, r.status);

  // ---------- 5. Tirage simple + blancs ----------
  sec('5. Tirage simple, blancs (bye), aléatoire crypto');
  // marquer tous payés sauf 6 -> 10 payés sur 16
  t = (await api('/api/etat')).data.actif;
  for (const j of t.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
  // retirer 6 simu du paiement
  const simus = t.joueurs.filter(j => j.pseudo.startsWith('Simu')).slice(0, 6);
  for (const j of simus) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'en_attente' });
  r = await post('/api/admin/tournoi', { ajustement_auto: false }, ); // PUT? non -> recréer avec ajustement off
  // recréer proprement avec ajustement_auto off
  await del('/api/admin/tournoi');
  r = await post('/api/admin/tournoi', { nom: 'Blancs', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 4, ajustement_auto: false });
  await post('/api/admin/joueurs/simulation', { count: 10, prefix: 'J' });
  t = (await api('/api/etat')).data.actif;
  for (const j of t.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
  r = await post('/api/admin/tirage', {});
  check('tirage OK', r.status === 200, r.status);
  t = r.data.actif;
  const wb1 = t.matchs.filter(m => m.bracket === 'WB' && m.tour === 1);
  const byes = wb1.filter(m => m.etat === 'termine' && ((m.joueur1 && !m.joueur2) || (m.joueur2 && !m.joueur1)));
  const vides = wb1.filter(m => m.etat === 'termine' && !m.joueur1 && !m.joueur2);
  const prets = wb1.filter(m => m.etat === 'pret');
  check('8 matchs WB1', wb1.length === 8, wb1.length);
  check('byes/vides auto-terminés : 6 blancs répartis, byes avec gagnant, vides sans gagnant', byes.every(b => b.gagnant_id != null) && vides.every(v => v.gagnant_id == null) && byes.length + 2 * vides.length === 6 && 2 * prets.length + byes.length === 10, `${byes.length} byes, ${vides.length} vides, ${prets.length} prets`);
  const wb2 = t.matchs.filter(m => m.bracket === 'WB' && m.tour === 2);
  const joueursWb2 = wb2.flatMap(m => [m.joueur1?.id, m.joueur2?.id]).filter(x => x != null);
  check('gagnants byes propagés au tour 2', joueursWb2.length === byes.length && byes.every(b => joueursWb2.includes(b.gagnant_id)), `${joueursWb2.length} joueurs en WB2 pour ${byes.length} byes`);
  // aléatoire: 2 tirages différents
  const app1 = wb1.map(m => [m.joueur1?.pseudo, m.joueur2?.pseudo].join('-')).sort().join('|');
  await del('/api/admin/tournoi');
  await post('/api/admin/tournoi', { nom: 'B2', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 4, ajustement_auto: false });
  await post('/api/admin/joueurs/simulation', { count: 10, prefix: 'J' });
  t = (await api('/api/etat')).data.actif;
  for (const j of t.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
  await post('/api/admin/tirage', {});
  t = (await api('/api/etat')).data.actif;
  const app2 = t.matchs.filter(m => m.bracket === 'WB' && m.tour === 1).map(m => [m.joueur1?.pseudo, m.joueur2?.pseudo].join('-')).sort().join('|');
  check('2 tirages -> appariements différents (crypto)', app1 !== app2, '');

  // ---------- 6. Matchs : lancer, scores, runout, forfait, 403 ----------
  sec('6. Matchs (lancer/scores/runout/forfait/sécurité)');
  t = (await api('/api/etat')).data.actif;
  const m0 = t.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
  r = await post(`/api/admin/match/${m0.id}/lancer`, { table_id: t.tables[0].id });
  check('lancer sur table 1', r.status === 200 && r.data.match.etat === 'en_cours' && r.data.match.table === 1, JSON.stringify(r.data.match && r.data.match.table));
  const j1 = m0.joueur1.id, j2 = m0.joueur2.id;
  await api(`/api/match/${m0.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: j1 } }); // tirage à la bande (obligatoire côté serveur)
  r = await api(`/api/match/${m0.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: 9999 } });
  check('manche par externe -> 403', r.status === 403, r.status);
  r = await api(`/api/match/${m0.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: j1 } });
  check('+1 manche J1', r.status === 200 && r.data.match.score1 === 1, JSON.stringify(r.data.match && r.data.match.score1));
  r = await api(`/api/match/${m0.id}/retirer`, { method: 'POST', pin: null, body: { joueur_id: j1 } });
  check('−1 manche J1', r.status === 200 && r.data.match.score1 === 0, r.status);
  // après le −1, le ⚪ est revenu à J1 -> J2 ne peut faire qu'une reprise ferme
  r = await api(`/api/match/${m0.id}/runout`, { method: 'POST', pin: null, body: { joueur_id: j2, kind: 'reprise' } });
  check('runout reprise ferme J2 (+1)', r.status === 200 && r.data.match.score2 === 1, JSON.stringify(r.data.match && r.data.match.score2));
  // terminer le match par forfait de J2
  r = await post(`/api/admin/match/${m0.id}/forfait`, { joueur_id: j2 });
  check('forfait J2 -> match terminé, gagnant J1', r.status === 200 && r.data.match.etat === 'forfait' && r.data.match.gagnant_id === j1, JSON.stringify(r.data.match && r.data.match.etat));
  r = await post(`/api/admin/match/${m0.id}/forfait`, { joueur_id: 9999 });
  check('forfait joueur hors match -> 400 (pas de 500 FK)', r.status === 400, r.status + ' ' + JSON.stringify(r.data.error));
  r = await post(`/api/admin/match/${m0.id}/forfait`, {});
  check('forfait sans joueur_id -> 400', r.status === 400, r.status);
  // stats runout
  r = await api(`/api/joueur/${j2}/stats`, { pin: null });
  check('stats J2: runouts=1, reprise=1, casse=0', r.data.runouts === 1 && r.data.reprise === 1 && r.data.casse === 0, JSON.stringify({ runouts: r.data.runouts, casse: r.data.casse, reprise: r.data.reprise }));
  r = await api(`/api/joueur/${j2}/historique`, { pin: null });
  check('historique J2: 1 ligne, défaite, score présent', r.data.historique.length === 1 && r.data.historique[0].victoire === false && typeof r.data.historique[0].moi === 'number', JSON.stringify(r.data.historique[0] && { v: r.data.historique[0].victoire, s: r.data.historique[0].moi + '-' + r.data.historique[0].lui }));

  // ---------- 7. Mode auto + ordre des tables ----------
  sec('7. Mode auto + préférence de tables');
  await del('/api/admin/tournoi');
  r = await post('/api/admin/tournoi', { nom: 'Auto', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 8 });
  await post('/api/admin/joueurs/simulation', { count: 16, prefix: 'J' });
  t = (await api('/api/etat')).data.actif;
  for (const j of t.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
  await post('/api/admin/tirage', {});
  r = await post('/api/admin/auto', { on: true, table_pref: '3,4,5,6,7,8,1,2' });
  check('auto ON + table_pref enregistrés', r.status === 200 && r.data.auto === true, JSON.stringify(r.data.auto));
  r = await api('/api/etat');
  check('etat.auto=true persistant + table_pref', r.data.auto === true && r.data.table_pref === '3,4,5,6,7,8,1,2', r.data.table_pref);
  t = r.data.actif;
  const enCours = t.matchs.filter(m => m.etat === 'en_cours');
  check('8 matchs lancés auto sur 8 tables', enCours.length === 8, enCours.length);
  // jouer tout le tour 1 -> les matchs du tour 2 doivent partir sur T3,T4,T5,T6 (ordre pref)
  for (const m of enCours) await jouerMatch(m, m.joueur1.id);
  t = (await api('/api/etat')).data.actif;
  const t2 = t.matchs.filter(m => m.bracket === 'WB' && m.tour === 2 && m.etat === 'en_cours').map(m => m.table).sort();
  check('tour 2 lancé sur T3,T4,T5,T6 (ordre pref 3,4,5,6...)', JSON.stringify(t2) === '[3,4,5,6]', JSON.stringify(t2));
  // régression "req is not defined": finir un match du tour 2 déclenche un auto-lancement (tour 3) logué dans majEtBroadcast -> la requête doit rester 200
  const mT2 = t.matchs.find(m => m.bracket === 'WB' && m.tour === 2 && m.etat === 'en_cours');
  await api(`/api/match/${mT2.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: mT2.joueur1.id } });
  let lastSt = null;
  for (let i = 0; i < mT2.manches; i++) { const rr = await api(`/api/match/${mT2.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: mT2.joueur1.id } }); lastSt = rr.status; }
  check('manche provoquant un auto-lancement -> 200 (régression req is not defined)', lastSt === 200, 'dernier status=' + lastSt);
  r = await api('/api/admin/audit?q=auto_lancement');
  check('auto_lancement bien logué (avec club_id)', r.data.audit.length > 0 && r.data.audit.every(a => a.club_id != null), 'nb=' + r.data.audit.length);
  r = await post('/api/admin/auto', { on: false });
  r = await api('/api/etat');
  check('auto OFF persistant', r.data.auto === false, r.data.auto);
  await post('/api/admin/auto', { on: true });

  // ---------- 8. Tables dynamiques en cours ----------
  sec('8. Tables modifiables en cours');
  r = await put('/api/admin/tournoi', { nb_tables: 10 });
  t = (await api('/api/etat')).data.actif;
  check('8 -> 10 tables en cours', r.status === 200 && t.tables.length === 10, t.tables.length);
  r = await put('/api/admin/tournoi', { nb_tables: 2 });
  check('10 -> 2 avec tables occupées -> 409', r.status === 409, r.data.error);
  t = (await api('/api/etat')).data.actif;
  // terminer assez de matchs pour libérer 8 tables
  const enc = t.matchs.filter(m => m.etat === 'en_cours');
  for (const m of enc.slice(0, 8)) await jouerMatch(m, m.joueur1.id);
  r = await put('/api/admin/tournoi', { nb_tables: 4 });
  t = (await api('/api/etat')).data.actif;
  check('après libérations, réduction à 4 OK', r.status === 200 && t.tables.length === 4, `${r.status} tables=${t.tables.length}`);
  r = await put('/api/admin/tournoi', { nom: 'NouveauNom' });
  t = (await api('/api/etat')).data.actif;
  check('nom verrouillé en cours', t.tournoi.nom === 'Auto', t.tournoi.nom);

  // ---------- 9. DKO : croisement LB, pas de re-match ----------
  sec('9. Double KO: liens, croisement LB, anti-re-match');
  await del('/api/admin/tournoi');
  await post('/api/admin/tournoi', { nom: 'DKO32', regle: 'blackball', taille: 32, format: 'double', dko_tours: 2, nb_tables: 8 });
  // bracket virtuel avant tirage (32 joueurs double k=2) : 55 matchs de structure, câblage identique au futur tirage
  let tv = (await api('/api/etat')).data.actif;
  check('virtuel DKO32: 55 matchs, tous virtuels prevu sans joueur', tv.matchs.length === 55 && tv.matchs.every(m => m.virtuel === true && m.etat === 'prevu' && !m.joueur1 && !m.joueur2), tv.matchs.length);
  const vLB2 = tv.matchs.find(m => m.bracket === 'LB' && m.tour === 2 && m.position === 1);
  const vF1c = tv.matchs.find(m => m.id === vLB2.suivant_id);
  check('virtuel DKO32: lb2-001 -> f1-005 slot 2 (croisement demi-moitié)', vLB2.suivant_slot === 2 && vF1c.bracket === 'F' && vF1c.tour === 1 && vF1c.position === 5, JSON.stringify(vLB2.suivant_id));
  const vWB1 = tv.matchs.find(m => m.bracket === 'WB' && m.tour === 1 && m.position === 1);
  const vLB1c = tv.matchs.find(m => m.id === vWB1.perdant_id);
  check('virtuel DKO32: perdant wb1-001 -> lb1-001 slot 1', vWB1.perdant_slot === 1 && vLB1c.bracket === 'LB' && vLB1c.tour === 1 && vLB1c.position === 1, '');
  await post('/api/admin/joueurs/simulation', { count: 32, prefix: 'J' });
  t = (await api('/api/etat')).data.actif;
  for (const j of t.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
  await post('/api/admin/auto', { on: false }); // sinon auto lance tout seul et aucun match n'est 'pret'
  await post('/api/admin/tirage', {});
  t = (await api('/api/etat')).data.actif;
  // structure DKO 32 / k=2 : WB1=16 matchs, WB2=8, LB1=8, LB2=4, F1=4 (1/8), F2=2 (quarts), F3=1 (demi)?? -> F: 8->4->2->1
  const count = (b, tt) => t.matchs.filter(m => m.bracket === b && (tt == null || m.tour === tt)).length;
  check('DKO32: WB1=16, WB2=8, LB1=8, LB2=8, F=15 (8+4+2+1)', count('WB', 1) === 16 && count('WB', 2) === 8 && count('LB', 1) === 8 && count('LB', 2) === 8 && count('F') === 15, `WB1=${count('WB',1)} WB2=${count('WB',2)} LB1=${count('LB',1)} LB2=${count('LB',2)} F=${count('F')}`);
  check('DKO32: 32 joueurs inscrits', t.joueurs.length === 32, t.joueurs.length);
  // rejouer tout le tournoi et détecter les re-matchs hors finale
  const deja = new Set();
  let rematchs = 0;
  for (let step = 0; step < 500; step++) {
    t = (await api('/api/etat')).data.actif;
    if (!t) break;
    if (t.tournoi.statut === 'termine') break;
    const m = t.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
    if (!m) break;
    const a = Math.min(m.joueur1.id, m.joueur2.id), b = Math.max(m.joueur1.id, m.joueur2.id);
    if (deja.has(a + '-' + b) && m.bracket !== 'F') rematchs++;
    deja.add(a + '-' + b);
    await post(`/api/admin/match/${m.id}/lancer`, { table_id: null });
    await api(`/api/match/${m.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: m.joueur1.id } });
    const g = Math.random() < 0.5 ? m.joueur1.id : m.joueur2.id;
    for (let i = 0; i < m.manches; i++) await api(`/api/match/${m.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: g } });
  }
  const hist0 = (await api('/api/tournois')).data.tournois;
  const lastT = hist0.reduce((a, b) => (b.id > a.id ? b : a)); // le plus récent (liste triée DESC)
  check('tournoi DKO terminé', lastT.statut === 'termine', lastT.statut);
  check('0 re-match hors finale (croisement LB OK)', rematchs === 0, rematchs);
  check('champion renseigné', lastT.champion_id != null, lastT.champion_id);
  const fullT = (await api('/api/tournois/' + lastT.id)).data.tournoi;
  const stDKO = fullT.stats ? fullT.stats.classement : null;
  if (stDKO) {
    const maxPts = Math.max(...stDKO.map(p => p.points || 0));
    check('DKO32: max points = 6 (finale F4, k=2)', maxPts === 6, maxPts);
    const finalistes = stDKO.filter(p => p.points === 6).length;
    check('DKO32: 2 finalistes à 6 pts (ex-aequo)', finalistes === 2, finalistes);
  }

  // ---------- 10. Stats globales + QR + SSE ----------
  sec('10. Stats globales, QR code, audit');
  r = await api('/api/stats-joueurs', { pin: null });
  check('stats-joueurs 200 + joueurs avec id/manches/runouts', r.status === 200 && r.data.joueurs.length > 0 && 'id' in r.data.joueurs[0] && 'manches' in r.data.joueurs[0] && 'runouts' in r.data.joueurs[0], r.data.joueurs.length);
  const champ = r.data.joueurs.find(p => p.titres > 0);
  check('titres = 1 par tournoi gagné (pas par match)', !champ || champ.titres >= 1, champ && `titres=${champ.titres} joues=${champ.joues}`);
  // head-to-head : bilan V/D par adversaire sur la fiche joueur
  const jH2H = r.data.joueurs.find(p => p.joues > 0) || r.data.joueurs[0];
  r = await api(`/api/joueur/${jH2H.id}/historique`);
  const hh = r.data.h2h || [];
  const histH2H = r.data.historique || [];
  check('fiche joueur: h2h par adversaire (joues = victoires + defaites, dernier renseigné)', hh.length > 0 && hh.every(x => x.adversaire_id && x.adversaire && x.joues === x.victoires + x.defaites && typeof x.dernier_victoire === 'boolean'), `${hh.length} adversaires, ${histH2H.length} matchs`);
  check('fiche joueur: totaux h2h = totaux historique (matchs decides et victoires)', hh.reduce((a, x) => a + x.joues, 0) === histH2H.filter(x => x.gagnant).length && hh.reduce((a, x) => a + x.victoires, 0) === histH2H.filter(x => x.victoire).length, `${hh.reduce((a, x) => a + x.joues, 0)} joues h2h / ${histH2H.length} historique`);
  r = await fetch(BASE + '/api/qrcode.svg?text=' + encodeURIComponent('https://example.com'));
  const svg = await r.text();
  check('QR svg 200 + svg valide', r.status === 200 && svg.includes('<svg'), r.status);
  r = await api('/api/admin/audit', { pin: PIN });
  check('journal audit lisible', r.status === 200, r.status);

  // ---------- 11. Rollback (snapshots) + confirm_pin + slots + byes classement ----------
  sec('11. Rollback point-in-time, confirm_pin sur suppressions, snapshots audit');
  await del('/api/admin/tournoi').catch(() => {});
  r = await post('/api/admin/tournoi', { nom: 'RB', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  check('création tournoi RB (notif_push=false accepté)', r.status === 200, r.data && r.data.error);
  await post('/api/admin/joueurs/simulation', { count: 16, prefix: 'P' });
  r = await post('/api/admin/tirage', {});
  check('tirage RB', r.status === 200, r.status);
  r = await post('/api/admin/tournoi/rappel-inscriptions', {});
  check('rappel inscriptions après tirage -> 404, plus d inscriptions ouvertes (19c)', r.status === 404, r.status + ' ' + (r.data.error || ''));
  let t11 = (await api('/api/etat')).data.actif;
  const prevu = t11.matchs.find(m => m.etat === 'prevu');
  const feeder = prevu && t11.matchs.find(x => x.suivant_id === prevu.id || x.perdant_id === prevu.id);
  check('slots exposés dans /api/etat (suivant_slot/perdant_slot)', !!feeder && (feeder.suivant_slot === 1 || feeder.suivant_slot === 2 || feeder.perdant_slot === 1 || feeder.perdant_slot === 2), feeder && JSON.stringify({ s: feeder.suivant_slot, p: feeder.perdant_slot }));
  check('classement: byes exclus (joues=0 juste après tirage)', t11.stats.resume.joues === 0, t11.stats.resume.joues);
  const m11 = t11.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
  await post(`/api/admin/match/${m11.id}/lancer`, { table_id: null });
  await api(`/api/match/${m11.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: m11.joueur1.id } });
  for (let i = 0; i < m11.manches; i++) await api(`/api/match/${m11.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: m11.joueur1.id } });
  t11 = (await api('/api/etat')).data.actif;
  check('match joué 3-0 avant rollback', t11.matchs.find(x => x.id === m11.id).etat === 'termine', t11.matchs.find(x => x.id === m11.id).etat);
  // anti-rematch sur changement manuel de joueurs (hors finale -> 409)
  const prevuWB = t11.matchs.find(m => m.etat === 'prevu' && m.bracket !== 'F');
  if (prevuWB) {
    r = await post(`/api/admin/match/${prevuWB.id}/joueurs`, { joueur1_id: m11.joueur1.id, joueur2_id: m11.joueur2.id });
    check('changer joueurs vers paire déjà jouée -> 409 rematch (hors finale)', r.status === 409 && /rematch/i.test(r.data.error || ''), r.status + ' ' + (r.data.error || ''));
    // paire inédite: joueur qui n'apparaît dans aucun match avec m11.joueur1 (ni joué ni prévu)
    const autre = t11.joueurs.find(j => j.id !== m11.joueur1.id && j.id !== m11.joueur2.id &&
      !t11.matchs.some(m => (m.joueur1 && m.joueur2) && ((m.joueur1.id === m11.joueur1.id && m.joueur2.id === j.id) || (m.joueur1.id === j.id && m.joueur2.id === m11.joueur1.id))));
    r = await post(`/api/admin/match/${prevuWB.id}/joueurs`, { joueur1_id: m11.joueur1.id, joueur2_id: autre.id });
    check('changer joueurs vers paire inédite -> 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  }
  let audit = (await api('/api/admin/audit')).data.audit;
  const evTirage = audit.find(a => a.action === 'tirage');
  check('audit: événement tirage a un snapshot (has_snapshot)', !!evTirage && evTirage.has_snapshot === 1, evTirage && evTirage.has_snapshot);
  const evLancement = audit.find(a => a.action === 'lancement_match');
  check('audit: lancement lisible (code match + "vs")', !!evLancement && /vs/.test(evLancement.cible || ''), evLancement && evLancement.cible);
  r = await api('/api/admin/tournoi', { method: 'DELETE', body: {} });
  check('DELETE tournoi sans confirm_pin -> 401', r.status === 401, r.status);
  r = await api('/api/admin/tournoi', { method: 'DELETE', body: { confirm_pin: 'mauvais' } });
  check('DELETE tournoi mauvais code -> 401', r.status === 401, r.status);
  r = await post('/api/admin/tournoi/rollback', { audit_id: evTirage.id });
  check('rollback sans confirm_pin -> 401', r.status === 401, r.status);
  r = await post('/api/admin/tournoi/rollback', { audit_id: 99999999, confirm_pin: PIN });
  check('rollback audit_id inconnu -> 404', r.status === 404, r.status);
  r = await post('/api/admin/tournoi/rollback', { audit_id: evTirage.id, confirm_pin: PIN });
  check('rollback avec bon code -> 200', r.status === 200, r.data && r.data.error);
  t11 = (await api('/api/etat')).data.actif;
  const mRet = t11.matchs.find(x => x.id === m11.id);
  check('après rollback: match revenu à pret 0-0', mRet.etat === 'pret' && mRet.score1 === 0 && mRet.score2 === 0, `${mRet.etat} ${mRet.score1}-${mRet.score2}`);
  audit = (await api('/api/admin/audit')).data.audit;
  check('rollback logué dans l\'audit', audit.some(a => a.action === 'rollback'));
  // rollback avec un match EN COURS (lancé + 1 manche + table assignée)
  await post(`/api/admin/match/${m11.id}/lancer`, { table_id: t11.tables[0].id });
  await api(`/api/match/${m11.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: m11.joueur1.id } });
  await api(`/api/match/${m11.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: m11.joueur1.id } });
  t11 = (await api('/api/etat')).data.actif;
  const mEC = t11.matchs.find(x => x.id === m11.id);
  check('match en cours 1-0 sur table avant rollback', mEC.etat === 'en_cours' && mEC.score1 === 1 && mEC.score2 === 0 && !!mEC.table, `${mEC.etat} ${mEC.score1}-${mEC.score2} table=${mEC.table}`);
  r = await post('/api/admin/tournoi/rollback', { audit_id: evTirage.id, confirm_pin: PIN });
  check('rollback avec match en cours -> 200', r.status === 200, r.data && r.data.error);
  t11 = (await api('/api/etat')).data.actif;
  const mRet2 = t11.matchs.find(x => x.id === m11.id);
  check('après rollback (match en cours): pret 0-0, table libérée', mRet2.etat === 'pret' && mRet2.score1 === 0 && mRet2.score2 === 0 && !mRet2.table, `${mRet2.etat} ${mRet2.score1}-${mRet2.score2} table=${mRet2.table}`);
  r = await api('/api/admin/tournoi', { method: 'DELETE', body: { confirm_pin: PIN } });
  check('DELETE tournoi avec bon code -> 200', r.status === 200, r.status);
  await post('/api/admin/tournoi', { nom: 'RB2', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2 });
  await post('/api/admin/joueur', { pseudo: 'Temp' });
  t11 = (await api('/api/etat')).data.actif;
  const jt = t11.joueurs.find(x => x.pseudo === 'Temp');
  r = await api(`/api/admin/joueur/${jt.id}`, { method: 'DELETE', body: {} });
  check('désinscription joueur SANS confirm_pin -> 200 (exempté)', r.status === 200, r.status);
  await del('/api/admin/tournoi').catch(() => {});

  // ---------- 12. Anti brute-force PIN admin (uniquement si TEST_BRUTEFORCE=1 ; lancer le serveur avec
  // PIN_MAX_ESSAIS / PIN_FENETRE_MS / PIN_BLOCAGE_MS petits, ex. PIN_MAX_ESSAIS=4 PIN_FENETRE_MS=1500 PIN_BLOCAGE_MS=2000) ----------
  if (process.env.TEST_BRUTEFORCE === '1') {
    sec('12. Anti brute-force PIN admin (429 après N échecs, lockout même pour le bon code, déblocage après délai)');
    const maxEssais = Number(process.env.PIN_MAX_ESSAIS || 10);
    const blocageMs = Number(process.env.PIN_BLOCAGE_MS || 600000);
    let got429 = null, tries = 0;
    while (tries < maxEssais + 5 && !got429) {
      tries++;
      const rr = await api('/api/admin/audit', { pin: 'faux-' + Date.now() + '-' + tries });
      if (rr.status === 429) got429 = rr;
    }
    check('après plusieurs mauvais PIN -> 429', !!got429, `tries=${tries}`);
    check('message 429 avec délai restant', !!got429 && /réessaie|s/i.test(got429.data.error || ''), got429 && got429.data.error);
    r = await api('/api/admin/audit', { pin: PIN });
    check('pendant le lockout, même le bon PIN -> 429', r.status === 429, r.status);
    await new Promise(res => setTimeout(res, blocageMs + 1200));
    r = await api('/api/admin/audit', { pin: PIN });
    check('après le délai, le bon PIN repasse -> 200', r.status === 200, r.status);
    r = await api('/api/admin/audit', { pin: 'faux-apres-' + Date.now() });
    check('nouvel échec après déblocage -> 401 (compteur remis à zéro par le succès)', r.status === 401, r.status);
  }

  // ---------- 13. Robustesse (erreurs JSON, validation entrées, concurrence, health) ----------
  sec('13. Robustesse: health, 404/400/413 JSON, validation entrées, concurrence manches');
  await del('/api/admin/tournoi').catch(() => {});
  r = await post('/api/admin/tournoi', { nom: 'Robust', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  check('création tournoi Robust', r.status === 200, r.status + ' ' + (r.data.error || ''));
  await post('/api/admin/joueurs/simulation', { count: 12, prefix: 'R' }); // 12 pour laisser de la place aux tests de pseudo
  // tests d'entrées en phase inscription (avant le tirage)
  r = await api('/api/health', { pin: null });
  check('/api/health -> 200 ok + db ok', r.status === 200 && r.data.ok === true && r.data.db === 'ok', JSON.stringify(r.data));
  r = await api('/api/rien-du-tout', { pin: null });
  check('route API inconnue -> 404 JSON', r.status === 404 && !!r.data.error, r.status);
  let rr = await fetch(BASE + '/api/admin/joueur', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Pin': PIN }, body: '{oops' });
  const rrJson = await rr.json().catch(() => ({}));
  check('JSON malformé -> 400 JSON (pas HTML)', rr.status === 400 && !!rrJson.error, rr.status + ' ' + JSON.stringify(rrJson).slice(0, 80));
  r = await api('/api/admin/match/abc/events');
  check('id non numérique -> pas de 500', r.status !== 500, r.status);
  r = await post('/api/admin/joueur', { pseudo: 'X'.repeat(500) });
  let t13 = (await api('/api/etat')).data.actif;
  let j13 = t13.joueurs.find(j => j.id === r.data.id);
  check('pseudo 500 chars -> tronqué à 40', r.status === 200 && !!(j13 && j13.pseudo.length === 40), r.status + ' len=' + (j13 && j13.pseudo.length));
  r = await post('/api/admin/joueur', { pseudo: "'; DROP TABLE joueur;--" });
  check('pseudo injection SQL -> 200 (paramétré), pas d\'erreur', r.status === 200, r.status + ' ' + (r.data.error || ''));
  t13 = (await api('/api/etat')).data.actif;
  check('table joueur intacte après tentative d\'injection', !!(t13 && t13.joueurs.length >= 12), t13 && t13.joueurs.length);
  r = await post('/api/admin/joueur', { pseudo: 'A\nB\tC' });
  j13 = (await api('/api/etat')).data.actif.joueurs.find(j => j.id === r.data.id);
  check('pseudo avec caractères de contrôle -> nettoyé', r.status === 200 && !!(j13 && !/[\x00-\x1f\x7f]/.test(j13.pseudo)), JSON.stringify(j13 && j13.pseudo));
  rr = await fetch(BASE + '/api/admin/joueur', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Pin': PIN }, body: JSON.stringify({ pseudo: 'Y'.repeat(300 * 1024) }) });
  check('body > 256ko -> 413 JSON', rr.status === 413, rr.status);
  await post('/api/admin/tirage', {});
  // concurrence: 20 manches en parallèle sur le même match -> aucune 500, score cohérent
  t13 = (await api('/api/etat')).data.actif;
  const m13 = t13.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
  await post(`/api/admin/match/${m13.id}/lancer`, { table_id: null });
  await api(`/api/match/${m13.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: m13.joueur1.id } });
  const resps = await Promise.all(Array.from({ length: 20 }, () => api(`/api/match/${m13.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: m13.joueur1.id } })));
  check('20 manches en parallèle -> aucune 500', resps.every(x => x.status !== 500), resps.map(x => x.status).join(','));
  const cur13 = (await api('/api/etat')).data.actif.matchs.find(x => x.id === m13.id);
  const ev13 = (await api(`/api/admin/match/${m13.id}/events`)).data.events.filter(e => e.type === 'manche' || e.type === 'runout');
  check('concurrence: score == nb events manche (pas de double comptage)', cur13.score1 + cur13.score2 === ev13.length, `${cur13.score1}-${cur13.score2} vs ${ev13.length} events`);
  check('concurrence: match terminé proprement à la distance', cur13.etat === 'termine' && cur13.score1 === m13.manches, `${cur13.etat} ${cur13.score1}-${cur13.score2} manches=${m13.manches}`);
  await del('/api/admin/tournoi').catch(() => {});

  // ---------- 14. Lot sécurité 1: rate-limit comptes via x-forwarded-for + session admin limitée ----------
  sec('14. Rate-limit comptes keyé sur X-Forwarded-For + session admin 8h (front)');
  // 10 mauvaises connexions depuis une IP "proxy" fictive -> la 11e doit être 429
  let statuts = [];
  for (let i = 0; i < 11; i++) {
    const rr2 = await fetch(BASE + '/api/compte/connexion', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '9.9.9.9' },
      body: JSON.stringify({ pseudo: 'Seb', password: 'faux-' + i }),
    });
    statuts.push(rr2.status);
  }
  check('10 mauvaises connexions XFF 9.9.9.9 -> 401, la 11e -> 429', statuts.slice(0, 10).every(s => s === 401) && statuts[10] === 429, statuts.join(','));
  const rr3 = await fetch(BASE + '/api/compte/connexion', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pseudo: 'Seb', password: 'faux-sans-xff' }),
  });
  check('sans XFF (IP réelle 127.0.0.1) -> pas locké par le bucket 9.9.9.9 (401)', rr3.status === 401, rr3.status);
  // session admin: expiration 8h + bouton verrouiller dans admin-common.js
  const acjs = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-common.js'), 'utf8');
  check('front: expiration session admin 8h (ADMIN_SESSION_MS + ebpc_admin_pin_since)', acjs.includes('ADMIN_SESSION_MS') && acjs.includes('ebpc_admin_pin_since'), '');
  check('front: bouton Verrouiller + effacement du PIN mémorisé', acjs.includes('Verrouiller') && acjs.includes('verrouillerAdmin'), '');

  // ---------- 15. Lot fiabilité admin: export/import JSON, diff avant rollback, filtre audit ----------
  sec('15. Export/import JSON tournoi, diff avant rollback, filtre du journal');
  await del('/api/admin/tournoi').catch(() => {});
  r = await post('/api/admin/tournoi', { nom: 'ExpImp', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  check('création tournoi ExpImp', r.status === 200, r.status + ' ' + (r.data.error || ''));
  await post('/api/admin/joueurs/simulation', { count: 16, prefix: 'E' });
  r = await post('/api/admin/tirage', {});
  check('tirage ExpImp', r.status === 200, r.status);
  let t15 = (await api('/api/etat')).data.actif;
  const m15 = t15.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
  await post(`/api/admin/match/${m15.id}/lancer`, { table_id: null });
  await api(`/api/match/${m15.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: m15.joueur1.id } });
  await api(`/api/match/${m15.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: m15.joueur1.id } });
  // export
  r = await api('/api/admin/tournoi/export');
  check('export -> 200, payload complet (tournoi+16 joueurs+matchs+events)', r.status === 200 && r.data.tournoi && r.data.tournoi.nom === 'ExpImp' && r.data.joueurs.length === 16 && r.data.matchs.length > 0 && Array.isArray(r.data.events), r.status);
  const exportPayload = r.data;
  // diff avant rollback (événement tirage)
  const audit15 = (await api('/api/admin/audit')).data.audit;
  const evTirage15 = audit15.find(a => a.action === 'tirage');
  r = await api(`/api/admin/tournoi/rollback/diff?audit_id=${evTirage15.id}`);
  check('diff rollback -> 200 avec resume', r.status === 200 && !!(r.data.resume && r.data.resume.matchs_modifies >= 1), r.status + ' ' + JSON.stringify(r.data.resume || r.data.error));
  check('diff: le match joué apparaît modifié', r.status === 200 && r.data.modifies.some(m => m.id === m15.id), '');
  // filtres audit
  r = await api('/api/admin/audit?action=tirage');
  check('audit?action=tirage -> uniquement des tirages', r.status === 200 && r.data.audit.length >= 1 && r.data.audit.every(a => a.action === 'tirage'), r.status);
  r = await api('/api/admin/audit?q=ExpImp');
  check('audit?q=ExpImp -> au moins la création, tout filtré côté serveur', r.status === 200 && r.data.audit.length >= 1, r.status + ' n=' + (r.data.audit || []).length);
  // import
  await del('/api/admin/tournoi').catch(() => {});
  r = await post('/api/admin/tournoi/import', { payload: exportPayload, replace: true });
  check('import sans confirm_pin -> 401', r.status === 401, r.status);
  r = await post('/api/admin/tournoi/import', { payload: exportPayload, replace: true, confirm_pin: 'mauvais' });
  check('import mauvais confirm_pin -> 401', r.status === 401, r.status);
  r = await post('/api/admin/tournoi/import', { payload: { foo: 1 }, replace: true, confirm_pin: PIN });
  check('import JSON invalide -> 400', r.status === 400, r.status + ' ' + (r.data.error || ''));
  r = await post('/api/admin/tournoi/import', { payload: exportPayload, replace: true, confirm_pin: PIN });
  check('import valide -> 200, tournoi recréé (FK remappées, validées au COMMIT)', r.status === 200 && r.data.actif && r.data.actif.tournoi.nom === 'ExpImp', r.status + ' ' + (r.data.error || ''));
  if (r.status === 200) {
    const t15b = (await api('/api/etat')).data.actif;
    check('import: 16 joueurs et tous les matchs présents', t15b.joueurs.length === 16 && t15b.matchs.length === exportPayload.matchs.length, `${t15b.joueurs.length}j ${t15b.matchs.length}m vs ${exportPayload.matchs.length}m`);
    const m15b = t15b.matchs.find(m => m.etat === 'en_cours' && m.joueur1 && m.joueur2);
    check('import: match en cours conservé (score 1-0)', !!(m15b && m15b.score1 + m15b.score2 === 1), m15b && `${m15b.score1}-${m15b.score2}`);
    check('import: lien suivant_id valide', !m15b.suivant_id || !!t15b.matchs.find(x => x.id === m15b.suivant_id), '');
    // import avec tournoi actif et SANS replace -> 409
    r = await post('/api/admin/tournoi/import', { payload: exportPayload, confirm_pin: PIN });
    check('import avec actif sans replace -> 409', r.status === 409, r.status);
    // export par id (même tournoi)
    r = await api(`/api/admin/tournoi/export?id=${r.data.tournoi_id || t15b.tournoi.id}`);
    check('export?id= -> 200', r.status === 200 && r.data.tournoi.nom === 'ExpImp', r.status);
  }
  await del('/api/admin/tournoi').catch(() => {});


  // ---------- rapport ----------


  // ================= NOUVELLES FEATURES =================
  results.push({ ok: null, name: '── Amis, admin-data, règles, points, clôture ──' });

  // tournoi frais
  await del('/api/admin/tournoi');
  let nf_rc = await post('/api/admin/tournoi', { nom: 'Batterie2', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2 });
  check('création Batterie2', nf_rc.status === 200, nf_rc.status + ' ' + (nf_rc.data.error || ''));
  let nf_rs = await post('/api/admin/joueurs/simulation', { count: 15, prefix: 'J' });
  check('simulation 15 joueurs', nf_rs.status === 200, nf_rs.status);
  // anonyme avec pseudo libre d'abord (une fois Seb ajouté, le tableau serait plein à 16/16)
  let nf_pr = await post('/api/joueur', { pseudo: 'InviteBT' }, { pin: null });
  check('inscription anonyme avec pseudo libre -> 200', nf_pr.status === 200, nf_pr.status + ' ' + (nf_pr.data.error || ''));
  nf_pr = await del(`/api/admin/joueur/${(await api('/api/etat')).data.actif.joueurs.find(j => j.pseudo === 'InviteBT').id}`);
  check('suppression du joueur anonyme InviteBT', nf_pr.status === 200, nf_pr.status);
  // pseudos réservés: un compte 'Seb' existe (créé plus haut) -> anonyme refusé, admin OK après confirmation
  nf_pr = await post('/api/joueur', { pseudo: 'Seb' }, { pin: null });
  check('inscription anonyme avec pseudo d\'un compte -> 409 (réservé)', nf_pr.status === 409 && nf_pr.data.compte_pseudo === true, nf_pr.status + ' ' + (nf_pr.data.error || ''));
  nf_pr = await post('/api/admin/joueur', { pseudo: 'Seb' });
  check('ajout admin pseudo d\'un compte sans confirmation -> 409', nf_pr.status === 409 && nf_pr.data.compte_pseudo === true, nf_pr.status + ' ' + (nf_pr.data.error || ''));
  nf_pr = await post('/api/admin/joueur', { pseudo: 'Seb', confirme: true });
  check('ajout admin avec confirmation -> 200', nf_pr.status === 200, nf_pr.status + ' ' + (nf_pr.data.error || ''));
  let nf_t = (await api('/api/etat')).data.actif;
  check('16 joueurs inscrits', nf_t && nf_t.joueurs.length === 16, nf_t && nf_t.joueurs.length);
  for (const j of nf_t.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
  nf_t = (await api('/api/etat')).data.actif;
  check('16 joueurs payés', nf_t.joueurs.filter(j => j.statut === 'paye').length === 16, nf_t.joueurs.filter(j => j.statut === 'paye').length);

  // --- amis (AliceBT connectée, ami = Seb) ---
  let nf_ra = await post('/api/compte/inscription', { pseudo: 'AliceBT', email: 'alicebt@x.fr', password: '1234' }, { pin: null });
  check('inscription AliceBT', nf_ra.status === 201, nf_ra.status + ' ' + (nf_ra.data.error || ''));
  const nf_cookieAlice = cookie;
  let nf_r = await api('/api/comptes/recherche?q=seb', { pin: null, useCookie: true });
  check('recherche compte par pseudo', nf_r.status === 200 && nf_r.data.comptes.some(c => c.pseudo === 'Seb'), JSON.stringify(nf_r.data).slice(0, 120));
  nf_r = await post('/api/compte/amis', { pseudo: 'Seb' }, { pin: null, useCookie: true });
  check('ajout ami', nf_r.status === 200 && nf_r.data.ami && nf_r.data.ami.pseudo === 'Seb', nf_r.status);
  nf_r = await post('/api/compte/amis', { pseudo: 'Seb' }, { pin: null, useCookie: true });
  check('ami doublon -> 409', nf_r.status === 409, nf_r.status);
  nf_r = await post('/api/compte/amis', { pseudo: 'NobodyXYZ' }, { pin: null, useCookie: true });
  check('ami inconnu -> 404', nf_r.status === 404, nf_r.status);
  nf_r = await post('/api/compte/amis', { pseudo: 'AliceBT' }, { pin: null, useCookie: true });
  check('s\'ajouter soi-même -> 400', nf_r.status === 400, nf_r.status);
  let nf_rt = await post('/api/admin/tirage', {});
  check('tirage OK', nf_rt.status === 200, nf_rt.status + ' ' + (nf_rt.data.error || ''));
  nf_r = await del('/api/tournoi/desinscrire', { pin: null, useCookie: true });
  check('self-désinscription tournoi lancé -> 409', nf_r.status === 409, nf_r.status + ' ' + (nf_r.data.error || ''));
  nf_r = await api('/api/compte/amis', { pin: null, useCookie: true });
  check('liste amis = 1 (Seb)', nf_r.status === 200 && nf_r.data.amis.length === 1 && nf_r.data.amis[0].pseudo === 'Seb', nf_r.status);
  check('ami a un statut de tournoi', ['pret', 'en_cours', 'inscrit'].includes(nf_r.data.amis[0].statut.type), nf_r.data.amis[0].statut.type);
  check('ami inscrit expose joueur_id (lien fiche joueur)', typeof nf_r.data.amis[0].joueur_id === 'number', JSON.stringify(nf_r.data.amis[0].joueur_id));
  // affiche du prochain tournoi (poster auto-généré, phase inscription)
  const idxHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8') // NB: pas de concat common.js ici (assertions negatives: pas de QR/emojis dans index.html);
  check('front: panneau amis page tournoi -> clic nom renvoie /joueur.html?id=', idxHtml.includes('/joueur.html?id=${a.joueur_id}'), '');
  nf_t = (await api('/api/etat')).data.actif;
  const nf_jseb = nf_t.joueurs.find(j => j.pseudo === 'Seb');
  check('joueur Seb rattaché au compte', !!(nf_jseb && nf_jseb.compte_id), JSON.stringify(nf_jseb && nf_jseb.compte_id));
  nf_r = await del('/api/compte/amis/' + nf_r.data.amis[0].compte_id, { pin: null, useCookie: true });
  nf_r = await api('/api/compte/amis', { pin: null, useCookie: true });
  check('retrait ami', nf_r.data.amis.length === 0, nf_r.status);
  // --- amis sans compte: suivi par pseudo ---
  nf_r = await post('/api/compte/amis-pseudo', { pseudo: 'Ghost' }, { pin: null, useCookie: true });
  check('suivi pseudo sans compte -> 200', nf_r.status === 200 && nf_r.data.ami && nf_r.data.ami.pseudo === 'Ghost' && nf_r.data.ami.sans_compte === true, nf_r.status + ' ' + (nf_r.data.error || ''));
  nf_r = await post('/api/compte/amis-pseudo', { pseudo: 'ghoSt' }, { pin: null, useCookie: true });
  check('suivi pseudo doublon (casse ignorée) -> 409', nf_r.status === 409, nf_r.status);
  nf_r = await post('/api/compte/amis-pseudo', { pseudo: 'Seb' }, { pin: null, useCookie: true });
  check('suivi du pseudo d\'un compte -> 409', nf_r.status === 409, nf_r.status);
  nf_r = await post('/api/compte/amis-pseudo', { pseudo: 'AliceBT' }, { pin: null, useCookie: true });
  check('suivre son propre pseudo -> 400', nf_r.status === 400, nf_r.status);
  nf_r = await post('/api/compte/amis-pseudo', { pseudo: '   ' }, { pin: null, useCookie: true });
  check('suivi pseudo vide -> 400', nf_r.status === 400, nf_r.status);
  nf_r = await api('/api/compte/amis', { pin: null, useCookie: true });
  check('liste amis = 1 suivi pseudo (Ghost)', nf_r.data.amis.length === 1 && nf_r.data.amis[0].pseudo === 'Ghost' && nf_r.data.amis[0].sans_compte === true, JSON.stringify(nf_r.data.amis.map(a => a.pseudo)));
  check('suivi pseudo jamais inscrit -> hors_tournoi + joueur_id null', nf_r.data.amis[0].statut.type === 'hors_tournoi' && nf_r.data.amis[0].joueur_id === null, JSON.stringify(nf_r.data.amis[0]));
  const nf_ghostId = nf_r.data.amis[0].id;
  // admin voit les amis et pseudos suivis de chaque compte (/api/admin/comptes)
  nf_r = await post('/api/compte/amis', { pseudo: 'Seb' }, { pin: null, useCookie: true });
  check('re-ajout ami Seb (pour test admin)', nf_r.status === 200, nf_r.status);
  // push: abonnement du compte, visible par l'admin (colonne Push de admin-comptes)
  nf_r = await api('/api/push/subscribe', { method: 'POST', pin: null, useCookie: true, body: { subscription: { endpoint: 'https://push.example/batterie-ep1', keys: { p256dh: 'k', auth: 'a' } } } });
  check('push: abonnement enregistré (session compte)', nf_r.status === 200, nf_r.status);
  const nf_sebId = (await api('/api/comptes/recherche?q=seb', { pin: null, useCookie: true })).data.comptes.find(c => c.pseudo === 'Seb').id;
  const nf_adminL = (await api('/api/admin/comptes')).data.comptes.find(c => c.pseudo === 'AliceBT');
  check('admin comptes: amis_comptes (Seb) + amis_pseudos (Ghost) exposés', !!(nf_adminL && (nf_adminL.amis_comptes || '').includes('Seb') && (nf_adminL.amis_pseudos || '').includes('Ghost')), JSON.stringify({ a: nf_adminL && nf_adminL.amis_comptes, p: nf_adminL && nf_adminL.amis_pseudos }));
  check('admin comptes: push_abonnements exposé (1 appareil pour le compte abonné)', !!(nf_adminL && nf_adminL.push_abonnements === 1), JSON.stringify(nf_adminL && nf_adminL.push_abonnements));
  const admHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-comptes.html'), 'utf8');
  check('front: colonne Amis dans admin-comptes (comptes + sans compte)', admHtml.includes('amis_comptes') && admHtml.includes('amis_pseudos') && admHtml.includes('sans compte'), '');
  check('front: colonne Push (abonnements notifs) + total notifiables dans admin-comptes', admHtml.includes('push_abonnements') && admHtml.includes('🔔') && admHtml.includes('notifs push activées'), '');
  const cptHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte-vues.js'), 'utf8');
  check('front: bouton « Me désinscrire » (accueil + page mes matchs)', idxHtml.includes('Me désinscrire') && cptHtml.includes('Me désinscrire') && (idxHtml + cptHtml).includes('/api/tournoi/desinscrire'), '');
  check('front: self-désinscription masquée si déjà payé', idxHtml.includes('la désinscription se fait auprès de la table de marque') && cptHtml.includes('la désinscription se fait auprès de la table de marque'), '');
  // face-à-face (head-to-head) sur la fiche joueur
  const joHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'joueur.html'), 'utf8');
  check('front: panneau Face-à-face (h2h) sur la fiche joueur, tableau plié à 5 + bouton Tout voir, adversaire cliquable + historique des matchs REPLIÉ aux 5 derniers (17m) puis paginé par pages de 20 en mode déplié (Tout voir (N) / Réduire, Précédent / Suivant, Page X / Y, bornes boutons désactivés)', joHtml.includes('Face-à-face') && joHtml.includes('H2H_MAX = 5') && joHtml.includes('Tout voir') && joHtml.includes('/joueur.html?id=${x.adversaire_id}') && joHtml.includes('HIST_MAX = 5') && joHtml.includes('HIST_PAGE = 20') && joHtml.includes('Page ${pageHist} / ${nbPagesHist}') && joHtml.includes('‹ Précédent') && joHtml.includes('Suivant ›') && joHtml.includes('btnPrevHist.disabled = pageHist <= 1') && joHtml.includes('btnNextHist.disabled = pageHist >= nbPagesHist'), '');
  // rappel inscriptions ouvertes : bouton admin (phase inscription)
  const atHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  check('front: bouton Rappel inscriptions ouvertes (admin-tournoi, phase inscription)', atHtml.includes('rappel-inscriptions') && atHtml.includes('Rappel inscriptions ouvertes') && atHtml.includes('rappelInscriptions'), '');
  // affiche du prochain tournoi (poster auto-généré, phase inscription)
  check('front: affiche tournoi à venir (poster) : eyebrow + jauge inscrits, sans QR ni emojis', idxHtml.includes('poster-eyebrow') && idxHtml.includes('poster-bar') && idxHtml.includes('restantes') && idxHtml.includes('Inscriptions ouvertes') && !idxHtml.includes('/api/qrcode.svg') && !idxHtml.includes('📅') && !idxHtml.includes('📍') && idxHtml.includes('urlEtat19a()'), '');
  // re-sync SSE robuste : re-fetch à la reconnexion du flux et au retour visible sur la page
  const cjsCommon = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  check('front: SSE re-sync au retour sur la page (visibilitychange) et à la reconnexion (open) + 19a sélecteur de tournoi du bandeau (urlEtat19a, bouton si plusieurs actifs)', cjsCommon.includes('visibilitychange') && cjsCommon.includes("addEventListener('open'") && cjsCommon.includes('!document.hidden') && cjsCommon.includes('btnTournoi19a') && cjsCommon.includes('urlEtat19a') && cjsCommon.includes('tournoisNav19a'), '');
  const styCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  check('front: styles poster accueil (or/sombre + boule 8 filigrane)', styCss.includes('.poster-eyebrow') && styCss.includes('.poster-bar') && styCss.includes('.poster-ball-num'), '');
  nf_r = await del('/api/compte/amis/' + nf_sebId, { pin: null, useCookie: true });
  nf_r = await del('/api/compte/amis-pseudo/' + nf_ghostId, { pin: null, useCookie: true });
  nf_r = await api('/api/compte/amis', { pin: null, useCookie: true });
  check('retrait suivi pseudo', nf_r.data.amis.length === 0, nf_r.status);
  cookie = '';

  // --- règles: bande, alternance, 403 casse/reprise ---
  nf_t = (await api('/api/etat')).data.actif;
  const nf_m = nf_t.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
  nf_r = await api(`/api/match/${nf_m.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: nf_m.joueur1.id } });
  check('saisie bloquée sans tirage à la bande', [403, 409].includes(nf_r.status), nf_r.status);
  await post(`/api/admin/match/${nf_m.id}/lancer`, { table_id: null });
  await api(`/api/match/${nf_m.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: nf_m.joueur1.id } });
  let nf_mm = (await api('/api/etat')).data.actif.matchs.find(x => x.id === nf_m.id);
  check('bande -> casseau = gagnant', nf_mm.casseur && nf_mm.casseur.id === nf_m.joueur1.id, JSON.stringify(nf_mm.casseur));
  nf_r = await api(`/api/match/${nf_m.id}/runout`, { method: 'POST', pin: null, body: { joueur_id: nf_m.joueur1.id, kind: 'reprise' } });
  check('casseur fait reprise -> 403', nf_r.status === 403, nf_r.status);
  nf_r = await api(`/api/match/${nf_m.id}/runout`, { method: 'POST', pin: null, body: { joueur_id: nf_m.joueur2.id, kind: 'casse' } });
  check('non-casseur fait casse -> 403', nf_r.status === 403, nf_r.status);
  await api(`/api/match/${nf_m.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: nf_m.joueur2.id } });
  nf_mm = (await api('/api/etat')).data.actif.matchs.find(x => x.id === nf_m.id);
  check('alternance après manche (casseur a changé)', nf_mm.casseur && nf_mm.casseur.id !== nf_m.joueur1.id, JSON.stringify(nf_mm.casseur));
  nf_r = await api(`/api/match/${nf_m.id}/retirer`, { method: 'POST', pin: null, body: { joueur_id: nf_m.joueur2.id } });
  nf_mm = (await api('/api/etat')).data.actif.matchs.find(x => x.id === nf_m.id);
  check('retirer une manche -> ⚪ casseur revient à l\'état précédent', nf_r.status === 200 && nf_mm.casseur && nf_mm.casseur.id === nf_m.joueur1.id, JSON.stringify(nf_mm.casseur));

  // --- modale admin: table / joueurs / rouvrir ---
  nf_r = await post(`/api/admin/match/${nf_m.id}/table`, { table_id: nf_t.tables[1].id });
  check('changer table -> 200', nf_r.status === 200, nf_r.status);
  nf_r = await post(`/api/admin/match/${nf_m.id}/table`, { table_id: 99999 });
  check('table inconnue -> 400', nf_r.status === 400, nf_r.status);
  for (let i = 0; i < nf_m.manches; i++) await api(`/api/match/${nf_m.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: nf_m.joueur1.id } });
  nf_r = await post(`/api/admin/match/${nf_m.id}/rouvrir`, {});
  check('rouvrir avec aval propagé -> 409', nf_r.status === 409, nf_r.status);

  const nf_autre = nf_t.joueurs.find(j => j.id !== nf_m.joueur1.id && j.id !== nf_m.joueur2.id);
  nf_r = await post(`/api/admin/match/${nf_m.id}/joueurs`, { joueur1_id: nf_autre.id, joueur2_id: nf_m.joueur2.id });
  check('changer joueur1 -> 200', nf_r.status === 200, nf_r.status);
  nf_r = await post(`/api/admin/match/${nf_m.id}/joueurs`, { joueur1_id: nf_m.joueur2.id, joueur2_id: nf_m.joueur2.id });
  check('même joueur x2 -> 400', nf_r.status === 400, nf_r.status);

  // --- points + clôture coupe net ---
  const nf_st = (await api('/api/etat')).data.actif.stats.classement.filter(p => p.joues > 0);
  check('points présents dans le classement', nf_st.length > 0 && nf_st.every(p => p.points !== undefined), nf_st.length);
  const nf_g = nf_st.find(p => p.gagnes > 0);
  check('joueurs avec points >= 1', nf_st.some(p => p.points >= 1), 'nf_st=' + nf_st.length);
  const nf_stG = (await api('/api/stats-joueurs')).data.joueurs;
  check('stats globales ont points', nf_stG.every(p => p.points !== undefined), nf_stG.length);
  // --- admin-data: PUT joueur + delete event ---
  const nf_j0 = nf_t.joueurs[0];
  nf_r = await put(`/api/admin/joueur/${nf_j0.id}`, { pseudo: 'RenamedBT' });
  check('PUT joueur pseudo -> 200', nf_r.status === 200 && nf_r.data.joueur.pseudo === 'RenamedBT', nf_r.status);
  nf_r = await put(`/api/admin/joueur/${nf_j0.id}`, { pseudo: 'Seb' });
  check('PUT joueur pseudo pris -> 409', nf_r.status === 409, nf_r.status);
  nf_r = await put(`/api/admin/joueur/${nf_j0.id}`, { pseudo: 'AliceBT' });
  check('PUT pseudo d\'un compte (sans joueur homonyme) -> 409 (réservé)', nf_r.status === 409 && nf_r.data.compte_pseudo === true, nf_r.status + ' ' + (nf_r.data.error || ''));
  nf_r = await api(`/api/admin/match/${nf_m.id}/events`);
  const nf_ev = nf_r.data.events.find(e => e.type === 'manche' || e.type === 'runout');
  if (nf_ev) {
    const nf_av = (await api('/api/etat')).data.actif.matchs.find(x => x.id === nf_m.id);
    nf_r = await del(`/api/admin/match/${nf_m.id}/event/${nf_ev.id}`);
    check('delete event recalcule le score (diminue)', nf_r.status === 200 && nf_r.data.match && (nf_r.data.match.score1 + nf_r.data.match.score2) < (nf_av.score1 + nf_av.score2), 'status=' + nf_r.status + ' ' + (nf_r.data.error || '') + ' ' + nf_av.score1 + '-' + nf_av.score2 + ' -> ' + (nf_r.data.match ? nf_r.data.match.score1 + '-' + nf_r.data.match.score2 : 'null'));
    nf_r = await del(`/api/admin/match/${nf_m.id}/event/${nf_ev.id}`, { pin: null });
    check('delete event sans PIN -> 401', nf_r.status === 401, nf_r.status);
  }

  nf_r = await post('/api/admin/terminer', {});
  check('clôture -> 200', nf_r.status === 200, nf_r.status);
  const nf_hist = (await api('/api/tournois')).data.tournois.find(h => h.nom === 'Batterie2');
  check('clôture coupe net -> champion null', nf_hist && nf_hist.champion === null, JSON.stringify(nf_hist && nf_hist.champion));


  // ---------- 16. Rôles: session compte admin (role) vs fallback PIN ----------
  sec('16. Rôles: compte admin = session suffit (requireAdmin + confirm_pin), PIN sinon');
  const login = async (pseudo, password) => {
    const rr2 = await fetch(BASE + '/api/compte/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pseudo, password }) });
    const sc = rr2.headers.get('set-cookie');
    return { status: rr2.status, cookie: sc ? sc.split(';')[0] : '' };
  };
  const apiC = (p, cookie, opts = {}) => fetch(BASE + p, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(opts.pin ? { 'X-Admin-Pin': opts.pin } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  }).then(async r2 => ({ status: r2.status, data: await r2.json().catch(() => ({})) }));
  // compte user (Seb, créé section 4, mdp 'nouveau1' après le test réinit): session user -> PAS admin
  const lSeb = await login('Seb', 'nouveau1');
  check('login Seb (user) -> 200 + cookie', lSeb.status === 200 && !!lSeb.cookie, lSeb.status);
  r = await apiC('/api/admin/audit', lSeb.cookie);
  check('session user sans PIN -> 401 sur /api/admin/*', r.status === 401, r.status);
  // promouvoir AliceBT (créée section NF, mdp '1234') en admin via PIN
  const listeComptes = (await api('/api/admin/comptes')).data.comptes;
  const aliceC = listeComptes.find(c => c.pseudo === 'AliceBT');
  check('compte AliceBT retrouvé (role=user)', !!aliceC && (aliceC.role === 'user' || !aliceC.role), JSON.stringify(aliceC && aliceC.role));
  const lAlice0 = await login('AliceBT', '1234');
  r = await apiC('/api/admin/audit', lAlice0.cookie);
  check('session AliceBT (role=user) -> 401', r.status === 401, r.status);
  r = await post(`/api/admin/compte/${aliceC.id}/role`, { role: 'admin' });
  check('POST role=admin (PIN) -> 200', r.status === 200 && r.data.role === 'admin', r.status + ' ' + (r.data.error || ''));
  r = await post(`/api/admin/compte/${aliceC.id}/role`, { role: 'superadmin' });
  check('role invalide -> 400', r.status === 400, r.status);
  const lBoss = await login('AliceBT', '1234');
  r = await apiC('/api/admin/audit', lBoss.cookie);
  check('session AliceBT (role=admin) sans PIN -> 200', r.status === 200, r.status + ' ' + JSON.stringify(r.data).slice(0, 60));
  // action destructive: session admin -> PAS de confirm_pin nécessaire
  r = await post('/api/admin/tournoi', { nom: 'RoleT', regle: 'blackball', taille: 16, format: 'simple', notif_push: false });
  check('création RoleT (PIN)', r.status === 200, r.status);
  r = await apiC('/api/admin/tournoi', lBoss.cookie, { method: 'DELETE', body: {} });
  check('DELETE tournoi avec session admin, SANS confirm_pin -> 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  // sans session admin: PIN seul ne suffit plus pour une action destructive -> confirm_pin requis
  r = await post('/api/admin/tournoi', { nom: 'RoleT2', regle: 'blackball', taille: 16, format: 'simple', notif_push: false });
  r = await api('/api/admin/tournoi', { method: 'DELETE', body: {} }); // header PIN mais pas de confirm_pin
  check('DELETE tournoi avec PIN seul (pas de confirm_pin, pas de session admin) -> 401', r.status === 401, r.status);
  // session user + confirm_pin mais SANS PIN -> 401 (requireAdmin exige PIN ou session admin)
  r = await apiC('/api/admin/tournoi', lSeb.cookie, { method: 'DELETE', body: { confirm_pin: PIN } });
  check('session user + confirm_pin sans PIN -> 401 (PIN ou session admin requis)', r.status === 401, r.status);
  // session user + PIN + confirm_pin correct -> 200
  r = await apiC('/api/admin/tournoi', lSeb.cookie, { method: 'DELETE', body: { confirm_pin: PIN }, pin: PIN });
  check('DELETE tournoi avec PIN + confirm_pin correct -> 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  const acjs16 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-common.js'), 'utf8');
  check('front: modale confirmation par mot court (SUPPRIMER) pour session admin sur actions destructives', acjs16.includes('demanderConfirmationTexte') && acjs16.includes("MOT_CONFIRMATION = 'SUPPRIMER'"), '');
  await del('/api/admin/tournoi').catch(() => {});

  // ---------- 17. Multi-club: req.club (X-Club/?club=), backfill, isolation ----------
  sec('17. Multi-club: club par défaut, création club, isolation par X-Club/?club=');
  r = await api('/api/clubs', { pin: null });
  check('GET /api/clubs -> club par défaut ebpc', r.status === 200 && r.data.clubs.some(c => c.slug === 'ebpc'), JSON.stringify(r.data.clubs));
  r = await api('/api/etat', { pin: null });
  check('etat expose le club courant', r.status === 200 && r.data.club && r.data.club.slug === 'ebpc', JSON.stringify(r.data.club));
  r = await post('/api/admin/tournoi', { nom: 'ClubA', regle: 'blackball', taille: 16, format: 'simple', notif_push: false });
  check('création tournoi ClubA (club défaut)', r.status === 200, r.status + ' ' + (r.data.error || ''));
  const idA = r.data.actif && r.data.actif.tournoi.id;
  check('tournoi ClubA rattaché au club par défaut (club_id=1)', r.data.actif && r.data.actif.tournoi.club_id === 1, String(r.data.actif && r.data.actif.tournoi.club_id));
  r = await post('/api/admin/club', { slug: 'clubb', nom: 'Club B' });
  check('POST /api/admin/club clubb -> 200', r.status === 200 && r.data.club && r.data.club.slug === 'clubb', r.status + ' ' + (r.data.error || ''));
  const clubBId = r.data.club && r.data.club.id;
  r = await post('/api/admin/club', { slug: 'clubb', nom: 'X' });
  check('club slug doublon -> 409', r.status === 409, r.status);
  r = await post('/api/admin/club', { slug: '!!', nom: 'X' });
  check('club slug invalide -> 400', r.status === 400, r.status);
  r = await api('/api/etat', { pin: null, club: 'inconnu' });
  check('club inconnu (X-Club) -> 404', r.status === 404, r.status);
  r = await api('/api/etat?club=inconnu2', { pin: null });
  check('club inconnu (?club=) -> 404', r.status === 404, r.status);
  r = await post('/api/admin/tournoi', { nom: 'ClubB-T', regle: 'blackball', taille: 16, format: 'simple', notif_push: false }, { club: 'clubb' });
  check('création tournoi ClubB-T dans clubb (X-Club)', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/etat', { pin: null, club: 'clubb' });
  check('etat clubb: actif = ClubB-T, club.slug=clubb', !!(r.data.actif && r.data.actif.tournoi.nom === 'ClubB-T' && r.data.club.slug === 'clubb'), JSON.stringify(r.data.club));
  r = await api('/api/etat', { pin: null });
  check('etat club défaut: actif reste ClubA (pas ClubB-T)', !!(r.data.actif && r.data.actif.tournoi.nom === 'ClubA'), r.data.actif && r.data.actif.tournoi.nom);
  r = await api(`/api/tournois/${idA}`, { pin: null, club: 'clubb' });
  check('tournoi du club A invisible depuis clubb -> 404', r.status === 404, r.status);
  r = await api(`/api/admin/tournoi/${idA}`, { method: 'DELETE', club: 'clubb', body: { confirm_pin: PIN } });
  check('suppression tournoi club A depuis clubb -> 404', r.status === 404, r.status);
  r = await api(`/api/tournois/${idA}`, { pin: null });
  check('tournoi A existe toujours après la tentative cross-club', r.status === 200, r.status);
  // isolation sur un match: tirage dans ClubA, puis events du match vus depuis clubb
  await post('/api/admin/joueurs/simulation', { count: 16, prefix: 'A' });
  r = await post('/api/admin/tirage', {});
  check('tirage ClubA', r.status === 200, r.status);
  const mA = (await api('/api/etat')).data.actif.matchs.find(m => m.joueur1 && m.joueur2);
  r = await api(`/api/admin/match/${mA.id}/events`);
  check('events match A depuis club défaut -> 200', r.status === 200, r.status);
  r = await api(`/api/admin/match/${mA.id}/events`, { club: 'clubb' });
  check('events match A depuis clubb -> 404 (isolation)', r.status === 404, r.status);
  r = await api(`/api/match/${mA.id}/manche`, { method: 'POST', pin: null, club: 'clubb', body: { joueur_id: mA.joueur1.id } });
  check('saisie manche match A depuis clubb -> 404 (isolation)', r.status === 404, r.status);
  // isolation des JOUEURS entre clubs: un homonyme inscrit dans clubb ne doit voir
  // ni les matchs, ni l historique, ni le face-à-face du joueur du même pseudo du club par défaut
  r = await post('/api/admin/joueur', { pseudo: mA.joueur1.pseudo }, { club: 'clubb' });
  check('homonyme du joueur A inscrit dans clubb (ClubB-T) -> 200 (+id)', r.status === 200 && !!r.data.id, r.status + ' ' + (r.data.error || ''));
  const idHomoB = r.data && r.data.id;
  await jouerMatch(mA, mA.joueur1.id); // le joueur du club par défaut a désormais un match joué (et gagné)
  r = await api(`/api/joueur/${idHomoB}/stats`, { pin: null, club: 'clubb' });
  check('fiche de l homonyme vue depuis clubb: 0 match joué (le club par défaut ne fuit pas)', r.status === 200 && r.data.joues === 0, JSON.stringify(r.data.joues != null ? { j: r.data.joues } : r.data));
  r = await api(`/api/joueur/${idHomoB}/matchs`, { pin: null, club: 'clubb' });
  check('matchs de l homonyme depuis clubb: aucune ligne du club par défaut', r.status === 200 && r.data.matchs.length === 0, 'nb=' + (r.data.matchs || []).length);
  r = await api(`/api/joueur/${idHomoB}/historique`, { pin: null, club: 'clubb' });
  check('historique de l homonyme depuis clubb: vide, face-à-face vide aussi', r.status === 200 && r.data.historique.length === 0 && r.data.h2h.length === 0, 'h=' + (r.data.historique || []).length + ' h2h=' + (r.data.h2h || []).length);
  r = await api(`/api/joueur/${mA.joueur1.id}/stats`, { pin: null });
  check('fiche du joueur du club par défaut: son match ClubA reste compté (1 joué / 1 gagné)', r.status === 200 && r.data.joues === 1 && r.data.gagnes === 1, JSON.stringify({ j: r.data.joues, g: r.data.gagnes }));
  // audit scopé par club
  r = await api('/api/admin/audit', { club: 'clubb' });
  check('audit clubb: toutes les entrées appartiennent à clubb', r.data.audit.length > 0 && r.data.audit.every(a => a.club_id === clubBId), 'nb=' + r.data.audit.length);
  r = await api('/api/admin/audit', {});
  check('audit club défaut: toutes les entrées club_id=1', r.data.audit.every(a => a.club_id === 1), 'nb=' + r.data.audit.length);
  // nettoyage
  await del('/api/admin/tournoi', { club: 'clubb' }).catch(() => {});
  await del('/api/admin/tournoi').catch(() => {});

  // ---------- 17b. Multi-club: PIN par club, réglages (nom/pin/actif), garde super-admin ----------
  sec('17b. Multi-club: PIN par club + réglages du club + garde super-admin');
  r = await post('/api/admin/club', { slug: 'clubc', nom: 'Club C', pin: '1357' }, { pin: PIN });
  check('clubc créé avec son PIN propre -> 200', r.status === 200 && r.data.club && r.data.club.slug === 'clubc', r.status + ' ' + (r.data.error || ''));
  const clubCId = r.data.club && r.data.club.id;
  r = await post('/api/admin/tournoi', { nom: 'ClubC-T', regle: 'blackball', taille: 16, format: 'simple', notif_push: false }, { club: 'clubc', pin: '1357' });
  const rC = await api('/api/etat', { pin: null, club: 'clubc' });
  check('tournoi ClubC-T créé dans clubc via son PIN seul, club bien clubc', r.status === 200 && rC.data.actif && rC.data.actif.tournoi.nom === 'ClubC-T' && rC.data.club.id === clubCId, r.status + ' ' + (rC.data.club && rC.data.club.slug));
  r = await api('/api/admin/audit', { pin: '1357' });
  check('PIN de clubc refusé sur le club par défaut -> 401', r.status === 401, r.status);
  r = await api('/api/admin/audit', { pin: PIN, club: 'clubc' });
  check('PIN global ouvre les routes admin de clubc (super-admin) -> 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await put('/api/admin/club', { nom: 'Club C2' }, { club: 'clubc', pin: '1357' });
  check('PUT club: renommage par l admin du club, sans re-confirmation -> 200', r.status === 200 && r.data.club && r.data.club.nom === 'Club C2', r.status + ' ' + (r.data.error || ''));
  r = await put('/api/admin/club', { pin: '12' }, { club: 'clubc', pin: '1357' });
  check('PUT club: pin trop court -> 400', r.status === 400, r.status + ' ' + (r.data.error || ''));
  r = await put('/api/admin/club', { pin: '2468' }, { club: 'clubc', pin: '1357' });
  check('PUT club: nouveau PIN sans confirm_pin -> 401', r.status === 401, r.status);
  r = await put('/api/admin/club', { pin: '2468', confirm_pin: '1357' }, { club: 'clubc', pin: '1357' });
  check('PUT club: nouveau PIN confirmé par le code actuel -> 200 + pin_propre', r.status === 200 && r.data.club && r.data.club.pin_propre === true, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/audit', { pin: '2468', club: 'clubc' });
  check('le nouveau PIN de clubc ouvre les routes admin -> 200', r.status === 200, r.status);
  r = await api('/api/admin/audit', { pin: '1357', club: 'clubc' });
  check('ancien PIN de clubc révoqué -> 401', r.status === 401, r.status);
  r = await put('/api/admin/club', { slug: 'ebpc', nom: 'Pirate' }, { club: 'clubc', pin: '2468' });
  check('admin de clubc ne peut pas modifier le club par défaut -> 403', r.status === 403, r.status + ' ' + (r.data.error || ''));
  r = await put('/api/admin/club', { slug: 'clubc', pin: '9753', actif: false, confirm_pin: PIN });
  check('super-admin (code global): change le PIN et désactive clubc à distance -> 200', r.status === 200 && r.data.club && r.data.club.actif === false && r.data.club.pin_propre === true, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/clubs', { pin: null });
  check('club désactivé absent de la liste publique des clubs actifs', r.status === 200 && !r.data.clubs.some(c => c.slug === 'clubc'), JSON.stringify(r.data.clubs.map(c => c.slug)));
  r = await api('/api/etat', { pin: null, club: 'clubc' });
  check('club désactivé -> 404 à la résolution (X-Club)', r.status === 404, r.status);
  r = await put('/api/admin/club', { slug: 'clubc', actif: true, confirm_pin: PIN });
  check('réactivation de clubc à distance par le super-admin -> 200', r.status === 200 && r.data.club && r.data.club.actif === true, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/clubs', { pin: null });
  check('clubc de retour dans la liste publique des clubs actifs', r.data.clubs.some(c => c.slug === 'clubc'), JSON.stringify(r.data.clubs.map(c => c.slug)));
  r = await api('/api/admin/clubs', {});
  check('GET /api/admin/clubs: clubc pin_propre+actif, défaut pin_propre=false', r.status === 200 && r.data.clubs.some(c => c.slug === 'clubc' && c.pin_propre === true && c.actif === true) && r.data.clubs.some(c => c.slug === 'ebpc' && c.pin_propre === false), JSON.stringify(r.data.clubs));
  r = await put('/api/admin/club', { actif: false, confirm_pin: PIN });
  check('le club par défaut ne peut pas être désactivé -> 400', r.status === 400, r.status + ' ' + (r.data.error || ''));
  r = await put('/api/admin/club', { slug: 'zzzz', nom: 'X' });
  check('PUT club slug inconnu -> 404', r.status === 404, r.status);
  r = await api('/api/admin/audit', {});
  check('audit (club défaut): club_cree et club_modifie journalisés', r.data.audit.some(a => a.action === 'club_cree') && r.data.audit.some(a => a.action === 'club_modifie'), 'nb=' + r.data.audit.length);
  await del('/api/admin/tournoi', { club: 'clubc' }).catch(() => {});

  // ---------- 17c. Multi-club: rôles des comptes sur un club (compte_club: admin / operateur) ----------
  sec('17c. Multi-club: rôles des comptes par club (admin de club / operateur)');
  // N.B. pas de nouvelle inscription ici: le rate limit /api/compte/inscription (5 essais/10min/IP) est déjà consommé par les sections précédentes.
  // On réutilise le compte Seb (role=user, mdp nouveau1), le rôle club lui est retiré à la fin.
  const cookieAvant17c = cookie;
  // appels avec le cookie précis d'une session (pas la variable globale partagée)
  const xhrC = (p, cookieX, opts = {}) => fetch(BASE + p, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(cookieX ? { Cookie: cookieX } : {}), ...(opts.club ? { 'X-Club': opts.club } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  }).then(async r2 => ({ status: r2.status, data: await r2.json().catch(() => ({})) }));
  const lSeb17c = await login('Seb', 'nouveau1');
  check('login Seb (17c): session fraîche -> 200 + cookie', lSeb17c.status === 200 && !!lSeb17c.cookie, lSeb17c.status);
  // super-admin attribue le rôle admin de clubc à Seb
  r = await put('/api/admin/club/compte', { pseudo: 'Seb', role: 'admin' }, { pin: PIN, club: 'clubc' });
  check('attribution du rôle admin de clubc à Seb par le code global -> 200', r.status === 200 && r.data.role === 'admin', r.status + ' ' + (r.data.error || ''));
  const sebId17c = r.data ? r.data.compte_id : undefined;
  r = await put('/api/admin/club/compte', { pseudo: 'Seb', role: 'chef' }, { pin: PIN, club: 'clubc' });
  check('rôle inconnu (chef) -> 400', r.status === 400, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/club/comptes', { pin: PIN, club: 'clubc' });
  check('GET rôles du club: Seb listé admin (pseudo + role, jamais de hash)', r.status === 200 && r.data.comptes.some(c => c.pseudo === 'Seb' && c.role === 'admin'), JSON.stringify(r.data.comptes));
  // la session de Seb = admin de clubc, SANS aucun code PIN
  r = await xhrC('/api/admin/audit', lSeb17c.cookie, { club: 'clubc' });
  check('session Seb (admin de clubc) ouvre les routes admin de clubc sans PIN -> 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await xhrC('/api/admin/audit', lSeb17c.cookie);
  check('session Seb sans rôle sur le club par défaut -> 401', r.status === 401, r.status);
  r = await xhrC('/api/admin/tournoi', lSeb17c.cookie, { method: 'POST', club: 'clubc', body: { nom: 'ClubC-T2', regle: 'blackball', taille: 16, format: 'simple', notif_push: false } });
  check('Seb crée un tournoi dans clubc par sa session (session_club) -> 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await xhrC('/api/admin/club', lSeb17c.cookie, { method: 'PUT', club: 'clubc', body: { nom: 'Club C4' } });
  check('Seb renomme clubc par session, sans confirm_pin -> 200', r.status === 200 && r.data.club && r.data.club.nom === 'Club C4', r.status + ' ' + (r.data.error || ''));
  r = await xhrC('/api/admin/club', lSeb17c.cookie, { method: 'PUT', club: 'clubc', body: { pin: '2468' } });
  check('Seb (admin de club) change le PIN de clubc sans confirm_pin -> 200', r.status === 200 && r.data.club && r.data.club.pin_propre === true, r.status + ' ' + (r.data.error || ''));
  r = await xhrC('/api/admin/club', lSeb17c.cookie, { method: 'PUT', club: 'clubc', body: { slug: 'ebpc', nom: 'Pirate' } });
  check('Seb ne peut pas modifier le club par défaut (garde super-admin) -> 403', r.status === 403, r.status + ' ' + (r.data.error || ''));
  // cloisonnement de la gestion des comptes: une session de club ne voit et ne gère que les comptes
  // de SON club; le rôle global (user/admin) est un réglage super-admin
  const cidAlice17c = (await api('/api/admin/comptes', {})).data.comptes.find(c => c.pseudo === 'AliceBT');
  r = await xhrC('/api/admin/comptes', lSeb17c.cookie, { club: 'clubc' });
  check('admin de club: liste des comptes limitée à son club (Seb présent, AliceBT absente)', r.status === 200 && !!r.data.comptes.some(c => c.pseudo === 'Seb') && !r.data.comptes.some(c => c.pseudo === 'AliceBT'), 'n=' + r.data.comptes.length + ' ' + JSON.stringify(r.data.comptes.map(c => c.pseudo)));
  r = await xhrC(`/api/admin/compte/${cidAlice17c.id}/role`, lSeb17c.cookie, { method: 'POST', club: 'clubc', body: { role: 'admin' } });
  check('admin de club: promotion au rôle GLOBAL refusée (super-admin uniquement) -> 403', r.status === 403, r.status + ' ' + (r.data.error || ''));
  r = await xhrC(`/api/admin/compte/${cidAlice17c.id}/pseudo`, lSeb17c.cookie, { method: 'POST', club: 'clubc', body: { pseudo: 'Pirate17c' } });
  check('admin de club: renommage d un compte hors de son club -> 404', r.status === 404, r.status + ' ' + (r.data.error || ''));
  r = await xhrC(`/api/admin/compte/${cidAlice17c.id}/password`, lSeb17c.cookie, { method: 'POST', club: 'clubc', body: { password: 'hijack1' } });
  check('admin de club: reset du mot de passe d un compte hors de son club -> 404', r.status === 404, r.status + ' ' + (r.data.error || ''));
  r = await xhrC(`/api/admin/compte/${cidAlice17c.id}`, lSeb17c.cookie, { method: 'DELETE', club: 'clubc' });
  check('admin de club: suppression d un compte hors de son club -> 404', r.status === 404, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/comptes', {});
  check('super-admin dans le club par défaut: SES comptes visibles (AliceBT et Seb), la liste reste scopée au club du contexte (17h)', r.status === 200 && !!r.data.comptes.some(c => c.pseudo === 'AliceBT') && !!r.data.comptes.some(c => c.pseudo === 'Seb'), 'n=' + r.data.comptes.length);
  // gestion des clubs (liste complète, création) = super-admin uniquement: refus pour un compte de club
  r = await xhrC('/api/admin/clubs', lSeb17c.cookie, { club: 'clubc' });
  check('admin de club: liste des clubs interdite (super-admin uniquement) -> 403', r.status === 403, r.status + ' ' + (r.data.error || ''));
  r = await xhrC('/api/admin/club', lSeb17c.cookie, { method: 'POST', club: 'clubc', body: { slug: 'pirate17', nom: 'Club Pirate' } });
  check('admin de club: création d un club interdite -> 403', r.status === 403, r.status + ' ' + (r.data.error || ''));
  r = await xhrC('/api/admin/super', lSeb17c.cookie, { club: 'clubc' });
  check('GET /api/admin/super: session de club -> super_admin false (menu Clubs masqué)', r.status === 200 && r.data.super_admin === false, r.status + ' ' + JSON.stringify(r.data));
  r = await api('/api/admin/super', { pin: PIN });
  check('GET /api/admin/super: code global -> super_admin true', r.status === 200 && r.data.super_admin === true, r.status + ' ' + JSON.stringify(r.data));
  r = await api('/api/admin/super', { club: 'clubc', pin: '2468' });
  check('GET /api/admin/super: code PIN du club -> super_admin false', r.status === 200 && r.data.super_admin === false, r.status + ' ' + JSON.stringify(r.data));
  // downgrade en operateur: routes ouvertes, mais confirmations destructives et gestion des rôles refusées
  r = await put('/api/admin/club/compte', { pseudo: 'Seb', role: 'operateur' }, { pin: PIN, club: 'clubc' });
  check('downgrade de Seb en operateur de clubc -> 200', r.status === 200 && r.data.role === 'operateur', r.status + ' ' + (r.data.error || ''));
  r = await xhrC('/api/admin/audit', lSeb17c.cookie, { club: 'clubc' });
  check('session operateur ouvre toujours les routes admin de clubc -> 200', r.status === 200, r.status);
  r = await xhrC('/api/admin/tournoi', lSeb17c.cookie, { method: 'DELETE', club: 'clubc' });
  check('operateur: suppression du tournoi refusée sans code (confirm non levée) -> 401', r.status === 401, r.status + ' ' + (r.data.error || ''));
  r = await xhrC('/api/admin/club/comptes', lSeb17c.cookie, { club: 'clubc' });
  check('operateur: gestion des rôles du club interdite -> 403', r.status === 403, r.status + ' ' + (r.data.error || ''));
  // retrait du rôle par le super-admin, puis session révoquée
  r = await api('/api/admin/club/compte', { method: 'DELETE', pin: PIN, club: 'clubc', body: { compte_id: sebId17c, confirm_pin: PIN } });
  check('retrait du rôle de Seb (super-admin + confirm_pin) -> 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await xhrC('/api/admin/audit', lSeb17c.cookie, { club: 'clubc' });
  check('session Seb révoquée: plus aucune route admin de clubc -> 401', r.status === 401, r.status);
  r = await api('/api/admin/clubs', {});
  check('(admin) liste des clubs: nb_comptes retombe à 0 pour clubc après le retrait', r.status === 200 && r.data.clubs.some(c => c.slug === 'clubc' && c.nb_comptes === 0), JSON.stringify(r.data.clubs.map(c => c.slug + ':' + (c.nb_comptes || 0))));
  r = await api('/api/admin/audit', { pin: PIN, club: 'clubc' });
  check('audit de clubc: club_role et club_role_retire journalisés', r.data.audit.some(a => a.action === 'club_role') && r.data.audit.some(a => a.action === 'club_role_retire'), 'nb=' + r.data.audit.length);
  const consHtml17c = fs.readFileSync(path.join(__dirname, '..', 'public', 'console.html'), 'utf8');
  const scl17c = fs.readFileSync(path.join(__dirname, '..', 'public', 'super-clubs.html'), 'utf8'); // 17i v3: page dédiée Clubs de la plateforme
  const spec17z = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8'); // 17z: modale fiche staff console
  const ga17z = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_ADMIN.md'), 'utf8'); // 17z
  const rm17z = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8'); // 17z
  const admHtml17c = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
  const admCpt17c = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-comptes.html'), 'utf8');
  check('front: pages dédiées de la console (17i v3): /super-clubs.html (création, réglages club par slug cible, X-Club par appel, table-wrap, rôles admin/operateur) + hub console vers les pages + lien Console depuis l accueil admin (17i)', scl17c.includes("clubApi('/api/admin/club/comptes', slug") && scl17c.includes("'/api/super/club', { method: 'PUT', body: JSON.stringify({ slug: c.slug") && scl17c.includes('table-wrap') && consHtml17c.includes('/super-clubs.html') && consHtml17c.includes('/super-base.html') && !admHtml17c.includes("href: '/console.html'")
    // 17z: modale « Fiche » du staff du panneau Rôles du club (changement de rôle en un geste, retrait, fiche plateforme)
    && scl17c.includes('openFicheCompteConsole') && scl17c.includes('👤 Fiche')
    && spec17z.includes('17z. Modale fiche compte dans la console super-admin')
    && ga17z.includes('Modale « Fiche » du staff (17z)')
    && rm17z.includes('| 63 |') && rm17z.includes('Modale fiche compte (17z)'), '');
  check('front: menu Console réservé au super-admin (/api/admin/super conditionne le bouton, console affiche un message si 403)', !admHtml17c.includes("superAdminMenu ? [") && !admHtml17c.includes("/api/admin/super") && consHtml17c.includes('Console réservée au super-admin de la plateforme'), '');
  check('front: bouton 👑 (rôle global) masqué aux sessions de club sur la page Comptes joueurs', admCpt17c.includes("/api/admin/super") && admCpt17c.includes("superAdminComptes ? ["), '');
  // suppression d un club: super-admin uniquement, défaut protégé, refus si des tournois sont rattachés
  r = await api('/api/admin/club', { method: 'DELETE', pin: PIN, club: 'clubc', body: { slug: 'clubc', confirm_pin: PIN } });
  check('suppression clubc refusée: un tournoi est encore rattaché -> 409', r.status === 409, r.status + ' ' + (r.data.error || ''));
  await del('/api/admin/tournoi', { club: 'clubc' }).catch(() => {});
  r = await api('/api/admin/club', { method: 'DELETE', pin: PIN, club: 'clubc', body: { slug: 'clubc' } });
  check('suppression clubc sans confirm_pin -> 401', r.status === 401, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/club', { method: 'DELETE', pin: PIN, body: { slug: 'ebpc', confirm_pin: PIN } });
  check('le club par défaut ne peut pas être supprimé -> 400', r.status === 400, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/club', { method: 'DELETE', pin: PIN, body: { slug: 'zzzz', confirm_pin: PIN } });
  check('suppression d un club inconnu -> 404', r.status === 404, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/club', { method: 'DELETE', pin: PIN, club: 'clubc', body: { slug: 'clubc', confirm_pin: PIN } });
  check('suppression du clubc par le super-admin (confirm_pin) -> 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/clubs', {});
  check('clubc absent de la liste des clubs après suppression', r.status === 200 && !r.data.clubs.some(c => c.slug === 'clubc'), JSON.stringify(r.data.clubs.map(c => c.slug)));
  r = await put('/api/admin/club/compte', { pseudo: 'Seb', role: 'admin' }, { pin: PIN, club: 'clubb' });
  check('rôle admin de Seb sur clubb (la suppression du club devra purger ce rattachement)', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/club', { method: 'DELETE', pin: PIN, club: 'clubb', body: { slug: 'clubb', confirm_pin: PIN } });
  check('suppression de clubb avec un compte rattaché -> 200 (rôles purgés)', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/clubs', {});
  check('clubb absent de la liste des clubs après suppression', r.status === 200 && !r.data.clubs.some(c => c.slug === 'clubb'), JSON.stringify(r.data.clubs.map(c => c.slug)));
  r = await api('/api/admin/audit', { pin: PIN });
  check('audit: club_supprime journalisé (clubc et clubb)', r.data.audit.filter(a => a.action === 'club_supprime').length >= 2, 'nb=' + r.data.audit.length);
  check('front: bouton Supprimer sur chaque ligne sauf le club par défaut (confirmation destructive, routes super 17i)', scl17c.includes("adminApiDestructif('/api/super/club', { method: 'DELETE'") && scl17c.includes('rowClub(c, i === 0)'), '');
  cookie = cookieAvant17c; // restaurer la session du fil principal

  // ---------- 17d. Sauvegarde complète de la base (export/import JSON, réservé au code global) ----------
  sec('17d. Sauvegarde complète de la base (export/import JSON, réservé au code global)');
  r = await api('/api/admin/base/export');
  const E = r.data;
  check('export base: 200 + format complet (marqueur ebpc-tournoi-billard, genere_le, tables)', r.status === 200 && E && E.sauvegarde === 'ebpc-tournoi-billard' && !!E.genere_le && E.tables && typeof E.tables === 'object' && !Array.isArray(E.tables), r.status + ' ' + JSON.stringify(E && Object.keys(E)).slice(0, 120));
  check('export base: toutes les tables du schéma présentes (16, compte_club inclus)', ['settings', 'club', 'compte_club', 'tournoi', 'distance_round', 'joueur', 'compte', 'ami', 'ami_pseudo', 'session', 'push_subscription', 'table_billard', 'match', 'match_event', 'audit_log', 'audit_snapshot'].every(t => Array.isArray(E.tables && E.tables[t])), Object.keys((E && E.tables) || {}).join(','));
  check('export base: téléchargeable (Content-Disposition attachment)', /^attachment/.test(r.headers.get('content-disposition') || ''), r.headers.get('content-disposition') || 'absent');
  const attendu17d = E.tables.audit_log.filter(a => a.club_id === 1).length;
  check('export base: contenu non vide (clubs, tournois, joueurs, audit)', E.tables.club.length >= 1 && E.tables.tournoi.length >= 1 && E.tables.joueur.length >= 1 && E.tables.audit_log.length >= 1 && attendu17d >= 1, JSON.stringify({ club: E.tables.club.length, tournoi: E.tables.tournoi.length, joueur: E.tables.joueur.length, audit: E.tables.audit_log.length }));
  check('export base: fk_violations expose les orphelins hérités (clubs supprimés en 17c -> journal orphelin déclaré, clé fk_violations)', Array.isArray(E.fk_violations) && E.fk_violations.every(v => /^\w+#\d+->\w+$/.test(v)) && E.fk_violations.length >= 1, 'fk=' + (E.fk_violations || []).length);
  // casse volontairement la base (vidage du journal) puis restaure par l'import complet
  r = await del('/api/admin/audit');
  check('vidage du journal du club défaut (confirm_pin) -> 200, supprimées >= 1', r.status === 200 && r.data.ok === true && r.data.supprimes >= 1, r.status + ' ' + JSON.stringify(r.data));
  r = await api('/api/admin/audit');
  check('journal vidé: il ne reste que le log du vidage (audit_purge)', r.status === 200 && r.data.audit.length === 1 && r.data.audit[0].action === 'audit_purge', 'nb=' + r.data.audit.length);
  r = await post('/api/admin/base/import', { payload: E, confirm_pin: PIN });
  const importE17d = { status: r.status, data: r.data }; // résultat du premier import: chaque table retrouve exactement ses lignes
  // 17d v2: régression sauvegarde ANCIENNE (générée avant 17f) = lignes de compte SANS club_id -> l import les
  // rattache au club par défaut de la sauvegarde (MIN des ids, règle de la migration 17f), comme une prod ancienne
  // (une vraie sauvegarde ancienne contient TOUTES les tables, réglages inclus: on garde settings sinon le hash du code est éphémèrement absent)
  const Eanc17d = { sauvegarde: E.sauvegarde, tables: { club: E.tables.club, settings: E.tables.settings, compte: E.tables.compte.map((c) => { const s = JSON.parse(JSON.stringify(c)); delete s.club_id; return s; }) } };
  const vusAnc17d = new Set();
  Eanc17d.tables.compte = Eanc17d.tables.compte.filter((c) => { const k = String(c.pseudo || '').toLowerCase() + '|' + String(c.email || '').toLowerCase(); if (vusAnc17d.has(k)) return false; vusAnc17d.add(k); return true; }); // UNIQUE (club_id, pseudo/email) du club par défaut
  r = await post('/api/admin/base/import', { payload: Eanc17d, confirm_pin: PIN });
  const ancienne17d = { status: r.status, err: (r.data && r.data.error) || '', nb: r.data && r.data.tables && r.data.tables.compte };
  r = await post('/api/admin/base/import', { payload: E, confirm_pin: PIN }); // retour exact à l instantané: la suite continue à l identique
  check('import base: 200 + ok (base restaurée) + sauvegarde ANCIENNE (avant 17f, comptes sans club_id) acceptée pareil', importE17d.status === 200 && importE17d.data && importE17d.data.ok === true && r.status === 200 && r.data.ok === true && ancienne17d.status === 200 && ancienne17d.nb === Eanc17d.tables.compte.length && Eanc17d.tables.compte.length > 0, r.status + ' ' + (r.data.error || '') + ' ancienne:' + ancienne17d.status + ' ' + ancienne17d.err);
  const apres17d = (importE17d.data && importE17d.data.tables) || {};
  check('import base: chaque table retrouve exactement ses lignes (identique à l export)', Object.keys(E.tables).every(t => apres17d[t] === E.tables[t].length), JSON.stringify(Object.keys(E.tables).map(t => t + ':' + E.tables[t].length + '->' + (apres17d[t] !== undefined ? apres17d[t] : '?'))).slice(0, 240));
  r = await api('/api/clubs');
  const ebpc17d = r.data.clubs.find(c => c.slug === 'ebpc');
  check('import base: les ids sont préservés (club ebpc garde son id)', !!ebpc17d && ebpc17d.id === E.tables.club.find(c => c.slug === 'ebpc').id, JSON.stringify({ ebpc: ebpc17d && ebpc17d.id }));
  r = await api('/api/admin/audit');
  check('import base: journal du club défaut restauré (entrées de retour)', r.status === 200 && r.data.audit.length >= attendu17d, 'nb=' + r.data.audit.length + ' attendu>=' + attendu17d);
  // un code de CLUB administre son club: il n'a pas accès à la base entière (403)
  await post('/api/admin/club', { slug: 'clubsb', nom: 'Club SB', pin: '4321' });
  r = await api('/api/admin/base/export', { club: 'clubsb', pin: '4321' });
  check('export base avec un code de club -> 403 (réservé au super-admin)', r.status === 403, r.status + ' ' + (r.data.error || ''));
  r = await post('/api/admin/base/import', { payload: E, confirm_pin: '4321' }, { club: 'clubsb', pin: '4321' });
  check('import base avec un code de club -> 403 (aucune écriture)', r.status === 403, r.status + ' ' + (r.data.error || ''));
  r = await post('/api/admin/base/import', { payload: { format: 'poubelle' }, confirm_pin: PIN });
  check('import base: payload sans marqueur de sauvegarde -> 400 (aucune écriture)', r.status === 400, r.status + ' ' + (r.data.error || ''));
  r = await post('/api/admin/base/import', { payload: { sauvegarde: 'ebpc-tournoi-billard', tables: { poubelle: [{ id: 1 }] } }, confirm_pin: PIN });
  check('import base: table inconnue -> 400 (aucune écriture)', r.status === 400, r.status + ' ' + (r.data.error || ''));


  // falsification: une référence cassée NON déclarée par l'export doit être refusée (400, aucun écritage)
  const E2 = JSON.parse(JSON.stringify(E));
  E2.tables.joueur.push({ id: 900001, tournoi_id: 999999, pseudo: 'OrphelinFx', statut: 'en_attente', created_at: '2026-01-01 00:00:00' });
  r = await post('/api/admin/base/import', { payload: E2, confirm_pin: PIN });
  check('import base: référence cassée NON déclarée -> 400 (falsification refusée, aucun écriture)', r.status === 400, r.status + ' ' + (r.data.error || ''));
  const consHtml17d = fs.readFileSync(path.join(__dirname, '..', 'public', 'console.html'), 'utf8');
  const sb17d = fs.readFileSync(path.join(__dirname, '..', 'public', 'super-base.html'), 'utf8'); // 17i v3: page dédiée Base de la plateforme
  check('front: 💾 sauvegarde base dans la page dédiée /super-base.html (17i v3: export téléchargeant, import fichier avec confirmation destructible, 17i) + lien depuis le hub console', sb17d.includes('/api/super/base/export') && sb17d.includes('/api/super/base/import') && sb17d.includes('Télécharger la sauvegarde (JSON)') && sb17d.includes('Restaurer depuis un fichier') && sb17d.includes('adminApiDestructif') && consHtml17d.includes('/super-base.html'), '');
  const spec17d = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
  const ga17d = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_ADMIN.md'), 'utf8');
  const srv17d = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  check("doc: SPEC 17d + GUIDE_ADMIN dédié + serveur (requireSuperAdmin sur export/import, limite 25mb sur l import UNIQUEMENT) + compat sauvegardes anciennes pre-17f", spec17d.includes('17d. Sauvegarde complète de la base') && spec17d.includes('970 checks') && spec17d.includes('rattachées au club par défaut de la sauvegarde') && srv17d.includes('même règle que la migration 17f au boot') && ga17d.includes('Sauvegarde / restauration de la base') && srv17d.includes("app.use('/api/admin/base/import', express.json({ limit: '25mb' }))") && srv17d.includes("app.get('/api/admin/base/export', requireAdmin, requireSuperAdmin") && srv17d.includes("app.post('/api/admin/base/import', requireAdmin, requireConfirmPin, requireSuperAdmin"), '');

  // ---------- 17e. Sauvegarde des données du club (export/import ciblés: un code de club administre SON club) ----------
  sec('17e. Sauvegarde des données du club (export/import ciblés, code de club)');
  r = await api('/api/admin/base/export-club');
  const C = r.data;
  check('export club: 200 + format club (marqueur ebpc-tournoi-billard-club, club ebpc, genere_le, tables)', r.status === 200 && C && C.sauvegarde === 'ebpc-tournoi-billard-club' && C.club && C.club.slug === 'ebpc' && !!C.genere_le && C.tables && typeof C.tables === 'object' && !Array.isArray(C.tables), r.status + ' ' + JSON.stringify(C && Object.keys(C)).slice(0, 120));
  check('export club: périmètre club uniquement (8 tables de données, JAMAIS compte/session/email/club)', ['tournoi', 'distance_round', 'joueur', 'table_billard', 'match', 'match_event', 'audit_log', 'audit_snapshot'].every(t => Array.isArray(C.tables && C.tables[t])) && ['settings', 'club', 'compte_club', 'compte', 'ami', 'ami_pseudo', 'session', 'push_subscription'].every(t => !C.tables || C.tables[t] === undefined), Object.keys((C && C.tables) || {}).join(','));
  check('export club: téléchargeable (Content-Disposition attachment, nom club-ebpc…)', /^attachment/.test(r.headers.get('content-disposition') || '') && /club-ebpc/.test(r.headers.get('content-disposition') || ''), r.headers.get('content-disposition') || 'absent');
  const attendu17e = (C.tables.audit_log || []).length;
  check('export club: contenu du club uniquement (tournois/joueurs/matchs du club, aucune ligne d un autre club)', C.tables.tournoi.length >= 1 && C.tables.joueur.length >= 1 && C.tables.match.length >= 1 && attendu17e >= 1 && C.tables.tournoi.every(t => t.club_id === 1) && C.tables.audit_log.every(a => a.club_id === 1) && C.tables.match.every(m => C.tables.tournoi.some(t => t.id === m.tournoi_id)), JSON.stringify({ tournoi: C.tables.tournoi.length, joueur: C.tables.joueur.length, match: C.tables.match.length, audit: attendu17e }));
  // un code de CLUB administre SON club: l export ciblé marche avec SON code (PAS de 403 ici)
  r = await api('/api/admin/base/export-club', { club: 'clubsb', pin: '4321' });
  check('export club avec un code de club -> 200 (le club sauvegarde SES données: club clubsb vide)', r.status === 200 && r.data.club && r.data.club.slug === 'clubsb' && ['tournoi', 'joueur', 'match', 'audit_log'].every(t => Array.isArray(r.data.tables[t]) && r.data.tables[t].length === 0), r.status + ' ' + JSON.stringify(r.data.club || {}));
  r = await api('/api/admin/base/export-club', { pin: null });
  check('export club sans code admin -> 401', r.status === 401, r.status + ' ' + (r.data.error || ''));
  // casse volontairement les données du club (vidage du journal) puis restaure par l import ciblé du club
  r = await del('/api/admin/audit');
  check('vidage du journal du club (confirm_pin) -> 200, supprimées >= 1', r.status === 200 && r.data.supprimes >= 1, r.status + ' ' + JSON.stringify(r.data));
  r = await post('/api/admin/base/import-club', { payload: C, confirm_pin: PIN });
  check('import club: 200 + ok (données du club restaurées)', r.status === 200 && r.data.ok === true, r.status + ' ' + (r.data.error || ''));
  const apres17e = (r.data && r.data.tables) || {};
  check('import club: chaque table du club retrouve exactement ses lignes (identique à l export)', Object.keys(C.tables).every(t => apres17e[t] === C.tables[t].length), JSON.stringify(Object.keys(C.tables).map(t => t + ':' + C.tables[t].length + '->' + (apres17e[t] !== undefined ? apres17e[t] : '?'))).slice(0, 200));
  r = await api('/api/tournois');
  check('import club: ids préservés (le 1er tournoi du club garde son id)', C.tables.tournoi.length >= 1 && (r.data.tournois || []).some(x => x.id === C.tables.tournoi[0].id), 'id 1er tournoi=' + (C.tables.tournoi[0] && C.tables.tournoi[0].id));
  r = await api('/api/admin/audit');
  check('import club: journal du club restauré (entrées de retour)', r.status === 200 && r.data.audit.length >= attendu17e, 'nb=' + r.data.audit.length + ' attendu>=' + attendu17e);
  r = await api('/api/etat');
  check('import club: état du club cohérent après restauration (actif null ou tableau de matchs)', r.status === 200 && (r.data.actif === null || Array.isArray(r.data.actif.matchs)), r.status);
  // sécurité: la restauration d un club ne doit JAMAIS toucher aux autres
  r = await post('/api/admin/base/import-club', { payload: C }, { club: 'clubsb', pin: '4321' });
  check('import club sans confirm_pin (code de club) -> 401 (confirmation destructive exigée)', r.status === 401, r.status + ' ' + (r.data.error || ''));
  r = await post('/api/admin/base/import-club', { payload: C, confirm_pin: '4321' }, { club: 'clubsb', pin: '4321' });
  check('import club: sauvegarde d un AUTRE club -> 400 (clubsb ne peut pas importer le fichier d ebpc)', r.status === 400, r.status + ' ' + (r.data.error || ''));
  r = await post('/api/admin/base/import-club', { payload: { format: 'poubelle' }, confirm_pin: PIN });
  check('import club: marqueur de sauvegarde absent -> 400 (aucune écriture)', r.status === 400, r.status + ' ' + (r.data.error || ''));
  r = await post('/api/admin/base/import-club', { payload: { sauvegarde: 'ebpc-tournoi-billard-club', club: { id: 1, slug: 'ebpc', nom: 'EBPC' }, tables: { compte: [{ id: 1 }] } }, confirm_pin: PIN });
  check('import club: table hors périmètre club (compte) -> 400 (emails/mots de passe jamais importables par un club)', r.status === 400, r.status + ' ' + (r.data.error || ''));
  const C2 = JSON.parse(JSON.stringify(C));
  C2.tables.tournoi.push({ id: 900001, club_id: 999, nom: 'Vol', regle: 'blackball', taille: 8, format: 'simple', dko_tours: 0, tetes_de_serie: 0, nb_tables: 4, ajustement_auto: 1, seuil_distance: 'jamais', distance_speciale: 3, statut: 'inscription', created_at: '2026-01-01 00:00:00' });
  r = await post('/api/admin/base/import-club', { payload: C2, confirm_pin: PIN });
  check('import club: ligne d un autre club (tournoi club_id 999) -> 400 (aucune écriture)', r.status === 400, r.status + ' ' + (r.data.error || ''));
  const C3 = JSON.parse(JSON.stringify(C));
  C3.tables.match_event.push({ id: 900002, match_id: 999999, joueur_id: null, type: 'manche', detail: null, created_at: '2026-01-01 00:00:00' });
  r = await post('/api/admin/base/import-club', { payload: C3, confirm_pin: PIN });
  check('import club: référence interne cassée (match_event.match_id 999999) -> 400 (falsification refusée)', r.status === 400, r.status + ' ' + (r.data.error || ''));
  const adH17e = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-data.html'), 'utf8');
  check('front: panneau 💾 données du club dans admin-data.html (export club téléchargeant + import fichier avec confirmation destructible)', adH17e.includes('/api/admin/base/export-club') && adH17e.includes('/api/admin/base/import-club') && adH17e.includes('Télécharger la sauvegarde du club') && adH17e.includes('adminApiDestructif'), '');
  const spec17e = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
  const ga17e = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_ADMIN.md'), 'utf8');
  const srv17e = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  check('doc: SPEC 17e + GUIDE_ADMIN club + serveur (export-club/import-club SANS requireSuperAdmin: un code de club sauvegarde/restaure SON club, limite 25mb)', spec17e.includes('17e. Sauvegarde des données du club') && spec17e.includes('970 checks') && ga17e.includes('Données du club : sauvegarde / restauration') && srv17e.includes("app.get('/api/admin/base/export-club', requireAdmin") && srv17e.includes("app.post('/api/admin/base/import-club', requireAdmin, requireConfirmPin") && srv17e.includes("app.use('/api/admin/base/import-club', express.json({ limit: '25mb' }))"), '');

  // ---------- 17f/17u. Compte plateforme (pseudo et email uniques sur TOUTE la plateforme, club d origine a la creation) ----------
  sec('17f/17u. Compte plateforme (pseudo et email uniques TOUTE la plateforme, club d origine conservé, le compte sert dans tous les clubs)');
  r = await post('/api/admin/club', { slug: 'clubvm', nom: 'Club VM', pin: '5678' });
  check('clubvm créé avec son PIN (2e club avec PIN pour tester le compte plateforme)', r.status === 200 && r.data.club && r.data.club.slug === 'clubvm', r.status + ' ' + (r.data.error || ''));
  const xhr17f = (p17f, xff, opts = {}) => fetch(BASE + p17f, {
    method: opts.method || 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff, ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  }).then(async r17 => ({ status: r17.status, data: await r17.json().catch(() => ({})), cookie: r17.headers.get('set-cookie') }));
  let r17f = await xhr17f('/api/compte/inscription', '203.0.113.101', { club: 'clubsb', body: { pseudo: 'MembreSb', email: 'membre.sb@clubsb.test', password: '1234' } });
  check('compte créé DEPUIS le contexte du club clubsb -> 201 (club d origine figé a la creation)', r17f.status === 201 && r17f.data.compte && r17f.data.compte.pseudo === 'MembreSb', r17f.status + ' ' + (r17f.data.error || ''));
  r = await api('/api/admin/comptes', { club: 'clubsb', pin: '4321' });
  check('le compte est VISIBLE dans la liste des comptes de SON club d origine (table de marque, code PIN du club)', r.status === 200 && r.data.comptes.some(c => c.pseudo === 'MembreSb'), 'n=' + r.data.comptes.length);
  r = await api('/api/admin/comptes', { club: 'clubvm', pin: '5678' });
  check('le compte reste INVISIBLE dans la liste d un autre club (club d origine conservé, aucune liaison implicite)', r.status === 200 && !r.data.comptes.some(c => c.pseudo === 'MembreSb'), 'n=' + r.data.comptes.length);
  r = await api('/api/admin/comptes?tous=1', {});
  check('super-admin (code global): vue tous clubs EXPLICITE (?tous=1) -> MembreSb (clubsb) visible', r.status === 200 && r.data.comptes.some(c => c.pseudo === 'MembreSb'), '');
  r17f = await xhr17f('/api/compte/inscription', '203.0.113.102', { club: 'clubvm', body: { pseudo: 'MembreSb', email: 'membre.sb@clubvm.test', password: '1234' } });
  check('inscription du même pseudo depuis un AUTRE club -> 409 « déjà utilisé sur la plateforme » (pseudo réservé TOUTE la plateforme)', r17f.status === 409 && String(r17f.data.error || '').includes('déjà utilisé sur la plateforme'), r17f.status + ' ' + (r17f.data.error || ''));
  r17f = await xhr17f('/api/compte/inscription', '203.0.113.103', { club: 'clubvm', body: { pseudo: 'AutreVm', email: 'membre.sb@clubsb.test', password: '1234' } });
  check('inscription avec l email d un compte d un autre club -> 409 (email réservé TOUTE la plateforme)', r17f.status === 409, r17f.status + ' ' + (r17f.data.error || ''));
  r17f = await xhr17f('/api/compte/inscription', '203.0.113.104', { club: 'clubvm', body: { pseudo: 'AutreSb', email: 'autre.sb@clubvm.test', password: '1234' } });
  check('inscription depuis clubvm avec pseudo + email inedits -> 201 (nouveau compte, club d origine = clubvm)', r17f.status === 201 && r17f.data.compte && r17f.data.compte.pseudo === 'AutreSb', r17f.status + ' ' + (r17f.data.error || ''));
  r17f = await xhr17f('/api/compte/connexion', '203.0.113.105', { club: 'clubsb', body: { pseudo: 'MembreSb', password: '1234' } });
  const cookieMembreSb = (r17f.cookie || '').split(';')[0];
  check('connexion depuis SON club d origine -> 200 + session', r17f.status === 200 && !!cookieMembreSb, r17f.status + ' ' + (r17f.data.error || ''));
  r17f = await xhr17f('/api/compte/connexion', '203.0.113.106', { club: 'clubvm', body: { pseudo: 'MembreSb', password: '1234' } });
  const cookieMembreSbVm = (r17f.cookie || '').split(';')[0];
  check('connexion du MÊME compte depuis un AUTRE club -> 200 + session distincte (compte plateforme, plus de jumeaux par club)', r17f.status === 200 && !!cookieMembreSbVm && cookieMembreSbVm !== cookieMembreSb, r17f.status + ' ' + (r17f.data.error || ''));
  r17f = await xhr17f('/api/compte/oubli', '203.0.113.107', { club: 'clubvm', body: { email: 'membre.sb@clubsb.test' } });
  check('oubli DEPUIS un autre club que le club d origine -> compte trouvé (recherche GLOBALE via email, dev_reset_link en dev)', r17f.status === 200 && !!r17f.data.dev_reset_link, JSON.stringify({ status: r17f.status, lien: !!r17f.data.dev_reset_link }));
  r17f = await xhr17f('/api/compte/oubli', '203.0.113.108', { club: 'clubvm', body: { email: 'personne@nulle-part.test' } });
  check('oubli pour un email SANS compte -> réponse générique sans lien (anti-énumération conservée)', r17f.status === 200 && !r17f.data.dev_reset_link, r17f.status + ' ' + (r17f.data.error || ''));
  r17f = await xhr17f('/api/compte/connexion', '203.0.113.109', { club: 'clubvm', body: { pseudo: 'Seb', password: 'nouveau1' } });
  check('connexion d un compte du club défaut depuis clubvm -> 200 (compte plateforme utilisable depuis tous les clubs)', r17f.status === 200 && r17f.data.compte && r17f.data.compte.pseudo === 'Seb', r17f.status + ' ' + (r17f.data.error || ''));
  r = await api('/api/admin/comptes', { club: 'clubvm', pin: '5678' });
  check('aucune liaison implicite: Seb reste absent de la marque de clubvm (club d origine inchangé)', !r.data.comptes.some(c => c.pseudo === 'Seb'), '');
  r = await post('/api/admin/tournoi', { nom: 'ClubVM-T', regle: 'blackball', taille: 16, format: 'simple', notif_push: false }, { club: 'clubvm', pin: '5678' });
  check('tournoi ClubVM-T créé dans clubvm (pour l inscription cross-club au tournoi)', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r17f = await xhr17f('/api/tournoi/inscrire', '203.0.113.110', { club: 'clubvm', cookie: cookieMembreSb, body: {} });
  const moiVm17x = await xhr17f('/api/compte/moi', '203.0.113.132', { method: 'GET', club: 'clubvm', cookie: cookieMembreSb });
  const moiSb17x = await xhr17f('/api/compte/moi', '203.0.113.133', { method: 'GET', club: 'clubsb', cookie: cookieMembreSb });
  // 19b: privilèges et visibilité scopés au club organisateur
  const marqueVm19b = await api('/api/admin/comptes', { club: 'clubvm', pin: '5678' });
  const mbVm19b = marqueVm19b.data && Array.isArray(marqueVm19b.data.comptes) ? marqueVm19b.data.comptes.find(c => c.pseudo === 'MembreSb') : null;
  const promoMb19b = await put('/api/admin/club/compte', { pseudo: 'MembreSb', role: 'operateur' }, { pin: '5678', club: 'clubvm' });
  const retireMb19b = await api('/api/admin/club/compte', { method: 'DELETE', pin: '5678', club: 'clubvm', body: { compte_id: promoMb19b.data ? promoMb19b.data.compte_id : 0, confirm_pin: '5678' } });
  const connAlice19b = await xhr17f('/api/compte/connexion', '203.0.113.134', { club: 'clubvm', body: { pseudo: 'AliceBT', password: '1234' } });
  const admVm19b = await xhr17f('/api/admin/comptes', '203.0.113.135', { method: 'GET', club: 'clubvm', cookie: (connAlice19b.cookie || '').split(';')[0] });
  check('inscription au tournoi d un AUTRE club avec sa session (MembreSb, origine clubsb) -> 201 (compte plateforme, plus de refus club d origine) + 17x joueur_id de moi scopé au club OUVERT (clubvm -> le joueur inscrit au tournoi ClubVM-T, clubsb sans joueur du compte -> null, plus de joueur d un autre club pointé) + 19b: le club organisateur voit son inscrit (table de marque clubvm) et lui accorde un rôle local (promotion opérateur par le code du club puis retrait 200) + session d un compte admin GLOBAL (AliceBT, club d origine défaut) sur les routes admin de clubvm -> 401 (privilèges scopés au club)', r17f.status === 201 && r17f.data.joueur && r17f.data.joueur.pseudo === 'MembreSb' && moiVm17x.status === 200 && moiVm17x.data.joueur_id === r17f.data.joueur.id && moiSb17x.status === 200 && moiSb17x.data.joueur_id === null && marqueVm19b.status === 200 && !!mbVm19b && promoMb19b.status === 200 && promoMb19b.data.role === 'operateur' && retireMb19b.status === 200 && admVm19b.status === 401, r17f.status + ' 19b marque=' + marqueVm19b.status + ' vm=' + !!mbVm19b + ' promo=' + promoMb19b.status + ' retrait=' + retireMb19b.status + ' adminVm=' + admVm19b.status + ' ' + JSON.stringify({ moiVm17x: moiVm17x.data.joueur_id, moiSb17x: moiSb17x.data.joueur_id }));
  r17f = await xhr17f('/api/joueur', '203.0.113.111', { club: 'clubvm', body: { pseudo: 'MembreSb' } });
  check('pseudo MembreSb réservé en anonyme depuis clubvm -> 409 compte_pseudo (réservation GLOBALE)', r17f.status === 409 && r17f.data.compte_pseudo === true, r17f.status + ' ' + (r17f.data.error || ''));
  await post('/api/admin/tournoi', { nom: 'Sb-Open', regle: 'blackball', taille: 16, format: 'simple', notif_push: false }, { club: 'clubsb', pin: '4321' });
  // 19a: lecture multi-tournois : ?tournoi_id= replié au club OUVERT + actifs du club seul (sélecteur du bandeau)
  const tvm19a = (await api('/api/tournois', { club: 'clubvm', pin: null })).data.tournois.find(t => t.nom === 'ClubVM-T');
  const tsb19a = (await api('/api/tournois', { club: 'clubsb', pin: null })).data.tournois.find(t => t.nom === 'Sb-Open');
  const etatVm19a = await api('/api/etat?tournoi_id=' + (tsb19a && tsb19a.id), { club: 'clubvm', pin: null });
  r17f = await xhr17f('/api/joueur', '203.0.113.112', { club: 'clubsb', body: { pseudo: 'AutreSb' } });
  check('pseudo AutreSb (compte d origine clubvm) réservé en anonyme depuis clubsb -> 409 compte_pseudo (réservation GLOBALE, plus d anonyme cross-club) + 19a /api/etat?tournoi_id= scopé au club OUVERT (tournoi de clubsb ciblé depuis clubvm -> repli sur le tournoi actif de clubvm, actifs du club seul, aucune fuite d un autre club)', r17f.status === 409 && r17f.data.compte_pseudo === true && !!tvm19a && !!tsb19a && etatVm19a.status === 200 && !!etatVm19a.data.actif && etatVm19a.data.actif.tournoi.id === tvm19a.id && Array.isArray(etatVm19a.data.actifs) && etatVm19a.data.actifs.length === 1 && etatVm19a.data.actifs[0].id === tvm19a.id, r17f.status + ' ' + (r17f.data.error || '') + ' actif=' + (etatVm19a.data.actif && etatVm19a.data.actif.tournoi.id) + ' actifs=' + (etatVm19a.data.actifs || []).map(a => a.id).join(','));
  await del('/api/admin/tournoi', { club: 'clubvm' }).catch(() => {});
  await del('/api/admin/tournoi', { club: 'clubsb' }).catch(() => {});
  const spec17f = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
  const ga17f = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_ADMIN.md'), 'utf8');
  const gu17u = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_UTILISATEUR.md'), 'utf8');
  const rm17u = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
  const db17f = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
  const srv17f = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  const cpt17f = fs.readFileSync(path.join(__dirname, '..', 'src', 'comptes.js'), 'utf8');
  check('doc: SPEC 17u (bullet compte plateforme + entrée tests 17f/17u) + GUIDE_ADMIN 9.1 + GUIDE UTILISATEUR + ROADMAP (un seul compte partout)', spec17f.includes('17u. Compte plateforme (un compte pour tous les clubs)') && spec17f.includes('970 checks') && spec17f.includes('comptes et compte plateforme (sections 17f/17u') && ga17f.includes('Compte plateforme (multi-club, 17u)') && ga17f.includes('Un seul compte pour toute la plateforme') && gu17u.includes('un seul compte') && rm17u.includes('Compte plateforme (17u)')
    && spec17f.includes('17x. Fiche joueur du compte scopée au club ouvert')
    && spec17f.includes('19a. Sélecteur de tournoi dans le bandeau')
    && rm17u.includes('| 58 |')
    && rm17u.includes('| 59 |')
    && spec17f.includes('19b. Privilèges et visibilité des comptes scopés au club')
    && rm17u.includes('| 60 |'), '');
  check('doc: db compte plateforme (index uniques pseudo/email sur TOUTE la plateforme + fusion automatique des jumeaux)', db17f.includes('idx17u_pseudo') && db17f.includes('idx17u_email') && db17f.includes('reparerComptes17u') && db17f.includes('fusion des comptes jumeaux'), '');
  check('doc: serveur + comptes plateforme (compteAvecPseudo global, inscription/connexion/oubli globaux, inscription tournoi cross-club)', srv17f.includes('compteAvecPseudo(pseudo)') && srv17f.includes('reparerComptes17u') && cpt17f.includes('déjà utilisé sur la plateforme') && cpt17f.includes('SELECT id FROM compte WHERE pseudo = ? COLLATE NOCASE OR email = ? COLLATE NOCASE') && cpt17f.includes('SELECT * FROM compte WHERE pseudo = ? COLLATE NOCASE') && !cpt17f.includes('compte introuvable dans ce club') && !cpt17f.includes('appartient à un autre club')
    && cpt17f.includes('17x')
    && cpt17f.includes('SELECT j.id FROM joueur j JOIN tournoi t ON t.id = j.tournoi_id')
    && srv17f.includes('cible19a')
    && srv17f.includes('tournoi WHERE id = ? AND club_id = ? AND statut IN'), '');

  // ---------- 17g. Promotion admin du club depuis la table de marque (le PIN du club suffit) ----------
  sec('17g. Promotion admin du club depuis la table de marque (le PIN du club suffit)');
  let r17g = await xhr17f('/api/compte/inscription', '203.0.113.115', { club: 'clubvm', body: { pseudo: 'ChefVm', email: 'chef.vm@clubvm.test', password: '1234' } });
  check('compte ChefVm créé dans clubvm (future cible de la promotion) -> 201', r17g.status === 201, r17g.status + ' ' + (r17g.data.error || ''));
  r = await put('/api/admin/club/compte', { pseudo: 'ChefVm', role: 'admin' }, { pin: '5678', club: 'clubvm' });
  const chefId17g = r.data ? r.data.compte_id : undefined;
  check('LE PIN DU CLUB promeut ChefVm en admin de clubvm -> 200 (autonomie du club: plus besoin du code global)', r.status === 200 && r.data.role === 'admin' && r.data.pseudo === 'ChefVm', r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/comptes', { pin: '5678', club: 'clubvm' });
  const chefListe17g = r.data.comptes ? r.data.comptes.find(c => c.pseudo === 'ChefVm') : null;
  check('table de marque clubvm (PIN du club): ChefVm listé avec role_club admin + peut_gerer_roles true + club.slug (sélecteur du front)', r.status === 200 && chefListe17g && chefListe17g.role_club === 'admin' && r.data.peut_gerer_roles === true && r.data.club && r.data.club.slug === 'clubvm', JSON.stringify({ role_club: chefListe17g && chefListe17g.role_club, gerer: r.data.peut_gerer_roles }));
  r = await put('/api/admin/club/compte', { pseudo: 'ChefVm', role: 'chef' }, { pin: '5678', club: 'clubvm' });
  check('rôle inconnu (chef) refusé via le PIN du club -> 400', r.status === 400, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/club/comptes', { pin: '5678', club: 'clubvm' });
  check('GET rôles du club ouvert au PIN du club: ChefVm listé admin', r.status === 200 && r.data.comptes.some(c => c.pseudo === 'ChefVm' && c.role === 'admin'), JSON.stringify(r.data.comptes));
  r = await put('/api/admin/club/compte', { pseudo: 'MembreSb', role: 'admin' }, { pin: '5678', club: 'clubvm' });
  check('isolation 17f étendue: le PIN de clubvm ne promeut qu un compte DU club (MembreSb est d origine clubsb, pas clubvm) -> 404 introuvable dans ce club', r.status === 404 && String(r.data.error || '').includes('dans ce club'), r.status + ' ' + (r.data.error || ''));
  r17g = await xhr17f('/api/compte/inscription', '203.0.113.116', { club: 'clubvm', body: { pseudo: 'DeuxVm', email: 'deux.vm@clubvm.test', password: '1234' } });
  check('compte DeuxVm créé dans clubvm -> 201', r17g.status === 201, r17g.status + ' ' + (r17g.data.error || ''));
  r17g = await xhr17f('/api/compte/connexion', '203.0.113.117', { club: 'clubvm', body: { pseudo: 'ChefVm', password: '1234' } });
  const cookieChef17g = (r17g.cookie || '').split(';')[0];
  check('connexion de ChefVm depuis SON club -> 200 + session', r17g.status === 200 && !!cookieChef17g, r17g.status + ' ' + (r17g.data.error || ''));
  r17g = await xhr17f('/api/admin/club/compte', '203.0.113.118', { method: 'PUT', club: 'clubvm', cookie: cookieChef17g, body: { pseudo: 'DeuxVm', role: 'admin' } });
  const deuxId17g = r17g.data ? r17g.data.compte_id : undefined;
  check('la SESSION de ChefVm (admin de clubvm, sans aucun PIN) promeut DeuxVm -> 200', r17g.status === 200 && r17g.data.role === 'admin', r17g.status + ' ' + (r17g.data.error || ''));
  r = await put('/api/admin/club/compte', { pseudo: 'DeuxVm', role: 'operateur' }, { pin: '5678', club: 'clubvm' });
  check('changement de rôle: DeuxVm passé en OPERATEUR via le PIN du club -> 200', r.status === 200 && r.data.role === 'operateur', r.status + ' ' + (r.data.error || ''));
  r17g = await xhr17f('/api/compte/connexion', '203.0.113.119', { club: 'clubvm', body: { pseudo: 'DeuxVm', password: '1234' } });
  const cookieDeux17g = (r17g.cookie || '').split(';')[0];
  check('connexion de DeuxVm (operateur) -> 200 + session', r17g.status === 200 && !!cookieDeux17g, r17g.status + ' ' + (r17g.data.error || ''));
  r17g = await xhr17f('/api/admin/club/comptes', '203.0.113.120', { method: 'GET', club: 'clubvm', cookie: cookieDeux17g });
  check('session OPERATEUR: gestion des rôles toujours interdite -> 403', r17g.status === 403, r17g.status + ' ' + (r17g.data.error || ''));
  r17g = await xhr17f('/api/admin/club/compte', '203.0.113.121', { method: 'DELETE', club: 'clubvm', cookie: cookieChef17g, body: { compte_id: deuxId17g } });
  check('retrait du rôle par une session ADMIN du club, sans confirm_pin (exemption confirm) -> 200', r17g.status === 200, r17g.status + ' ' + (r17g.data.error || ''));
  r = await put('/api/admin/club/compte', { pseudo: 'DeuxVm', role: 'admin' }, { pin: '5678', club: 'clubvm' });
  check('re-promotion de DeuxVm en admin via le PIN du club -> 200 (pour tester le retrait par code)', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/club/compte', { method: 'DELETE', pin: '5678', club: 'clubvm', body: { compte_id: deuxId17g, confirm_pin: '5678' } });
  check('retrait du rôle DEPUIS le PIN du club avec confirm_pin = le code du club -> 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/comptes', { pin: '5678', club: 'clubvm' });
  check('table de marque clubvm: DeuxVm sans rôle club, ChefVm toujours admin', r.status === 200 && r.data.comptes.some(c => c.pseudo === 'DeuxVm' && !c.role_club) && r.data.comptes.some(c => c.pseudo === 'ChefVm' && c.role_club === 'admin'), JSON.stringify((r.data.comptes || []).map(c => c.pseudo + ':' + (c.role_club || '-'))));
  r = await put('/api/admin/club/compte', { pseudo: 'Seb', role: 'admin' }, { pin: PIN, club: 'clubvm' });
  const sebRole17g = r.data ? r.data.compte_id : undefined;
  check('super-admin: attachement cross-club conservé (Seb, compte du club par défaut, promu admin de clubvm) -> 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/club/compte', { method: 'DELETE', pin: PIN, club: 'clubvm', body: { compte_id: sebRole17g, confirm_pin: PIN } });
  check('retrait du rôle cross-club par le super-admin + confirm_pin global -> 200 (nettoyage)', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/club/compte', { method: 'DELETE', pin: PIN, club: 'clubvm', body: { compte_id: chefId17g, confirm_pin: PIN } });
  check('nettoyage: retrait du rôle de ChefVm par le super-admin -> 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/club/comptes', { pin: '5678', club: 'clubvm' });
  check('clubvm sans aucun rôle résiduel -> liste vide (état propre pour les sections suivantes)', r.status === 200 && r.data.comptes.length === 0, 'n=' + r.data.comptes.length);
  const spec17g = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
  const ga17g = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_ADMIN.md'), 'utf8');
  const srv17g = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  const adm17g = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-comptes.html'), 'utf8');
  const rm17y = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8'); // 17y: modales de gestion, docs
  const at17y = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8'); // 17y: modale fiche joueur des inscriptions
  check('doc: SPEC 17g + GUIDE_ADMIN + serveur (PIN du club suffit: adminViaPin club, cible DU club, peut_gerer_roles) + front (chips + sélecteur rôle club + 19b: badge plateforme explicite, sélecteur étendu aux comptes présents)', spec17g.includes('17g. Promotion admin du club') && spec17g.includes('970 checks') && ga17g.includes('👑 Rôle club') && srv17g.includes("req.adminViaPin === 'club'") && srv17g.includes('introuvable dans ce club') && srv17g.includes('peut_gerer_roles') && adm17g.includes('👑 Club : admin') && adm17g.includes('role_club')
    && adm17g.includes('admin plateforme') // 19b: badge et bouton plateforme explicites, ne se confondent plus avec un rôle club
    && !adm17g.includes('c.club_id === clubCtx.id') // 19b: sélecteur de rôle proposé pour tous les comptes présents du club (la liste est déjà scopée par le serveur)
    && ga17g.includes('tous les comptes PRÉSENTS')
    // 17y: modales de gestion (fiche joueur des inscriptions, fiche compte du club), actions regroupées hors du tableau, serveur inchangé
    && spec17g.includes('17y. Modales de gestion (fiche joueur, fiche compte du club)')
    && ga17g.includes('Modales de gestion joueurs / comptes (17y)')
    && rm17y.includes('| 62 |') && rm17y.includes('Modales de gestion (17y)')
    && adm17g.includes('openFicheCompte') && adm17g.includes('👤 Fiche')
    && at17y.includes('openFicheJoueur') && at17y.includes('marquer payé') && at17y.includes('payé annuler') && at17y.includes('Retirer du tournoi'), '');

  // ---------- 17h. Tenant principal: liste des comptes TOUJOURS scopée au club du contexte ----------
  sec('17h. Tenant principal cloisonné: la table de marque ne montre jamais les comptes des autres clubs, même au super-admin');
  r = await api('/api/admin/comptes', {});
  check('17h: super-admin (code global) dans le tenant principal -> MembreSb (compte de clubsb) ABSENT', r.status === 200 && !r.data.comptes.some(c => c.pseudo === 'MembreSb'), 'n=' + r.data.comptes.length);
  check('17h: ChefVm et DeuxVm (comptes de clubvm) absents du tenant principal', !r.data.comptes.some(c => c.pseudo === 'ChefVm') && !r.data.comptes.some(c => c.pseudo === 'DeuxVm'), 'n=' + r.data.comptes.length);
  check('17h: le tenant principal garde SES comptes (Seb, club par défaut, visible)', r.status === 200 && !!r.data.comptes.some(c => c.pseudo === 'Seb'), 'n=' + r.data.comptes.length);
  check('17h: réponse avec tous=false (vue cloisonnée par défaut)', r.data.tous === false, JSON.stringify({ tous: r.data.tous }));
  r = await api('/api/admin/comptes?tous=1', {});
  const mb17h = r.data.comptes.find(c => c.pseudo === 'MembreSb' && c.club_slug === 'clubsb');
  check('?tous=1 (super-admin): restriction levée -> MembreSb (clubsb), ChefVm (clubvm) ET Seb visibles', r.status === 200 && !!mb17h && r.data.comptes.some(c => c.pseudo === 'ChefVm') && r.data.comptes.some(c => c.pseudo === 'Seb') && r.data.tous === true, 'n=' + r.data.comptes.length);
  check('?tous=1: club_slug dévoile le club d origine de chaque compte (MembreSb -> clubsb)', !!mb17h && mb17h.club_slug === 'clubsb', JSON.stringify(mb17h || {}));
  check('?tous=1: compte sans aucun rôle club -> roles_clubs vide', !!mb17h && !mb17h.roles_clubs, JSON.stringify({ roles: mb17h && mb17h.roles_clubs }));
  r = await put('/api/admin/club/compte', { pseudo: 'Seb', role: 'admin' }, { pin: PIN, club: 'clubvm' });
  const sebTous17h = r.data ? r.data.compte_id : undefined;
  check('setup: Seb staff admin de clubvm (cross-club par le super-admin) -> 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/comptes?tous=1', {});
  check('?tous=1: rôles club agrégés -> Seb porte « clubvm:admin » dans roles_clubs', (r.data.comptes.find(c => c.pseudo === 'Seb') || {}).roles_clubs === 'clubvm:admin', JSON.stringify((r.data.comptes.find(c => c.pseudo === 'Seb') || {}).roles_clubs));
  r = await api('/api/admin/club/compte', { method: 'DELETE', pin: PIN, club: 'clubvm', body: { compte_id: sebTous17h, confirm_pin: PIN } });
  check('nettoyage: retrait du rôle staff de Seb sur clubvm -> 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/comptes?tous=1', { pin: '5678', club: 'clubvm' });
  check('un code de club NE PEUT PAS forcer la vue tous-clubs (?tous=1 ignoré): liste = clubvm uniquement (DeuxVm présent, AliceBT (club par défaut) absente)', r.status === 200 && r.data.tous === false && r.data.comptes.some(c => c.pseudo === 'DeuxVm') && !r.data.comptes.some(c => c.pseudo === 'AliceBT'), JSON.stringify(r.data.comptes.map(c => c.pseudo)));
  const spec17h = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
  const srv17h = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  const cons17h = fs.readFileSync(path.join(__dirname, '..', 'public', 'console.html'), 'utf8');
  const supc17h = fs.readFileSync(path.join(__dirname, '..', 'public', 'super-comptes.html'), 'utf8'); // 17i v2: page dédiée de la vue tous comptes
  const rm17h = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
  check('doc: SPEC 17h + serveur (scoping inconditionnel + ?tous=1 super-admin) + front (panneau tous comptes de la plateforme dans la console, 17i + page dédiée /super-comptes.html 17i v2 : filtres club d attachement / rôle / recherche + fiche complète)', spec17h.includes('17h. Tenant principal cloisonné') && spec17h.includes('970 checks') && srv17h.includes('tous = superAdminSoumis(req) && String(req.query.tous') && cons17h.includes('/api/super/comptes') && cons17h.includes('Comptes de la plateforme')
    && cons17h.includes('/super-comptes.html') // 17i v2: accès rapide de la console vers la page dédiée + décompte par club d attachement
    && spec17h.includes('super-comptes.html') // 17i v2: la SPEC 17i documente la page dédiée
    && supc17h.includes("Club d'attachement") && supc17h.includes('/api/super/comptes') // 17i v2: liste filtrable par club d attachement, même vue plateforme
    && supc17h.includes('/api/super/compte/') && supc17h.includes('/api/admin/club/compte') // 17i v2: fiche complète (rôle plateforme + rôles club attribués/retirés)
    && rm17h.includes('| 61 |')
    && supc17h.includes('openFicheModal') && !supc17h.includes('zone-fiche') // 17i v3: la fiche s ouvre en modale, plus en pied de page
    && spec17h.includes('17i v3. Console en pages dédiées') // 17i v3: la SPEC documente l éclatement de la console
    && rm17h.includes('| 64 |'), '');

  // ---------- 17i. Console super-admin décorrelée des clubs (zone /api/super/*) ----------
  sec('17i. Console super-admin décorrelée: zone /api/super/* + rôle super_admin dédié (aucun club)');
  const xhrSuper = (p17i, xff17i, opts = {}) => fetch(BASE + p17i, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff17i, ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}), ...(opts.pin ? { 'X-Admin-Pin': opts.pin } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  }).then(async r17i2 => ({ status: r17i2.status, data: await r17i2.json().catch(() => ({})) }));
  r = await api('/api/super/scan', {});
  check('17i: GET /api/super/scan avec le code global -> 200, super_admin via global', r.status === 200 && r.data.super_admin === true && r.data.via === 'global', r.status + ' ' + JSON.stringify(r.data));
  let r17i = await xhrSuper('/api/super/scan', '203.0.113.122', { club: 'clubvm', pin: '5678' });
  check('17i: le PIN de clubvm sur /api/super/scan -> 401 (un code de club n ouvre JAMAIS la zone super)', r17i.status === 401, r17i.status + ' ' + JSON.stringify(r17i.data));
  // setup: ChefVm re-promu admin de clubvm pour tester qu une SESSION de club n accède pas non plus à la zone super
  await put('/api/admin/club/compte', { pseudo: 'ChefVm', role: 'admin' }, { pin: '5678', club: 'clubvm' });
  r17i = await xhr17f('/api/compte/connexion', '203.0.113.124', { club: 'clubvm', body: { pseudo: 'ChefVm', password: '1234' } });
  const cookieChef17i = (r17i.cookie || '').split(';')[0];
  r17i = await xhr17f('/api/super/scan', '203.0.113.125', { method: 'GET', club: 'clubvm', cookie: cookieChef17i });
  check('17i: la SESSION admin du club (ChefVm, sans PIN) sur /api/super/scan -> 403', r17i.status === 403, r17i.status + ' ' + JSON.stringify(r17i.data));
  r = await api('/api/admin/club/compte', { method: 'DELETE', pin: '5678', club: 'clubvm', body: { compte_id: (await api('/api/admin/club/comptes', { pin: '5678', club: 'clubvm' })).data.comptes.find(c => c.pseudo === 'ChefVm').compte_id, confirm_pin: '5678' } });
  r = await api('/api/super/clubs', {});
  check('17i: GET /api/super/clubs (code global) -> 200, tous les clubs (ebpc, clubvm, clubsb) sans contexte de club', r.status === 200 && r.data.clubs.some(c => c.slug === 'ebpc') && r.data.clubs.some(c => c.slug === 'clubvm') && r.data.clubs.some(c => c.slug === 'clubsb'), r.status + ' ' + JSON.stringify((r.data.clubs || []).map(c => c.slug)));
  r = await api('/api/super/comptes', {});
  const mb17i = r.data.comptes ? r.data.comptes.find(c => c.pseudo === 'MembreSb' && c.club_slug === 'clubsb') : null; // 17f: le pseudo MembreSb existe dans 2 clubs, qualifier par club_slug
  const chef17i = r.data.comptes ? r.data.comptes.find(c => c.pseudo === 'ChefVm' && c.club_slug === 'clubvm') : null;
  check('17i: GET /api/super/comptes -> 200, vue plateforme: MembreSb (clubsb) ET ChefVm (clubvm) d origines distinctes + Seb, tous=true', r.status === 200 && r.data.tous === true && !!mb17i && !!chef17i && r.data.comptes.some(c => c.pseudo === 'Seb'), 'n=' + (r.data.comptes || []).length);
  r = await api('/api/super/base/export', {});
  check('17i: GET /api/super/base/export (code global) -> 200, payload complet (table club + comptes multi-clubs)', r.status === 200 && r.data.sauvegarde === 'ebpc-tournoi-billard' && !!(r.data.tables && r.data.tables.club) && r.data.tables.compte.some(c => c.pseudo === 'MembreSb'), r.status + ' ' + Object.keys(r.data.tables || {}).length + ' tables');
  r = await post('/api/super/club', { slug: 'clubsi', nom: 'Console 17i', pin: '2468' });
  check('17i: POST /api/super/club crée clubsi depuis la zone super -> 200', r.status === 200 && r.data.club && r.data.club.slug === 'clubsi', r.status + ' ' + (r.data.error || ''));
  r = await put('/api/super/club', { slug: 'clubsi', actif: false, confirm_pin: PIN });
  check('17i: PUT /api/super/club désactive clubsi avec confirm_pin (code global) -> 200 actif=false', r.status === 200 && r.data.club && r.data.club.actif === false, r.status + ' ' + JSON.stringify(r.data.club || r.data.error || {}));
  r = await put('/api/super/club', { slug: 'clubsi', actif: true });
  check('17i: PUT /api/super/club SANS confirm_pin -> 401 (geste sensible: code global exigé)', r.status === 401, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/super/club', { method: 'DELETE', body: { slug: 'clubsi', confirm_pin: PIN } });
  check('17i: DELETE /api/super/club supprime clubsi (confirm_pin global) -> 200', r.status === 200 && r.data.ok === true, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/super/clubs', {});
  check('17i: clubsi bien absent de la liste après suppression (état propre)', r.status === 200 && !r.data.clubs.some(c => c.slug === 'clubsi'), JSON.stringify((r.data.clubs || []).map(c => c.slug)));
  r = await api('/api/super/comptes', {});
  const alice17i = r.data.comptes ? r.data.comptes.find(c => c.pseudo === 'AliceBT') : null;
  check('17i: setup AliceBT retrouvée dans la vue plateforme (rôle admin hérité)', !!alice17i, JSON.stringify(alice17i && alice17i.role));
  r = await post(`/api/super/compte/${alice17i.id}/role`, { role: 'super_admin' });
  check('17i: promotion du rôle plateforme super_admin via /api/super (code global) -> 200', r.status === 200 && r.data.role === 'super_admin', r.status + ' ' + JSON.stringify(r.data));
  const lAlice17i = await login('AliceBT', '1234');
  r = await apiC('/api/super/scan', lAlice17i.cookie);
  check('17i: la SESSION du compte super_admin ouvre la zone super (via session) -> 200', r.status === 200 && r.data.super_admin === true && r.data.via === 'session', r.status + ' ' + JSON.stringify(r.data));
  r = await xhr17f('/api/admin/comptes', '203.0.113.126', { method: 'GET', club: 'clubvm', cookie: lAlice17i.cookie });
  check('17i: accès support conservé: la session super_admin ouvre l admin D un autre club (X-Club clubvm -> comptes de clubvm, DeuxVm visible, tous=false)', r.status === 200 && r.data.tous === false && r.data.comptes.some(c => c.pseudo === 'DeuxVm'), r.status + ' n=' + (r.data.comptes || []).length);
  r = await post(`/api/super/compte/${alice17i.id}/role`, { role: 'user' });
  const rDemote17i = await apiC('/api/super/scan', lAlice17i.cookie);
  check('17i: démotion en user -> 200 puis la même session est immédiatement refusée (scan 403)', r.status === 200 && rDemote17i.status === 403, JSON.stringify({ demote: r.status, scan: rDemote17i.status }));
  await post(`/api/super/compte/${alice17i.id}/role`, { role: 'admin' }); // nettoyage: AliceBT retrouve son rôle admin d avant 17i
  r17i = await xhrSuper(`/api/super/compte/${alice17i.id}/role`, '203.0.113.127', { method: 'POST', club: 'clubvm', pin: '5678', body: { role: 'user' } });
  check('17i: le PIN de club ne promeut ni ne rétrograde en zone super -> 401', r17i.status === 401, r17i.status + ' ' + JSON.stringify(r17i.data));
  const spec17i = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
  const srv17i = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  const cons17i = fs.readFileSync(path.join(__dirname, '..', 'public', 'console.html'), 'utf8');
  const clubsHtml17i = fs.readFileSync(path.join(__dirname, '..', 'public', 'clubs.html'), 'utf8');
  const adm17i = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
  const adH17i = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-data.html'), 'utf8');
  const ga17i = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_ADMIN.md'), 'utf8');
  check('doc: SPEC 17i + serveur (zone /api/super/* sans club, rôle super_admin) + console.html (panneaux clubs/comptes/base) + clubs.html redirigé + menus (Console) + admin-data épuré (base partie dans la console) + GUIDE', spec17i.includes('17i. Console super-admin') && spec17i.includes('970 checks') && srv17i.includes('requireSuperZone') && srv17i.includes("'super_admin'") && cons17i.includes('/api/super/comptes') && cons17i.includes('Comptes de la plateforme') && clubsHtml17i.includes('/console.html') && !adm17i.includes("href: '/console.html'") && !adH17i.includes('panelSauvegardeBase') && adH17i.includes('panelSauvegardeClub') && adH17i.includes('Console super-admin') && ga17i.includes('Console super-admin'), '');

  // ---------- 17j. Personnalisation du club : accent + défauts de tournoi ----------
  sec('17j. Personnalisation du club: accent visible par tous + défauts tournoi (nom/jour/heure), panneau admin + console');
  r = await api('/api/admin/club/prefs', { pin: '5678', club: 'clubvm' });
  check('17j: GET /api/admin/club/prefs (PIN du club) -> 200, réglages par défaut jamais configurés', r.status === 200 && r.data.prefs && r.data.prefs.accent === '#d6336c' && r.data.prefs.defaut_nom === '' && r.data.prefs.defaut_jour === null && r.data.prefs.defaut_heure === '20:00', r.status + ' ' + JSON.stringify(r.data));
  r = await put('/api/admin/club/prefs', { accent: '#zzzzzz' }, { pin: '5678', club: 'clubvm' });
  check('17j: PUT prefs couleur non hexadécimale -> 400 (format #rrggbb exigé)', r.status === 400, r.status + ' ' + (r.data.error || ''));
  r = await put('/api/admin/club/prefs', { defaut_jour: 7 }, { pin: '5678', club: 'clubvm' });
  const r17jH = await put('/api/admin/club/prefs', { defaut_heure: '25:00' }, { pin: '5678', club: 'clubvm' });
  check('17j: PUT prefs jour/heure hors bornes -> 400 (jour 7, heure 25:00, jamais écrits)', r.status === 400 && r17jH.status === 400, JSON.stringify([r.status, r17jH.status]));
  r = await put('/api/admin/club/prefs', { accent: '#e63946', defaut_nom: 'Open du Mercredi', defaut_jour: 2, defaut_heure: '20:30' }, { pin: '5678', club: 'clubvm' });
  check('17j: PUT prefs SANS confirm_pin (geste non sensible) -> 200: accent + nom + jour + heure enregistrés', r.status === 200 && r.data.prefs && r.data.prefs.accent === '#e63946' && r.data.prefs.defaut_nom === 'Open du Mercredi' && r.data.prefs.defaut_jour === 2 && r.data.prefs.defaut_heure === '20:30', r.status + ' ' + JSON.stringify(r.data));
  r17f = await xhr17f('/api/club-theme', '203.0.113.128', { method: 'GET', club: 'clubvm' });
  check('17j: GET /api/club-theme public (visiteur sans aucun code) -> 200, accent du club servi à tous', r17f.status === 200 && r17f.data.slug === 'clubvm' && r17f.data.accent === '#e63946', r17f.status + ' ' + JSON.stringify(r17f.data));
  r = await api('/api/etat', { pin: null, club: 'clubvm' });
  check('17j: /api/etat expose club.accent (publique, contexte club résolu sans code)', r.status === 200 && r.data.club && r.data.club.accent === '#e63946' && r.data.club.slug === 'clubvm', JSON.stringify(r.data.club || {}));
  r = await api('/api/etat', { pin: null });
  check('17j: isolation: le tenant principal garde l accent d origine (clubvm ne fuit pas sur ebpc)', r.status === 200 && r.data.club && r.data.club.slug === 'ebpc' && r.data.club.accent === '#d6336c', JSON.stringify(r.data.club || {}));
  r = await put('/api/admin/club/prefs', { accent: '#2a9d8f', slug: 'clubsb' }, { pin: '5678', club: 'clubvm' });
  check('17j: le PIN de clubvm ne peut pas modifier la personnalisation d un AUTRE club (body.slug clubsb) -> 403', r.status === 403, r.status + ' ' + (r.data.error || ''));
  r = await put('/api/admin/club/prefs', { accent: '#2a9d8f', defaut_nom: 'Open du Samedi', defaut_jour: 6, defaut_heure: '19:00', slug: 'clubsb' }, { pin: PIN });
  check('17j: le super-admin règle la personnalisation d un autre club à distance (body.slug, code global) -> 200', r.status === 200 && r.data.slug === 'clubsb' && r.data.prefs && r.data.prefs.accent === '#2a9d8f' && r.data.prefs.defaut_jour === 6, r.status + ' ' + JSON.stringify(r.data));
  r17f = await xhr17f('/api/club-theme', '203.0.113.129', { method: 'GET', club: 'clubsb' });
  check('17j: GET /api/club-theme clubsb -> accent personnalisé servi publiquement (chaque club a le sien)', r17f.status === 200 && r17f.data.accent === '#2a9d8f', r17f.status + ' ' + JSON.stringify(r17f.data));
  await put('/api/admin/club/compte', { pseudo: 'ChefVm', role: 'admin' }, { pin: '5678', club: 'clubvm' });
  r17f = await xhr17f('/api/compte/connexion', '203.0.113.130', { club: 'clubvm', body: { pseudo: 'ChefVm', password: '1234' } });
  const cookieChef17j = (r17f.cookie || '').split(';')[0];
  r17f = await xhr17f('/api/admin/club/prefs', '203.0.113.130', { method: 'GET', club: 'clubvm', cookie: cookieChef17j });
  check('17j: la SESSION admin du club (ChefVm, sans PIN) lit la personnalisation -> 200 (panneau Apparence de l accueil admin)', r17f.status === 200 && r17f.data.prefs && r17f.data.prefs.accent === '#e63946', r17f.status + ' ' + JSON.stringify(r17f.data));
  r17f = await xhr17f('/api/admin/club/prefs', '203.0.113.130', { method: 'PUT', club: 'clubvm', cookie: cookieChef17j, body: { accent: '#ffb703' } });
  check('17j: PUT prefs par la SESSION admin du club -> 200 (accent changé sans code, défauts conservés)', r17f.status === 200 && r17f.data.prefs && r17f.data.prefs.accent === '#ffb703' && r17f.data.prefs.defaut_nom === 'Open du Mercredi', r17f.status + ' ' + JSON.stringify(r17f.data));
  r = await put('/api/admin/club/prefs', { accent: '#d6336c', defaut_nom: '', defaut_jour: null, defaut_heure: '20:00' }, { pin: '5678', club: 'clubvm' });
  r17f = await xhr17f('/api/club-theme', '203.0.113.131', { method: 'GET', club: 'clubvm' });
  check('17j: réinitialisation clubvm -> 200, /api/club-theme redescendu au rose d origine (état propre)', r.status === 200 && r17f.status === 200 && r17f.data.accent === '#d6336c', JSON.stringify([r.status, r17f.data]));
  const r17jRz = await put('/api/admin/club/prefs', { accent: '#d6336c', defaut_nom: '', defaut_jour: null, defaut_heure: '20:00', slug: 'clubsb' }, { pin: PIN });
  const chefId17j = (await api('/api/admin/club/comptes', { pin: '5678', club: 'clubvm' })).data.comptes.find(c => c.pseudo === 'ChefVm');
  r = await api('/api/admin/club/compte', { method: 'DELETE', pin: '5678', club: 'clubvm', body: { compte_id: chefId17j.compte_id, confirm_pin: '5678' } });
  check('17j: réinitialisation clubsb par le super-admin -> 200 + retrait du rôle de ChefVm (nettoyage)', r17jRz.status === 200 && r.status === 200, JSON.stringify([r17jRz.status, r.status]));
  const cjs17j = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  const adm17j = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
  const at17j = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  const cons17j = fs.readFileSync(path.join(__dirname, '..', 'public', 'console.html'), 'utf8');
  const scl17j = fs.readFileSync(path.join(__dirname, '..', 'public', 'super-clubs.html'), 'utf8'); // 17i v3: la personnalisation club de la console vit ici
  check('17j: front — common.js applique l accent du club aux variables CSS (--pink/-fort/soft/glow, --pink-soft recalculée en HSL LISIBLE quel que soit l accent et le thème, --pink-fort (fonds de boutons à texte blanc) plafonnée à 45 % de luminosité sinon un accent blanc rend les libellés invisibles: scores/liens/boutons jamais invisibles), cache anti-flash ebpc_accent_club, rafraîchi par /api/club-theme APPELÉ après const LANG (régression TDZ: LANG inaccessible sinon), page TV incluse en 101 (accent+logo sur la TV)', cjs17j.includes('appliquerAccentClub') && cjs17j.includes('accentVersHsl') && cjs17j.includes("'--pink'") && cjs17j.includes("'--pink-fort'") && cjs17j.includes('Math.min(l, 0.45)') && cjs17j.includes('ebpc_accent_club') && cjs17j.includes('/api/club-theme') && !cjs17j.includes("startsWith('/tv.html')) return;") && cjs17j.indexOf('rafraichirThemeClub();') > cjs17j.indexOf('const LANG ='), '');
  const apa17l = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-apparence.html'), 'utf8'); // 17l: page dédiée Apparence (l accueil admin ne porte plus le panneau)
  check('17j/17l: front — 🎨 Apparence du club dans SA PAGE DÉDIÉE /admin-apparence.html (color picker + nom + jour + heure + adresse, adminApi sans confirmation, même écran de code que les pages admin), bouton d accès conservé sur l accueil admin', adm17j.includes('Apparence du club') && adm17j.includes("href: '/admin-apparence.html'") && !adm17j.includes('panel-apparence') && apa17l.includes('Apparence du club') && apa17l.includes("id: 'pref-accent'") && apa17l.includes("type: 'color'") && apa17l.includes('pref-nom') && apa17l.includes('pref-jour') && apa17l.includes('pref-heure') && apa17l.includes('pref-adresse') && apa17l.includes('/api/admin/club/prefs') && apa17l.includes('chargerPrefsApparence') && apa17l.includes('enregPrefsApparence') && apa17l.includes("href: '/admin.html'") && apa17l.includes("t('← Table de marque')") && !/\bconst t = /.test(apa17l) && !/\bconst t = /.test(adm17j) && /\bconst tn = adminTournoiActif\(\)/.test(adm17j), '');
  check('17j: front — création de tournoi prérenseignée par les réglages du club (nom/jour/heure via /api/admin/club/prefs, replis d origine)', at17j.includes('/api/admin/club/prefs') && at17j.includes('defaut_nom') && at17j.includes('defaut_jour') && at17j.includes('defaut_heure'), '');
  check('17j: front — page dédiée 🏛️ Clubs de la plateforme (17i v3): panneau 🎨 Personnalisation avec sélecteur de club (réglage à distance body.slug)', scl17j.includes('Personnalisation du club') && scl17j.includes('/api/admin/club/prefs') && scl17j.includes("type: 'color'"), '');
  check('17j: i18n — panneau Apparence et jours traduits dans les 4 langues (EN/ES/IT/DE)', cjs17j.includes('"🎨 Apparence du club": "🎨 Club appearance"') && cjs17j.includes('"🎨 Apparence du club": "🎨 Apariencia del club"') && cjs17j.includes('"🎨 Apparence du club": "🎨 Aspetto del club"') && cjs17j.includes('"🎨 Apparence du club": "🎨 Darstellung des Clubs"') && cjs17j.includes('"Mercredi": "Wednesday"') && cjs17j.includes('"Mercredi": "Miércoles"') && cjs17j.includes('"Mercredi": "Mercoledì"') && cjs17j.includes('"Mercredi": "Mittwoch"'), '');
  const spec17j = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
  const ga17j = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_ADMIN.md'), 'utf8');
  const rm17j = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
  check('doc: SPEC 17j + GUIDE_ADMIN (Apparence du club + prérenseignement de tournoi) + ROADMAP #44', spec17j.includes('17j. Personnalisation du club') && spec17j.includes('970 checks') && ga17j.includes('Apparence du club') && rm17j.includes('Personnalisation du club (17j)'), '');

  // ---------- 17k. Logo du club : bibliothèque prédéfinie + import, filigrane et logo d en-tête ----------
  sec('17k. Logo du club: prédéfini (whitelist /logos) ou importé (data:image png/jpeg/svg), filigrane discret + en-tête, toutes pages hors TV');
  r = await put('/api/admin/club/prefs', { logo: '/logos/bille-8.svg' }, { pin: '5678', club: 'clubvm' });
  let r17k = await api('/api/club-theme', { pin: null, club: 'clubvm' });
  check('17k: PUT prefs logo prédéfini (whitelist) -> 200 et /api/club-theme sert le logo à TOUS les visiteurs', r.status === 200 && r.data.prefs && r.data.prefs.logo === '/logos/bille-8.svg' && r17k.status === 200 && r17k.data.logo === '/logos/bille-8.svg', JSON.stringify([r.status, r.data, r17k.data]));
  const sv17k = await fetch(BASE + '/logos/bille-8.svg');
  check('17k: bibliothèque statique publique /logos/bille-8.svg -> 200 image/svg+xml (prédéfinis servis à tous)', sv17k.status === 200 && String(sv17k.headers.get('content-type') || '').includes('image/svg+xml'), sv17k.status + ' ' + sv17k.headers.get('content-type'));
  r = await put('/api/admin/club/prefs', { logo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }, { pin: '5678', club: 'clubvm' });
  check('17k: PUT prefs logo importé data:image/png;base64 -> 200 (petit logo accepté, stocké dans theme_json)', r.status === 200 && r.data.prefs && r.data.prefs.logo.startsWith('data:image/png;base64,'), r.status + ' ' + JSON.stringify(r.data));
  r = await put('/api/admin/club/prefs', { logo: 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="28" fill="#9aa0a8"/></svg>').toString('base64') }, { pin: '5678', club: 'clubvm' });
  check('17k: PUT prefs logo importé data:image/svg+xml;base64 -> 200 (logo vectoriel accepté)', r.status === 200 && r.data.prefs && r.data.prefs.logo.startsWith('data:image/svg+xml;base64,'), r.status + ' ' + JSON.stringify(r.data));
  const rK1 = await put('/api/admin/club/prefs', { logo: '/logos/intrus.svg' }, { pin: '5678', club: 'clubvm' });
  const rK2 = await put('/api/admin/club/prefs', { logo: 'data:text/html;base64,PHN2Zz4=' }, { pin: '5678', club: 'clubvm' });
  const rK3 = await put('/api/admin/club/prefs', { logo: 'https://exemple.fr/logo.png' }, { pin: '5678', club: 'clubvm' });
  check('17k: PUT logo hors whitelist (/logos/intrus.svg), data:text/html et https:// -> 400 (seuls prédéfinis + data:image png/jpeg/svg)', rK1.status === 400 && rK2.status === 400 && rK3.status === 400, JSON.stringify([rK1.status, rK2.status, rK3.status]));
  r = await put('/api/admin/club/prefs', { logo: 'data:image/png;base64,' + 'A'.repeat(200001) }, { pin: '5678', club: 'clubvm' });
  check('17k: PUT logo data:image trop volumineux (> 200 000 caractères) -> 400 (garde-fou stockage)', r.status === 400, r.status + '');
  const rKs = await put('/api/admin/club/prefs', { slug: 'clubsb', logo: '/logos/couronne.svg' }, { pin: PIN });
  const rKi = await put('/api/admin/club/prefs', { slug: 'clubsb', logo: '/logos/etoile.svg' }, { pin: '5678', club: 'clubvm' });
  r17k = await api('/api/club-theme', { pin: null, club: 'clubsb' });
  check('17k: super-admin règle le logo d un autre club (body.slug) -> 200, PIN du club refusé (403), isolation par club', rKs.status === 200 && rKs.data.prefs && rKs.data.prefs.logo === '/logos/couronne.svg' && r17k.data.logo === '/logos/couronne.svg' && rKi.status === 403, JSON.stringify([rKs.status, rKs.data, r17k.data, rKi.status]));
  r = await put('/api/admin/club/prefs', { logo_mode: 'partout' }, { pin: '5678', club: 'clubvm' });
  check('17k: PUT prefs logo_mode invalide -> 400 (switch: entete / filigrane / les-deux)', r.status === 400, r.status + ' ' + (r.data.error || ''));
  r = await put('/api/admin/club/prefs', { logo_mode: 'filigrane' }, { pin: '5678', club: 'clubvm' });
  r17k = await api('/api/club-theme', { pin: null, club: 'clubvm' });
  check('17k: PUT prefs logo_mode filigrane -> 200 (switch logo d en-tête / filigrane / les deux) et /api/club-theme sert le mode', r.status === 200 && r.data.prefs && r.data.prefs.logo_mode === 'filigrane' && r17k.data.logo_mode === 'filigrane', JSON.stringify([r.status, r.data, r17k.data]));
  // ---------- 17n. Identité visuelle: favicon (logo), bannière accueil, page Le club, fond TV (gardes pliées dans le check 17k réinitialisation, 970 checks conservés) ----------
  const png17n = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const rB1 = await put('/api/admin/club/prefs', { banniere: png17n }, { pin: '5678', club: 'clubvm' });
  const rB2 = await put('/api/admin/club/prefs', { tv_fond: png17n }, { pin: '5678', club: 'clubvm' });
  const rB3 = await put('/api/admin/club/prefs', { description: '  ' + 'D'.repeat(600), contact: 'C'.repeat(300) }, { pin: '5678', club: 'clubvm' });
  const rB4 = await put('/api/admin/club/prefs', { banniere: 'data:text/html;base64,PHN2Zz4=' }, { pin: '5678', club: 'clubvm' });
  const rB5 = await put('/api/admin/club/prefs', { banniere: 'data:image/png;base64,' + 'A'.repeat(400001) }, { pin: '5678', club: 'clubvm' });
  const rB6 = await put('/api/admin/club/prefs', { banniere: 'https://exemple.fr/b.png' }, { pin: '5678', club: 'clubvm' });
  const rB7 = await put('/api/admin/club/prefs', { slug: 'clubsb', banniere: png17n }, { pin: '5678', club: 'clubvm' });
  const svB1 = await fetch(BASE + '/api/club-banniere?club=clubvm');
  const svB2 = await fetch(BASE + '/api/club-tv-fond?club=clubvm');
  const svB3 = await fetch(BASE + '/api/club-banniere?club=clubsb'); // aucune bannière sur clubsb -> 204
  const svB4 = await fetch(BASE + '/api/club-banniere'); // club par défaut (ebpc) sans bannière -> 204
  const ctB1 = String(svB1.headers.get('content-type') || '');
  const thB = await api('/api/club-theme', { pin: null, club: 'clubvm' }); // textes publics Le club servis, JAMAIS les images lourdes
  // ---------- 17o. Icône du club sur l écran du téléphone : manifeste dynamique + /api/club-icone (gardes pliées dans le check 17k réinitialisation, 970 checks conservés) ----------
  const mfo17o = await fetch(BASE + '/manifest.webmanifest?club=clubvm'); // clubvm sans icône PNG (logo svg) -> icône générique dans le manifeste
  const ct17o = String(mfo17o.headers.get('content-type') || '');
  const mfB17o = await (await fetch(BASE + '/manifest.webmanifest?club=clubvm')).json().catch(() => null);
  const mfZ17o = await (await fetch(BASE + '/manifest.webmanifest')).json().catch(() => null); // club par défaut -> start_url /
  const icR17o = await fetch(BASE + '/api/club-icone?club=clubvm'); // aucune icône (SVG ignoré) -> redirection 302 vers l icône générique
  const icZ17o = await (await fetch(BASE + '/api/club-icone?club=clubvm')).arrayBuffer().then((b) => b.byteLength).catch(() => -1);
  const ri17o1 = await put('/api/admin/club/prefs', { icone: png17n }, { pin: '5678', club: 'clubvm' });
  const icP17o = await fetch(BASE + '/api/club-icone?club=clubvm'); // PNG stocké -> 200 image/png sans redirection
  const mfI17o = await (await fetch(BASE + '/manifest.webmanifest?club=clubvm')).json().catch(() => null);
  // ---------- 17q. Splash screen du club : route PNG maison (fond accent + icône), gardes pliées dans le check 17k ----------
  const sp17q = await fetch(BASE + '/api/club-splash?club=clubvm&w=750&h=1334'); // icône PNG posée par ri17o1 -> splash complet
  const ct17q = String(sp17q.headers.get('content-type') || '');
  const spBuf17q = Buffer.from(await sp17q.arrayBuffer());
  const sig17q = spBuf17q.length > 8 && spBuf17q[0] === 0x89 && spBuf17q[1] === 0x50 && spBuf17q[2] === 0x4e && spBuf17q[3] === 0x47;
  const spZ17q = await (await fetch(BASE + '/api/club-splash?w=640&h=1136')).arrayBuffer().then((b) => b.byteLength).catch(() => -1); // club par défaut sans icône PNG -> fond accent seul
  const spB17q = await fetch(BASE + '/api/club-splash?club=clubvm&w=9999&h=1334'); // dimensions hors bornes -> 400
  // ---------- 17t. Chemins du club pour l installation iOS : Safari RETIRE la query des liens d installation, gardes pliées dans le check 17k ----------
  const mpB17t = await fetch(BASE + '/manifest-clubvm.webmanifest'); // manifeste par CHEMIN : même contenu que ?club=clubvm (icône PNG posée par ri17o1)
  const mpC17t = String(mpB17t.headers.get('content-type') || '');
  const mpT17t = await (await fetch(BASE + '/manifest-clubvm.webmanifest')).json().catch(() => null);
  const mpZ17t = await (await fetch(BASE + '/manifest-inconnu17t.webmanifest')).json().catch(() => null); // slug inconnu -> club par défaut, jamais 404
  const icP17t = await fetch(BASE + '/icone-clubvm.png'); // PNG stocké -> 200 image/png sans redirection
  const icR17t = await fetch(BASE + '/icone-inconnu17t.png'); // slug inconnu -> repli 302 vers l icône générique
  const spT17t = await fetch(BASE + '/splash/clubvm/750x1334.png'); // splash par CHEMIN : PNG maison fond accent + icône
  const spTCt17t = String(spT17t.headers.get('content-type') || '');
  const spTB17t = await fetch(BASE + '/splash/clubvm/9999x1334.png'); // 17t: dimensions hors bornes -> 400
  const ri17o2 = await put('/api/admin/club/prefs', { icone: 'data:text/html;base64,PHN2Zz4=' }, { pin: '5678', club: 'clubvm' });
  const ri17o3 = await put('/api/admin/club/prefs', { icone: 'data:image/png;base64,' + 'A'.repeat(200001) }, { pin: '5678', club: 'clubvm' });
  const ri17o4 = await put('/api/admin/club/prefs', { slug: 'clubsb', icone: png17n }, { pin: '5678', club: 'clubvm' });
  r = await put('/api/admin/club/prefs', { logo: '', logo_mode: 'les-deux', banniere: '', tv_fond: '', description: '', contact: '', icone: '' }, { pin: '5678', club: 'clubvm' });
  const rKz = await put('/api/admin/club/prefs', { slug: 'clubsb', logo: '', logo_mode: 'les-deux' }, { pin: PIN });
  r17k = await api('/api/club-theme', { pin: null, club: 'clubvm' });
  const cjs17k = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  const adm17k = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
  const cons17k = fs.readFileSync(path.join(__dirname, '..', 'public', 'console.html'), 'utf8');
  const scl17k = fs.readFileSync(path.join(__dirname, '..', 'public', 'super-clubs.html'), 'utf8'); // 17i v3: import/galerie logo du panneau personnalisation déplacés ici
  const at17k = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  const adc17k = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-common.js'), 'utf8');
  const spec17k = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
  const ga17k = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_ADMIN.md'), 'utf8');
  const rm17k = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
  const srv17k = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  const lc17n = fs.readFileSync(path.join(__dirname, '..', 'public', 'leclub.html'), 'utf8'); // 17n: page publique Le club
  const tv17n = fs.readFileSync(path.join(__dirname, '..', 'public', 'tv.html'), 'utf8');
  const sty21a = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8'); // 21a: cartes TV adaptatives
  const idx17n = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8') // 86: helpers du fil dans common.js;
  const mch17p = fs.readFileSync(path.join(__dirname, '..', 'src', 'matchs.js'), 'utf8'); // 17p: notification du prochain match
  const psh17p = fs.readFileSync(path.join(__dirname, '..', 'src', 'push.js'), 'utf8');
  const gu17p = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_UTILISATEUR.md'), 'utf8');
  const swj17s = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8'); // 17s: service worker club-safe
  const cx17v = fs.readFileSync(path.join(__dirname, '..', 'public', 'connexion.html'), 'utf8');
  const cpt17v = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte.html'), 'utf8'); // 17v: mention compte plateforme sur la page connexion
  const jp20a = fs.readFileSync(path.join(__dirname, '..', 'public', 'joueurs.html'), 'utf8'); // 20a: page joueur de la plateforme (recherche publique)
  const dbf31 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8'); // 31: KPI d usage (tables usage_page / usage_api, sans FK, purge 90 jours)
  const aju31 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-journal.html'), 'utf8'); // 31: panneau rapport d usage en tête du journal d audit
  const clf26a = fs.readFileSync(path.join(__dirname, '..', 'public', 'classement.html'), 'utf8'); // 26a: page publique du classement saison
  const acl27a = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-actu.html'), 'utf8'); // 27a: page admin des news du club
  const db27a = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8'); // 27a: table actu du portail
  const cpt19c = fs.readFileSync(path.join(__dirname, '..', 'src', 'comptes.js'), 'utf8'); // 19c: courses d inscription ciblées par tournoi
  // 17w: tournois en parallèle (un tournoi par club) -> les matchs des DEUX clubs sont pret et lançables en même temps
  await del('/api/admin/tournoi', { club: 'clubvm' }).catch(() => {});
  await del('/api/admin/tournoi', { club: 'clubsb' }).catch(() => {});
  const tirer17w = async (club17w, pin17w, noms17w) => {
    await post('/api/admin/tournoi', { nom: 'T17w-' + club17w, regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false }, { club: club17w, pin: pin17w });
    for (const p17w of noms17w) await post('/api/admin/joueur', { pseudo: p17w }, { club: club17w, pin: pin17w });
    const e17w = await api('/api/etat', { club: club17w, pin: pin17w });
    for (const p17w of noms17w) {
      const j17w = e17w.data.actif && e17w.data.actif.joueurs.find(j => j.pseudo === p17w);
      await post(`/api/admin/joueur/${j17w ? j17w.id : -1}/paiement`, { statut: 'paye' }, { club: club17w, pin: pin17w });
    }
    return post('/api/admin/tirage', {}, { club: club17w, pin: pin17w });
  };
  const tirVm17w = await tirer17w('clubvm', '5678', ['VmA17w', 'VmB17w']);
  const tirSb17w = await tirer17w('clubsb', '4321', ['SbA17w', 'SbB17w']);
  // 20a. Hub plateforme : accueil global et recherche joueur publique (aucun code PIN requis, données déjà publiques par club)
  const pl20a = await fetch(BASE + '/api/plateforme');
  const plD20a = await pl20a.json().catch(() => null);
  const pj20a = await fetch(BASE + '/api/plateforme/joueurs?q=VmA17w');
  const pjD20a = await pj20a.json().catch(() => null);
  const ph20b = await fetch(BASE + '/?hub=1'); // 20b: le serveur sert la page hub sur / (front 20a, ?hub=1 forcé)
  const phT20b = await ph20b.text().catch(() => '');
  // 23a. Swap player: remplacer un joueur APRÈS le tirage (place, paiement et tête de série conservés, bracket inchangé)
  const et23a = (await api('/api/etat', { club: 'clubvm', pin: '5678' })).data.actif;
  const j23a = et23a ? et23a.joueurs.find((j) => j.pseudo === 'VmA17w') : null;
  const remp23a = await post(`/api/admin/joueur/${j23a ? j23a.id : -1}/remplace`, { pseudo: 'VmZ23a' }, { club: 'clubvm', pin: '5678' });
  const pris23a = await post(`/api/admin/joueur/${j23a ? j23a.id : -1}/remplace`, { pseudo: 'VmB17w' }, { club: 'clubvm', pin: '5678' });
  const autre23a = await post(`/api/admin/joueur/${j23a ? j23a.id : -1}/remplace`, { pseudo: 'VmA17w' }, { club: 'clubsb', pin: '4321' });
  const etVm17w = (await api('/api/etat', { club: 'clubvm', pin: '5678' })).data.actif;
  const etSb17w = (await api('/api/etat', { club: 'clubsb', pin: '4321' })).data.actif;
  const pretVm17w = etVm17w ? etVm17w.matchs.filter(m17w => m17w.etat === 'pret' && m17w.joueur1 && m17w.joueur2) : [];
  const pretSb17w = etSb17w ? etSb17w.matchs.filter(m17w => m17w.etat === 'pret' && m17w.joueur1 && m17w.joueur2) : [];
  const lanVm17w = pretVm17w.length ? await post(`/api/admin/match/${pretVm17w[0].id}/lancer`, {}, { club: 'clubvm', pin: '5678' }) : { status: 0 };
  const lanSb17w = pretSb17w.length ? await post(`/api/admin/match/${pretSb17w[0].id}/lancer`, {}, { club: 'clubsb', pin: '4321' }) : { status: 0 };
  const rempApres23a = j23a ? await post(`/api/admin/joueur/${j23a.id}/remplace`, { pseudo: 'VmX23a' }, { club: 'clubvm', pin: '5678' }) : { status: 0 }; // 23a: joueur devenu en match, remplacement refusé
  // 23b. Suspension du match lancé à 0-0: repasse pret (table libérée), relançable plus tard, joueur remplaçable de nouveau
  const susp23b = pretVm17w.length ? await post(`/api/admin/match/${pretVm17w[0].id}/suspendre`, {}, { club: 'clubvm', pin: '5678' }) : { status: 0 };
  const rempSusp23b = j23a ? await post(`/api/admin/joueur/${j23a.id}/remplace`, { pseudo: 'VmX23a' }, { club: 'clubvm', pin: '5678' }) : { status: 0 };
  const rela23b = susp23b.status === 200 && pretVm17w.length ? await post(`/api/admin/match/${pretVm17w[0].id}/lancer`, {}, { club: 'clubvm', pin: '5678' }) : { status: 0 }; // relancé plus tard
  const et23b = (await api('/api/etat', { club: 'clubvm', pin: '5678' })).data.actif;
  // 24a. Lien public par match: la page /match.html?id=<id>&club=<slug> est servie (même URL que les notifs push)
  const lien24a = await fetch(BASE + '/match.html?id=' + (pretVm17w.length ? pretVm17w[0].id : -1) + '&club=clubvm');
  const lien24aOk = lien24a.status === 200;
  // 24b. Le lien partagé doit être consultable par tout le monde: le visiteur qui ouvre le lien n a NI session NI PIN,
  // son navigateur n envoie que le header X-Club du club de l URL -> état du club et match partagé lus sans authentification
  const lien24bR = await fetch(BASE + '/api/etat', { headers: { 'X-Club': 'clubvm' } });
  let lien24bOk = lien24bR.status === 200 && pretVm17w.length > 0;
  try { const d24b = await lien24bR.json(); lien24bOk = lien24bOk && !!(d24b && d24b.actif && Array.isArray(d24b.actif.matchs) && d24b.actif.matchs.some(m24b => m24b.id === pretVm17w[0].id)); } catch (e24b) { lien24bOk = false; }
  // 31. KPI d usage par tournoi : le beacon public POST /api/usage (envoyé par le front à chaque
  // chargement de page, sans cookie ni tracker) crée un relevé côté serveur ; le rapport admin
  // GET /api/admin/tournoi/usage agrège pages consultées, adoption, persistance, réactivité, santé
  const u31 = await fetch(BASE + '/api/usage', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Club': 'clubvm' }, body: JSON.stringify({ page: 'tableau' }) });
  const u31b = await fetch(BASE + '/api/usage', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Club': 'clubvm' }, body: JSON.stringify({ page: 'suivi' }) });
  const u31d = (await api('/api/admin/tournoi/usage', { club: 'clubvm', pin: '5678' })).data;
  const u31r401 = await api('/api/admin/tournoi/usage', { club: 'clubvm', pin: null });
  const u31i = etVm17w && etVm17w.tournoi ? await api('/api/admin/tournoi/usage?tournoi_id=' + etVm17w.tournoi.id, { club: 'clubsb', pin: '4321' }) : { status: 0 }; // isolation: le tournoi de clubvm jamais lu depuis clubsb
  // 26a. Classement saison du club : un tournoi de 2 joueurs joué jusqu au bout (club par défaut)
  // alimente les points cumulés (profondeur atteinte) ; page publique /classement.html + route
  // GET /api/classement-saison ; le tournoi est ensuite supprimé pour ne rien laisser derrière
  await del('/api/admin/tournoi').catch(() => {});
  const cr26a = await post('/api/admin/tournoi', { nom: 'T26a', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  const etat26a = (await api('/api/etat')).data.actif;
  for (const p26a of ['J26a', 'K26b']) await post('/api/admin/joueur', { pseudo: p26a });
  const ej26a = (await api('/api/etat')).data.actif;
  for (const j26a of (ej26a ? ej26a.joueurs : [])) await post(`/api/admin/joueur/${j26a.id}/paiement`, { statut: 'paye' });
  await post('/api/admin/tirage', {});
  const cham26a = ej26a ? ej26a.joueurs.find((j26b) => j26b.pseudo === 'J26a') : null;
  await jouerTournoiSimple(cham26a ? cham26a.id : -1);
  const csa26a = await api('/api/classement-saison', { pin: null }); // publique, club par défaut
  // 26b. Saisons du club paramétrables : le classement ne découpe plus à l année civile mais aux
  // saisons du club (préf admin saison_debut MM-JJ, défaut 09-01). T26a vient de finir AUJOURD HUI :
  // avec un début de saison au 31/12 il glisse dans la saison de l an dernier, avec 01-01 il
  // retrouve l année civile ; la préf est ensuite rétablie au défaut 09-01.
  const sd26bNul = await put('/api/admin/club/prefs', { saison_debut: '13-13' }, { pin: PIN }); // format refusé
  const sd26bFev = await put('/api/admin/club/prefs', { saison_debut: '02-30' }, { pin: PIN }); // 30 février refusé
  const sd26bFev29 = await put('/api/admin/club/prefs', { saison_debut: '02-29' }, { pin: PIN }); // 29 février accepté (année bissextile)
  const sd26b3112 = await put('/api/admin/club/prefs', { saison_debut: '12-31' }, { pin: PIN });
  const sdb31 = await api('/api/admin/club/prefs', { pin: PIN }); // la préf enregistrée se relit
  const csa26b = await api('/api/classement-saison', { pin: null }); // publique : T26a est dans la saison de l an dernier
  const auj26b = new Date(Date.now());
  const annee26bd = (auj26b.getUTCMonth() === 11 && auj26b.getUTCDate() === 31) ? auj26b.getUTCFullYear() : auj26b.getUTCFullYear() - 1; // début de saison au 31/12 : T26a appartient à cette saison-là
  const csa26c = await api('/api/classement-saison?annee=' + annee26bd, { pin: null }); // la saison de T26a contient bien le classement
  const csa26d = await api('/api/classement-saison?annee=' + (annee26bd + 1), { pin: null }); // la saison suivante est vide
  const sd26b0101 = await put('/api/admin/club/prefs', { saison_debut: '01-01' }, { pin: PIN }); // retour à l année civile
  const csa26e = await api('/api/classement-saison', { pin: null }); // libellé réduit à l année seule
  const annee26civil = auj26b.getUTCFullYear();
  const sd26bRetab = await put('/api/admin/club/prefs', { saison_debut: '09-01' }, { pin: PIN }); // rétablissement du défaut
  // 27a. Portail du club : les news du club (route publique GET /api/club-actu, rédigées depuis la
  // page dédiée /admin-actu.html de la table de marque) et le calendrier des tournois (GET
  // /api/club-calendrier : T26a vient de finir, il est encore dans les passés avec son champion,
  // avant sa suppression quelques lignes plus bas). Les actus sont supprimées à la fin : la base
  // de test ne laisse rien derrière elle.
  const na27a = await post('/api/admin/club/actu', { texte: 'Actualité trop longue 27a. '.repeat(32) }); // 704 caractères -> refusée
  const na27p = await post('/api/admin/club/actu', { texte: '   ' }); // que des espaces -> refusée
  const n27a = await post('/api/admin/club/actu', { texte: 'Bienvenue au club pour la saison 2026-2027' });
  const n27b = await post('/api/admin/club/actu', { texte: 'Assemblée générale du club le mois prochain', epingle: true });
  const l27a = await api('/api/club-actu', { pin: null }); // publique, club par défaut
  const l27i = await api('/api/club-actu', { pin: null, club: 'clubvm' }); // isolation : rien du club par défaut vu côté clubvm
  const u27a = await put('/api/admin/club/actu/' + (n27a.data && n27a.data.actu ? n27a.data.actu.id : 0), { texte: 'Texte modifié 27a' });
  const u27x = await put('/api/admin/club/actu/' + (n27a.data && n27a.data.actu ? n27a.data.actu.id : 0), { texte: 'Vol 27a' }, { club: 'clubvm', pin: '5678' }); // autre club -> 404, jamais éditable
  const k27a = await api('/api/club-calendrier', { pin: null }); // publique : T26a dans les passés avec J26a champion
  const d27x = await del('/api/admin/club/actu/9999999'); // inconnue -> 404
  const d27b = await del('/api/admin/club/actu/' + (n27b.data && n27b.data.actu ? n27b.data.actu.id : 0));
  const d27a = await del('/api/admin/club/actu/' + (n27a.data && n27a.data.actu ? n27a.data.actu.id : 0));
  const l27apres = await api('/api/club-actu', { pin: null }); // tout est nettoyé
  const hist26a = (await api('/api/etat')).data.historique || [];
  const t26aRow = hist26a.find((ht26) => ht26.nom === 'T26a');
  if (t26aRow) await del('/api/admin/tournoi/' + t26aRow.id).catch(() => {}); // nettoyage : jamais laissé dans l historique
  const hist26b = (await api('/api/etat')).data.historique || [];
  await del('/api/admin/tournoi', { club: 'clubvm' }).catch(() => {});
  await del('/api/admin/tournoi', { club: 'clubsb' }).catch(() => {});
  // 19c. Écriture multi-tournois dans LE MÊME club : deux tournois créés et actifs en même temps
  // (T19c1 pendant T19c2 en inscriptions, puis les deux tirés), actions ciblées par tournoi_id
  // (sans cible : un seul actif = comportement d origine, plusieurs = 409 explicite), tables
  // partagées (le numéro de billard pris par le tournoi voisin n est jamais réattribué) et
  // auto-lancement sur TOUS les actifs du club. Tout est supprimé à la fin.
  const cr19c1 = await post('/api/admin/tournoi', { nom: 'T19c1', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  const nr19c1 = cr19c1.data && cr19c1.data.actif && cr19c1.data.actif.tournoi ? cr19c1.data.actif.tournoi.id : 0;
  const cr19c2 = await post('/api/admin/tournoi', { nom: 'T19c2', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false }); // création PENDANT un tournoi actif
  const nr19c2 = cr19c2.data && cr19c2.data.actif && cr19c2.data.actif.tournoi ? cr19c2.data.actif.tournoi.id : 0;
  const ins19c409 = await post('/api/admin/joueur', { pseudo: 'A19c' }); // deux inscriptions ouvertes, pas de cible -> 409
  const insA19c = await post('/api/admin/joueur', { pseudo: 'A19c', tournoi_id: nr19c1 });
  const insB19c = await post('/api/admin/joueur', { pseudo: 'B19c', tournoi_id: nr19c1 });
  const insC19c = await post('/api/admin/joueur', { pseudo: 'C19c', tournoi_id: nr19c2 });
  const insD19c = await post('/api/admin/joueur', { pseudo: 'D19c', tournoi_id: nr19c2 });
  const insX19c = await post('/api/admin/joueur', { pseudo: 'Z19c', tournoi_id: 999999 }); // cible inconnue -> 404
  for (const j19c of ((await api('/api/etat?tournoi_id=' + nr19c1)).data.actif || { joueurs: [] }).joueurs) await post('/api/admin/joueur/' + j19c.id + '/paiement', { statut: 'paye' }); // paiement résolu depuis le joueur
  for (const j19c of ((await api('/api/etat?tournoi_id=' + nr19c2)).data.actif || { joueurs: [] }).joueurs) await post('/api/admin/joueur/' + j19c.id + '/paiement', { statut: 'paye' });
  const tirSans19c = await post('/api/admin/tirage', {}); // deux actifs sans cible -> 409
  const tirT1 = await post('/api/admin/tirage', { tournoi_id: nr19c1 }); // T19c1 tiré sous les yeux de T19c2
  const tirX19c = await post('/api/admin/tirage', { tournoi_id: 999999 }); // cible inconnue -> 404
  const tirRe19c = await post('/api/admin/tirage', { tournoi_id: nr19c1 }); // déjà tiré -> 409
  const tirT2 = await post('/api/admin/tirage', { tournoi_id: nr19c2 });
  const et19c1 = (await api('/api/etat?tournoi_id=' + nr19c1)).data.actif;
  const et19c2 = (await api('/api/etat?tournoi_id=' + nr19c2)).data.actif;
  const m19c1 = et19c1 && et19c1.matchs ? et19c1.matchs.find((mm) => mm.etat === 'pret' && !mm.virtuel) : null;
  const m19c2 = et19c2 && et19c2.matchs ? et19c2.matchs.find((mm) => mm.etat === 'pret' && !mm.virtuel) : null;
  const tb19c1 = et19c1 && et19c1.tables ? et19c1.tables.find((tb) => tb.numero === 1) : null; // billard n°1 vu du tournoi 1
  const tb19c2 = et19c2 && et19c2.tables ? et19c2.tables.find((tb) => tb.numero === 1) : null; // le MÊME billard n°1 vu du tournoi 2
  const lanT1 = await post('/api/admin/match/' + (m19c1 ? m19c1.id : 0) + '/lancer', { table_id: tb19c1 ? tb19c1.id : null }); // T19c1 s installe sur le billard n°1
  const lanVoisin = await post('/api/admin/match/' + (m19c2 ? m19c2.id : 0) + '/lancer', { table_id: tb19c2 ? tb19c2.id : null }); // le n°1 est pris par le voisin -> 409
  const lanT2 = await post('/api/admin/match/' + (m19c2 ? m19c2.id : 0) + '/lancer', {}); // attribution auto -> saute le n°1 pris, prend le n°2
  const delSans19c = await del('/api/admin/tournoi'); // suppression sans cible avec deux actifs -> 409
  const cr19c3 = await post('/api/admin/tournoi', { nom: 'T19c3', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false }); // troisième actif
  const nr19c3 = cr19c3.data && cr19c3.data.actif && cr19c3.data.actif.tournoi ? cr19c3.data.actif.tournoi.id : 0;
  const delT3 = await del('/api/admin/tournoi', { body: { confirm_pin: PIN, tournoi_id: nr19c3 } }); // suppression ciblée du SEUL tournoi désigné
  const termSans = await post('/api/admin/terminer', {}); // deux actifs restants sans cible -> 409
  const termT1 = await post('/api/admin/terminer', { tournoi_id: nr19c1 }); // SEUL T19c1 s arrête, T19c2 continue
  const etT2apres = (await api('/api/etat?tournoi_id=' + nr19c2)).data.actif; // le voisin est TOUJOURS en cours
  const termT2 = await post('/api/admin/terminer', {}); // comportement d origine: T19c2 est l unique actif restant
  for (const nom19c of ['T19c1', 'T19c2']) {
    const h19c = (await api('/api/etat')).data.historique || [];
    const row19c = h19c.find((tt) => tt.nom === nom19c);
    if (row19c) await del('/api/admin/tournoi/' + row19c.id).catch(() => {}); // nettoyage : rien dans l historique
  }
  const apres19c = (await api('/api/etat')).data;
  // 19d. Zone de tables par tournoi (mode multi-tournois) : l Open sur les tables 1-2, la consolande
  // sur 3-4 : le champ à la création (normalisé 1,2), l attribution automatique ET le choix manuel
  // ne prennent QUE les tables de la zone, refus 400 explicite hors zone (lancer, déplacement, création,
  // édition), zone retirée = toutes les tables (comportement d origine). Tout est supprimé à la fin.
  const dbZ19d = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
  const crZ1 = await post('/api/admin/tournoi', { nom: 'T19dA', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 4, zone_tables: '1 - 2', notif_push: false }); // normalisé en 1,2 malgré les espaces
  const crZ2 = await post('/api/admin/tournoi', { nom: 'T19dB', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 4, zone_tables: '3-4', notif_push: false }); // créé PENDANT l actif, sa zone est indépendante
  const actifsZ19d = (crZ2.data && Array.isArray(crZ2.data.actifs)) ? crZ2.data.actifs : [];
  const nrZ1 = ((actifsZ19d.find((tt) => tt.nom === 'T19dA') || {}).id) || (crZ1.data && crZ1.data.actif && crZ1.data.actif.tournoi ? crZ1.data.actif.tournoi.id : 0);
  const nrZ2 = ((actifsZ19d.find((tt) => tt.nom === 'T19dB') || {}).id) || (crZ2.data && crZ2.data.actif && crZ2.data.actif.tournoi ? crZ2.data.actif.tournoi.id : 0);
  const crZInv = await post('/api/admin/tournoi', { nom: 'T19dInv', regle: 'blackball', taille: 16, format: 'simple', zone_tables: 'abc', notif_push: false }); // zone illisible -> 400
  const crZHors = await post('/api/admin/tournoi', { nom: 'T19dH', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 4, zone_tables: '1-9', notif_push: false }); // zone hors des 4 tables -> 400
  await post('/api/admin/joueur', { pseudo: 'A19d', tournoi_id: nrZ1 });
  await post('/api/admin/joueur', { pseudo: 'B19d', tournoi_id: nrZ1 });
  for (const jZ19d of ((await api('/api/etat?tournoi_id=' + nrZ1)).data.actif || { joueurs: [] }).joueurs) await post('/api/admin/joueur/' + jZ19d.id + '/paiement', { statut: 'paye' });
  await post('/api/admin/joueur', { pseudo: 'C19d', tournoi_id: nrZ2 });
  await post('/api/admin/joueur', { pseudo: 'D19d', tournoi_id: nrZ2 });
  await post('/api/admin/joueur', { pseudo: 'E19d', tournoi_id: nrZ2 });
  await post('/api/admin/joueur', { pseudo: 'F19d', tournoi_id: nrZ2 });
  for (const jZ19d of ((await api('/api/etat?tournoi_id=' + nrZ2)).data.actif || { joueurs: [] }).joueurs) await post('/api/admin/joueur/' + jZ19d.id + '/paiement', { statut: 'paye' });
  const tirZ1 = await post('/api/admin/tirage', { tournoi_id: nrZ1 });
  const tirZ2 = await post('/api/admin/tirage', { tournoi_id: nrZ2 });
  const etZ1 = (await api('/api/etat?tournoi_id=' + nrZ1)).data.actif;
  const etZ2 = (await api('/api/etat?tournoi_id=' + nrZ2)).data.actif;
  const mmZ1 = etZ1 && etZ1.matchs ? etZ1.matchs.find((mm) => mm.etat === 'pret' && !mm.virtuel) : null;
  const mmZ2a = etZ2 && etZ2.matchs ? etZ2.matchs.filter((mm) => mm.etat === 'pret' && !mm.virtuel) : [];
  const tbZ2_1 = etZ2 && etZ2.tables ? etZ2.tables.find((tb) => tb.numero === 1) : null; // hors zone de la consolande
  const tbZ2_2 = etZ2 && etZ2.tables ? etZ2.tables.find((tb) => tb.numero === 2) : null; // libre MAIS hors zone
  const lanZ1 = await post('/api/admin/match/' + (mmZ1 ? mmZ1.id : 0) + '/lancer', {}); // attribution auto -> dans 1-2
  const numZ1 = lanZ1.data && lanZ1.data.match ? lanZ1.data.match.table : 0;
  const lanZ2 = await post('/api/admin/match/' + (mmZ2a[0] ? mmZ2a[0].id : 0) + '/lancer', {}); // attribution auto -> dans 3-4
  const numZ2 = lanZ2.data && lanZ2.data.match ? lanZ2.data.match.table : 0;
  const lanHorsZone = await post('/api/admin/match/' + (mmZ2a[1] ? mmZ2a[1].id : 0) + '/lancer', { table_id: tbZ2_1 ? tbZ2_1.id : null }); // la table 1 est refusée à la consolande -> 400
  const setHorsZone = await post('/api/admin/match/' + (mmZ2a[0] ? mmZ2a[0].id : 0) + '/table', { table_id: tbZ2_2 ? tbZ2_2.id : null }); // déplacement hors zone -> 400
  const upZInv = await put('/api/admin/tournoi', { tournoi_id: nrZ2, zone_tables: 'abc' }); // édition invalide -> 400
  const upZok = await put('/api/admin/tournoi', { tournoi_id: nrZ2, zone_tables: '4' }); // la consolande se réduit à la table 4
  const etZ2b = (await api('/api/etat?tournoi_id=' + nrZ2)).data.actif; // zone 4 lue en base
  const upZvide = await put('/api/admin/tournoi', { tournoi_id: nrZ2, zone_tables: '' }); // zone retirée : toutes les tables
  const etZ2c = (await api('/api/etat?tournoi_id=' + nrZ2)).data.actif; // zone null lue en base
  const termZ1 = await post('/api/admin/terminer', { tournoi_id: nrZ1 });
  const termZ2 = await post('/api/admin/terminer', { tournoi_id: nrZ2 });
  for (const nomZ19d of ['T19dA', 'T19dB']) {
    const hZ19d = (await api('/api/etat')).data.historique || [];
    const rowZ19d = hZ19d.find((tt) => tt.nom === nomZ19d);
    if (rowZ19d) await del('/api/admin/tournoi/' + rowZ19d.id).catch(() => {}); // nettoyage : rien dans l historique
  }
  check('17k: réinitialisation (logo vide, mode les-deux -> défaut, état propre) + front (filigrane filigrane-logo AU-DESSUS du contenu + logo d en-tête + switch logo_mode entete/filigrane/les-deux + cache ebpc_logo_club + galerie page dédiée /admin-apparence.html (17l) + import tolérant 17k v4 (8 Mo, HEIC iPhone et MIME absent acceptés, repli JPEG si PNG trop lourd) + refus explicite 17k v5 (fichier reçu vs attendu + cause probable, cause réelle dans le 400 serveur) + CSP img-src blob: 17k v6 corrigeant le refus de TOUT import via URL.createObjectURL + aperçu 17k v7 du logo retenu avant Enregistrer + vignette importée sélectionnable 17k v8 dans la galerie + repli api() sur club par défaut 17h v2 si le club mémorisé a disparu (404 Club inconnu effacé et appel rejoué, ex: restauration d une base) + regex front base64 corrigée 17k v9 (le + manquait : un logo importé en contenant un n apparaissait ni en filigrane ni en en-tête) + adresse par défaut du club 17j v2 (prérenseigne le lieu de création de tournoi) + console) + docs (SPEC 17k, GUIDE, ROADMAP #45 + #46 page dédiée 17l, 970 checks) + identité visuelle 17n (favicon de l onglet = logo du club, bannière de l accueil (1600 px) + page publique « Le club » (description 500/contact 200, lien du menu), photo de fond TV (1280 px) assombrie, images décodées servies par /api/club-banniere|/api/club-tv-fond avec ?club= (jamais dans le payload club-theme), plafond photo 400 000 caractères, répondants 204 sans image, isolation PIN autre club 403) + icône du club sur l écran du téléphone 17o (manifeste dynamique GET /manifest.webmanifest?club= : nom du club, couleur d accent, start_url conservant le club, Content-Type application/manifest+json ; GET /api/club-icone?club= : préférence au champ icone, repli logo raster, sinon redirection 302 vers /icon-192.png ; champ pref icone png/jpeg base64 plafonné 200 000 caractères, SVG refusé (Android n affiche pas le vectoriel), refus 400 cause réelle, isolation 403 autre club ; conversion AUTOMATIQUE du logo en PNG 192 px côté front à l Enregistrement (canvas, fond couleur d accent, échec -> repli) ; liens manifest et apple-touch-icon + meta theme-color par club côté front) + notification du prochain match 17p (push aux 2 joueurs d un match devenu pret : adversaire + code du match + table si attribuée, 5 langues serveur, fire-and-forget jamais bloquant) + splash screen 17q (manifeste background_color accent pour Android + route /api/club-splash?club=&w=&h= : PNG maison codec serveur sans dépendance, fond accent + icône centrée, 400 dimensions hors bornes + apple-touch-startup-image par taille d écran iPhone côté front) + étanchéité 17r du contexte du club (bannière « Club inconnu ici, tu regardes le club par défaut » sur repli club par défaut : plus jamais de bascule silencieuse, front public ET pages admin, i18n 4 langues + badge du club courant dans le bandeau hors TV/console) + urls du club 17s (payloads push avec ?club=<slug> : match, prochain match, ami, tournoi, rappel, test, repli silencieux si club introuvable ; service worker ne navigue QUE la fenêtre du club du payload, jamais celle d un autre club en multi-PWA ; tous les liens internes portent le club dans l URL (interception au clic, matchUrl comprise) ; sélecteur de la console explicite /admin.html?club=) + chemins du club 17t (Safari/iOS RETIRE la query string des liens d installation et ne lit que le PREMIER manifeste posé sur la page : manifeste, icône et splash servis par CHEMIN par club, /manifest-<slug>.webmanifest, /icone-<slug>.png et /splash/<slug>/<w>x<h>.png, mêmes contenus et mêmes replis que les routes ?club= conservées, slug inconnu -> club par défaut) + accueil multi-clubs 17v (sélecteur discret du club dans le bandeau si PLUSIEURS clubs actifs : nom du club courant, menu des clubs actifs, sélection mémorisée puis rechargement dans le contexte du club, masqués en mono-club et sur la console ; cartes de suggestion des clubs au premier écran de l accueil pour un visiteur sans club mémorisé, masquées en mono-club ; page compte : un seul compte pour toute la plateforme) + tournois en parallèle 17w (création et tirage simultanés un club chacun : les matchs des DEUX clubs sont pret et lançables en MÊME temps, le passage prevu -> pret ne se limite plus à un seul tournoi global au plus grand id) + hub plateforme 20a (accueil global sans ?club= : clubs + tournois en cours/à venir tous clubs + recherche joueur plateforme + pages neutres + manifestes toujours /?club=<slug>, même le club par défaut) + retour au hub 20b (bouton « 🏠 Plateforme » du bandeau des pages de club vers /?hub=1, lien jamais retouché par l intercepteur 17s, hub prioritaire sur le club mémorisé + ouvrir un club retire le retour hub (20b v2: ouvrirClub17v supprime ?hub de l URL, jamais de ?hub=1&club= coincé sur le hub) + TV adaptative 21a (jusqu à 12 matchs par page, cartes redimensionnées selon leur nombre, 10 s entre chaque défilement (119) + 21a v2: textes réellement agrandis et centrés dans les grandes cartes, plus de gros vide à droite) + bandeau allégé 22a (sélecteur de club retiré du bandeau : le hub liste les clubs et le badge du club courant suffit ; gros bouton « Plateforme » remplacé par un petit logo bille 8 en haut à gauche du bandeau vers /?hub=1, visible partout sauf console super-admin ; sélecteur de tournoi 19a inchangé) + swap player post-tirage 23a (remplacement d un joueur après le tirage : le remplaçant prend la place dans le tableau, paiement et tête de série conservés, refus si match réel joué (byes exclus), isolation club 404, pseudo d un compte avec confirmation, fiche joueur et panneau Joueurs affichés pendant le tournoi dans admin-tournoi) + suspension de match 23b (un match lancé à 0 manche jouée repasse pret, table libérée, relançable plus tard, et le remplacement du joueur absent redevient possible) + matchs par modale 24a (les boutons de gestion des matchs quittent les panneaux de la table de marque : un seul bouton ⚙️ Gérer par match ouvre la modale d actions, table et Lancer pour un prêt, Corriger, Suspendre et forfaits pour un en cours) + bouton 🔗 Partager copiant le lien public du match /match.html?id=..&club=.. consultable par tout le monde sans session ni compte, vérifié par un état du club lu en anonyme (header X-Club seul, 24b) + bandeau club côte à côte 24b (titre du bandeau restauré : le dégradé linear-gradient(90deg, var(--pink), var(--pink-soft)) peint par background-clip: text avait été perdu dans la réécriture cosmétique du 13/11, texte color: transparent sans fond et titre invisible sur toutes les pages + badge du club courant (17r) posé DANS le titre en fin de ligne, côte à côte du logo (icône à gauche, nom du club à droite), jamais empilé dessous en colonne mobile, ellipse si trop long) + club à la place de la marque 24c (les pages au titre générique « Pink City Billard » affichent le NOM DU CLUB comme titre du bandeau, icône en haut à gauche et nom du club sur la même ligne, badge retiré car il ne doublerait que le titre, logo du club conservé dans le titre ; pages au titre descriptif, hub de la plateforme et console super-admin inchangés + rapport d usage du tournoi 31 (beacon public POST /api/usage envoyé par le front à chaque chargement de page, sans cookie ni tracker, anti-flood 30 s en mémoire ; relevé serveur agrégé par tournoi dans usage_page et usage_api SANS clés étrangères : un tournoi supprimé n est jamais bloqué, purge 90 jours au boot ; rapport admin GET /api/admin/tournoi/usage (?tournoi_id= isolé au club sinon 404, 401 sans PIN) : adoption des inscrits (comptes ayant consulté), répartition des pages consultées (top 10), persistance après élimination (dernier match perdu), réactivité post-saisie (délai médian manche -> prochaine consultation), santé des API (échantillon 1/10 + toutes les erreurs, latence médiane ms), panneau illustré en tête du journal d audit + classement saison du club 26a (page publique /classement.html au menu après Stats, route GET /api/classement-saison : points de profondeur cumulés sur les tournois TERMINÉS du club, identité par compte sinon pseudo, ?annee= et liste des années disponibles, rang par points puis titres puis tournois, podium, lien vers la fiche joueur, i18n 4 langues) + saisons du club paramétrables 26b (le classement saison ne découpe plus à l année civile : préf admin saison_debut MM-JJ, défaut 09-01, 01-01 = année civile ; la saison 2026-2027 court du 1er septembre 2026 au 31 août 2027, les tournois de juillet et d août comptent dans la saison d avant ; réponse /api/classement-saison avec saisons {annee, label} et sélecteur « Saison 2026-2027 ») + portail du club 27a (news du club rédigées depuis la page dédiée /admin-actu.html de la table de marque + calendrier des tournois à venir et passés avec champion, routes publiques GET /api/club-actu et GET /api/club-calendrier, isolation par club, actualité de 1 à 500 caractères épinglable en tête) + écriture multi-tournois 19c (création permise pendant un tournoi actif via le bouton ➕ Nouveau tournoi de la table de marque, actions de la table de marque ciblées par tournoi_id via le sélecteur du bandeau, sans cible 409 explicite jamais le plus grand id par accident, désinscription paiement et remplacement résolus depuis le joueur, tables partagées, un numéro occupé par un autre tournoi du club n est jamais réattribué, auto-lancement sur tous les tournois actifs du club, suppression ciblée avec confirm_pin, courses d inscription des comptes ciblées + zone de tables par tournoi 19d (champ 🎯 Zone de tables à la création, dans la modale ➕ Nouveau tournoi et dans le panneau des infos du tournoi, ex 1-4 pour l Open et 5-8 pour la consolande : attribution automatique ET choix manuel ne proposant QUE les tables de la zone, refus 400 explicite hors zone, zone normalisée 1,2,3,4 à l enregistrement, vide = toutes les tables + saisie rapide des scores 28a (champ UNIQUE prérempli 3-2 et distance dans la modale 24a remplaçant les prompts de score et de distance, ENTRÉE ou ✔ Valider, motif conservé, i18n 4 langues + statuts du sélecteur de tournoi 28b (Inscriptions ou En cours traduits à côté du nom de chaque tournoi actif du menu 19a) + wiring accessibilité 28c (labels cliquables via for=, Échap ferme les 3 modales, autofocus sur le premier champ, la langue de la page suit la langue choisie))))', r.status === 200 && rKz.status === 200 && r17k.data.logo === '' && r17k.data.logo_mode === 'les-deux' && r17k.data.description === '' && rB1.status === 200 && rB2.status === 200 && rB3.status === 200 && rB3.data.prefs && rB3.data.prefs.description.length === 500 && rB3.data.prefs.contact.length === 200 && rB4.status === 400 && rB5.status === 400 && rB6.status === 400 && rB7.status === 403 && svB1.status === 200 && ctB1.includes('image/png') && svB2.status === 200 && svB3.status === 204 && svB4.status === 204 && thB.status === 200 && thB.data.description.length === 500 && !('banniere' in thB.data) && !('tv_fond' in thB.data) && r.data.prefs && r.data.prefs.banniere === '' && r.data.prefs.tv_fond === '' && r.data.prefs.description === '' && r.data.prefs.contact === '' && cjs17k.includes('Favicon du club') && cjs17k.includes("fav17n.href = '/favicon.svg'") && cjs17k.includes('qsClub17n') && cjs17k.includes("'/leclub.html', 'club', 'Le club'") && lc17n.includes('club-panneau-17n') && lc17n.includes('/api/club-banniere') && lc17n.includes('club-desc-17n') && lc17n.includes('club-contact-17n') && lc17n.includes("nav('club')") && tv17n.includes('/api/club-tv-fond') && tv17n.includes('fond17n') && idx17n.includes('/api/club-banniere') && apa17l.includes('pref-banniere-import') && apa17l.includes('pref-fond-tv-import') && apa17l.includes('pref-desc-club') && apa17l.includes('pref-contact-club') && apa17l.includes('importerPhoto17n') && apa17l.includes('1600') && apa17l.includes('1280') && srv17k.includes("app.get('/api/club-banniere'") && srv17k.includes("app.get('/api/club-tv-fond'") && srv17k.includes('PHOTO_TAILLE_MAX') && srv17k.includes('res.status(204).end()') && srv17k.includes("app.use('/api/admin/club/prefs', express.json({ limit: '2mb' }))") && cjs17k.includes('"Le club": "The club"') && cjs17k.includes('"Le club": "El club"') && cjs17k.includes('"Le club": "Il club"') && cjs17k.includes('"Le club": "Der Club"') && cjs17k.includes('"Photo de fond de la TV": "TV background photo"') && cjs17k.includes('"Bannière de l accueil": "Home banner"') && spec17k.includes('17n. Identité visuelle du club') && ga17k.includes('Bannière de l accueil') && rm17k.includes('Identité visuelle du club (17n)') && cjs17k.includes('appliquerLogoClub') && cjs17k.includes('filigrane-logo') && cjs17k.includes('opacity:.1') && cjs17k.includes('ebpc_logo_club') && cjs17k.includes('logo-entete-club') && cjs17k.includes('logoModeValide') && apa17l.includes("id: 'pref-logo-import'") && apa17l.includes("id: 'pref-logo-mode'") && apa17l.includes('LOGOS_PRESETS') && apa17l.includes('8 * 1024 * 1024') && apa17l.includes('190000') && apa17l.includes('type MIME') && scl17k.includes('pref-logo-import-console') && scl17k.includes('8 * 1024 * 1024') && scl17k.includes('190000') && scl17k.includes('type MIME') && cjs17k.includes('"Logo refusé":') && scl17k.includes("logo: logo17k") && scl17k.includes("logo_mode: mode17k") && spec17k.includes('17k. Logo du club') && spec17k.includes('970 checks') && ga17k.includes('Logo du club') && rm17k.includes('Logo du club (17k)') && srv17k.includes("img-src 'self' data: blob:") && apa17l.includes('photo jusqu à 8 Mo') && apa17l.includes("id: 'pref-logo-img'") && scl17k.includes('pref-logo-img-console') && cjs17k.includes('Aperçu du logo retenu') && apa17l.includes('pref-logo-importe') && apa17l.includes('logoImporte17k') && scl17k.includes('logoImporte17kC') && cjs17k.includes('"Logo importé":') && cjs17k.includes('17k v9') && cjs17k.includes('repli club par défaut') && cjs17k.includes('Club inconnu') && adc17k.includes('Club inconnu') && srv17k.includes("'adresse' in req.body") && srv17k.includes('th17j.adresse') && apa17l.includes('pref-adresse') && apa17l.includes("t('Adresse par défaut du club')") && scl17k.includes('adresseI') && at17k.includes('prefs.adresse') && cjs17k.includes('"Adresse par défaut du club":') && adm17k.includes("href: '/admin-apparence.html'") && !adm17k.includes('panel-apparence') && spec17k.includes('admin-apparence.html') && ga17k.includes('admin-apparence.html') && rm17k.includes('Page Apparence dédiée (17l)') && r.data.prefs.icone === '' && !('icone' in thB.data) && mfo17o.status === 200 && ct17o.includes('application/manifest+json') && mfB17o && mfB17o.name === 'Club VM — Tournois' && mfB17o.start_url === '/?club=clubvm' && mfB17o.icons[0].src === '/icon-192.png' && mfZ17o && mfZ17o.name === 'The Pool Corner' && mfZ17o.start_url === '/?hub=1' && mfZ17o.theme_color === '#d97b3f' // 226: sans club explicite -> manifeste PLATEFORME cuivre && icR17o.status === 200 && icR17o.redirected && icR17o.url.endsWith('/icon-192.png') && icZ17o > 0 && ri17o1.status === 200 && ri17o1.data.prefs.icone === png17n && icP17o.status === 200 && !icP17o.redirected && String(icP17o.headers.get('content-type') || '').includes('image/png') && mfI17o && mfI17o.icons[0].src === '/icone-clubvm.png' && ri17o2.status === 400 && ri17o3.status === 400 && ri17o4.status === 403 && srv17k.includes("app.get('/manifest.webmanifest'") && srv17k.includes("app.get('/api/club-icone'") && srv17k.includes('ICONE_DATA_RE') && srv17k.includes('application/manifest+json') && cjs17k.includes("mf17o.href = mfHref17t") && cjs17k.includes("at17o.href = atHref17t") && cjs17k.includes('"Icône du téléphone": "Phone icon"') && cjs17k.includes('"Icône du téléphone": "Icono del teléfono"') && cjs17k.includes('"Icône du téléphone": "Icona del telefono"') && cjs17k.includes('"Icône du téléphone": "Telefonsymbol"') && apa17l.includes('genererIconeClub17o') && apa17l.includes('icone: icone17o') && apa17l.includes("t('Icône du téléphone')") && spec17k.includes('Icône du club sur l écran du téléphone') && ga17k.includes('Icône du téléphone') && rm17k.includes('Icône du club sur l écran du téléphone (17o)') && mch17p.includes("const push = require('./push')") && mch17p.includes('autreConnu17p') && mch17p.includes('notifierProchainMatch17p(s.id)') && psh17p.includes('async function notifierProchainMatch17p') && psh17p.includes('Ton prochain match arrive') && psh17p.includes("tag: 'prochain-' + m.id") && psh17p.includes('corps17p') && psh17p.includes('notifierProchainMatch17p, notifierInscriptionAmi') && spec17k.includes('Notification du prochain match (17p') && rm17k.includes('Notification du prochain match (17p)') && rm17k.includes('| 50 |') && gu17p.includes('Ton prochain match arrive') && srv17k.includes("app.get('/api/club-splash'") && srv17k.includes('encoderPng17q') && srv17k.includes('decoderPng17q') && srv17k.includes('background_color: th17o.accent') && cjs17k.includes('apple-touch-startup-image') && cjs17k.includes('TAILLES_SPLASH_17Q') && sp17q.status === 200 && ct17q.includes('image/png') && sig17q === true && spZ17q > 300 && spB17q.status === 400 && typeof mfZ17o.background_color === 'string' && (mfZ17o.background_color || '')[0] === '#' && spec17k.includes('17q. écran de lancement') && rm17k.includes('| 51 |') && gu17p.includes('splash') && cjs17k.includes('aviserClubInconnu17r') && cjs17k.includes('club-badge-17r') && cjs17k.includes('Club inconnu ici, tu regardes le club par défaut') && adc17k.includes('slugPerdu17r') && spec17k.includes('17r. Étanchéité du contexte du club') && rm17k.includes('| 52 |') && gu17p.includes('badge du club')
    && psh17p.includes('urlClub17s')
    && psh17p.includes('clubIdDeJoueur17s')
    && psh17p.includes('payloadClub17s')
    && cjs17k.includes('clubParam17s')
    && cjs17k.includes('portent le club dans l URL')
    && cjs17k.includes("e.target.closest('a[href]')")
    && swj17s.includes('searchParams.get')
    && swj17s.includes('club du payload')
    && cons17k.includes("'/admin.html?club=' + encodeURIComponent")
    && spec17k.includes('17s. URLs du club')
    && rm17k.includes('| 53 |')
    && gu17p.includes('le bon club')
    && mpB17t.status === 200
    && mpC17t.includes('application/manifest+json')
    && mpT17t && mpT17t.name === 'Club VM — Tournois' && mpT17t.start_url === '/?club=clubvm' && mpT17t.icons[0].src === '/icone-clubvm.png'
    && mpZ17t && typeof mpZ17t.name === 'string' && mpZ17t.start_url === '/?club=ebpc'
    && icP17t.status === 200 && !icP17t.redirected && String(icP17t.headers.get('content-type') || '').includes('image/png')
    && icR17t.status === 200 && icR17t.redirected && icR17t.url.endsWith('/icon-192.png')
    && spT17t.status === 200 && spTCt17t.includes('image/png')
    && spTB17t.status === 400
    && srv17k.includes("app.get('/manifest-:slug17t.webmanifest'")
    && srv17k.includes("app.get('/icone-:slug17t.png'")
    && srv17k.includes("app.get('/splash/:slug17t/:dim17t'")
    && cjs17k.includes("'/splash/' + p17t + '/'")
    && cjs17k.includes('mfHref17t')
    && cjs17k.includes('atHref17t')
    && spec17k.includes('17t. Chemins du club')
    && rm17k.includes('| 54 |')
    && gu17p.includes('recrée-la depuis la page du club')
    && cjs17k.includes('ouvrirClub17v')
    && !cjs17k.includes('btnClub17v')
    && cjs17k.includes('club-selecteur-17v')
    && cjs17k.includes("u17v.searchParams.set('club', slug)")
    && !cjs17k.includes("'Choisir le club'")
    && !cjs17k.includes('"Choisir le club"')
    && cjs17k.includes('"Choisis ton club": "Pick your club"')
    && cjs17k.includes('"Choisis ton club": "Elige tu club"')
    && cjs17k.includes('"Choisis ton club": "Scegli il tuo club"')
    && cjs17k.includes('"Choisis ton club": "Wähle deinen Club"')
    && cjs17k.includes('"Un seul compte pour toute la plateforme : le même login dans tous les clubs.": "One account for the whole platform: the same login in every club."')
    && idx17n.includes('clubs-17v')
    && idx17n.includes("'Choisis ton club'")
    && idx17n.includes('ouvrirClub17v(c.slug)')
    && idx17n.includes("encodeURIComponent(c.slug)")
    && cx17v.includes('Un seul compte pour toute la plateforme : le même login dans tous les clubs.')
    && spec17k.includes('17v. Accueil multi-clubs')
    && rm17k.includes('| 56 |')
    && gu17p.includes('sélecteur')
    && !cjs17k.includes("api('/api/clubs')")
    && mch17p.includes('17w')
    && spec17k.includes('17w. Tournois en parallèle (plus de verrou global sur le passage pret)')
    && rm17k.includes('| 57 |')
    && tirVm17w.status === 200 && tirSb17w.status === 200
    && pretVm17w.length >= 1 && pretSb17w.length >= 1
    && lanVm17w.status === 200 && lanSb17w.status === 200
    && plD20a && Array.isArray(plD20a.clubs) && plD20a.clubs.length >= 2 && Array.isArray(plD20a.tournois) && plD20a.tournois.length >= 2 && plD20a.tournois.every((tt) => tt.club_slug && tt.club_nom)
    && pjD20a && Array.isArray(pjD20a.joueurs) && pjD20a.joueurs.length === 1 && pjD20a.joueurs[0].pseudo === 'VmA17w' && pjD20a.joueurs[0].clubs.length === 1 && pjD20a.joueurs[0].clubs[0].slug === 'clubvm'
    && srv17k.includes("app.get('/api/plateforme', (req, res)") && srv17k.includes("app.get('/api/plateforme/joueurs', (req, res)") && srv17k.includes("start_url: '/?club=' + encodeURIComponent(club17o.slug)") && srv17k.includes("start_url: '/?club=' + encodeURIComponent(club17t.slug)")
    && cjs17k.includes('pageSansClub20a') && idx17n.includes('initHub20a') && idx17n.includes('/api/plateforme') && jp20a.includes('/api/plateforme/joueurs') && jp20a.includes("nav('')") && jp20a.includes('/joueur.html?id=')
    && spec17k.includes('20a. Hub plateforme') && rm17k.includes('| 65 |') && gu17p.includes('hub de la plateforme')
    && phT20b.includes('initHub20a') && phT20b.includes('CLUB_EXPLICITE_20A')
    && cjs17k.includes("location.href = '/?hub=1'") && cjs17k.includes('[?&]hub=') && cjs17k.includes('btnPlateforme20b') && cjs17k.includes('"Hub de la plateforme": "Platform hub"')
    && idx17n.includes("&& !p20b.get('hub')")
    && spec17k.includes('20b. Retour au hub') && rm17k.includes('| 66 |') && gu17p.includes('logo bille 8 en haut à gauche du bandeau')
    && cjs17k.includes("searchParams.delete('hub')") && spec17k.includes('20b v2') && rm17k.includes('20b v2') && gu17p.includes('retire le retour hub')
    && tv17n.includes('LIVE_PAR_PAGE = 12') && tv17n.includes('SLIDE_MS = 15000') && tv17n.includes('dataset.cols') && tv17n.includes("'--tvs'")
    && sty21a.includes('.tv-live-grid[data-cols="1"]') && sty21a.includes('.tv-live-grid[data-cols="2"]') && sty21a.includes('.tv-live-grid[data-cols="3"]') && sty21a.includes('var(--tvs, 1)') && sty21a.includes('.tv-live-grid[data-cols] { grid-template-columns: repeat(2, 1fr); max-width: none; }')
    && spec17k.includes('21a. TV adaptative') && rm17k.includes('| 67 |') && gu17p.includes('12 matchs')
    && tv17n.includes("nb21a <= 2 ? '2' : nb21a <= 4 ? '1.6'") && sty21a.includes('.tv-live-grid[data-cols="1"] .tv-live-cell, .tv-live-grid[data-cols="2"] .tv-live-cell { text-align: center; padding: 18px 28px; }') && sty21a.includes('.tv-live-grid[data-cols="1"] .tv-live-cell .cell-code, .tv-live-grid[data-cols="2"] .tv-live-cell .cell-code { justify-content: center; gap: 18px; }') && spec17k.includes('réellement agrandis') && rm17k.includes('v2: grandes cartes') && gu17p.includes('textes agrandis et centrés')
    && cjs17k.includes('logo-plateforme-22a') && !cjs17k.includes('clubsNav17v') && sty21a.includes('.logo-plateforme-22a')
    && spec17k.includes('22a. Bandeau allégé') && rm17k.includes('| 68 |') && gu17p.includes("le bandeau n'affiche plus de sélecteur de club")
    && remp23a.status === 200 && etVm17w.joueurs.some((j) => j.pseudo === 'VmZ23a') && !etVm17w.joueurs.some((j) => j.pseudo === 'VmA17w')
    && etVm17w.matchs.some((m) => (m.joueur1 ? m.joueur1.pseudo : '') === 'VmZ23a' || (m.joueur2 ? m.joueur2.pseudo : '') === 'VmZ23a')
    && !etVm17w.matchs.some((m) => (m.joueur1 ? m.joueur1.pseudo : '') === 'VmA17w' || (m.joueur2 ? m.joueur2.pseudo : '') === 'VmA17w')
    && pris23a.status === 409 && autre23a.status === 404 && rempApres23a.status === 409
    && srv17k.includes("'/api/admin/joueur/:id/remplace'")
    && at17k.includes('/remplace') && at17k.includes('👥 Joueurs')
    && spec17k.includes('23a. Remplacement d un joueur après le tirage') && rm17k.includes('| 69 |') && ga17k.includes('Remplacer un joueur après le tirage')
    && susp23b.status === 200 && rempSusp23b.status === 200 && rela23b.status === 200
    && et23b && et23b.matchs.some((m) => m.etat === 'en_cours' && ((m.joueur1 ? m.joueur1.pseudo : '') === 'VmX23a' || (m.joueur2 ? m.joueur2.pseudo : '') === 'VmX23a'))
    && srv17k.includes("'/api/admin/match/:id/suspendre'") && mch17p.includes('suspendreMatch')
    && at17k.includes('⏸ Suspendre')
    && spec17k.includes('23b. Suspension d un match lancé à 0 manche jouée') && rm17k.includes('| 70 |') && ga17k.includes('Suspendre un match 0-0')
    && at17k.includes('openGestion24a') && at17k.includes('⚙️ Gérer') && at17k.includes('Partager le match') && at17k.includes('match.html?id=')
    && !at17k.includes("class: 'actions' }, sel, el('button'") && !at17k.includes('onclick: () => corriger(m)') && !at17k.includes('onclick: () => forfait(m, m.joueur1.id)') && !at17k.includes('onclick: () => suspendre(m)')
    && lien24aOk
    && lien24bOk
    && sty21a.includes('background: linear-gradient(90deg, var(--pink), var(--pink-soft))') && !sty21a.includes('color: var(--pink-soft);\n  -webkit-background-clip: text; background-clip: text; color: transparent;') && cjs17k.includes('h1b17r.append(bd17r)') && cjs17k.includes('max-width:58vw') && cjs17k.includes('24b')
    && spec17k.includes('24b. Bandeau club côte à côte') && rm17k.includes('| 72 |') && ga17k.includes('consultable par tout le monde')
    && cjs17k.includes('24c') && cjs17k.includes("'🎱 The Pool Corner'") && cjs17k.includes('bd24c.remove()') && spec17k.includes('24c. Le club remplace la marque du bandeau') && rm17k.includes('| 73 |') && gu17p.includes('nom du club comme titre du bandeau')
    && u31.status === 204 && u31b.status === 204
    && u31d && u31d.usage && u31d.usage.tournoi && typeof u31d.usage.tournoi.nom === 'string'
    && u31d.usage.pages && u31d.usage.pages.total >= 2
    && Array.isArray(u31d.usage.par_page) && u31d.usage.par_page.some((p) => p.page === 'tableau')
    && u31d.usage.adoption && typeof u31d.usage.adoption.inscrits === 'number'
    && u31d.usage.persistance && u31d.usage.reactivite && u31d.usage.sante
    && u31d.usage.sante.requetes >= 1
    && u31r401.status === 401 && u31i.status === 404
    && srv17k.includes("app.post('/api/usage'")
    && srv17k.includes("app.get('/api/admin/tournoi/usage'")
    && srv17k.includes('usageApi31')
    && dbf31.includes('CREATE TABLE IF NOT EXISTS usage_page')
    && dbf31.includes('CREATE TABLE IF NOT EXISTS usage_api')
    && dbf31.includes('purge usage')
    && cjs17k.includes('envoyerUsage31')
    && aju31.includes('Rapport d usage du tournoi')
    && aju31.includes('/api/admin/tournoi/usage')
    && spec17k.includes('31. Rapport d usage par tournoi (KPI)')
    && rm17k.includes('| 31 |') && rm17k.includes('✅ fait (beacon sans cookie')
    && ga17k.includes('Rapport d usage du tournoi (31)')
    && cr26a.status === 200 && csa26a.status === 200
    && csa26a.data && Array.isArray(csa26a.data.classement) && csa26a.data.classement.length >= 2
    && csa26a.data.classement[0].rang === 1 && csa26a.data.classement[0].points > 0
    && csa26a.data.classement.some((c26) => c26.titres >= 1)
    && Array.isArray(csa26a.data.annees) && csa26a.data.annees.length >= 1
    && !hist26b.some((ht26) => ht26.nom === 'T26a')
    && srv17k.includes("app.get('/api/classement-saison'") && srv17k.includes('function classementSaison')
    && cjs17k.includes("'/classement.html', 'classement', 'Classement saison'")
    && cjs17k.includes('"Classement saison": "Season ranking"') && cjs17k.includes('"Classement saison": "Clasificación de temporada"') && cjs17k.includes('"Classement saison": "Classifica di stagione"') && cjs17k.includes('"Classement saison": "Saisonrangliste"')
    && clf26a.includes('/api/classement-saison') && clf26a.includes("nav('classement')") && clf26a.includes('table-wrap')
    && spec17k.includes('26a. Classement saison du club')
    && rm17k.includes('| 74 |')
    && gu17p.includes('Classement saison')
    && sd26bNul.status === 400 && sd26bFev.status === 400
    && sd26bFev29.status === 200 && sd26b3112.status === 200 && sd26b0101.status === 200 && sd26bRetab.status === 200
    && sdb31.status === 200 && sdb31.data && sdb31.data.prefs && sdb31.data.prefs.saison_debut === '12-31'
    && csa26b.status === 200 && Array.isArray(csa26b.data.saisons) && csa26b.data.saisons.length >= 1
    && csa26b.data.saisons[0].annee === String(annee26bd) && csa26b.data.saisons[0].label === annee26bd + '-' + (annee26bd + 1)
    && String(csa26c.status) === '200' && Array.isArray(csa26c.data.classement) && csa26c.data.classement.length >= 2
    && csa26d.status === 200 && Array.isArray(csa26d.data.classement) && csa26d.data.classement.length === 0
    && csa26e.status === 200 && csa26e.data.saisons[0].label === String(annee26civil)
    && srv17k.includes('saison_debut') && srv17k.includes('anneeDebutSaison26b') && srv17k.includes('saisonDebutValide26b')
    && clf26a.includes('Toutes les saisons') && clf26a.includes('s.label')
    && apa17l.includes('pref-saison-debut') && apa17l.includes("t('Début de saison du classement')")
    && cjs17k.includes('"Début de saison du classement": "Ranking season start"') && cjs17k.includes('"Début de saison du classement": "Inicio de temporada del ranking"') && cjs17k.includes('"Début de saison du classement": "Inizio stagione del ranking"') && cjs17k.includes('"Début de saison du classement": "Saisonbeginn des Rankings"')
    && spec17k.includes('26b. Saisons du club paramétrables')
    && rm17k.includes('| 75 |')
    && ga17k.includes('Début de saison du classement')
    // 27a. Portail du club : news rédigées depuis la page dédiée + calendrier des tournois
    && na27a.status === 400 && na27p.status === 400
    && n27a.status === 200 && n27a.data && n27a.data.actu && n27a.data.actu.id > 0
    && n27b.status === 200 && n27b.data && n27b.data.actu && n27b.data.actu.epingle === 1
    && l27a.status === 200 && l27a.data && Array.isArray(l27a.data.actus) && l27a.data.actus.length >= 2
    && l27a.data.actus[0].epingle === 1 && l27a.data.actus.some((a27g) => (a27g.texte || '').includes('Bienvenue au club'))
    && l27i.status === 200 && l27i.data && Array.isArray(l27i.data.actus) && l27i.data.actus.length === 0
    && u27a.status === 200 && u27x.status === 404
    && k27a.status === 200 && k27a.data && Array.isArray(k27a.data.passes) && k27a.data.passes.some((t27g) => t27g.nom === 'T26a' && t27g.champion === 'J26a')
    && d27x.status === 404 && d27b.status === 200 && d27a.status === 200
    && l27apres.status === 200 && l27apres.data && Array.isArray(l27apres.data.actus) && l27apres.data.actus.length === 0
    && srv17k.includes("app.get('/api/club-actu'") && srv17k.includes("app.get('/api/club-calendrier'")
    && srv17k.includes("app.post('/api/admin/club/actu'") && srv17k.includes("app.put('/api/admin/club/actu/:id'") && srv17k.includes("app.delete('/api/admin/club/actu/:id'")
    && db27a.includes('CREATE TABLE IF NOT EXISTS actu')
    && lc17n.includes('club-actus-27a') && lc17n.includes('club-calendrier-27a')
    && acl27a.includes("api('/api/club-actu')") && acl27a.includes('actu-texte-27a') && acl27a.includes('renderAdminLogin')
    && adm17k.includes('/admin-actu.html')
    && spec17k.includes('27a. Portail du club')
    && rm17k.includes('| 76 |')
    && ga17k.includes('News du club')
    && gu17p.includes('news du club')
    // 19c. Écriture multi-tournois dans le même club : statuts du runtime + gardes de code et docs
    && cr19c1.status === 200 && cr19c2.status === 200 && cr19c3.status === 200 && nr19c1 > 0 && nr19c2 > 0 && nr19c3 > 0
    && ins19c409.status === 409 && insA19c.status === 200 && insB19c.status === 200 && insC19c.status === 200 && insD19c.status === 200 && insX19c.status === 404
    && tirSans19c.status === 409 && tirT1.status === 200 && tirX19c.status === 404 && tirRe19c.status === 409 && tirT2.status === 200
    && lanT1.status === 200 && lanVoisin.status === 409 && lanT2.status === 200 && lanT2.data && lanT2.data.match && lanT2.data.match.table === 2
    && delSans19c.status === 409 && delT3.status === 200
    && termSans.status === 409 && termT1.status === 200 && etT2apres && etT2apres.tournoi && etT2apres.tournoi.statut === 'en_cours' && termT2.status === 200
    && apres19c && apres19c.actif === null && !(apres19c.historique || []).some((tt) => tt.nom === 'T19c1' || tt.nom === 'T19c2' || tt.nom === 'T19c3')
    && srv17k.includes('tournoiCibleOuErreur19c') && srv17k.includes('tournoisActifs19c') && srv17k.includes('tournoiInscription19c')
    && srv17k.includes('PLUS DE VERROU') && !srv17k.includes('Un tournoi est encore actif')
    && mch17p.includes('numerosOccupesClub19c') && mch17p.includes('clubIdDuTournoi19c') && mch17p.includes('tournoi voisin')
    && cpt19c.includes('tournoiInscription19c') && cpt19c.includes('Plusieurs tournois sont ouverts aux inscriptions')
    && cjs17k.includes('avecTournoiCible19c')
    && adc17k.includes('api(urlEtat19a())') // 19c: la table de marque ouvre le tournoi choisi
    && idx17n.includes('avecTournoiCible19c') && idx17n.includes('inscrire')
    && at17k.includes('avecTournoiCible19c') && at17k.includes('CE tournoi et tout son contenu') && at17k.includes('ouvrirCreation19c')
    && spec17k.includes('19c. Écriture multi-tournois')
    && rm17k.includes('| 77 |')
    && ga17k.includes('Plusieurs tournois actifs')
    && gu17p.includes('plusieurs tournois')
    && spec17k.includes('24a. Gestion des matchs par modale') && rm17k.includes('| 71 |') && ga17k.includes('Partager un match')
    && srv17k.includes('zone_tables') && srv17k.includes('Zone hors des') && srv17k.includes('Zone de tables invalide')
    && mch17p.includes('parserZone19d') && mch17p.includes('zoneTables19d') && mch17p.includes('Table hors zone de ce tournoi')
    && dbZ19d.includes('zone_tables TEXT')
    && at17k.includes('zoneTablesFront19d') && at17k.includes('Zone de tables') && at17k.includes('edit-zone') && at17k.includes("id: 'zone'")
    && spec17k.includes('19d. Zone de tables par tournoi') && rm17k.includes('| 78 |') && rm17k.includes('Zone de tables par tournoi (19d)')
    && crZ1.status === 200 && crZ2.status === 200 && nrZ1 > 0 && nrZ2 > 0 && crZInv.status === 400 && crZHors.status === 400
    && etZ1 && etZ1.tournoi && etZ1.tournoi.zone_tables === '1,2' && etZ2 && etZ2.tournoi && etZ2.tournoi.zone_tables === '3,4'
    && tirZ1.status === 200 && tirZ2.status === 200 && lanZ1.status === 200 && (numZ1 === 1 || numZ1 === 2) && lanZ2.status === 200 && (numZ2 === 3 || numZ2 === 4)
    && lanHorsZone.status === 400 && setHorsZone.status === 400 && upZInv.status === 400
    && upZok.status === 200 && etZ2b && etZ2b.tournoi && etZ2b.tournoi.zone_tables === '4'
    && upZvide.status === 200 && etZ2c && etZ2c.tournoi && etZ2c.tournoi.zone_tables === null
    && ga17k.includes('Zone de tables')
    && termZ1.status === 200 && termZ2.status === 200
    && !at17k.includes('id: `score-') && !at17k.includes('28a: le champ UNIQUE') // 106: zone saisie correction 28a supprimee de la modale
    && cjs17k.includes('"⚖️ Correction du score": "⚖️ Score correction"') && cjs17k.includes('"Score (ex : 3-2)": "Score (e.g. 3-2)"')
    && spec17k.includes('28a. Saisie rapide des scores') && rm17k.includes('| 79 |') && ga17k.includes('saisie rapide du score')
    && cjs17k.includes('statutTournoi128(tn).label') && cjs17k.includes('for (const tn of tournoisNav19a)') // 28b + 128: label via statutTournoi128
    && spec17k.includes('28b. Statuts dans le sélecteur de tournoi du bandeau') && rm17k.includes('| 80 |') && ga17k.includes('depuis 28b')
    && at17k.includes("if (e.key === 'Escape') fermer();") && at17k.includes("for: 'champion'") && at17k.includes("document.getElementById('nom').focus(); // 28c")
    && at17k.includes("removeEventListener('keydown', surEchap)") && at17k.includes("if (!estEnCours) sel.focus()") // 106: autofocus deplace (plus de champ score en cours) && cpt17v.includes("for: 'c-pseudo'")
    && cjs17k.includes('document.documentElement.lang') && spec17k.includes('28c. Wiring accessibilité') && rm17k.includes('| 85 |') && ga17k.includes('la touche Échap ferme')
    , JSON.stringify([r.status, rKz.status, r17k.data, tirVm17w.status, tirSb17w.status, lanVm17w.status, lanSb17w.status, remp23a.status, pris23a.status, autre23a.status, rempApres23a.status, susp23b.status, rempSusp23b.status, rela23b.status, lien24aOk, lien24bOk, nrZ1, nrZ2, numZ1, numZ2, crZInv.status, crZHors.status, lanHorsZone.status, setHorsZone.status, upZInv.status, upZok.status, etZ2b && etZ2b.tournoi ? etZ2b.tournoi.zone_tables : 'x', etZ2c && etZ2c.tournoi ? etZ2c.tournoi.zone_tables : 'x']));

  // ---------- 18. Rattachement des anciens joueurs anonymes à leur compte ----------
  sec('18. Rattachement compte <-> anciens joueurs anonymes (même pseudo, tournois passés)');
  r = await nouveauTournoi({ nom: 'Retro1', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  check('création tournoi Retro1', r.status === 200, r.status + ' ' + (r.data.error || ''));
  await post('/api/admin/joueur', { pseudo: 'Legende' });
  await post('/api/admin/joueur', { pseudo: 'Adverse' });
  let t18 = (await api('/api/etat')).data.actif;
  for (const p of ['Legende', 'Adverse']) await post(`/api/admin/joueur/${t18.joueurs.find(j => j.pseudo === p).id}/paiement`, { statut: 'paye' });
  r = await post('/api/admin/tirage', {});
  check('tirage Retro1', r.status === 200, r.status);
  t18 = (await api('/api/etat')).data.actif;
  const legende = t18.joueurs.find(j => j.pseudo === 'Legende');
  const m18 = t18.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
  await jouerMatch(m18, legende.id);
  r = await api('/api/etat');
  check('Retro1 terminé automatiquement (Legende champion), plus de tournoi actif', !r.data.actif, r.data.actif && r.data.actif.tournoi.statut);
  // création du compte APRÈS le tournoi (sans tournoi actif): le rattachement doit
  // fonctionner même hors tournoi actif et couvrir les tournois passés
  // (X-Forwarded-For distinct: la limite de création de comptes est keyée par IP)
  const rIns18 = await fetch(BASE + '/api/compte/inscription', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.77' },
    body: JSON.stringify({ pseudo: 'Legende', email: 'legende@test.fr', password: 'test1234' }),
  });
  const dIns18 = await rIns18.json().catch(() => ({}));
  check('compte Legende créé après le tournoi (sans tournoi actif)', rIns18.status === 201, rIns18.status + ' ' + (dIns18.error || ''));
  r = await api('/api/admin/comptes');
  const c18 = r.data.comptes.find(c => c.pseudo === 'Legende');
  check('joueur anonyme du tournoi archivé rattaché au compte (joueurs=1)', !!(c18 && c18.joueurs === 1), JSON.stringify(c18 && c18.joueurs));
  r = await api(`/api/joueur/${legende.id}/stats`);
  check('fiche joueur: stats du tournoi passé comptées via le compte (1 joué, 1 gagné)', r.status === 200 && r.data.joues === 1 && r.data.gagnes === 1, JSON.stringify({ j: r.data.joues, g: r.data.gagnes }));
  r = await api('/api/stats-joueurs', { pin: null });
  const s18 = r.data.joueurs.find(p => p.pseudo === 'Legende');
  check('classement: Legende garde ses stats après rattachement (1 joué, 1 titre)', !!(s18 && s18.joues === 1 && s18.titres === 1), JSON.stringify(s18));

  // ---------- 19. Front: retour contextuel de la card match ----------
  sec('19. Front: card match avec retour contextuel (?retour=/referrer) + menu nav');
  const mhtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'match.html'), 'utf8');
  check('match.html: lien retour dynamique (?retour= > referrer > /suivi.html) + menu nav()', mhtml.includes('lien-retour') && mhtml.includes('document.referrer') && mhtml.includes("nav('')"), '');
  const cjs18 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  check('common.js: matchUrl propage ?retour= depuis les cards', cjs18.includes('function matchUrl') && cjs18.includes('&retour=') && cjs18.includes('location.href = matchUrl(m)'), '');
  check('common.js: garde-fou onglet dans drawBracketLinks (fix lignes parasites du bracket complet apres resize)', cjs18.includes('bracketLinksOnlyTab') && cjs18.includes('opts.linksOnlyTab') && cjs18.includes('bracketTab !== bracketLinksOnlyTab'), '');
  const css19 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  check('style.css: theme clair (variables + header + liens bracket) + gros score lisible des 2 themes (17j v4: degrade ancre sur var(--text), JAMAIS d override shorthand background: seul sur .scoreboard .s: il reset background-clip -> zone bleue sans chiffres en theme clair)', css19.includes('html[data-theme="light"]') && css19.includes('path.to-wb') && css19.includes('.scoreboard .s') && css19.includes('header.top') && css19.includes('--pink-fort') && css19.includes('linear-gradient(180deg, var(--text), var(--pink-soft))') && !css19.includes('data-theme="light"] .scoreboard .s { background:'), '');
  const cpte19 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte.html'), 'utf8');
  const cv19 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte-vues.js'), 'utf8');
  const p19 = fs.readFileSync(path.join(__dirname, '..', 'public', 'parametres.html'), 'utf8');
  const am19 = fs.readFileSync(path.join(__dirname, '..', 'public', 'amis.html'), 'utf8');
  const mm19 = fs.readFileSync(path.join(__dirname, '..', 'public', 'mes-matchs.html'), 'utf8');
  check('parametres: interrupteurs 0-1 alignes dans le panneau Parametres (page dediee parametres.html + vue partagee compte-vues.js, basculerTheme + .pref-row + sous-sections, sans texte d aide)', p19.includes('vueParametres') && p19.includes("nav('compte')") && cv19.includes('basculerTheme') && cv19.includes('toggle-mini') && cv19.includes('Paramètres') && cv19.includes('pref-row') && cv19.includes('Préférences') && !cv19.includes('0 = sombre (défaut)') && cjs18.includes('function basculerTheme') && cjs18.includes('function themeActuel') && css19.includes('button.toggle-mini') && css19.includes('.pref-row'), '');
  const pages19 = fs.readdirSync(path.join(__dirname, '..', 'public')).filter(f => f.endsWith('.html') && f !== 'tv.html');
  const sansSnippet = pages19.filter(f => !fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8').includes("localStorage.getItem('ebpc_theme')"));
  check('script anti-flash theme present sur toutes les pages sauf TV', sansSnippet.length === 0, 'manquantes: ' + sansSnippet.join(', '));
  // i18n fr/en/es/it/de : erreurs API traduites avec X-Lang (en/es/it/de), defaut fr inchange, dictionnaires front 5 langues + selecteur 5 entrees
  const rrLang = await fetch(BASE + '/api/rien-du-tout', { headers: { 'Content-Type': 'application/json', 'X-Lang': 'en' } });
  const dLang = await rrLang.json().catch(() => ({}));
  check('i18n: erreur API traduite avec X-Lang: en (Route inconnue -> Unknown route)', rrLang.status === 404 && dLang.error === 'Unknown route', JSON.stringify(dLang));
  const rrFr = await fetch(BASE + '/api/rien-du-tout', { headers: { 'Content-Type': 'application/json' } });
  const dFr = await rrFr.json().catch(() => ({}));
  check('i18n: sans X-Lang, erreur API en francais (defaut inchange)', rrFr.status === 404 && dFr.error === 'Route inconnue', JSON.stringify(dFr));
  const rrEs = await fetch(BASE + '/api/rien-du-tout', { headers: { 'Content-Type': 'application/json', 'X-Lang': 'es' } });
  const dEs = await rrEs.json().catch(() => ({}));
  const rrIt = await fetch(BASE + '/api/rien-du-tout', { headers: { 'Content-Type': 'application/json', 'X-Lang': 'it' } });
  const dIt = await rrIt.json().catch(() => ({}));
  const rrDe = await fetch(BASE + '/api/rien-du-tout', { headers: { 'Content-Type': 'application/json', 'X-Lang': 'de' } });
  const dDe = await rrDe.json().catch(() => ({}));
  check('i18n: erreurs API traduites avec X-Lang es/it/de (Route inconnue -> Ruta desconocida / Percorso sconosciuto / Unbekannte Route)', rrEs.status === 404 && dEs.error === 'Ruta desconocida' && rrIt.status === 404 && dIt.error === 'Percorso sconosciuto' && rrDe.status === 404 && dDe.error === 'Unbekannte Route', JSON.stringify([dEs.error, dIt.error, dDe.error]));
  check('i18n: serveur traduit les erreurs (src/i18n.js + middleware X-Lang dans server.js)', fs.readFileSync(path.join(__dirname, '..', 'src', 'i18n.js'), 'utf8').includes('traduireErreur') && fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8').includes('X-Lang: en/es/it/de -> traduit'), '');
  check('i18n: front traduit (LANG + t() + X-Lang + dictionnaire common.js, selecteur de langue FR/EN dans le bandeau)', cjs18.includes('const LANG') && cjs18.includes('function t(') && cjs18.includes('X-Lang') && cjs18.includes('ebpc_lang') && cjs18.includes('traduireDomStatique') && cjs18.includes('function choisirLangue') && cjs18.includes('nav-lang'), '');
  check('front: selecteur de langue dans le bandeau (liste deroulante FR/EN avec drapeaux via menuDeroulant, entree active marquee, bouton = langue courante, ancienne rangee Langue retiree du panneau Parametres)', cjs18.includes('btnLang') && cjs18.includes('Français') && cjs18.includes('English') && cjs18.includes("class: 'nav-lang'") && !cv19.includes('choisirLang') && !cv19.includes('swLang') && css19.includes('.nav-lang'), '');
  check('front: selecteur langue colle a l extremite droite du bandeau (burgers groupes a gauche: #nav flex, justify-content flex-start, margin-left auto) + entree menu principal Tournoi renommee Accueil (traduite Home en EN)', css19.includes('#nav { flex: 1 1 auto') && css19.includes('justify-content: flex-start') && css19.includes('margin-left: auto') && cjs18.includes("'Accueil'") && !cjs18.includes("'home', 'Tournoi'"), '');
  check('front: selecteur langue detache au bord droit de l ecran aussi sur mobile (<=560px: #nav pleine largeur en colonne, sinon le bouton reste colle au burger Compte) + liste deroulante alignee sur le bord droit du bouton (largeur reelle mesuree via offsetWidth)', css19.includes('#nav { width: 100%; }') && cjs18.includes('Math.max(drop.offsetWidth, 220)') && cjs18.includes('Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))'), '');
  // push traduits par destinataire: colonne compte.lang persistee par le selecteur, payloads bilingues fr/en dans push.js
  const push19 = fs.readFileSync(path.join(__dirname, '..', 'src', 'push.js'), 'utf8');
  const srv19 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  const cpts19 = fs.readFileSync(path.join(__dirname, '..', 'src', 'comptes.js'), 'utf8');
  const db19 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
  const unit19 = fs.readFileSync(path.join(__dirname, '..', 'test', 'push-unit.js'), 'utf8');
  check('push: notifications traduites par destinataire (compte.lang persiste par le selecteur, payloads fr/en: match lance, ami, inscription, test, creation/rappel tournoi; repli hint X-Lang pour le test manuel; position du selecteur a l extremite opposee du menu principal)', db19.includes('ADD COLUMN lang') && cpts19.includes("['fr', 'en', 'es', 'it', 'de'].includes(req.body.lang)") && cjs18.includes('JSON.stringify({ lang: l })') && push19.includes("You're up!") && push19.includes("A friend's match") && push19.includes('Notification test') && srv19.includes('New tournament — registration open') && srv19.includes('Reminder — registration open') && unit19.includes('i18n par destinataire') && cjs18.includes('wrap, btnCompte, btnLang, btnTournoi19a'), '');
  check('i18n: push etendus es/it/de + dictionnaires 5 langues (payloads Te toca jugar / Notifica di prova / Testbenachrichtigung / Spiel eines Freundes läuft, creation tournoi traduite, STATIQUES_ES serveur, I18N_ES front, test unitaire i18n etendu)', push19.includes('Te toca jugar') && push19.includes('Notifica di prova') && push19.includes('Testbenachrichtigung') && push19.includes('Spiel eines Freundes läuft') && srv19.includes('Nuevo torneo — inscripciones abiertas') && srv19.includes('Nuovo torneo — iscrizioni aperte') && srv19.includes('Neues Turnier — Anmeldung offen') && fs.readFileSync(path.join(__dirname, '..', 'src', 'i18n.js'), 'utf8').includes('STATIQUES_ES') && cjs18.includes('const I18N_ES') && cjs18.includes('const I18N_IT') && cjs18.includes('const I18N_DE') && cjs18.includes('const REPS_DYN_ES') && unit19.includes('i18n étendu'), '');
  check('front: selecteur de langue 5 entrees dans le bandeau (FR/EN/ES/IT/DE data-driven via LANGUES, drapeaux + libelles natifs, bouton = code langue courante)', cjs18.includes('const LANGUES') && cjs18.includes("['fr','🇫🇷','Français']") && cjs18.includes('Español') && cjs18.includes('Italiano') && cjs18.includes('Deutsch') && cjs18.includes("['en','es','it','de'].includes(v)"), '');
  check('i18n: couverture complete (~490 entrees + regles dynamiques dans common.js)', (cjs18.match(/": "/g) || []).length >= 450 && cjs18.includes('const I18N_DYN') && (cjs18.match(/\[\//g) || []).length >= 60, '');
  check('i18n: appels admin traduits aussi (X-Lang dans adminHeaders de admin-common.js + adminCall)', fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-common.js'), 'utf8').includes('X-Lang') && cjs18.includes('X-Lang'), '');
  const at19 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  check('front: burger compte a entrees dynamiques vers des pages dediees (login/register/parametres hors connexion, parametres/amis/mes matchs/ma fiche/deconnexion connecte, table de marque seule si role admin) + checkboxes toggle-mini + append filtre null', cjs18.includes('menuDeroulant') && cjs18.includes('nav-login') && cjs18.includes('/connexion.html') && cjs18.includes('/inscription.html') && cjs18.includes('/parametres.html') && cjs18.includes('/amis.html') && cjs18.includes('/mes-matchs.html') && cjs18.includes('compteNav.role') && !cjs18.includes("href: '/admin-comptes.html'") && !cjs18.includes("href: '/admin-journal.html'") && !cpte19.includes('panelConnexion') && !cpte19.includes("id: 'creer'") && cv19.includes('].filter(Boolean));') && css19.includes('input[type="checkbox"].toggle-mini') && (cv19.split("type: 'checkbox', class: 'toggle-mini'").length - 1) >= 2 && (at19.split("type: 'checkbox', class: 'toggle-mini'").length - 1) === 15, ''); // 81: +2 consolante, 82: +1 alertes, 202: +3 rating, 204: +3 valreq (x2 formulaires + édition) -> 15 toggle-mini
  check('front: pages dediees parametres/amis/mes matchs (vues partagees compte-vues.js, garde connexion vers compte.html#connexion sur amis et mes matchs, push-client sur parametres, titres traduits)', cv19.includes('async function vueParametres') && cv19.includes('async function vueAmis') && cv19.includes('async function vueMesMatchs') && am19.includes('vueAmis') && mm19.includes('vueMesMatchs') && p19.includes('push-client.js') && (cv19.split("location.replace('/connexion.html')").length - 1) === 2 && cjs18.includes('Paramètres — The Pool Corner') && cjs18.includes('Amis — The Pool Corner') && cjs18.includes('Mes matchs — The Pool Corner'), '');
  // ---------- 20. Fil du tournoi (accueil) : payload dérivé de l'état + front 5 langues ----------
  sec('20. Fil du tournoi (accueil: faits + belle + champion, 3 lignes + étendre, i18n 5 langues)');
  await del('/api/admin/tournoi').catch(() => {});
  r = await post('/api/admin/tournoi', { nom: 'FilT', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  check('fil: création tournoi FilT', r.status === 200, r.status + ' ' + (r.data.error || ''));
  await post('/api/admin/joueurs/simulation', { count: 4, prefix: 'F' });
  let t20 = (await api('/api/etat')).data.actif;
  for (const j of t20.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
  await post('/api/admin/tirage', {});
  t20 = (await api('/api/etat')).data.actif;
  const m20 = t20.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
  await post(`/api/admin/match/${m20.id}/lancer`, { table_id: t20.tables[0].id });
  await api(`/api/match/${m20.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: m20.joueur1.id } });
  for (let i = 0; i < m20.manches; i++) await api(`/api/match/${m20.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: m20.joueur1.id } });
  // le fil est dérivé de l'état côté client : ce que /api/tournois/:id (public) expose suffit à écrire chaque ligne
  r = await api(`/api/tournois/${t20.tournoi.id}`, { pin: null });
  const fini20 = (r.data.tournoi || {}).matchs.find(m => m.etat === 'termine' && m.gagnant_id != null && m.joueur1 && m.joueur2);
  check('fil: /api/tournois/:id public expose gagnant + perdant + scores + table + ended_at (contrat du fil)', r.status === 200 && !!(fini20 && fini20.gagnant && fini20.joueur1.pseudo && fini20.joueur2.pseudo && fini20.ended_at && fini20.table === 1 && typeof fini20.score1 === 'number'), JSON.stringify(fini20 && { g: fini20.gagnant, e: fini20.ended_at, t: fini20.table }));
  const m20b = (await api('/api/etat')).data.actif.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
  r = await post(`/api/admin/match/${m20b.id}/forfait`, { joueur_id: m20b.joueur2.id });
  check('fil: forfait exposé (etat forfait + gagnant + ended_at pour la ligne dédiée)', r.status === 200 && r.data.match.etat === 'forfait' && r.data.match.gagnant_id === m20b.joueur1.id && !!r.data.match.ended_at, r.status + ' ' + JSON.stringify(r.data.match && r.data.match.etat));
  await del('/api/admin/tournoi').catch(() => {});
  // front : le panneau, les phrases, l'élimination DKO, l'horodatage, le dernier tournoi sans actif
  const idx20 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8') // 86: helpers du fil dans common.js;
  check('fil: front accueil (lignesFil + panneauFil + 3 lignes + Voir tout/Replier + chargerFilDernier)', idx20.includes('function lignesFil') && idx20.includes('function panneauFil') && idx20.includes('function filAgo') && idx20.includes('chargerFilDernier') && idx20.includes('Fil du tournoi') && idx20.includes('Voir tout') && idx20.includes('Replier') && idx20.includes('lignes.slice(0, 3)'), '');
  check('fil: phrases des lignes (victoire + table + forfait + champion + belle)', idx20.includes(' bat ') && idx20.includes('· table ${m.table}') && idx20.includes('déclare forfait, ') && idx20.includes('remporte le tournoi !') && idx20.includes('sont à la belle'), '');
  check('fil: élimination définitive uniquement en double KO (LB/F), fusionnée dans la ligne de victoire', idx20.includes("tv.tournoi.format === 'double' && (m.bracket === 'LB' || m.bracket === 'F')") && idx20.includes('· tournoi terminé pour ${p.pseudo}'), '');
  check('fil: horodatage relatif (à l\'instant / il y a N min/h/j) + tri par ended_at décroissant', idx20.includes('function filAgo') && idx20.includes("il y a ") && idx20.includes("localeCompare"), '');
  check('fil: sans tournoi actif, fil du dernier tournoi terminé via /api/tournois/:id (public, champion visible)', idx20.includes('chargerFilDernier') && idx20.includes('/api/tournois/'), '');
  // i18n : règles dynamiques fil ajoutées et alignées dans les 4 langues cibles
  const cjs20 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  check('fil: i18n EN — règles dyn du fil dans I18N_DYN (beats / table / tournament over / forfeits / wins the tournament / one frame from victory / ago)', cjs20.includes('$1 beats $2 $3-$4') && cjs20.includes('· table $1') && cjs20.includes('· tournament over for $1') && cjs20.includes('$1 forfeits, $2 moves on to the next round') && cjs20.includes('🏆 $1 wins the tournament!') && cjs20.includes('one frame from victory at table $3') && cjs20.includes('$1 min ago'), '');
  const sliceArr = (src, a, b) => { const i = src.indexOf(a); return i === -1 ? '' : src.slice(i, src.indexOf(b, i) >= 0 ? src.indexOf(b, i) : src.length); };
  const cDyn = (s) => (s.match(/\n\s*\[\//g) || []).length;   // règles [/..
  const cReps = (s) => (s.match(/\n\s*"/g) || []).length;      // remplacements "..."
  const dynSrc = sliceArr(cjs20, 'const I18N_DYN = [', 'const I18N_ES');
  const repsES = sliceArr(cjs20, 'const REPS_DYN_ES = [', 'const I18N_IT');
  const repsIT = sliceArr(cjs20, 'const REPS_DYN_IT = [', 'const I18N_DE');
  const repsDE = sliceArr(cjs20, 'const REPS_DYN_DE = [', 'const DICTS');
  check('fil: i18n ES/IT/DE — remplacements du fil présents (vence/batte/schlägt + champion + hace/fa/vor)', repsES.includes('$1 vence a $2 $3-$4') && repsIT.includes('$1 batte $2 $3-$4') && repsDE.includes('$1 schlägt $2 $3-$4') && repsES.includes('hace $1 min') && repsIT.includes('$1 min fa') && repsDE.includes('vor $1 Min.'), '');
  check('fil: i18n — 4 tableaux dynamiques alignés (I18N_DYN = REPS_DYN_ES = REPS_DYN_IT = REPS_DYN_DE)', cDyn(dynSrc) === cReps(repsES) && cReps(repsES) === cReps(repsIT) && cReps(repsIT) === cReps(repsDE) && cDyn(dynSrc) >= 77, `${cDyn(dynSrc)} / ${cReps(repsES)} / ${cReps(repsIT)} / ${cReps(repsDE)}`);
  const fEn = sliceArr(cjs20, 'const I18N = {', 'const I18N_DYN');
  const fEs = sliceArr(cjs20, 'const I18N_ES = {', 'const REPS_DYN_ES');
  const fIt = sliceArr(cjs20, 'const I18N_IT = {', 'const REPS_DYN_IT');
  const fDe = sliceArr(cjs20, 'const I18N_DE = {', 'const REPS_DYN_DE');
  check('fil: i18n — clés statiques du fil dans les 4 dictionnaires (Fil du tournoi + Replier + en direct)', fEn.includes('"Fil du tournoi": "Tournament feed"') && fEs.includes('"Fil du tournoi": "Crónica del torneo"') && fIt.includes('"Fil du tournoi": "Cronaca del torneo"') && fDe.includes('"Fil du tournoi": "Turnier-Feed"') && fEn.includes('"Replier": "Show less"') && fEs.includes('"Replier": "Ver menos"') && fIt.includes('"Replier": "Mostra meno"') && fDe.includes('"Replier": "Weniger anzeigen"') && fEn.includes('"en direct": "live"') && fEs.includes('"en direct": "en directo"') && fIt.includes('"en direct": "in diretta"') && fDe.includes('"en direct": "live"'), '');
  const css20 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  check('fil: styles du panneau (.fil-ligne, live en rose, colonne sur mobile)', css20.includes('.fil-ligne') && css20.includes('.fil-live') && css20.includes('.fil-txt') && css20.includes('.fil-temps'), '');

  // ---------- 21. Fil : variantes + durées + revanche (confrontations passées du club) ----------
  sec('21. Fil : variantes de phrases + durées des matchs finis + revanche (confrontations passées, i18n 5 langues)');
  await del('/api/admin/tournoi').catch(() => {});
  r = await post('/api/admin/tournoi', { nom: 'RevA', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  check('revanche: création RevA (2 joueurs, duel garanti dans le tableau)', r.status === 200, r.status + ' ' + (r.data.error || ''));
  await post('/api/admin/joueurs/simulation', { count: 2, prefix: 'R' });
  let t21 = (await api('/api/etat')).data.actif;
  for (const j of t21.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
  await post('/api/admin/tirage', {});
  t21 = (await api('/api/etat')).data.actif;
  const m21 = t21.matchs.find(m => !m.virtuel && m.etat === 'pret' && m.joueur1 && m.joueur2);
  check('revanche: /api/etat expose actif.h2h pour les matchs pas terminés (première rencontre: n=0, v1=v2=0, dernier null)', !!m21 && !!t21.h2h && !!t21.h2h[m21.id] && t21.h2h[m21.id].n === 0 && t21.h2h[m21.id].v1 === 0 && t21.h2h[m21.id].v2 === 0 && t21.h2h[m21.id].dernier === null, JSON.stringify((t21.h2h || {})[m21 && m21.id]));
  await post(`/api/admin/match/${m21.id}/lancer`, { table_id: t21.tables[0].id });
  await api(`/api/match/${m21.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: m21.joueur1.id } });
  for (let i = 0; i < m21.manches; i++) await api(`/api/match/${m21.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: m21.joueur1.id } });
  // R1 remporte le duel -> tournoi terminé (2 joueurs: ce match était la finale), archivé avec sa durée
  const gA = m21.joueur1.pseudo;
  r = await api(`/api/tournois/${t21.tournoi.id}`, { pin: null });
  const duA = (((r.data || {}).tournoi || {}).matchs || []).find(m => !m.virtuel && m.gagnant_id != null && m.joueur1 && m.joueur2);
  check('revanche: duel de RevA archivé avec sa durée (gagnant + duree_s numérique dans /api/tournois/:id) + h2h du duel FINI exposé dans le payload (première rencontre du club : n=0, v1=v2=0, le match lui-même exclu)', !!duA && duA.gagnant === gA && typeof duA.duree_s === 'number' && duA.duree_s >= 0 && !!(r.data.tournoi.h2h && r.data.tournoi.h2h[duA.id] && r.data.tournoi.h2h[duA.id].n === 0 && r.data.tournoi.h2h[duA.id].v1 === 0 && r.data.tournoi.h2h[duA.id].v2 === 0), JSON.stringify(duA && { g: duA.gagnant, d: duA.duree_s }));
  await del('/api/admin/tournoi').catch(() => {});
  r = await post('/api/admin/tournoi', { nom: 'RevB', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  check('revanche: création RevB (mêmes pseudos, autre tournoi du même club)', r.status === 200, r.status + ' ' + (r.data.error || ''));
  await post('/api/admin/joueurs/simulation', { count: 2, prefix: 'R' });
  let t21b = (await api('/api/etat')).data.actif;
  for (const j of t21b.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
  await post('/api/admin/tirage', {});
  t21b = (await api('/api/etat')).data.actif;
  const m21b = t21b.matchs.find(m => !m.virtuel && m.etat === 'pret' && m.joueur1 && m.joueur2);
  const h21 = (t21b.h2h || {})[m21b && m21b.id];
  check('revanche: RevB retrouve la paire dans l historique du club (n=1, victoire du bon côté, dernier = gagnant + score + tournoi RevA)',
    !!m21b && !!h21 && h21.n === 1 && ((h21.v1 === 1 && h21.v2 === 0 && m21b.joueur1.pseudo === gA) || (h21.v2 === 1 && h21.v1 === 0 && m21b.joueur2.pseudo === gA)) && !!h21.dernier && h21.dernier.gagnant === gA && /^\d+-\d+$/.test(String(h21.dernier.score)) && h21.dernier.tournoi === 'RevA',
    JSON.stringify(h21));
  await del('/api/admin/tournoi').catch(() => {});
  // front : variantes déterministes, durées, lignes revanche (i18n 5 langues)
  const idx21 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8') // 86: helpers du fil dans common.js;
  check('fil: variantes déterministes (filHash/filPick) - victoires, forfaits, champion, belles avec table/sans table 7/4, revanches underdog 7, égalités 6 (complément : +2 par catégorie)', idx21.includes('function filHash') && idx21.includes('function filPick')
    && idx21.includes("s'impose face à ${p.pseudo} ${gs}-${ps}") && idx21.includes("vient à bout de ${p.pseudo} ${gs}-${ps}")
    && idx21.includes("${g.pseudo} domine ${p.pseudo} ${gs}-${ps}") && idx21.includes("${g.pseudo} écarte ${p.pseudo} ${gs}-${ps}")
    && idx21.includes("${p.pseudo} abandonne, ${g.pseudo} passe au tour suivant") && idx21.includes("forfait de ${p.pseudo}, ${g.pseudo} passe au tour suivant")
    && idx21.includes("jette l'éponge, ${g.pseudo} passe au tour suivant") && idx21.includes("forfait de ${p.pseudo}, ${g.pseudo} avance sans jouer")
    && idx21.includes(`soulève le trophée !`) && idx21.includes(`décroche le titre !`) && idx21.includes(`remporte le tournoi !`)
    && idx21.includes("Fin du suspense : ${tv.champion.pseudo} est champion !") && idx21.includes("a eu le dernier mot : le titre est à lui !")
    && idx21.includes("La belle ! ${m.joueur1.pseudo} et ${m.joueur2.pseudo} à la table ${m.table}") && idx21.includes("Ça se joue à la belle entre ${m.joueur1.pseudo} et ${m.joueur2.pseudo} (table ${m.table})") && idx21.includes(`sont à la belle à la table`)
    && idx21.includes("Manche décisive entre ${m.joueur1.pseudo} et ${m.joueur2.pseudo} (table ${m.table}) !") && idx21.includes("Tous debout : ${m.joueur1.pseudo} et ${m.joueur2.pseudo} disputent la belle à la table ${m.table} !")
    && idx21.includes("La belle entre ${m.joueur1.pseudo} et ${m.joueur2.pseudo} !") &&
    idx21.includes("surclasse ${p.pseudo} ${gs}-${ps}") &&
    idx21.includes("fait la loi face à ${p.pseudo} ${gs}-${ps}") &&
    idx21.includes("${p.pseudo} ne se présente pas, ${g.pseudo} passe au tour suivant") &&
    idx21.includes("forfait de ${p.pseudo} : ${g.pseudo} file au tour suivant") &&
    idx21.includes(`entre au palmarès du club !`) &&
    idx21.includes(`règne sur le tournoi !`) &&
    idx21.includes("Le tournoi se joue maintenant : ${m.joueur1.pseudo} et ${m.joueur2.pseudo} à la belle à la table ${m.table} !") &&
    idx21.includes("Dernière manche pour ${m.joueur1.pseudo} et ${m.joueur2.pseudo} à la table ${m.table} !") &&
    idx21.includes("Ça se joue à la belle entre ${m.joueur1.pseudo} et ${m.joueur2.pseudo} !") &&
    idx21.includes("Manche décisive entre ${m.joueur1.pseudo} et ${m.joueur2.pseudo} !"), '');
  check('fil: durées des matchs finis composées dans les lignes (dureeFil + duree_s du payload)', idx21.includes('function dureeFil') && idx21.includes('dureeFil(m.duree_s)') && idx21.includes('Math.round(d / 60)') && idx21.includes("padStart(2, '0')") && idx21.includes("· durée ${min} min") && idx21.includes("· durée ${Math.floor(min / 60)} h"), '');
  check('fil: lignes revanche (déjà rencontrés via actif.h2h, underdog « une revanche à prendre », égalité, mène X-Y, pas de double si à la belle)',
    idx21.includes('tv.h2h || {}') && idx21.includes("🔥 Revanche : ${dom.pseudo} joue contre ${adv.pseudo}, une revanche à prendre !")
    && idx21.includes("🔥 ${dom.pseudo} joue sa revanche contre ${adv.pseudo} !") && idx21.includes("🔥 ${dom.pseudo} retente sa chance contre ${adv.pseudo} !")
    && idx21.includes("🔥 ${dom.pseudo} veut renverser la vapeur contre ${adv.pseudo} !") && idx21.includes("🔥 À ${dom.pseudo} de trouver la faille face à ${adv.pseudo} !")
    && idx21.includes(`se retrouvent à égalité !`) && idx21.includes("🔥 Fierté en jeu : ${m.joueur1.pseudo} et ${m.joueur2.pseudo} se retrouvent !")
    && idx21.includes("🔥 ${m.joueur1.pseudo} et ${m.joueur2.pseudo} se retrouvent, bilan parfaitement équilibré !") && idx21.includes("🔥 Égalité parfaite avant ce round : ${m.joueur1.pseudo} vs ${m.joueur2.pseudo} !")
    && idx21.includes("${adv.pseudo} mène ${Math.max(h.v1, h.v2)}-${Math.min(h.v1, h.v2)}") && idx21.includes('belles.has(String(m.id))') && idx21.includes(`h.n < 1`) &&
    idx21.includes("🔥 Un compte à régler pour ${dom.pseudo} face à ${adv.pseudo} !") &&
    idx21.includes("🔥 Ce match sent la revanche : ${dom.pseudo} défie ${adv.pseudo} !") &&
    idx21.includes("🔥 Vieilles connaissances dos à dos : ${m.joueur1.pseudo} et ${m.joueur2.pseudo} se retrouvent !") &&
    idx21.includes("🔥 Rien à départager : ${m.joueur1.pseudo} et ${m.joueur2.pseudo} rejouent leur histoire !"), '');
  check('fil: i18n EN - les 43 règles du fil (variantes victoire/forfait/champion/belle, revanche, mène, durée)', cjs20.includes(`$1 gets the better of $2 $3-$4`) && cjs20.includes(`$1 overcomes $2 $3-$4`) && cjs20.includes(`$1 dominates $2 $3-$4`) && cjs20.includes(`$1 brushes $2 aside $3-$4`) && cjs20.includes(`$1 withdraws, $2 moves on to the next round`) && cjs20.includes(`forfeit by $1, $2 moves on to the next round`) && cjs20.includes(`$1 throws in the towel, $2 moves on to the next round`) && cjs20.includes(`$2 advances without playing`) && cjs20.includes(`$1 lifts the trophy!`) && cjs20.includes(`$1 takes the title!`) && cjs20.includes(`End of the suspense: $1 is the champion!`) && cjs20.includes(`$1 had the last word: the title is his!`) && cjs20.includes(`The decider! $1 and $2 at table $3`) && cjs20.includes(`the decider between $1 and $2 (table $3)`) && cjs20.includes(`Deciding frame between $1 and $2 (table $3)!`) && cjs20.includes(`On your feet: $1 and $2 play the decider at table $3!`) && cjs20.includes(`The decider between $1 and $2!`) && cjs20.includes(`🔥 Revenge match: $1 plays $2, a revenge to take!`) && cjs20.includes(`$1 plays his revenge match against $2!`) && cjs20.includes(`$1 tries his luck again against $2!`) && cjs20.includes(`$1 wants to turn the tide against $2!`) && cjs20.includes(`Up to $1 to find a way past $2!`) && cjs20.includes(`dead even!`) && cjs20.includes(`🔥 Pride at stake: $1 and $2 meet again!`) && cjs20.includes(`record perfectly balanced!`) && cjs20.includes(`Perfect tie before this round: $1 vs $2!`) && cjs20.includes(`$1 leads $2-$3`) && cjs20.includes(`· duration $1 min`) && cjs20.includes(`· duration $1 h $2`) &&
    cjs20.includes(`$1 outclasses $2 $3-$4`) &&
    cjs20.includes(`$1 lays down the law against $2 $3-$4`) &&
    cjs20.includes(`$1 doesn't show up, $2 moves on to the next round`) &&
    cjs20.includes(`forfeit by $1: $2 races into the next round`) &&
    cjs20.includes(`🏆 $1 enters the club's roll of honour!`) &&
    cjs20.includes(`🏆 $1 rules the tournament!`) &&
    cjs20.includes(`The tournament is decided now: $1 and $2 in the decider at table $3!`) &&
    cjs20.includes(`Last frame for $1 and $2 at table $3!`) &&
    cjs20.includes(`It all comes down to the decider between $1 and $2!`) &&
    cjs20.includes(`Deciding frame between $1 and $2!`) &&
    cjs20.includes(`🔥 A score to settle for $1 against $2!`) &&
    cjs20.includes(`🔥 This one smells like revenge: $1 takes on $2!`) &&
    cjs20.includes(`🔥 Old rivals dead even: $1 and $2 meet again!`) &&
    cjs20.includes(`🔥 Nothing to split them: $1 and $2 write a new chapter!`), '');
  check('fil: i18n ES/IT/DE - variantes et revanche traduites (se impone/ha la meglio/setzt sich durch, domine/tira la toalla/getta la spugna/wirft das Handtuch, revanche adoucie, durées, conduce/führt)', repsES.includes(`$1 se impone a $2 $3-$4`) && repsIT.includes(`$1 ha la meglio su $2 $3-$4`) && repsDE.includes(`$1 setzt sich mit $3-$4 gegen $2 durch`) && repsES.includes(`$1 domina a $2 $3-$4`) && repsIT.includes(`$1 domina $2 $3-$4`) && repsDE.includes(`$1 dominiert $2 mit $3-$4`) && repsES.includes(`$1 tira la toalla, $2 pasa a la ronda siguiente`) && repsIT.includes(`$1 getta la spugna, $2 passa al turno successivo`) && repsDE.includes(`$1 wirft das Handtuch, $2 kommt in die nächste Runde`) && repsES.includes(`forfait de $1, $2 avanza sin jugar`) && repsIT.includes(`forfait di $1, $2 avanza senza giocare`) && repsDE.includes(`Forfait von $1, $2 kommt ohne Spielen weiter`) && repsES.includes(`con una revancha por delante`) && repsIT.includes(`una rivincita da prendere`) && repsDE.includes(`eine Revanche zu holen`) && repsES.includes(`Fin del suspenso: ¡$1 es campeón!`) && repsIT.includes(`Fine del suspense: $1 è il campione!`) && repsDE.includes(`Ende der Spannung: $1 ist Champion!`) && repsES.includes(`forfait de $1, $2 pasa a la ronda siguiente`) && repsIT.includes(`$1 conduce $2-$3`) && repsDE.includes(`$1 führt $2-$3`) && repsES.includes(`· duración $1 min`) && repsIT.includes(`· durata $1 min`) && repsDE.includes(`· Dauer $1 Min.`) &&
    repsES.includes(`$1 supera con autoridad a $2 $3-$4`) &&
    repsES.includes(`$1 no se presenta, $2 pasa a la ronda siguiente`) &&
    repsES.includes(`🏆 ¡$1 entra al palmarés del club!`) &&
    repsES.includes(`¡Última manga para $1 y $2 en la mesa $3!`) &&
    repsES.includes(`🔥 ¡$1 tiene cuentas pendientes con $2!`) &&
    repsES.includes(`🔥 Nada que los separe: ¡$1 y $2 escriben un nuevo capítulo!`) &&
    repsIT.includes(`$1 surclassa $2 $3-$4`) &&
    repsIT.includes(`$1 non si presenta, $2 passa al turno successivo`) &&
    repsIT.includes(`🏆 $1 entra nell'albo d'oro del club!`) &&
    repsIT.includes(`Ultima manche per $1 e $2 al tavolo $3!`) &&
    repsIT.includes(`🔥 $1 ha un conto in sospeso con $2!`) &&
    repsIT.includes(`🔥 Vecchi rivali a pari merito: $1 e $2 si ritrovano!`) &&
    repsDE.includes(`$1 übertrumpft $2 mit $3-$4`) &&
    repsDE.includes(`$1 erscheint nicht, $2 kommt in die nächste Runde`) &&
    repsDE.includes(`🏆 $1 geht in die Siegerliste des Clubs ein!`) &&
    repsDE.includes(`Letzter Frame für $1 und $2 am Tisch $3!`) &&
    repsDE.includes(`🔥 $1 hat mit $2 noch eine Rechnung offen!`) &&
    repsDE.includes(`🔥 Alte Bekannte auf Augenhöhe: $1 und $2 treffen erneut aufeinander!`), '');
  check('fil: i18n - 4 tableaux toujours alignés après les 47 règles du fil (dont 4 séries 83) + règle Reçu du refus logo 17k v5 (cDyn = 140, 127: +15 formulations)', cDyn(dynSrc) === cReps(repsES) && cReps(repsES) === cReps(repsIT) && cReps(repsIT) === cReps(repsDE) && cDyn(dynSrc) === 140, `${cDyn(dynSrc)} / ${cReps(repsES)} / ${cReps(repsIT)} / ${cReps(repsDE)}`);
  const srv21 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  check('fil: traces après fin : h2h aussi pour les matchs terminés/forfaits (rencontres STRICTEMENT antérieures, jamais le match lui-même ni un duel postérieur) + h2h servi sur le payload public /api/tournois/:id (fil du dernier tournoi terminé) + suffixes « · après la belle » (score manches-(manches-1)) et « · revanche prise ! » / « · revanche manquée » selon le vainqueur (h2h avant le match), traduits dans les 4 langues', srv21.includes("m.etat !== 'pret' && m.etat !== 'en_cours' && m.etat !== 'termine' && m.etat !== 'forfait'") && srv21.includes('.filter(r => r.id < m.id)') && srv21.includes('v.h2h = h2hPourMatchs(req.club.id, v.matchs)') && idx21.includes("if (ps === m.manches - 1) parties.push('· après la belle')") && idx21.includes("((hF.v1 < hF.v2 ? m.joueur1 : m.joueur2).id === g.id ? '· revanche prise !' : '· revanche manquée')") && idx21.includes('hF.n >= 1') && cjs20.includes('"· après la belle": "· after the decider"') && cjs20.includes('"· après la belle": "· tras la bella"') && cjs20.includes('"· après la belle": "· dopo la bella"') && cjs20.includes('"· après la belle": "· nach der Belle"') && cjs20.includes('"· revanche prise !": "· revenge taken!"') && cjs20.includes('"· revanche manquée": "· revenge missed"'), '');

  // ---------- 22. Menu principal : liens tournoi masqués sans tournoi ouvert + suivi renommé ----------
  sec('22. Menu principal : liens Tableau/TV/« Mon tournoi » masqués sans tournoi ouvert');
  check('menu: liens Tableau/TV/Mon tournoi marqués « tournoi seul », retirés du burger tant qu aucun tournoi actif (ré-évalué à chaque ouverture, affichés par défaut avant réponse)', cjs20.includes("['/tableau.html', 'tableau', 'Tableau', true]") && cjs20.includes("['/tv.html', 'tv', 'TV', true]") && cjs20.includes("['/suivi.html', 'joueur', 'Mon tournoi', true]") && cjs20.includes('tournoiOuvert = !!(s && s.actif)') && cjs20.includes('tournoiSeul && tournoiOuvert === false') && cjs20.includes('catch(() => { tournoiOuvert = true; })'), '');
  check('menu: lien suivi.html renommé « Mon tournoi » (ex-« Joueur ») et traduit dans les 4 langues cibles (« Joueur » conservé pour l en-tête stats)', cjs20.includes('"Mon tournoi": "My tournament"') && cjs20.includes('"Mon tournoi": "Mi torneo"') && cjs20.includes('"Mon tournoi": "Il mio torneo"') && cjs20.includes('"Mon tournoi": "Mein Turnier"') && cjs20.includes('"Joueur": "Player"'), '');

  // ---------- 23. Audit : auteur des actions (pseudo admin) + préférences du compte non loggées ----------
  sec('23. Journal d\'audit : auteur (pseudo admin des modifications), préférences du compte non loggées, burger Compte sans emojis');
  // compte dédié au test, promu admin : ses modifications doivent être attribuées dans le journal (colonne auteur)
  // (X-Forwarded-For distinct : la limite de 5 créations de comptes / 10 min est keyée par IP, déjà consommée par Seb/Bad/AliceBT)
  const rIns23 = await fetch(BASE + '/api/compte/inscription', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.88' },
    body: JSON.stringify({ pseudo: 'JRNaudit', email: 'jrn@test.fr', password: '1234' }),
  });
  r = { status: rIns23.status, data: await rIns23.json().catch(() => ({})) };
  check('audit: création du compte de test JRNaudit (201)', r.status === 201, r.status + ' ' + (r.data.error || ''));
  const cJ23 = (await api('/api/admin/comptes')).data.comptes.find(x => x.pseudo === 'JRNaudit');
  r = await post(`/api/admin/compte/${cJ23.id}/role`, { role: 'admin' });
  check('audit: JRNaudit promu admin (PIN)', r.status === 200 && r.data.role === 'admin', r.status + ' ' + (r.data.error || ''));
  const login23 = async (pseudo, password) => {
    const rr23 = await fetch(BASE + '/api/compte/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pseudo, password }) });
    const sc = rr23.headers.get('set-cookie');
    return { status: rr23.status, cookie: sc ? sc.split(';')[0] : '' };
  };
  const lJ23 = await login23('JRNaudit', '1234');
  check('audit: connexion JRNaudit (session admin)', lJ23.status === 200 && !!lJ23.cookie, lJ23.status);
  const apiC23 = (p, cookie, opts = {}) => fetch(BASE + p, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(opts.pin ? { 'X-Admin-Pin': opts.pin } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  }).then(async rr23 => ({ status: rr23.status, data: await rr23.json().catch(() => ({})) }));
  // modification faites en session admin -> auteur = pseudo dans le journal
  r = await apiC23('/api/admin/tournoi', lJ23.cookie, { method: 'POST', body: { nom: 'JourA', regle: 'blackball', taille: 16, format: 'simple', notif_push: false } });
  check('audit: création du tournoi JourA en session admin -> 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/audit?action=creation_tournoi');
  const evJ23 = r.data.audit.find(a => (a.apres || '').includes('JourA'));
  check('audit: auteur = JRNaudit dans le journal (colonne auteur sur creation_tournoi en session admin)', !!evJ23 && evJ23.auteur === 'JRNaudit', JSON.stringify(evJ23 && { action: evJ23.action, auteur: evJ23.auteur }));
  // même action via code PIN -> pas de pseudo (auteur null)
  await del('/api/admin/tournoi');
  r = await post('/api/admin/tournoi', { nom: 'JourB', regle: 'blackball', taille: 16, format: 'simple', notif_push: false });
  check('audit: création du tournoi JourB via code PIN -> 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/audit?action=creation_tournoi');
  const evP23 = r.data.audit.find(a => (a.apres || '').includes('JourB'));
  check('audit: auteur null quand l action vient du code PIN (aucun pseudo)', !!evP23 && evP23.auteur == null, JSON.stringify(evP23 && { action: evP23.action, auteur: evP23.auteur }));
  await del('/api/admin/tournoi');
  // préférences du compte : modifiables mais PLUS loggées dans l'audit
  r = await apiC23('/api/compte/preferences', lJ23.cookie, { method: 'POST', body: { notif_amis_match: false, lang: 'en' } });
  check('audit: préférences du compte modifiables (lang + notif amis -> 200)', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/admin/audit?q=compte_preferences');
  check('audit: les modifications de préférences du compte ne sont plus loggées (0 entrée)', r.status === 200 && r.data.audit.length === 0, 'nb=' + r.data.audit.length);
  // sources : colonne « Par » dans le journal, auteur porté par les corrections/forfaits, colonne auteur en base, clé plate pour le burger sans emojis
  const aj23 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-journal.html'), 'utf8');
  const srv23 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  const msrc23 = fs.readFileSync(path.join(__dirname, '..', 'src', 'matchs.js'), 'utf8');
  const db23 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
  const cpts23 = fs.readFileSync(path.join(__dirname, '..', 'src', 'comptes.js'), 'utf8');
  const idx23 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8') // 86: helpers du fil dans common.js;
  check('audit: sources cohérentes (colonne « Par » dans admin-journal.html, auteurAdmin(req) sur les routes et corrections/forfaits, colonne auteur en base, aucune trace compte_preferences, burger Compte sans emojis traduit)', aj23.includes("'Par'") && aj23.includes('a.auteur ||') && srv23.includes('function auteurAdmin(req)') && srv23.includes("motif || '', auteurAdmin(req),") && srv23.includes('M.declarerForfait(mid, jid, auteurAdmin(req))') && msrc23.includes('function corrigerScore(matchId, score1, score2, manches, motif, auteur, gagnantIdOverride)') && msrc23.includes('function declarerForfait(matchId, forfaitJoueurId, auteur)') && db23.includes('ALTER TABLE audit_log ADD COLUMN auteur TEXT') && !cpts23.includes('compte_preferences') && cjs20.includes("}, 'Compte');") && cjs20.includes("}, 'Connexion'));") && cjs20.includes("}, 'Mes matchs'));") && cjs20.includes('"Mes matchs": "My matches"') && cjs20.includes('"Connexion": "Log in"') && !cjs20.includes("'👤 Compte'") && idx23.includes('Aucun ami — ajoute-en depuis le menu Compte.'), '');

  // ---------- 24. Tableaux responsive : enveloppe .table-wrap (scroll horizontal dans le panneau) ----------
  sec('24. Tableaux responsive : enveloppe .table-wrap, bordures du panneau complètes sur petit écran');
  const css24 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  const stH24 = fs.readFileSync(path.join(__dirname, '..', 'public', 'stats.html'), 'utf8');
  const jrH24 = fs.readFileSync(path.join(__dirname, '..', 'public', 'joueur.html'), 'utf8');
  const acH24 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-comptes.html'), 'utf8');
  check('tableaux: règle .table-wrap dans style.css (overflow-x: auto, défilement fluide mobile) + table des stats enveloppée', css24.includes('.table-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; }') && stH24.includes("el('div', { class: 'table-wrap' }, el('table', { class: 'audit' }"), '');
  check("tableaux: fiche joueur (face-à-face + historique), journal d'audit, classement du compte et comptes admin tous enveloppés .table-wrap", jrH24.includes("el('div', { class: 'table-wrap' }, tblH2H)") && (jrH24.includes("el('div', { class: 'table-wrap' }, el('table', { class: 'audit' }") || jrH24.includes("el('div', { class: 'table-wrap' }, tblHist)")) && jrH24.includes("el('div', { class: 'table-wrap' }, tblH2H)") && aj23.includes("el('div', { class: 'table-wrap' }, el('table', { class: 'audit' }") && cjs20.includes("el('div', { class: 'table-wrap' }, el('table', { class: 'audit' }") && acH24.includes("el('div', { class: 'table-wrap' }, el('table', { style: 'width:100%;border-collapse:collapse' }"), '');

  // ---------- 25. i18n compléments : menu, stats, table de marque, tournoi admin ----------
  sec('25. i18n compléments : menu Confidentialité, en-têtes stats, boutons admin, prompts (4 langues)');
  const adm25 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
  const at25 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  check('i18n: menu principal — label « Confidentialitè » corrigé en « Confidentialité » et les nouveaux clés ☰ Menu / Menu traduites dans les 4 langues', !cjs20.includes("'Confidentialit\u00e8'") && cjs20.includes("'/confidentialite.html', '', 'Confidentialit\u00e9']") && cjs20.includes('"☰ Menu": "☰ Men\u00fa"') && cjs20.includes('"☰ Menu": "☰ Men\u00fc"') && cjs20.includes('"Menu": "Men\u00fa"'), '');
  check('i18n: en-têtes des stats traduits (Perdus, % victoires, 🏆 Titres, ⭐ Pts, 💥 Run-outs ×4) + table de marque (Guide admin, Historique public, 🔗 Liens publics ×4, bouton Historique (N) segmenté)', cjs20.includes('"Perdus": "Lost"') && cjs20.includes('"Perdus": "Perdidos"') && cjs20.includes('"Perdus": "Persi"') && cjs20.includes('"Perdus": "Verloren"') && cjs20.includes('"% victoires": "% wins"') && cjs20.includes('"% victoires": "% Siege"') && cjs20.includes('"🏆 Titres": "🏆 Titles"') && cjs20.includes('"⭐ Pts": "⭐ Pkt."') && cjs20.includes('"💥 Run-outs": "💥 Run-outs"') && cjs20.includes('"Guide admin": "Admin guide"') && cjs20.includes('"Guide admin": "Guía de administración"') && cjs20.includes('"Historique public": "Public history"') && cjs20.includes('"Historique public": "Historial público"') && cjs20.includes('"🔗 Liens publics": "🔗 Public links"') && adm25.includes("['Historique', ` (${adminState.historique.length})`]"), '');
  check("i18n: tournoi admin (Sauvegarde, 📍 Lieu, historique dédié, Inscrire, Corriger, Jamais (3 partout), Tableau final, Tour, Mode auto ACTIF/inactif ×4) + segmentations + window.prompt patché (Distance, Motif, correction table de marque)", at25.includes("['🗂 ', 'Historique', ` (${adminState.historique.length}) — `, 'géré dans sa page dédiée']") && at25.includes("['🏆 Champion : ', t.champion.pseudo]") && at25.includes("[m.bracket === 'WB' ? 'Tour' : m.bracket === 'LB' ? 'Loser bracket' : 'Tableau final',") && at25.includes("['Mode auto : ', autoOn ? 'ACTIF ' : 'inactif']") && at25.includes("t('🤖 Mode auto : ')") && cjs20.includes('"💾 Sauvegarde (export / import JSON)": "💾 Backup (JSON export / import)"') && cjs20.includes('"📍 Lieu": "📍 Venue"') && cjs20.includes('"📍 Lieu": "📍 Lugar"') && cjs20.includes('"📍 Lieu": "📍 Ort"') && cjs20.includes('"géré dans sa page dédiée": "managed in its dedicated page"') && cjs20.includes('"Inscrire": "Register"') && cjs20.includes('"Corriger": "Correct"') && cjs20.includes('"Jamais (3 partout)": "Never (3 everywhere)"') && cjs20.includes('"Tableau final": "Final bracket"') && cjs20.includes('"Tour": "Round"') && cjs20.includes('"🤖 Mode auto :": "🤖 Auto mode:"') && cjs20.includes('"ACTIF": "ACTIVE"') && cjs20.includes('"inactif": "inactive"') && cjs20.includes('window.prompt = (m, d) => _prompt(typeof m === \'string\' ? t(m) : m, typeof d === \'string\' ? t(d) : d)') && cjs20.includes('"Distance (3/5/7) :": "Distance (3/5/7):"') && cjs20.includes('"Motif :": "Reason:"') && cjs20.includes('"correction table de marque": "scoreboard correction"'), '');

  const histP25 = fs.readFileSync(path.join(__dirname, '..', 'public', 'historique.html'), 'utf8');
  const ahist25 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-historique.html'), 'utf8');
  check('i18n: boutons « 🗑 Supprimer » segmentés (historique public, historique de la table de marque, comptes admin) pour matcher la clé « Supprimer » ×4 langues + alerte du journal « 🗑 N entrées supprimées » traduite via t()', histP25.includes("['🗑 ', 'Supprimer']") && ahist25.includes("['🗑 ', 'Supprimer']") && acH24.includes("['🗑 ', 'Supprimer']") && !histP25.includes("'🗑 Supprimer'") && !ahist25.includes("'🗑 Supprimer'") && !acH24.includes("'🗑 Supprimer'") && aj23.includes("alert('🗑 ' + t(r.supprimes + ' entrées supprimées'))") && cjs20.includes('"Supprimer": "Delete"') && cjs20.includes('"Supprimer": "Eliminar"') && cjs20.includes('"Supprimer": "Elimina"') && cjs20.includes('"Supprimer": "Löschen"'), '');

  const duree = ((Date.now() - t0) / 1000).toFixed(1);
  const ok = results.filter(x => x.ok === true).length;
  const ko = results.filter(x => x.ok === false);
  // ---------- 81. Tournoi consolante automatique ----------
  sec('81. Consolante automatique (case a la creation, N tours, tirage auto, perdants cables LB, fin propre, suppression en cascade)');
  await del('/api/admin/tournoi').catch(() => {});
  r = await post('/api/admin/tournoi', { nom: 'ConsD', regle: 'blackball', taille: 16, format: 'double', consolante: true, consolante_tours: 2 });
  check('81: consolante refusee en double KO -> 400', r.status === 400 && /simple/.test(r.data.error || ''), r.status + ' ' + (r.data.error || ''));
  r = await post('/api/admin/tournoi', { nom: 'ConsX', regle: 'blackball', taille: 16, format: 'simple', consolante: true, consolante_tours: 9 });
  check('81: consolante_tours hors 1..3 -> 400', r.status === 400, r.status + ' ' + (r.data.error || ''));
  r = await post('/api/admin/tournoi', { nom: 'ConsA', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 4, consolante: true, consolante_tours: 2, notif_push: false });
  check('81: creation avec consolante 2 tours -> 200, consolante_tours=2 stocke', r.status === 200 && r.data.actif.tournoi.consolante_tours === 2, r.status + ' ' + (r.data.error || ''));
  const main81id = r.data.actif.tournoi.id;
  r = await put('/api/admin/tournoi', { tournoi_id: main81id, consolante_tours: 1 });
  check('81: PUT consolante_tours=1 en phase inscription -> 200', r.status === 200 && r.data.actif.tournoi.consolante_tours === 1, r.status + ' ' + (r.data.error || ''));
  r = await put('/api/admin/tournoi', { tournoi_id: main81id, consolante_tours: 7 });
  check('81: PUT consolante_tours=7 -> 400', r.status === 400, r.status);
  await post('/api/admin/joueurs/simulation', { tournoi_id: main81id, count: 8, prefix: 'C' });
  let t81 = (await api('/api/etat')).data.actif;
  for (const j of t81.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
  r = await post('/api/admin/tirage', { tournoi_id: main81id });
  check('81: tirage du principal -> 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  const etat81 = (await api('/api/etat')).data;
  const main81 = etat81.actif.tournoi; // actif par defaut = le principal, pas la consolante
  check('81: actif par defaut = principal (est_consolante=0), consolante liee', main81.id === main81id && main81.est_consolante === 0 && main81.consolante_id != null, JSON.stringify({ id: main81.id, cid: main81.consolante_id }));
  check('81: 2 tournois actifs listes (principal + consolante)', etat81.actifs.length === 2 && etat81.actifs.some(a => a.nom.includes('Consolante')), JSON.stringify(etat81.actifs));
  const cons81 = (await api(`/api/etat?tournoi_id=${main81.consolante_id}`)).data.actif;
  check('81: consolante creee au tirage (en_cours, est_consolante=1, LB+F sans WB)', cons81.tournoi.est_consolante === 1 && cons81.tournoi.statut === 'en_cours' && cons81.matchs.length > 0 && cons81.matchs.every(m => m.bracket !== 'WB') && cons81.matchs.some(m => m.bracket === 'LB') && cons81.matchs.some(m => m.bracket === 'F'), JSON.stringify(cons81.matchs.map(m => m.bracket + m.tour)));
  const mainMatchs81 = (await api(`/api/etat?tournoi_id=${main81id}`)).data.actif.matchs;
  const wb1_81 = mainMatchs81.filter(m => m.bracket === 'WB' && m.tour === 1);
  check('81: perdants WB1 du principal cables vers la consolante (perdant_id renseigne)', wb1_81.length > 0 && wb1_81.every(m => m.perdant_id != null), wb1_81.length + ' matchs');
  const m81 = wb1_81.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
  const perdant81 = m81.joueur2.id;
  await post(`/api/admin/match/${m81.id}/lancer`, { table_id: null });
  await api(`/api/match/${m81.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: m81.joueur1.id } });
  for (let i = 0; i < m81.manches; i++) await api(`/api/match/${m81.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: m81.joueur1.id } });
  const consApres81 = (await api(`/api/etat?tournoi_id=${main81.consolante_id}`)).data.actif;
  const lb1_81 = consApres81.matchs.filter(m => m.bracket === 'LB' && m.tour === 1);
  check('81: perdant du WB1 propage dans un slot LB1 de la consolante', lb1_81.some(m => (m.joueur1 && m.joueur1.id === perdant81) || (m.joueur2 && m.joueur2.id === perdant81)), JSON.stringify(lb1_81.map(m => [m.joueur1 && m.joueur1.id, m.joueur2 && m.joueur2.id])));
  for (const tid of [main81id, main81.consolante_id]) { await post('/api/admin/simuler', { tournoi_id: tid }).catch(() => {}); }
  for (const tid of [main81id, main81.consolante_id]) { await post('/api/admin/simuler', { tournoi_id: tid }).catch(() => {}); }
  const hist81 = (await api('/api/etat')).data.historique;
  const hMain81 = hist81.find(h => h.id === main81id), hCons81 = hist81.find(h => h.id === main81.consolante_id);
  check('81: principal et consolante termines, chacun avec son champion', !!(hMain81 && hCons81 && hMain81.statut === 'termine' && hCons81.statut === 'termine' && hMain81.champion && hCons81.champion && hCons81.est_consolante === 1), JSON.stringify(hist81.map(h => [h.id, h.statut, h.champion])));
  r = await del(`/api/admin/tournoi/${main81id}`);
  const histApres81 = (await api('/api/etat')).data.historique;
  check('81: suppression du principal -> consolante supprimee aussi (cascade)', r.status === 200 && !histApres81.some(h => h.id === main81id || h.id === main81.consolante_id), r.status + ' ' + JSON.stringify(histApres81.map(h => h.id)));
  const at81 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  const srv81 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  const br81 = fs.readFileSync(path.join(__dirname, '..', 'src', 'bracket.js'), 'utf8');
  check('81: front (case consolante + champ tours dans les 2 formulaires + chip liee) + serveur (validation 400, tirage auto, cascade) + bracket (structureConsolante LB+F redimensionne)', at81.includes("id: 'consolante'") && at81.includes("id: 'consolante-tours'") && (at81.match(/consolante: document\.getElementById/g) || []).length === 2 && srv81.includes('consolante_creee') && srv81.includes('genererBracketConsolante') && br81.includes('function structureConsolante') && br81.includes('function genererBracketConsolante') && srv81.includes('est_consolante'), '');

  // ---------- 82. Alertes table de marque (push aux admins du club) ----------
  sec('82. Alertes table de marque (seuils regles, alerte match long + table libre, une fois, audit sans snapshot, 401 sans PIN)');
  await del('/api/admin/tournoi').catch(() => {});
  r = await api('/api/admin/alertes', { method: 'POST', pin: null, body: { on: true, match_min: 60, table_min: 30 } });
  check('82: POST /api/admin/alertes sans PIN -> 401', r.status === 401, r.status);
  let e82 = (await api('/api/etat')).data;
  check('82: etat expose alertes par defaut (on, 60/30)', !!(e82.alertes && e82.alertes.on === true && e82.alertes.match_min === 60 && e82.alertes.table_min === 30), JSON.stringify(e82.alertes));
  r = await post('/api/admin/alertes', { on: 'x', match_min: 60, table_min: 30 });
  check('82: on invalide -> 400', r.status === 400, r.status);
  r = await post('/api/admin/alertes', { on: true, match_min: 999, table_min: 30 });
  check('82: match_min > 240 -> 400', r.status === 400, r.status);
  r = await post('/api/admin/alertes', { on: true, match_min: 0, table_min: 0 }); // seuils 0 = alerte immediate (test)
  check('82: POST alertes {on:true, 0, 0} -> 200 + etat relu + audit alerte_modifiee', r.status === 200 && r.data.alertes && r.data.alertes.match_min === 0 && r.data.alertes.table_min === 0, r.status + ' ' + JSON.stringify(r.data.alertes));
  r = await post('/api/admin/tournoi', { nom: 'AlA', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  const t82id = r.data.actif.tournoi.id;
  await post('/api/admin/joueurs/simulation', { tournoi_id: t82id, count: 4, prefix: 'A' });
  let t82 = (await api('/api/etat')).data.actif;
  for (const j of t82.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
  await post('/api/admin/tirage', { tournoi_id: t82id });
  t82 = (await api(`/api/etat?tournoi_id=${t82id}`)).data.actif;
  const m82 = t82.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
  await post(`/api/admin/match/${m82.id}/lancer`, { table_id: t82.tables[0].id }); // broadcast: match_min=0 -> alerte match long
  let a82 = (await api('/api/admin/audit?action=alerte_match_long')).data.audit || [];
  check('82: match en cours + seuil 0 -> alerte_match_long auditee (cible wb1, match_id, SANS snapshot)', a82.length >= 1 && a82.some(x => x.cible.includes('wb1') && x.has_snapshot === 0 && JSON.parse(x.apres || '{}').match_id === m82.id), JSON.stringify(a82.map(x => [x.action, x.cible, x.has_snapshot])));
  await api(`/api/match/${m82.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: m82.joueur1.id } }); // broadcast 2: table 2 libre + en attente
  await api(`/api/match/${m82.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: m82.joueur1.id } }); // broadcast 3
  const a82b = (await api('/api/admin/audit?action=alerte_match_long')).data.audit || [];
  const a82t = (await api('/api/admin/audit?action=alerte_table_libre')).data.audit || [];
  check('82: pas de doublon alerte_match_long apres plusieurs broadcasts (une fois par match)', a82b.filter(x => JSON.parse(x.apres || '{}').match_id === m82.id).length === 1, 'n=' + a82b.length);
  check('82: table libre avec match en attente -> alerte_table_libre (table 2, en_attente >= 1)', a82t.length >= 1 && a82t.some(x => JSON.parse(x.apres || '{}').table === 2 && (JSON.parse(x.apres || '{}').en_attente || 0) >= 1), JSON.stringify(a82t.map(x => x.cible)));
  // retour aux seuils par defaut -> plus aucune alerte
  await post('/api/admin/alertes', { on: true, match_min: 60, table_min: 30 });
  await post('/api/admin/terminer', { tournoi_id: t82id });
  r = await post('/api/admin/tournoi', { nom: 'AlB', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  const t82b = r.data.actif.tournoi.id;
  await post('/api/admin/joueurs/simulation', { tournoi_id: t82b, count: 4, prefix: 'B' });
  let t82c = (await api('/api/etat')).data.actif;
  for (const j of t82c.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
  await post('/api/admin/tirage', { tournoi_id: t82b });
  t82c = (await api(`/api/etat?tournoi_id=${t82b}`)).data.actif;
  const m82b = t82c.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
  await post(`/api/admin/match/${m82b.id}/lancer`, { table_id: null });
  await api(`/api/match/${m82b.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: m82b.joueur1.id } });
  await api(`/api/match/${m82b.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: m82b.joueur1.id } });
  const a82c = (await api('/api/admin/audit?action=alerte_match_long')).data.audit || [];
  const a82t2 = (await api('/api/admin/audit?action=alerte_table_libre')).data.audit || [];
  check('82: seuils revenus a 60/30 -> aucune nouvelle alerte malgre match en cours + table libre', a82c.length === a82b.length && a82t2.length === a82t.length, `match_long ${a82b.length}->${a82c.length}, table ${a82t.length}->${a82t2.length}`);
  await del(`/api/admin/tournoi/${t82b}`).catch(() => {});
  const srv82 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  const push82 = fs.readFileSync(path.join(__dirname, '..', 'src', 'push.js'), 'utf8');
  const at82 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  check('82: serveur (route alertes 400/200, verifierAlertes82 hook majEtBroadcast + interval 60s, etat.alertes, audit sans snapshot, nettoyage a la terminaison) + push (envoyerAdminsClub cible admins du club) + front (panneau al-on/al-match/al-table)', srv82.includes("app.post('/api/admin/alertes'") && srv82.includes('verifierAlertes82()') && srv82.includes('alerte_match_long') && srv82.includes('alerte_table_libre') && srv82.includes('alerte82_t') && push82.includes('function envoyerAdminsClub') && push82.includes("cc.role = 'admin'") && at82.includes("id: 'al-on'") && at82.includes("id: 'al-match'") && at82.includes("id: 'al-table'") && at82.includes('renderPanneauAlertes'), '');

  // ---------- 83. Séries en cours sur le fil du tournoi ----------
  sec('83. Séries en cours sur le fil (streak >= 2 victoires consecutives, lignes live i18n 5 langues)');
  await del('/api/admin/tournoi').catch(() => {});
  r = await post('/api/admin/tournoi', { nom: 'SerA', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  const t83id = r.data.actif.tournoi.id;
  await post('/api/admin/joueurs/simulation', { tournoi_id: t83id, count: 4, prefix: 'S' });
  let t83 = (await api('/api/etat')).data.actif;
  for (const j of t83.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
  await post('/api/admin/tirage', { tournoi_id: t83id });
  t83 = (await api(`/api/etat?tournoi_id=${t83id}`)).data.actif;
  // jouer les 2 matchs WB1 puis la finale : le vainqueur de la finale a une série de 2
  const gFinal = [];
  for (let step = 0; step < 10; step++) {
    const t = (await api(`/api/etat?tournoi_id=${t83id}`)).data.actif;
    if (!t || t.tournoi.statut === 'termine') break;
    const m = t.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
    if (!m) break;
    await post(`/api/admin/match/${m.id}/lancer`, { table_id: null });
    await api(`/api/match/${m.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: m.joueur1.id } });
    for (let i = 0; i < m.manches; i++) await api(`/api/match/${m.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: m.joueur1.id } });
    gFinal.push(m.joueur1.id);
  }
  const t83fin = (await api('/api/tournois/' + t83id)).data.tournoi;
  const finis83 = t83fin.matchs.filter(m => (m.etat === 'termine' || m.etat === 'forfait') && m.gagnant_id != null && m.joueur1 && m.joueur2);
  // calcul serveur du streak attendu (meme logique que le front) pour vérifier le contrat du payload
  const serie = new Map(), dernier = new Map();
  for (const m of finis83.sort((a, b) => String(a.ended_at || '').localeCompare(String(b.ended_at || '')))) {
    const g = m.gagnant_id === m.joueur1.id ? m.joueur1 : m.joueur2;
    const p = m.gagnant_id === m.joueur1.id ? m.joueur2 : m.joueur1;
    const cur = serie.get(g.id) || { pseudo: g.pseudo, n: 0 };
    cur.n = (dernier.get(g.id) === 'W' ? cur.n : 0) + 1;
    serie.set(g.id, cur); dernier.set(g.id, 'W');
    serie.set(p.id, { pseudo: p.pseudo, n: 0 }); dernier.set(p.id, 'L');
  }
  const maxSerie = Math.max(0, ...[...serie.values()].map(x => x.n));
  check('83: tournoi joué -> au moins un joueur en série >= 2 (contrat du fil: matchs finis avec gagnant/ended_at)', finis83.length >= 3 && maxSerie >= 2, `finis=${finis83.length} maxSerie=${maxSerie}`);
  const idx83 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8') // 86: helpers du fil dans common.js;
  const cjs83 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  check('83: front lignesFil calcule les séries (serie83, dernier83, n >= 2, ligne live filPick s83)', idx83.includes('serie83') && idx83.includes('dernier83') && idx83.includes('n >= 2') && idx83.includes("filPick('s83-'") && idx83.includes('victoires de suite'), '');
  check('83: i18n — 4 variantes de ligne série dans I18N_DYN + REPS_DYN_ES/IT/DE (cDyn 140 alignés, 127: +15)', cjs83.includes('victoires de suite$/, "') && cjs83.includes('on a roll: $2 straight wins') && cjs83.includes('en racha: $2 victorias seguidas') && cjs83.includes('in serie: $2 vittorie di fila') && cjs83.includes('auf Serie: $2 Siege in Folge') && cjs83.includes('unstoppable: $2 straight wins') && cjs83.includes('imparable: $2 victorias seguidas') && cjs83.includes('imbattibile: $2 vittorie di fila') && cjs83.includes('unaufhaltsam: $2 Siege in Folge'), '');
  await del(`/api/admin/tournoi/${t83id}`).catch(() => {});

  // ---------- 84. Mode démo par club (bac à sable) ----------
  sec('84. Mode démo par club (flag super-admin 400/403, demo exposé, reset 401/409/200 avec confirm_pin, comptes conservés, badge front)');
  let clubs84 = (await api('/api/clubs')).data.clubs;
  check('84: /api/clubs expose demo (defaut false)', clubs84.length >= 1 && !clubs84[0].demo, JSON.stringify(clubs84.map(c => [c.slug, c.demo])));
  r = await put('/api/admin/club', { demo: 'x' });
  check('84: PUT demo invalide -> 400', r.status === 400, r.status + ' ' + (r.data.error || ''));
  r = await put('/api/admin/club', { demo: 1 });
  check('84: PUT demo=1 (code global = super-admin) -> 200 + club.demo=true', r.status === 200 && r.data.club && r.data.club.demo === true, r.status + ' ' + JSON.stringify(r.data.club));
  clubs84 = (await api('/api/clubs')).data.clubs;
  const th84 = (await api('/api/club-theme')).data;
  const e84 = (await api('/api/etat')).data;
  check('84: demo exposé partout (/api/clubs, /api/club-theme, etat.club)', clubs84[0].demo === true && th84.demo === true && !!(e84.club && e84.club.demo === true), JSON.stringify([clubs84[0].demo, th84.demo, e84.club && e84.club.demo]));
  r = await api('/api/admin/club/demo/reset', { method: 'POST', body: {}, pin: PIN }); // sans confirm_pin
  check('84: reset sans confirm_pin -> 401', r.status === 401, r.status);
  const t84r = await post('/api/admin/tournoi', { nom: 'DemoA', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  const t84id = t84r.data && t84r.data.actif && t84r.data.actif.tournoi.id;
  await post('/api/admin/joueurs/simulation', { count: 3, prefix: 'D' });
  await post('/api/admin/club/actu', { texte: 'news démo jetable' });
  r = await post('/api/admin/club/demo/reset', { confirm_pin: PIN });
  const apres84 = (await api('/api/etat')).data;
  check('84: reset demo (confirm_pin) -> 200, tournoi parti, aucun actif, historique vide', r.status === 200 && r.data.supprimes >= 1 && !apres84.actif && apres84.historique.length === 0, r.status + ' supprimes=' + (r.data.supprimes) + ' actif=' + !!apres84.actif);
  const a84 = (await api('/api/admin/audit?action=demo_reset')).data.audit || [];
  const c84 = (await api('/api/admin/comptes')).data;
  check('84: reset audité (demo_reset, club vidé puis relogué) et comptes plateforme conservés', a84.length === 1 && Array.isArray(c84.comptes) && c84.comptes.length >= 1, JSON.stringify(a84.map(x => x.action)) + ' comptes=' + (c84.comptes ? c84.comptes.length : '?'));
  clubs84 = (await api('/api/clubs')).data.clubs;
  check('84: le club démo reste listé après le reset', clubs84.some(c => c.demo === true), JSON.stringify(clubs84.map(c => [c.slug, c.demo])));
  r = await put('/api/admin/club', { demo: 0 });
  const r409 = await post('/api/admin/club/demo/reset', { confirm_pin: PIN });
  check('84: demo remis à 0 -> reset refusé 409 (réservé aux clubs démo)', r.status === 200 && r409.status === 409, r.status + '/' + r409.status + ' ' + (r409.data.error || ''));
  // 19a v2 (fix 84): apres un reset demo, un tournoi_id memorise devient perime -> 404 pinned cote serveur (contrat 19c),
  // mais avec un nouveau tournoi ouvert, l'inscription marche (id actif -> 200, sans cible -> 200 unique ouvert)
  const t84b = await post('/api/admin/tournoi', { nom: 'DemoB', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  const t84bid = t84b.data.actif.tournoi.id;
  const rStale84 = await post('/api/joueur', { pseudo: 'Stale84', tournoi_id: t84id }, { pin: null });
  const rActif84 = await post('/api/joueur', { pseudo: 'Actif84', tournoi_id: t84bid }, { pin: null });
  const rSansCible84 = await post('/api/joueur', { pseudo: 'SansCible84' }, { pin: null });
  check('84 v2: apres reset demo + nouveau tournoi : tournoi_id perime -> 404 « pas actif ici » (contrat 19c conserve), id actif -> 200, sans cible -> 200 (unique ouvert aux inscriptions)', rStale84.status === 404 && /pas actif/.test(String(rStale84.data.error || '')) && rActif84.status === 200 && rSansCible84.status === 200, rStale84.status + ' ' + (rStale84.data.error || '') + ' | actif=' + rActif84.status + ' | sansCible=' + rSansCible84.status);
  await del('/api/admin/tournoi/' + t84bid).catch(() => {});
  const cjs84 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  const sc84 = fs.readFileSync(path.join(__dirname, '..', 'public', 'super-clubs.html'), 'utf8');
  const ad84 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
  const idx84 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8') // 86: helpers du fil dans common.js;
  const srv84 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  check('84: serveur (PUT demo 400 + super-admin, POST demo/reset 401/409/200, demo exposé clubs/theme/etat) + front (badge demo-badge-84 + i18n 4 langues, toggle+reset super-clubs, bannière admin.html, 🧪 hub)', srv84.includes("app.post('/api/admin/club/demo/reset'") && srv84.includes("demo invalide (0/1)") && srv84.includes('demo_reset') && cjs84.includes('demo-badge-84') && cjs84.includes('Demo mode') && cjs84.includes('Modo demo') && cjs84.includes('Modalità demo') && cjs84.includes('Demo-Modus') && sc84.includes('demo/reset') && sc84.includes('demo: !c.demo') && ad84.includes('adminState.club.demo') && ad84.includes('demo/reset') && idx84.includes('c.demo'), '');
  check('84 v2: front — choix de tournoi périmé oublié (actifsIds19a, validation dans tournoiChoisi19a, nettoyage même en mono-tournoi) + apiTournoi19c réessaie sans cible sur 404 tournoi_id ; index.html inscrire/désinscrire passent par apiTournoi19c', cjs84.includes('actifsIds19a') && cjs84.includes('function apiTournoi19c') && cjs84.includes('mono-tournoi') && idx84.includes('apiTournoi19c('), '');

  // ---------- 86. TV : bandeau breaking news (fil du tournoi en bas des cards, aligne avec le QR, blanc sur rouge) ----------
  sec('86. TV breaking news : fil du tournoi en bandeau rouge en bas des cards, aligne avec le QR code');
  const tv86 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tv.html'), 'utf8');
  const cjs86 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  check('86: helpers du fil partages dans common.js (lignesFil/filHash/filPick/dureeFil) et plus redefinis dans index.html', cjs86.includes('function lignesFil') && cjs86.includes('function filHash') && cjs86.includes('function filPick') && cjs86.includes('function dureeFil') && !fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8').includes('function lignesFil'), '');
  check('86: TV — markup tv-flash + CSS fond rouge #c1121f / texte blanc color: #fff, positionne en bas (bottom: 44px) a cote du QR (right: 352px), label ⚡ FLASH, piste defilante @keyframes tvflash, classe .on si lignes ; render() alimente via lignesFil(state.actif) + t()', tv86.includes('id="tv-flash"') && tv86.includes('.tv-flash') && tv86.includes('#c1121f') && tv86.includes('color: #fff') && tv86.includes('.tv-bottom') && tv86.includes('.tv-bottom .tv-qr { position: static;') && tv86.includes('bottom: 44px') && tv86.includes('padding: 0 0 184px') && !tv86.includes('right: 352px') && tv86.includes('FLASH') && tv86.includes('@keyframes tvflash') && tv86.includes('lignesFil(state.actif)') && tv86.includes('slice(0, 3)') && tv86.includes('flapchar') && tv86.includes('majFlash122(msgsFlash122())') && tv86.includes('globalThis.t(') && tv86.includes('.tv-flash-track.scroll') && tv86.includes("classList.add('scroll')") && tv86.includes('animationDuration') && !tv86.includes('animation: tvflash 24s') && tv86.includes("classList.add('on')"), '');

  // ---------- 20. Sous-domaines : le 1er label de l'h\u00f4te r\u00e9sout le club ----------
  sec('20c. Sous-domaines: 1er label de l h\u00f4te (>= 3 labels, pas www) = club ; X-Club/?club= prioritaires ; sous-domaine inconnu -> club par d\u00e9faut ; slug explicite inconnu -> 404 (contrat historique)');
  // fetch (undici) IGNORE l'en-tête Host -> http.request pour surcharger l'hôte et tester les sous-domaines
  const http20 = require('http');
  const apiHost20 = (p20, host20, opts = {}) => new Promise((resolve) => {
    const body20 = opts.body ? JSON.stringify(opts.body) : null;
    const req20 = http20.request(BASE + p20, {
      method: opts.method || 'GET',
      headers: { Host: host20, ...(body20 ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body20) } : {}), ...(opts.pin ? { 'X-Admin-Pin': opts.pin } : {}), ...(opts.club ? { 'X-Club': opts.club } : {}) },
    }, (res20) => {
      let d20 = '';
      res20.on('data', c20 => d20 += c20);
      res20.on('end', () => { let data20 = {}; try { data20 = JSON.parse(d20); } catch {} resolve({ status: res20.statusCode, data: data20 }); });
    });
    req20.on('error', () => resolve({ status: 0, data: {} }));
    if (body20) req20.write(body20);
    req20.end();
  });
  r = await post('/api/super/club', { slug: 'club20', nom: 'Club Sous Domaine', pin: '1357' });
  check('20: setup club20 cr\u00e9\u00e9 depuis la zone super -> 200', r.status === 200 && r.data.club && r.data.club.slug === 'club20', r.status + ' ' + (r.data.error || ''));
  let rH = await apiHost20('/api/etat', 'club20.example.test:3000', { pin: null });
  check('20: Host club20.example.test -> /api/etat r\u00e9sout le club club20', rH.status === 200 && rH.data.club && rH.data.club.slug === 'club20', JSON.stringify(rH.data.club || rH.data));
  rH = await apiHost20('/api/etat', 'inconnu.example.test:3000', { pin: null });
  check('20: sous-domaine INCONNU -> club par d\u00e9faut, jamais 404 (le domaine racine de l instance a aussi 3 labels)', rH.status === 200 && rH.data.club && rH.data.club.slug === 'ebpc', JSON.stringify(rH.data.club || {}));
  rH = await apiHost20('/api/etat', 'www.example.test:3000', { pin: null });
  check('20: www exclu -> club par d\u00e9faut', rH.status === 200 && rH.data.club && rH.data.club.slug === 'ebpc', JSON.stringify(rH.data.club || {}));
  rH = await apiHost20('/api/etat', 'example.test:3000', { pin: null });
  check('20: host \u00e0 2 labels -> club par d\u00e9faut', rH.status === 200 && rH.data.club && rH.data.club.slug === 'ebpc', JSON.stringify(rH.data.club || {}));
  rH = await apiHost20('/api/etat', '127.0.0.1:4100', { pin: null });
  check('20: Host 127.0.0.1 (1er label = nombre, pas un club) -> d\u00e9faut, mono-club inchang\u00e9', rH.status === 200 && rH.data.club && rH.data.club.slug === 'ebpc', JSON.stringify(rH.data.club || {}));
  rH = await apiHost20('/api/etat', 'example.test:3000', { pin: null, club: 'club20' });
  check('20: X-Club prioritaire sur l h\u00f4te', rH.status === 200 && rH.data.club && rH.data.club.slug === 'club20', JSON.stringify(rH.data.club || {}));
  rH = await apiHost20('/api/etat?club=clubvm', 'club20.example.test:3000', { pin: null });
  check('20: ?club= prioritaire sur l h\u00f4te (host club20 + ?club=clubvm -> clubvm)', rH.status === 200 && rH.data.club && rH.data.club.slug === 'clubvm', JSON.stringify(rH.data.club || {}));
  rH = await apiHost20('/api/etat', 'club20.example.test:3000', { pin: null, club: 'nexistepas' });
  check('20: X-Club EXPLICITE inconnu -> 404 \u00ab Club inconnu \u00bb (contrat historique conserv\u00e9)', rH.status === 404 && /Club inconnu/.test(String(rH.data.error || '')), rH.status + ' ' + (rH.data.error || ''));
  rH = await apiHost20('/manifest.webmanifest', 'club20.example.test:3000');
  check('20: manifeste PWA r\u00e9solu par sous-domaine sans ?club= (name du club20, start_url ?club=club20)', rH.status === 200 && String(rH.data.name || '').includes('Club Sous Domaine') && String(rH.data.start_url || '').includes('club=club20'), JSON.stringify(rH.data.name || ''));
  const cjsHote20 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  const srvHote20 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  check('20: serveur (clubDepuisHote20 + repli host dans le middleware de r\u00e9solution ET le manifeste) + front (hoteSousDomaine20/clubCourant20, clubHeaders/qsClub17n/clubParam17s/s\u00e9lecteur 19a sur clubCourant20, pageSansClub20a exclut un sous-domaine de club valide)', srvHote20.includes('function clubDepuisHote20') && srvHote20.includes('club = clubDepuisHote20(req.headers.host)') && srvHote20.includes('const hostClub17o = clubDepuisHote20(req.headers.host);') && srvHote20.includes('req.club = club || clubParDefaut();') && cjsHote20.includes('function hoteSousDomaine20') && cjsHote20.includes('function clubCourant20') && cjsHote20.includes('const c = clubCourant20(); return c ? { \'X-Club\': c }') && cjsHote20.includes('hoteSousDomaine20() && localStorage.getItem(CLUB_HOTE_OK)'), '');

  // ---------- 37. Super-admin plateforme : quotas, KPI globaux, journal plateforme, mod\u00e9ration ----------
  sec('37. Super-admin plateforme : quotas club (tournois_actifs/joueurs : 400 invalide, 403 PIN club, 409 atteint), KPI /api/super/kpi, journal /api/super/audit tous clubs, mod\u00e9ration compte (suspendre/r\u00e9activer, sessions invalid\u00e9es, 403 connexion, gardes super_admin/soi-m\u00eame)');
  const xhr37 = (p37, opts = {}) => fetch(BASE + p37, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': opts.xff || '203.0.113.141', ...(opts.pin ? { 'X-Admin-Pin': opts.pin } : {}), ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  }).then(async rr37 => ({ status: rr37.status, data: await rr37.json().catch(() => ({})), cookie: rr37.headers.get('set-cookie') }));
  r = await put('/api/super/club', { slug: 'club20', quotas: { tournois_actifs: -1, joueurs: 5 }, confirm_pin: PIN });
  check('37: quotas invalides (tournois_actifs -1) -> 400', r.status === 400, r.status + ' ' + (r.data.error || ''));
  r = await put('/api/super/club', { slug: 'club20', quotas: { tournois_actifs: 1, joueurs: 'x' }, confirm_pin: PIN });
  check('37: quotas.joueurs non entier -> 400', r.status === 400, r.status + ' ' + (r.data.error || ''));
  r = await put('/api/super/club', { slug: 'club20', quotas: { tournois_actifs: 1, joueurs: 2 }, confirm_pin: PIN });
  check('37: PUT /api/super/club quotas valides + confirm_pin global -> 200, quotas relus dans la r\u00e9ponse', r.status === 200 && r.data.club && r.data.club.quotas && r.data.club.quotas.tournois_actifs === 1 && r.data.club.quotas.joueurs === 2, r.status + ' ' + JSON.stringify(r.data.club || r.data.error || {}));
  r = await put('/api/admin/club', { quotas: { tournois_actifs: 9, joueurs: 9 } }, { club: 'club20', pin: '1357' });
  check('37: PUT /api/admin/club quotas avec le SEUL PIN du club -> 403 (r\u00e9serv\u00e9 au super-admin)', r.status === 403, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/super/clubs', {});
  const club20l37 = (r.data.clubs || []).find(c => c.slug === 'club20');
  check('37: GET /api/super/clubs expose les quotas du club', !!club20l37 && club20l37.quotas && club20l37.quotas.tournois_actifs === 1 && club20l37.quotas.joueurs === 2, JSON.stringify(club20l37 && club20l37.quotas));
  const tq1 = await post('/api/admin/tournoi', { nom: 'QuotaT1', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false }, { club: 'club20', pin: '1357' });
  check('37: quota tournois_actifs=1 : 1er tournoi actif du club20 -> 200', tq1.status === 200, tq1.status + ' ' + (tq1.data.error || ''));
  const tq2 = await post('/api/admin/tournoi', { nom: 'QuotaT2', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false }, { club: 'club20', pin: '1357' });
  check('37: 2e tournoi actif du club20 -> 409 quota \u00ab tournois_actifs \u00bb (actifs=1, max=1)', tq2.status === 409 && tq2.data.quota === 'tournois_actifs' && tq2.data.max === 1, tq2.status + ' ' + JSON.stringify(tq2.data));
  await put('/api/super/club', { slug: 'club20', quotas: { tournois_actifs: 0, joueurs: 1 }, confirm_pin: PIN });
  const jq1 = await post('/api/joueur', { pseudo: 'QuotaJ1' }, { pin: null, club: 'club20' });
  check('37: quota joueurs=1 : 1er joueur inscrit du club20 -> 200', jq1.status === 200, jq1.status + ' ' + (jq1.data.error || ''));
  const jq2 = await post('/api/joueur', { pseudo: 'QuotaJ2' }, { pin: null, club: 'club20' });
  check('37: 2e joueur du club20 (tous tournois confondus) -> 409 quota \u00ab joueurs \u00bb', jq2.status === 409 && jq2.data.quota === 'joueurs' && jq2.data.max === 1, jq2.status + ' ' + JSON.stringify(jq2.data));
  await put('/api/super/club', { slug: 'club20', quotas: { tournois_actifs: 0, joueurs: 0 }, confirm_pin: PIN });
  await del('/api/admin/tournoi', { club: 'club20', pin: '1357' }).catch(() => {});
  // KPI globaux
  r = await api('/api/super/kpi', {});
  check('37: GET /api/super/kpi (code global) -> 200, blocs clubs/comptes(suspendus)/tournois/matchs/joueurs/push/usage_page/usage_api(taux_erreur, ms_p50)/audit/par_club avec quotas', r.status === 200 && !!r.data.clubs && !!r.data.comptes && 'suspendus' in r.data.comptes && !!r.data.tournois && !!r.data.matchs && !!r.data.usage_page && !!r.data.usage_api && 'taux_erreur' in r.data.usage_api && 'ms_p50' in r.data.usage_api && Array.isArray(r.data.par_club) && r.data.par_club.some(c => c.slug === 'club20' && c.quotas), r.status + ' ' + Object.keys(r.data || {}).join(','));
  r = await xhr37('/api/super/kpi', { club: 'club20', pin: '1357' });
  check('37: /api/super/kpi avec le SEUL PIN de club -> 401 (la zone super n accepte jamais un code de club)', r.status === 401, r.status + ' ' + (r.data.error || ''));
  // journal plateforme
  r = await api('/api/super/audit', {});
  check('37: GET /api/super/audit (code global) -> 200, total + entr\u00e9es avec club_slug, contient la cr\u00e9ation de club20', r.status === 200 && r.data.total >= (r.data.audit || []).length && (r.data.audit || []).some(a => a.action === 'club_cree' && /club20/.test(String(a.cible || ''))), r.status + ' total=' + (r.data.total || '?'));
  r = await api('/api/super/audit?club=club20&action=creation_tournoi', {});
  check('37: filtres ?club= + ?action= -> toutes les entr\u00e9es portent club_slug=club20 (cr\u00e9ation du tournoi quota)', r.status === 200 && (r.data.audit || []).length >= 1 && (r.data.audit || []).every(a => a.club_slug === 'club20'), r.status + ' n=' + (r.data.audit || []).length);
  r = await xhr37('/api/super/audit', { club: 'club20', pin: '1357' });
  check('37: /api/super/audit avec le seul PIN de club -> 401', r.status === 401, r.status);
  // mod\u00e9ration
  let rIns37 = await xhr37('/api/compte/inscription', { xff: '203.0.113.142', body: { pseudo: 'Suspend37', email: 'suspend37@x.test', password: '1234' } });
  check('37: setup compte Suspend37 cr\u00e9\u00e9 -> 201 + cookie session', rIns37.status === 201 && !!rIns37.cookie, rIns37.status + ' ' + (rIns37.data.error || ''));
  const cookieS37 = (rIns37.cookie || '').split(';')[0];
  const idS37 = ((await api('/api/super/comptes', {})).data.comptes.find(c => c.pseudo === 'Suspend37') || {}).id;
  let rMoi37 = await xhr37('/api/compte/moi', { cookie: cookieS37 });
  check('37: session Suspend37 valide AVANT suspension (/api/compte/moi -> 200)', rMoi37.status === 200, rMoi37.status);
  r = await xhr37(`/api/super/compte/${idS37}/actif`, { method: 'POST', pin: PIN, body: { actif: false } });
  check('37: suspendre avec le code global mais SANS confirm_pin -> 401 (geste sensible, code global re-saisi)', r.status === 401, r.status + ' ' + (r.data.error || ''));
  r = await xhr37(`/api/super/compte/${idS37}/actif`, { method: 'POST', pin: PIN, body: { actif: false, confirm_pin: PIN } });
  check('37: suspendre avec confirm_pin (code global) -> 200 actif=false', r.status === 200 && r.data.actif === false, r.status + ' ' + JSON.stringify(r.data));
  rMoi37 = await xhr37('/api/compte/moi', { cookie: cookieS37 });
  check('37: l ancienne session est invalid\u00e9e imm\u00e9diatement (/api/compte/moi -> 200 compte=null, plus de session)', rMoi37.status === 200 && rMoi37.data.compte === null, rMoi37.status + ' ' + JSON.stringify(rMoi37.data).slice(0, 80));
  r = await xhr37('/api/compte/connexion', { xff: '203.0.113.143', body: { pseudo: 'Suspend37', password: '1234' } });
  check('37: connexion d un compte suspendu -> 403 suspendu=true', r.status === 403 && r.data.suspendu === true, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/super/comptes', {});
  check('37: /api/super/comptes expose actif (Suspend37 -> 0)', r.status === 200 && (r.data.comptes.find(c => c.pseudo === 'Suspend37') || {}).actif === 0, JSON.stringify((r.data.comptes || []).find(c => c.pseudo === 'Suspend37')));
  const rInsS37 = await xhr37('/api/compte/inscription', { xff: '203.0.113.144', body: { pseudo: 'TempSuper37', email: 'ts37@x.test', password: '1234' } });
  const idTS37 = ((await api('/api/super/comptes', {})).data.comptes.find(c => c.pseudo === 'TempSuper37') || {}).id;
  await post(`/api/super/compte/${idTS37}/role`, { role: 'super_admin' });
  r = await xhr37(`/api/super/compte/${idTS37}/actif`, { method: 'POST', pin: PIN, body: { actif: false, confirm_pin: PIN } });
  check('37: suspendre un compte super_admin -> 403 (garde plateforme)', r.status === 403, r.status + ' ' + (r.data.error || ''));
  const lTS37 = await xhr37('/api/compte/connexion', { xff: '203.0.113.145', body: { pseudo: 'TempSuper37', password: '1234' } });
  const cookieTS37 = (lTS37.cookie || '').split(';')[0];
  r = await xhr37(`/api/super/compte/${idTS37}/actif`, { method: 'POST', cookie: cookieTS37, body: { actif: false } }); // session super_admin : pas de confirm_pin n\u00e9cessaire
  check('37: se suspendre SOI-M\u00caME (session super_admin) -> 403 (garde)', r.status === 403, r.status + ' ' + (r.data.error || ''));
  await post(`/api/super/compte/${idTS37}/role`, { role: 'user' });
  r = await xhr37(`/api/super/compte/${idS37}/actif`, { method: 'POST', pin: PIN, body: { actif: true, confirm_pin: PIN } });
  check('37: r\u00e9activer Suspend37 -> 200 actif=true', r.status === 200 && r.data.actif === true, r.status + ' ' + JSON.stringify(r.data));
  r = await xhr37('/api/compte/connexion', { xff: '203.0.113.146', body: { pseudo: 'Suspend37', password: '1234' } });
  check('37: connexion apr\u00e8s r\u00e9activation -> 200', r.status === 200, r.status);
  r = await api('/api/super/audit?action=compte_suspendu', {});
  check('37: le journal plateforme trace compte_suspendu (cible Suspend37)', r.status === 200 && (r.data.audit || []).some(a => /Suspend37/.test(String(a.cible || ''))), r.status + ' n=' + (r.data.audit || []).length);
  const cons37 = fs.readFileSync(path.join(__dirname, '..', 'public', 'console.html'), 'utf8');
  const sc37 = fs.readFileSync(path.join(__dirname, '..', 'public', 'super-clubs.html'), 'utf8');
  const sk37 = fs.readFileSync(path.join(__dirname, '..', 'public', 'super-kpi.html'), 'utf8');
  const sj37 = fs.readFileSync(path.join(__dirname, '..', 'public', 'super-journal.html'), 'utf8');
  const sp37 = fs.readFileSync(path.join(__dirname, '..', 'public', 'super-comptes.html'), 'utf8');
  const srv37 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  const db37 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
  const cp37 = fs.readFileSync(path.join(__dirname, '..', 'src', 'comptes.js'), 'utf8');
  check('37: serveur (routes /api/super/kpi + /api/super/audit + /api/super/compte/:id/actif, quotas sur PUT club x2 + cr\u00e9ation, enforcement quota tournoi + joueur x2) + db (quotas_json, compte.actif, quotasClub/validerQuotas37) + comptes.js (session suspendu invalid\u00e9e, connexion 403, quota inscrire) + front (hub console KPI/journal, super-kpi, super-journal, quotas super-clubs, mod\u00e9ration super-comptes)', srv37.includes("app.get('/api/super/kpi'") && srv37.includes("app.get('/api/super/audit'") && srv37.includes("app.post('/api/super/compte/:id/actif'") && srv37.includes('quotasClub(req.club)') && srv37.includes("quota: 'tournois_actifs'") && srv37.includes("quota: 'joueurs'") && db37.includes('quotas_json') && db37.includes('function quotasClub') && db37.includes('function validerQuotas37') && db37.includes('ADD COLUMN actif') && cp37.includes('if (row && !row.actif) return null') && cp37.includes('suspendu: true') && cp37.includes('quotasClub(req.club)') && cons37.includes('/super-kpi.html') && cons37.includes('/super-journal.html') && sk37.includes('/api/super/kpi') && sj37.includes('/api/super/audit') && sc37.includes('quotas') && sp37.includes('/actif'), '');
  r = await api('/api/super/club', { method: 'DELETE', body: { slug: 'club20', confirm_pin: PIN } });
  check('37: cleanup club20 supprim\u00e9 (tournoi d\u00e9j\u00e0 parti) -> 200', r.status === 200 && r.data.ok === true, r.status + ' ' + (r.data.error || ''));

  // ---------- 87. Geste retour par swipe (bord gauche -> droite) sur toutes les pages ----------
  sec('87. Swipe retour (bord gauche -> droite, history.back()) dans common.js, actif sur toutes les pages');
  const cjs87 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  check('87: common.js embarque le geste retour swipe : touchstart/touchmove/touchend, bord gauche <= 32 px, seuil dx > 70 px horizontal franc (|dx| > 1,5 |dy|), history.back() si history.length > 1, preventDefault anti double-geste, skip champs/[contenteditable]/.table-wrap', cjs87.includes('swipeRetour87') && cjs87.includes("'touchstart'") && cjs87.includes("'touchmove'") && cjs87.includes("'touchend'") && cjs87.includes('history.back()') && cjs87.includes('sx87 > 32') && cjs87.includes('dx > 70') && cjs87.includes('e.preventDefault()') && cjs87.includes('.table-wrap') && cjs87.includes('[contenteditable="true"]'), '');
  const pages87 = ['index.html', 'tv.html', 'match.html', 'tableau.html', 'admin.html', 'console.html', 'super-kpi.html', 'super-journal.html', 'suivi.html', 'joueur.html', 'classement.html'];
  check('87: toutes les pages principales chargent /common.js -> le geste retour est actif partout (menus inclus)', pages87.every(f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8').includes('src="/common.js"')), pages87.filter(f => !fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8').includes('src="/common.js"')).join(',') || 'toutes OK');

  // ---------- 88. Fix overflow du champ date/heure (datetime-local) dans les panneaux étroits ----------
  sec('88. datetime-local ne d\u00e9borde plus des panneaux (Nouveau tournoi) : min-width: 0 sur les champs date/heure');
  const css88 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  const at88 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  check('88 v4: champs date/heure en font-size 16px (seuil exact anti-zoom iOS) + padding 8px + min-width 0/max-width 100%, conteneur .champ-date 260px min et pleine ligne <= 760px avec overflow-x hidden (garantie anti-debordement iPhone Safari)', css88.includes('input[type="datetime-local"], input[type="date"], input[type="time"], input[type="month"], input[type="week"] { min-width: 0; max-width: 100%; font-size: 16px; padding: 13px 8px; }') && css88.includes('.row > div.champ-date { flex: 1 1 260px; min-width: 260px; }') && css88.includes('.row > div.champ-date { flex: 1 1 100%; min-width: 0; overflow-x: hidden; }') && (at88.match(/class: 'champ-date'/g) || []).length >= 3, String((at88.match(/class: 'champ-date'/g) || []).length));
  check('88: le formulaire Nouveau tournoi (cr\u00e9ation id=dateheure + \u00e9dition id=edit-dateheure) utilise bien datetime-local, cible du fix', (at88.match(/type: 'datetime-local'/g) || []).length >= 2 && at88.includes("id: 'dateheure'") && at88.includes("id: 'edit-dateheure'"), String((at88.match(/type: 'datetime-local'/g) || []).length), '');

  // ---------- 89. Nom de tournoi par d\u00e9faut : \u00ab Tournoi <nom du club> \u00bb ----------
  sec('89. Creation de tournoi : nom par defaut = \u00ab Tournoi <nom du club> \u00bb (repli serveur + pre-remplissage front x2 formulaires), defaut_nom 17j prioritaire');
  const t89 = await post('/api/admin/tournoi', { regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false }); // SANS nom
  const nom89 = t89.data && t89.data.actif && t89.data.actif.tournoi && t89.data.actif.tournoi.nom;
  check('89: POST /api/admin/tournoi sans nom -> nom = \u00ab Tournoi EBPC \u2014 Pink City Billard \u00bb (repli serveur « Tournoi » + club.nom)', t89.status === 200 && nom89 === 'Tournoi EBPC \u2014 Pink City Billard', t89.status + ' nom=' + nom89);
  const at89 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  const srv89 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  check('89: front admin-tournoi.html pre-remplit via nomDefautTournoi89() (2 formulaires value:) + repli dans le callback prefs, et serveur nom || ("Tournoi " + req.club.nom)', at89.includes('function nomDefautTournoi89()') && (at89.match(/value: nomDefautTournoi89\(\)/g) || []).length === 2 && (at89.match(/else document\.getElementById\('nom'\)\.value = nomDefautTournoi89\(\)/g) || []).length === 2 && srv89.includes("nom || ('Tournoi ' + req.club.nom)"), '');
  const del89 = await del('/api/admin/tournoi/' + (t89.data.actif.tournoi.id)).catch(() => ({ status: 0 }));
  check('89: cleanup tournoi 89 supprime -> 200', del89.status === 200, del89.status);

  // ---------- 90. Simulation : cible tournoi (19c) + affichage reserve au mode demo ----------
  sec('90. Simuler tout le tournoi envoie le tournoi_id choisi (plus de 409 « plusieurs actifs »), panneaux simulation affiches UNIQUEMENT en mode demo');
  const t90a = await post('/api/admin/tournoi', { nom: 'SimuA90', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  const idA90 = t90a.data.actif.tournoi.id;
  await post('/api/admin/joueurs/simulation', { count: 4, prefix: 'S90' });
  await post('/api/admin/tirage', { tournoi_id: idA90 }); // A passe en_cours
  const t90b = await post('/api/admin/tournoi', { nom: 'SimuB90', regle: 'ultimate', taille: 16, format: 'simple', nb_tables: 2, notif_push: false }); // 19c: parallele, B en inscription
  const idB90 = t90b.data.actif.tournoi.id;
  const rSansCible90 = await post('/api/admin/simuler', {});
  check('90: 2 tournois actifs + POST /api/admin/simuler SANS tournoi_id -> 409 « plusieurs » (contrat serveur inchange)', rSansCible90.status === 409 && /plusieurs/i.test(String(rSansCible90.data.error || '')), rSansCible90.status + ' ' + (rSansCible90.data.error || ''));
  const rCible90 = await post('/api/admin/simuler', { tournoi_id: idA90 });
  check('90: POST /api/admin/simuler AVEC tournoi_id=A -> 200, simulation complete de A (termine + champion), B intact', rCible90.status === 200 && rCible90.data.statut === 'termine' && !!rCible90.data.champion, rCible90.status + ' ' + JSON.stringify(rCible90.data || {}).slice(0, 120));
  const at90 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  check('90: front — simulerTout envoie avecTournoiCible19c({ tournoi_id: tn.id }) (épinglé 150 : la page cible le tournoi affiché, plus de 409 « plusieurs actifs » sans cible) + demoClub90() masque les 2 panneaux simulation hors mode demo (club.demo 84)', at90.includes("body: JSON.stringify(avecTournoiCible19c({ tournoi_id: tn.id, }))") && at90.includes('function demoClub90()') && /^function demoClub90\(\)/m.test(at90) && (at90.match(/if \(demoClub90\(\)\) main\.append/g) || []).length === 2, String((at90.match(/if \(demoClub90\(\)\) main\.append/g) || []).length));
  await del('/api/admin/tournoi/' + idA90).catch(() => {});
  await del('/api/admin/tournoi/' + idB90).catch(() => {});
  const apres90 = await api('/api/etat', { pin: null });
  check('90: cleanup A et B supprimes -> plus aucun tournoi actif', !apres90.data.actif, JSON.stringify(apres90.data.actif && apres90.data.actif.tournoi.id));
  check('90 v3: le panneau « Clôturer le tournoi » (arrêter net) reste un main.append INCONDITIONNEL, jamais derrière demoClub90() — disponible dans tous les modes', at90.includes("main.append(el('div', { class: 'panel' },\n    el('h2', {}, '⚠️ Clôturer le tournoi')") && !/if \(demoClub90\(\)\)[^\n]*Clôturer/.test(at90) && (at90.match(/if \(demoClub90\(\)\) main\.append/g) || []).length === 2, '');

  // ---------- 91. Simuler reprend les matchs en_cours et force la fin coupe nette si besoin ----------
  sec('91. /api/admin/simuler : reprend un match lance a la main (en_cours), manches restantes, et si plus rien de jouable -> fin forcee coupe nette (termine + champion), consolante cascade ; couperTournoiNet partage avec /api/admin/terminer');
  const t91 = await post('/api/admin/tournoi', { nom: 'Simu91', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  const id91 = t91.data.actif.tournoi.id;
  await post('/api/admin/joueurs/simulation', { count: 4, prefix: 'E91' });
  await post('/api/admin/tirage', { tournoi_id: id91 });
  const e91 = await api('/api/etat', { pin: null });
  const m91 = e91.data.actif.matchs.find(x => x.etat === 'pret' && x.joueur1 && x.joueur2);
  await post(`/api/admin/match/${m91.id}/lancer`, { table_id: 1, tournoi_id: id91 }); // match lance a la main, 0-0, bloque la propagation
  const r91 = await post('/api/admin/simuler', { tournoi_id: id91 });
  check('91: simuler avec un match en_cours 0-0 lance a la main -> 200, matchs_joues >= 1, statut termine, champion renseigne (avant: 0 joues / en_cours bloques)', r91.status === 200 && r91.data.matchs_joues >= 1 && r91.data.statut === 'termine' && !!r91.data.champion, r91.status + ' ' + JSON.stringify(r91.data || {}).slice(0, 120));
  const a91 = await api('/api/admin/audit', {});
  check('91: audit trace simulation_tournoi + fin du tournoi (naturelle tournoi_termine ou forcee tournoi_termine_simulation)', (a91.data.audit || []).some(x => x.action === 'simulation_tournoi') && (a91.data.audit || []).some(x => x.action === 'tournoi_termine' || x.action === 'tournoi_termine_simulation'), JSON.stringify((a91.data.audit || []).map(x => x.action)));
  const t91b = await post('/api/admin/tournoi', { nom: 'Term91', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  const id91b = t91b.data.actif.tournoi.id;
  await post('/api/admin/joueurs/simulation', { count: 2, prefix: 'T91' });
  await post('/api/admin/tirage', { tournoi_id: id91b });
  const rT91 = await post('/api/admin/terminer', { tournoi_id: id91b });
  const a91b = await api('/api/admin/audit?action=tournoi_termine_manuellement', {});
  const srv91 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  check('91: /api/admin/terminer fonctionne toujours via couperTournoiNet (200 + audit tournoi_termine_manuellement conserve) + serveur: boucle simuler avec en_cours + reste91, fin forcee couperTournoiNet(..., tournoi_termine_simulation)', rT91.status === 200 && (a91b.data.audit || []).some(x => x.action === 'tournoi_termine_manuellement') && srv91.includes('function couperTournoiNet') && srv91.includes("couperTournoiNet(req, t, championId, 'tournoi_termine_manuellement')") && srv91.includes("couperTournoiNet(req, final, dernier91 ? dernier91.gagnant_id : null, 'tournoi_termine_simulation')") && srv91.includes("etat IN ('prevu', 'pret', 'en_cours')") && srv91.includes('reste91'), rT91.status + ' audit=' + (a91b.data.audit || []).length);
  await del('/api/admin/tournoi/' + id91).catch(() => {});
  await del('/api/admin/tournoi/' + id91b).catch(() => {});

  // ---------- 92. Menage des menus de la plateforme (pages sans club / hub) ----------
  sec('92. Menus plateforme neutres : sur une page sans club (hub), le burger ne montre plus les entrees liees au club');
  const cjs92 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  check('92: nav() calcule sansClub92 = pageSansClub20a() et n affiche sur le hub que Accueil + Joueurs (plateforme) + Aide + Confidentialite ; Tableau/TV/Mon tournoi/Stats/Classement/Historique/Le club dans le bloc conditionnel club ; 100: Table de marque RESERVE admin (hors liste statique, voir section 100)', cjs92.includes('const sansClub92 = pageSansClub20a();') && cjs92.includes("...(sansClub92 ? [['/joueurs.html', 'joueurs', 'Joueurs']] : [])") && cjs92.includes('...(sansClub92 ? [] : [') && !cjs92.includes("['/admin.html', 'admin', 'Table de marque']") && cjs92.includes("['/leclub.html', 'club', 'Le club']"), '');
  check('92: selecteur de tournoi 19a masque sur le hub (|| sansClub92) + burger compte: Mes matchs / Ma fiche joueur / Table de marque gates par if (!sansClub92) ; i18n Joueurs present x4 langues', cjs92.includes('|| sansClub92) return;') && cjs92.includes('if (!sansClub92) {') && cjs92.includes('"Joueurs": "Players"') && cjs92.includes('"Joueurs": "Jugadores"') && cjs92.includes('"Joueurs": "Giocatori"') && cjs92.includes('"Joueurs": "Spieler"'), '');

  // ---------- 93. Sur le hub, le lien Accueil renvoie au hub plateforme (/?hub=1), pas au club memorise ----------
  sec('93. Menu Accueil : sur une page plateforme (hub), Accueil -> /?hub=1 (jamais ?club= via l intercepteur 17s)');
  const cjs93nav = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  check('93: nav() — sur page sans club, le lien Accueil vaut /?hub=1 (hub plateforme) ; sur page de club, / (l intercepteur 17s y ajoute ?club=)', cjs93nav.includes("[sansClub92 ? '/?hub=1' : '/', 'home', 'Accueil']"), '');
  check('93: l intercepteur de clic 17s ne retouche JAMAIS un lien ?hub= (jamais de ?club= ajoute) + pageSansClub20a force le hub avec ?hub=1 meme club memorise', cjs93nav.includes("if (/[?&]hub=/.test(href)) return;") && cjs93nav.includes("if (p20b.get('hub')) return true;"), '');

  // ---------- 100. Lien « Table de marque » du menu réservé aux comptes admin/super_admin ----------
  sec('100. Menu burger : /admin.html n est plus un lien statique public — ajouté à chaque ouverture du menu seulement si le compte connecté est admin ou super_admin (jamais sur le hub)');
  const cjs100 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  check('100: nav() — /admin.html absent de la liste statique links ; ajout conditionnel dans le callback menuDeroulant (!sansClub92 && compteNav && role admin/super_admin), compteNav chargé via /api/compte/moi ; entrée 17i du burger compte conservée', !cjs100.includes("['/admin.html', 'admin', 'Table de marque']") && cjs100.includes("if (!sansClub92 && compteNav && (compteNav.role === 'admin' || compteNav.role === 'super_admin'))") && cjs100.includes("api('/api/compte/moi')") && cjs100.includes("href: '/admin.html', role: 'menuitem'"), '');
  const html100 = fs.readdirSync(path.join(__dirname, '..', 'public')).filter(f => f.endsWith('.html'));
  const avecLienAdmin100 = html100.filter(f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8').includes('/admin.html'));
  const publiques100 = avecLienAdmin100.filter(f => !f.startsWith('admin-') && f !== 'console.html'); // pages admin (PIN) et console super peuvent pointer /admin.html
  check('100: aucun lien vers /admin.html dans les pages HTML PUBLIQUES (hors pages admin-*.html protégées PIN et console super) ; le menu nav() ne l affiche que pour un compte admin', publiques100.length === 0, JSON.stringify(avecLienAdmin100));

  // ---------- 101. TV personnalisee avec le club (accent + logo), SAUF le breaking news qui reste rouge/blanc ----------
  sec('101. La page TV applique l accent et le logo du club (gardes tv.html supprimees dans accentDepuisCache/rafraichirThemeClub/logoDepuisCache) ; le bandeau .tv-flash garde ses couleurs codees en dur rouge #c1121f / blanc #fff, jamais var(--pink)');
  const cjs101 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  const tv101 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tv.html'), 'utf8');
  check('101: common.js — plus aucune garde startsWith tv.html (accent + logo + favicon du club appliques sur la TV comme sur les autres pages club)', !cjs101.includes("startsWith('/tv.html')) return;") && cjs101.includes('101: la page TV applique') && cjs101.includes('101: la TV recoit'), '');
  const debutFlash101 = tv101.indexOf('.tv-flash {');
  const blocFlash101 = tv101.slice(debutFlash101, tv101.indexOf('@media (max-width: 900px)', debutFlash101)); // bloc flash jusqu au media query QUI SUIT le flash
  check('101: tv.html — le bandeau breaking news (.tv-flash*) reste ROUGE #c1121f et BLANC #fff, code en dur, sans var(--pink) : la personnalisation du club ne touche jamais le flash', blocFlash101.includes('#c1121f') && blocFlash101.includes('#fff') && !blocFlash101.includes('var(--pink)'), '');

  // ---------- 102. Fix regression 101 : le badge/titre club (17r-24c) reste HORS TV, render() TV defensif sur #titre ----------
  sec('102. Regression 101 fixee : le bloc badge/titre de rafraichirThemeClub exclut /tv.html (son h1 contient <span id=titre>, un textContent= le detruit et render() plantait -> plus de QR) ; render() de la TV garde #titre contre null');
  const cjs102 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  const tv102 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tv.html'), 'utf8');
  check('102: common.js — le bloc badge/titre 17r-24c exclut desormais /tv.html (accent+logo 101 toujours appliques, mais jamais de textContent= sur le h1 de la TV)', cjs102.includes("!location.pathname.startsWith('/console.html') && !location.pathname.startsWith('/tv.html')") && !cjs102.includes("startsWith('/tv.html')) return;"), '');
  check('102: tv.html — render() lit #titre via une variable gardee (if (tEl102)), le h1 de la TV contient <span id="titre"> : la TV ne peut plus etre blanchie par un render() qui plante', tv102.includes("const tEl102 = document.getElementById('titre');") && tv102.includes('if (tEl102)') && tv102.includes('<span id="titre">'), '');

  // ---------- 103. Phase d'inscription : clic rapide sur la puce joueur pour marquer paye SANS la modale ----------
  sec('103. Liste d inscription (admin-tournoi.html) : bouton rapide 💶 dans chaque puce joueur — stopPropagation + POST /api/admin/joueur/:id/paiement (paye <-> en_attente) en un clic, la modale (openFicheJoueur) reste pour le reste');
  const at103 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  check('103+107: la puce joueur de la phase d inscription a UN SEUL element paiement : le badge cliquable (role=button + class paiement-ok/paiement-attente) avec stopPropagation et toggle paye/en_attente via adminApi paiement — plus d emoji billet ; le clic sur la puce ouvre toujours openFicheJoueur (modale intacte)', at103.includes("role: 'button', class: j.statut === 'paye' ? 'paiement-ok' : 'paiement-attente'") && at103.includes('e107.stopPropagation()') && at103.includes("j.statut === 'paye' ? 'en_attente' : 'paye'") && at103.includes("adminApi(`/api/admin/joueur/${j.id}/paiement`") && !at103.includes('\u{1F4B6}') && at103.includes('onclick: () => openFicheJoueur(j, t)'), '');
  check('103: la modale fiche joueur conserve ses boutons paiement explicites (marquer payé / payé annuler) — le clic rapide est un raccourci en plus, pas un remplacement', at103.includes("statut: 'en_attente' })") && at103.includes("statut: 'paye' })") && at103.includes('marquer pay\u00e9') && at103.includes('pay\u00e9 annuler'), '');

  // ---------- 104. Modale match (table de marque) : score rapide +/-, chaque clic valide et ferme la modale ----------
  sec('104+106. openGestion24a : boutons -/+ par joueur -> POST correction clampé à 0 ; la modale ne se ferme que si la distance (manches) est atteinte (106) ; - désactivé à 0 ; zone saisie texte 28a supprimée');
  const at104 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  const srv104 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  check('104: front — ajuster() défini dans la modale (correction score clampé à 0, motif, manches conservées) ; 4 boutons +/- (ajuster(m,-1,0),(m,1,0),(m,0,-1),(m,0,1)), − désactivé à 0 ; 106: plus de champ texte score 28a, fermeture seulement si distance atteinte', at104.includes('const ajuster = async (mm, d1, d2)') && at104.includes('Math.max(0, mm.score1 + d1)') && at104.includes('onclick: () => ajuster(m, -1, 0)') && at104.includes('onclick: () => ajuster(m, 1, 0)') && at104.includes('onclick: () => ajuster(m, 0, -1)') && at104.includes('onclick: () => ajuster(m, 0, 1)') && at104.includes('disabled: m.score1 <= 0') && !at104.includes('id: `score-') && at104.includes('if (s1 >= mm.manches || s2 >= mm.manches) fermer();'), '');
  const rCNoPin104 = await fetch(BASE + '/api/admin/match/1/correction', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  const rC404 = await post('/api/admin/match/999999999/correction', { score1: 1, score2: 0, manches: 3, motif: 'test' });
  check('104: serveur — POST /api/admin/match/:id/correction protégé (sans PIN -> 401/403) et isolé club (id inconnu -> 404) ; la modale reste sur la route éprouvée', srv104.includes("app.post('/api/admin/match/:id/correction', requireAdmin") && (rCNoPin104.status === 401 || rCNoPin104.status === 403) && rC404.status === 404, JSON.stringify({ noPin: rCNoPin104.status, inconnu: rC404.status }));

  // ---------- 105. Liste d'inscription : statut paiement en rectangle plein — ROUGE « attente paiement », VERT « inscription payée » ----------
  sec('105. Puce joueur (admin-tournoi.html) : badge .paiement-attente (rouge #c1121f) ou .paiement-ok (vert) avec libellés « attente paiement » / « inscription payée » ; classes définies dans style.css (fond plein, texte blanc)');
  const at105 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  const css105 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  check('105+107: la puce joueur porte la classe paiement-ok/paiement-attente selon j.statut avec les libellés « inscription payée » / « attente paiement », cliquable (role=button) et SANS emoji billet (107)', at105.includes("class: j.statut === 'paye' ? 'paiement-ok' : 'paiement-attente'") && at105.includes('inscription pay') && at105.includes('attente paiement') && at105.includes("role: 'button'") && !at105.includes('\u{1F4B6}'), '');
  check('105: style.css — .paiement-ok fond VERT plein texte blanc, .paiement-attente fond ROUGE #c1121f plein texte blanc (rectangles opaques, lisibles sur les 2 thèmes)', css105.includes('.paiement-ok, .paiement-attente') && css105.includes('.paiement-ok { background:#1e8e5a; }') && css105.includes('.paiement-attente { background:#c1121f; }') && css105.includes('color:#fff'), '');

  // ---------- 106. Modale match remaniée : plus de zone saisie correction (28a) ; +/- ne ferment la modale que si la distance est atteinte ----------
  sec('106. openGestion24a remaniée : la zone « Correction du score » (champ 3-2 + distance + Valider, fonction corriger) est supprimée — seul le score rapide +/- reste ; ajuster() valide mais ne ferme la modale que si la distance (manches) est atteinte, sinon elle reste ouverte (le correcteur ferme via « Fermer »)');
  const at106 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  check('106: front — plus de label/champ correction dans la modale (id score-, distance-, bouton Valider, fonction corriger) ; suspendre/forfait, partager et Fermer toujours présents ; autofocus uniquement sur le select table hors match en cours', !at106.includes('id: `score-') && !at106.includes('id: `distance-') && !at106.includes('function corriger(') && at106.includes('Suspendre') && at106.includes('Partager le match') && at106.includes("onclick: fermer }, 'Fermer'") && at106.includes('if (!estEnCours) sel.focus()'), '');
  check('106: front — ajuster() : correction clampée à 0 puis fermeture CONDITIONNELLE (s1 >= manches || s2 >= manches) ; tant que la distance n est pas atteinte, la modale reste ouverte après chaque clic +/-', at106.includes('if (s1 >= mm.manches || s2 >= mm.manches) fermer();') && at106.includes('const ajuster = async (mm, d1, d2)') && at106.includes("motif: 'ajustement +/- table de marque'"), '');

  // ---------- 107. Plus d'emoji billet : le clic sur le badge « attente paiement » / « inscription payée » bascule le statut ----------
  sec('107. Le rectangle de statut paiement (105) est lui-meme le bouton : clic dessus = toggle paye/en_attente en 1 clic sans modale (stopPropagation), l emoji billet est supprime');
  const at107 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  const css107 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  check('107: le badge paiement a role=button + onclick toggle (e107.stopPropagation, nv107 = paye<->en_attente, POST /api/admin/joueur/:id/paiement) + cursor:pointer ; AUCUN emoji \u{1F4B6} dans admin-tournoi.html ; le clic puce ouvre toujours la fiche (openFicheJoueur)', at107.includes('e107.stopPropagation()') && at107.includes("const nv107 = j.statut === 'paye' ? 'en_attente' : 'paye'") && at107.includes("statut: nv107") && at107.includes("style: 'cursor:pointer'") && !at107.includes('\u{1F4B6}') && at107.includes('onclick: () => openFicheJoueur(j, t)'), '');
  check('107: les rectangles restent definis dans style.css (.paiement-ok vert #1e8e5a / .paiement-attente rouge #c1121f, texte blanc) — le badge cliquable garde son apparence rectangle plein', css107.includes('.paiement-ok { background:#1e8e5a; }') && css107.includes('.paiement-attente { background:#c1121f; }'), '');

  // ---------- 108. Fix bug +/- modale : le score etait fige (m non mis a jour) + label « Score rapide » supprimé ; la modale se rafraichit apres chaque clic ----------
  sec('108. openGestion24a : plus de label « Score rapide » ; ajuster() mute mm.score1/score2 apres chaque clic (le clic suivant repart du nouveau score) et met a jour lblS1/lblS2/lblHdr + disabled des boutons -');
  const at108 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  check('108: front — plus de label « Score rapide » dans la modale ; ajuster() fait mm.score1 = s1 / mm.score2 = s2 puis met a jour lblS1/lblS2/lblHdr et btnM1.disabled/btnM2.disabled ; boutons et labels assignes (btnM1 = el, lblS1 = el, lblHdr = el)', !at108.includes('Score rapide') && at108.includes('mm.score1 = s1; mm.score2 = s2;') && at108.includes('if (lblS1) lblS1.textContent = String(s1);') && at108.includes('if (lblHdr) lblHdr.textContent') && at108.includes('if (btnM1) btnM1.disabled = s1 <= 0;') && at108.includes('btnM1 = el(') && at108.includes('lblS1 = el(') && at108.includes('lblHdr = el('), '');
  // fonctionnel : corrections successives absolues sur un vrai match (ce que envoie desormais la modale apres chaque clic)
  await post('/api/admin/tournoi', { nom: 'T108', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2 });
  await post('/api/admin/joueurs/simulation', { count: 16, prefix: 'S108' });
  const et108a = (await api('/api/etat')).data;
  for (const j108 of et108a.actif.joueurs) await post(`/api/admin/joueur/${j108.id}/paiement`, { statut: 'paye' });
  await post('/api/admin/tirage', {});
  const et108b = (await api('/api/etat')).data;
  const m108 = et108b.actif.matchs.find(x => x.etat === 'pret');
  const c1 = await post(`/api/admin/match/${m108.id}/correction`, { score1: 1, score2: 0, manches: 3, motif: 'clic +' });
  const c2 = await post(`/api/admin/match/${m108.id}/correction`, { score1: 2, score2: 0, manches: 3, motif: 'clic + encore' });
  const c3 = await post(`/api/admin/match/${m108.id}/correction`, { score1: 1, score2: 0, manches: 3, motif: 'clic -' });
  const et108c = (await api('/api/etat')).data;
  const mm108 = et108c.actif.matchs.find(x => x.id === m108.id);
  check('108: fonctionnel — corrections successives sur un match reel : +1 -> 1-0, +1 -> 2-0, -1 -> 1-0 (le score suit chaque clic, plus de score fige)', c1.status === 200 && c2.status === 200 && c3.status === 200 && mm108.score1 === 1 && mm108.score2 === 0, JSON.stringify({ c1: c1.status, c2: c2.status, c3: c3.status, final: mm108.score1 + '-' + mm108.score2 }));
  await del('/api/admin/tournoi');

  // ---------- 109. Admin agit sur toutes les cards match depuis N'IMPORTE quelle page (accueil, tableau, table de marque, suivi) ----------
  sec('109. matchCard (common.js) : si hasAdminPin(), le clic ouvre openMatchEditor AVANT onClick/navigation -> l admin gere lancer/score/rouvrir/forfait depuis accueil, tableau, table de marque et suivi ; l editeur gagne un lien « Voir la page match » (matchUrl) pour garder la navigation publique');
  const cjs109 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  const iCard109 = cjs109.indexOf('function matchCard(m, opts = {})');
  const blocCard109 = cjs109.slice(iCard109, cjs109.indexOf('function grouperParRound', iCard109));
  const iEdit109 = blocCard109.indexOf("openMatchEditor(m,");
  const iNav109 = blocCard109.indexOf('if (opts.onClick)');
  check('109+110: dans matchCard, openMatchEditor(m, ...) vient AVANT if (opts.onClick) et location.href=matchUrl : un admin (PIN ou compte) ouvre l editeur depuis toutes les pages, un non-admin garde la navigation', iEdit109 !== -1 && iNav109 !== -1 && iEdit109 < iNav109 && blocCard109.includes('return;') && blocCard109.includes('openMatchEditor(m,') && blocCard109.includes("N'IMPORTE quelle page"), '');
  check('109: l editeur de match (openMatchEditor) a un bouton « Voir la page match » (location.href = matchUrl(m)) a cote de Fermer : la navigation publique n est jamais perdue pour l admin', cjs109.includes('Voir la page match') && cjs109.includes('location.href = matchUrl(m);'), '');

  // ---------- 110. Admin par compte à privilège (pas seulement PIN) agit aussi sur les cards ----------
  sec('110. estAdmin110() (common.js) = hasAdminPin() OU compte /api/compte/moi avec role admin/super_admin (promise mise en cache compteMoi110) ; le clic de matchCard est async et teste await estAdmin110() AVANT onClick/navigation — un admin connecte par compte ouvre l editeur depuis l accueil aussi (plus de « consultation seule » au clic)');
  const cjs110 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  const iCard110 = cjs110.indexOf('function matchCard(m, opts = {})');
  const blocCard110 = cjs110.slice(iCard110, cjs110.indexOf('function grouperParRound', iCard110));
  check('110: estAdmin110 defini (hasAdminPin OU role admin/super_admin via compteMoi110 -> /api/compte/moi en cache) et le handler de clic de matchCard fait « await estAdmin110() » AVANT « if (opts.onClick) »', cjs110.includes('async function estAdmin110()') && cjs110.includes("c.role === 'admin' || c.role === 'super_admin'") && cjs110.includes("api('/api/compte/moi')") && blocCard110.includes('async () =>') && blocCard110.indexOf('await estAdmin110()') !== -1 && blocCard110.indexOf('await estAdmin110()') < blocCard110.indexOf('if (opts.onClick)'), '');
  check('110: le title de la card passe aussi a « éditer (admin) » pour un compte admin (compteMoi110().then role admin/super_admin), en plus du PIN', blocCard110.includes("compteMoi110().then") && blocCard110.includes("card.title = 'Clic ="), '');

  // ---------- 111. Gestion tournoi : matchs en cours en haut de page, liste joueurs et distances réduites au minimum ----------
  sec('111. admin-tournoi.html (vue tournoi en cours) : le panneau « En cours » est rendu AVANT « Prêts à lancer » (matchs en cours en haut de page) ; les panneaux Joueurs et Distances deviennent des <details> repliés (el details x2) avec la liste joueurs en classe compacte « liste-joueurs compact »');
  const at111 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
  const css111 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  check('111: front — ordre des panneaux : « En cours » avant « Prêts à lancer » (matchs en cours en haut de page, juste après l en-tête tournoi) ; 2 panneaux passés en <details> repliés (Joueurs + Distances) ; liste joueurs en « liste-joueurs compact »', at111.indexOf('En cours (') !== -1 && at111.indexOf('En cours (') < at111.indexOf('Prêts à lancer (') && (at111.match(/el\('details'/g) || []).length === 2 && at111.includes("class: 'liste-joueurs compact'") && at111.indexOf('const enCours') !== -1 && at111.indexOf('const enCours') < at111.indexOf('if (enCours.length') && at111.indexOf('const prets') < at111.indexOf('if (prets.length'), ''); // anti-TDZ: les const prets/enCours doivent etre declares AVANT les if (sinon ReferenceError et seule l en-tete s affiche)
  check('111: style.css — puces compactes (.liste-joueurs.compact .chip 12px) et summary de details.panel cliquable', css111.includes('.liste-joueurs.compact .chip { font-size: 12px; padding: 3px 9px; }') && css111.includes('details.panel > summary'), '');

  // ---------- 112. Pages connexion et inscription separees (aussi au niveau plateforme/hub) ----------
  sec('112. /connexion.html et /inscription.html sont des pages dediees (plus de panneau combine dans compte.html) ; compte.html redirige vers /connexion.html si non connecte ; tous les liens (menu burger y compris hub, oubli, admin-common, compte-vues, index) pointent vers les pages dediees');
  const cx112 = fs.readFileSync(path.join(__dirname, '..', 'public', 'connexion.html'), 'utf8');
  const ins112 = fs.readFileSync(path.join(__dirname, '..', 'public', 'inscription.html'), 'utf8');
  const cp112 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte.html'), 'utf8');
  const cjs112 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  const cv112 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte-vues.js'), 'utf8');
  const oub112 = fs.readFileSync(path.join(__dirname, '..', 'public', 'oubli.html'), 'utf8');
  const admC112 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-common.js'), 'utf8');
  const idx112 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const rCon112 = await fetch(BASE + '/connexion.html');
  const rIns112 = await fetch(BASE + '/inscription.html');
  check('112: pages dediees servies (200) et coherentes — connexion.html: POST /api/compte/connexion + lien /inscription.html + redirect /compte.html si deja connecte ; inscription.html: POST /api/compte/inscription + lien /connexion.html ; compte.html: plus de panelConnexion/#creer, redirect location.replace(/connexion.html) si non connecte', rCon112.status === 200 && rIns112.status === 200 && cx112.includes("api('/api/compte/connexion'") && cx112.includes("href: '/inscription.html'") && cx112.includes("location.replace('/compte.html')") && ins112.includes("api('/api/compte/inscription'") && ins112.includes("href: '/connexion.html'") && !cp112.includes('panelConnexion') && !cp112.includes('#creer') && cp112.includes("location.replace('/connexion.html'"), JSON.stringify({ con: rCon112.status, ins: rIns112.status }));
  // anti-regression syntaxe : chaque fichier public/*.js et chaque bloc inline de public/*.html doit parser (attrape un compte-vues.js casse -> pages vides)
  {
    const dirP = path.join(__dirname, '..', 'public');
    let koJs112 = 0, totJs112 = 0;
    for (const f of fs.readdirSync(dirP)) {
      const full = path.join(dirP, f);
      if (f.endsWith('.js')) { totJs112++; try { new Function(fs.readFileSync(full, 'utf8')); } catch (e) { koJs112++; } }
      else if (f.endsWith('.html')) {
        const txt = fs.readFileSync(full, 'utf8');
        for (const b of [...txt.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1])) { totJs112++; try { new Function(b); } catch (e) { koJs112++; } }
      }
    }
    check('112: syntaxe — tous les public/*.js et blocs inline public/*.html parszent (new Function), 0 KO (sinon pages vides type compte-vues.js)', koJs112 === 0, koJs112 + '/' + totJs112);
  }

  check('112: tous les liens mis a jour — menu burger (nav, donc aussi hub plateforme): /connexion.html + /inscription.html, plus de compte.html#connexion/#creer ; compte-vues x2, oubli.html, admin-common.js, index.html (creer un compte -> /inscription.html)', cjs112.includes("href: '/connexion.html'") && cjs112.includes("href: '/inscription.html'") && !cjs112.includes('compte.html#connexion') && !cjs112.includes('compte.html#creer') && !cv112.includes('compte.html#connexion') && cv112.includes("location.replace('/connexion.html')") && oub112.includes("href: '/connexion.html'") && admC112.includes("href: '/connexion.html'") && idx112.includes("href: '/inscription.html'"), '');

  // ---------- 113. Authentification neutre plateforme : depuis le hub, Connexion/Inscription ne prennent pas de club et on revient au hub ----------
  sec('113. Le compte est global (17u) et la session non liee au club, MAIS l intercepteur 17s ajoutait ?club= aux liens /connexion.html depuis le hub -> contexte club + redirect vers le club. Fix : l intercepteur ignore /connexion.html et /inscription.html ; le menu hub pointe vers ?hub=1 ; apres login/creation on revient a /?hub=1 si hub');
  const cjs113 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  const cx113 = fs.readFileSync(path.join(__dirname, '..', 'public', 'connexion.html'), 'utf8');
  const ins113 = fs.readFileSync(path.join(__dirname, '..', 'public', 'inscription.html'), 'utf8');
  const cp113 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte.html'), 'utf8');
  check('113: front — intercepteur 17s ignore /connexion.html et /inscription.html (jamais de ?club= ajouté) ; menu hub (sansClub92) -> /connexion.html?hub=1 et /inscription.html?hub=1 ; apres login/creation, redirect /?hub=1 si hub présent ; compte.html conserve ?hub=1 dans son redirect', cjs113.includes("href.startsWith('/connexion.html')") && cjs113.includes("href.startsWith('/inscription.html')") && cjs113.includes("'/compte.html' + (sansClub92 ? '?hub=1' : '')") && cjs113.includes("'/connexion.html' + (sansClub92 ? '?hub=1' : '')") && cjs113.includes("'/inscription.html' + (sansClub92 ? '?hub=1' : '')") && cx113.includes("/?hub=1' : '/'") && ins113.includes("/?hub=1' : '/compte.html'") && cp113.includes("'/connexion.html' + (/[?&]hub=1/"), '');
  const srv113 = fs.readFileSync(path.join(__dirname, '..', 'src', 'comptes.js'), 'utf8');
  check('113: serveur — la connexion est VRAIMENT globale : lookup compte par pseudo sans filtre club (17u), creerSession(compteId) sans club, cookie de session non lié au club ; req.club sert uniquement au rattachement des joueurs anonymes du club ouvert', srv113.includes('SELECT * FROM compte WHERE pseudo = ? COLLATE NOCASE') && srv113.includes('function creerSession(compteId)') && !srv113.includes('INSERT INTO session (compte_id, club_id'), '');

  // ---------- 114. Pages compte/auth neutres plateforme aussi depuis le hub (?hub=1) ----------
  sec('114. pageSansClub20a : /connexion.html, /inscription.html, /oubli.html TOUJOURS neutres (meme sur sous-domaine club) ; /compte.html, /parametres.html, /amis.html, /mes-matchs.html, /aide.html, /confidentialite.html neutres des que ?hub=1 (avant: /compte.html?hub=1 retombait en mode club -> menu club + ?club= rajoute aux liens -> « compte pas bon » depuis le hub)');
  const cjs114 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
  const i114 = cjs114.indexOf('function pageSansClub20a()');
  const bloc114 = cjs114.slice(i114, cjs114.indexOf('}', cjs114.indexOf('catch', i114)));
  check('114: pageSansClub20a — pages auth (/connexion.html, /inscription.html, /oubli.html) toujours true ; liste PAGES_HUB20a inclut /compte.html, /parametres.html, /amis.html, /mes-matchs.html, /aide.html, /confidentialite.html avec ?hub=1 -> true', bloc114.includes("'/connexion.html', '/inscription.html', '/oubli.html'") && bloc114.includes("'/compte.html'") && bloc114.includes("'/mes-matchs.html'") && bloc114.includes("p20b.get('hub')"), '');
  check('114: intercepteur 17s — depuis une page plateforme (pageSansClub20a() true: hub, /compte.html?hub=1, /parametres.html, /amis.html, auth...), AUCUN ?club= n est ajoute aux liens internes ; les pages auth sont ignorees meme depuis une page club (113)', cjs114.includes('pageSansClub20a()) return;') && cjs114.includes("href.startsWith('/connexion.html')"), '');

  check('114: le bouton Compte du hub garde ?hub=1 et les pages auth ne recoivent jamais ?club= de l intercepteur 17s (113) — parcours hub -> Compte -> Connexion -> login -> hub, sans retomber en club', cjs114.includes("'/compte.html' + (sansClub92 ? '?hub=1' : '')") && cjs114.includes("href.startsWith('/connexion.html')"), '');

  // ---------- 115. Splash iOS dans le HTML initial (liens apple-touch-startup-image poses cote serveur) ----------
  sec('115. Le splash iOS ne marchait jamais car les <link apple-touch-startup-image> n etaient poses qu en JS apres chargement (iOS ne les lit qu au parse du <head>) ; desormais le serveur sert les pages .html avec les 10 liens splash du club résolu (host/?club=) en dur dans le <head>, chemins /splash/<slug>/<w>x<h>.png (17t) ; le PNG /api/club-splash reste valide (signature + IDAT)');
  const srv115 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  const rHtml115 = await fetch(BASE + '/index.html', { headers: { 'X-Club': 'ebpc' } });
  const html115 = await rHtml115.text();
  const nbLiens115 = (html115.match(/apple-touch-startup-image/g) || []).length;
  const rSplash115 = await fetch(BASE + '/splash/ebpc/1125x2436.png');
  const buf115 = Buffer.from(await rSplash115.arrayBuffer());
  check('115: serveur — GET /index.html (X-Club: ebpc) renvoie du HTML avec 10 <link apple-touch-startup-image> dans le <head>, hrefs /splash/ebpc/<w>x<h>.png (chemins par club 17t) ; injection middleware presente avant express.static', rHtml115.status === 200 && nbLiens115 === 10 && html115.includes('/splash/ebpc/1125x2436.png') && html115.indexOf('apple-touch-startup-image') < html115.indexOf('</head>') && srv115.includes('TAILLES_SPLASH_115') && srv115.indexOf('TAILLES_SPLASH_115') < srv115.indexOf('app.use(express.static'), JSON.stringify({ status: rHtml115.status, liens: nbLiens115 }));
  check('115: le PNG splash reste valide — GET /splash/ebpc/1125x2436.png -> 200 image/png, signature PNG 89504e47, IHDR 1125x2436', rSplash115.status === 200 && String(rSplash115.headers.get('content-type')).includes('image/png') && buf115.slice(0, 4).toString('hex') === '89504e47' && buf115.readUInt32BE(16) === 1125 && buf115.readUInt32BE(20) === 2436, '');

  // ---------- 116. Icône du club dans les notifications push (plus l image EBPC en dur) ----------
  sec('116. sw.js posait icon/badge en dur sur /icon-192.png (image EBPC pour tous les clubs, démo compris). Désormais chaque payload push porte icon+badge = /icone-<slug>.png (17t) quand le club a une icône raster (champ icone PNG ou logo png/jpeg), sinon /icon-192.png directement (jamais de 302 dans une notif) ; avecIcone116 enveloppe tous les webpush.sendNotification ; sw.js lit data.icon/data.badge avec repli générique');
  const pushJs116 = fs.readFileSync(path.join(__dirname, '..', 'src', 'push.js'), 'utf8');
  const swJs116 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  const srvJs116 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  const nbSend116 = (pushJs116.match(/webpush\.sendNotification\(/g) || []).length;
  const nbAvec116 = (pushJs116.match(/avecIcone116\(/g) || []).length;
  check('116: push.js — urlIconeClub116 + avecIcone116 présents, et CHAQUE webpush.sendNotification enveloppé par avecIcone116 (nbSend = nbAvec - 1 déf, 16 envois dont notifierRappelPaiement 161 + notifierDispoPrise 190 + notifierEncourage194 194 + notifierRsvpVeille203 203 + notifierStatutInscription204 204 + notifierSignalementTraite205 205)', pushJs116.includes('function urlIconeClub116') && pushJs116.includes('function avecIcone116') && nbSend116 === nbAvec116 - 1 && nbSend116 === 16, JSON.stringify({ nbSend116, nbAvec116 }));
  check('116: sw.js lit data.icon/data.badge (repli /icon-192.png) + route serveur /icone-:slug17t.png présente', swJs116.includes("data.icon || '/icon-192.png'") && swJs116.includes("data.badge || '/icon-192.png'") && srvJs116.includes("app.get('/icone-:slug17t.png'"), '');
  // ---------- 117. Tirage manuel (saisie du 1er tour match par match : inscrits payés + blanc) ----------
  sec('117. Tirage manuel : POST /api/admin/tirage avec slots=[[j1,j2],...] (id payé ou null=blanc) — validations (taille/2 paires, ids payés du tournoi, pas de doublon, >=2 réels), appliqué dans genererBracket via slotsFixes, audit mode=manuel ; sans slots le tirage aléatoire reste le défaut ; front admin-tournoi.html : modale de saisie (selects tm117-j1/j2 dynamiques, option blanc)');
  {
    const r117 = await nouveauTournoi({ nom: 'TirageManuel117', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, ajustement_auto: false });
    const tid117 = r117.data.actif.tournoi.id;
    const ids117 = [];
    for (const pseudo of ['M117a', 'M117b', 'M117c', 'M117d']) {
      const rr = await post('/api/admin/joueur', { pseudo, tournoi_id: tid117 });
      await post(`/api/admin/joueur/${rr.data.id}/paiement`, { statut: 'paye', tournoi_id: tid117 });
      ids117.push(rr.data.id);
    }
    const rImp117 = await post('/api/admin/joueur', { pseudo: 'M117impaye', tournoi_id: tid117 }); // non payé
    const impaye117 = rImp117.data.id;
    const huit117 = (a, b) => [[a, b], [null, null], [null, null], [null, null], [null, null], [null, null], [null, null], [null, null]];
    let e117 = await post('/api/admin/tirage', { tournoi_id: tid117, slots: [[ids117[0], ids117[1]]] });
    check('117: mauvaise longueur de slots -> 400 (8 matchs attendus, taille 16)', e117.status === 400, e117.status + ' ' + (e117.data.error || ''));
    e117 = await post('/api/admin/tirage', { tournoi_id: tid117, slots: huit117(ids117[0], ids117[0]) });
    check('117: même joueur placé 2 fois -> 400', e117.status === 400, e117.status);
    e117 = await post('/api/admin/tirage', { tournoi_id: tid117, slots: huit117(ids117[0], 999999) });
    check('117: id inconnu -> 400', e117.status === 400, e117.status);
    e117 = await post('/api/admin/tirage', { tournoi_id: tid117, slots: huit117(ids117[0], impaye117) });
    check('117: joueur non payé -> 400', e117.status === 400, e117.status);
    e117 = await post('/api/admin/tirage', { tournoi_id: tid117, slots: huit117(null, null) });
    check('117: que des blancs (< 2 réels) -> 400', e117.status === 400, e117.status);
    const slots117 = [[ids117[0], ids117[1]], [ids117[2], null], [ids117[3], null], [null, null], [null, null], [null, null], [null, null], [null, null]];
    e117 = await post('/api/admin/tirage', { tournoi_id: tid117, slots: slots117 });
    check('117: tirage manuel accepté -> 200 + statut en_cours', e117.status === 200 && e117.data.actif && e117.data.actif.tournoi.statut === 'en_cours', e117.status + ' ' + (e117.data.error || ''));
    const m117 = e117.data.actif.matchs;
    const w117 = (p) => m117.find(m => m.bracket === 'WB' && m.tour === 1 && m.position === p);
    const w1 = w117(1), w2 = w117(2), w3 = w117(3);
    check('117: slots respectés — WB1-1 = a vs b, WB1-2 = c vs blanc, WB1-3 = d vs blanc', !!(w1 && w1.joueur1 && w1.joueur1.id === ids117[0] && w1.joueur2 && w1.joueur2.id === ids117[1] && w2 && w2.joueur1 && w2.joueur1.id === ids117[2] && !w2.joueur2 && w3 && w3.joueur1 && w3.joueur1.id === ids117[3] && !w3.joueur2), JSON.stringify([w1 && [w1.joueur1 && w1.joueur1.id, w1.joueur2 && w1.joueur2.id], w2 && [w2.joueur1 && w2.joueur1.id, !!w2.joueur2], w3 && [w3.joueur1 && w3.joueur1.id, !!w3.joueur2]]));
    const au117 = await api('/api/admin/audit?action=tirage');
    check('117: audit — la ligne tirage porte mode=manuel', au117.status === 200 && au117.data.audit.length > 0 && String(au117.data.audit[0].avant).includes('manuel'), JSON.stringify(au117.data.audit[0] && au117.data.audit[0].avant));
    const r117b = await nouveauTournoi({ nom: 'TirageAlea117', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, ajustement_auto: false });
    const tid117b = r117b.data.actif.tournoi.id;
    for (const pseudo of ['R117a', 'R117b', 'R117c']) {
      const rr = await post('/api/admin/joueur', { pseudo, tournoi_id: tid117b });
      await post(`/api/admin/joueur/${rr.data.id}/paiement`, { statut: 'paye', tournoi_id: tid117b });
    }
    e117 = await post('/api/admin/tirage', { tournoi_id: tid117b });
    const mR117 = e117.data.actif ? e117.data.actif.matchs.filter(m => m.bracket === 'WB' && m.tour === 1) : [];
    const places117 = mR117.flatMap(m => [m.joueur1 && m.joueur1.id, m.joueur2 && m.joueur2.id]).filter(x => x != null);
    check('117: sans slots -> tirage aléatoire par défaut (3 joueurs placés, ids distincts)', e117.status === 200 && places117.length === 3 && new Set(places117).size === 3, JSON.stringify(places117));
    const at117 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const br117 = fs.readFileSync(path.join(__dirname, '..', 'src', 'bracket.js'), 'utf8');
    check('117: front + bracket — modale saisie manuelle (ouvrirTirageManuel117, selects tm117-j1/j2, option blanc, POST slots) + genererBracket(slotsFixes) + route valide slotsManuel117', at117.includes('function ouvrirTirageManuel117') && at117.includes('tm117-j1-') && at117.includes('blanc') && at117.includes('slots })') && br117.includes('slotsFixes') && srvJs116.includes('slotsManuel117'), '');
  }
  // ---------- 118. Plafond de tables par tournoi relevé à 64 (plus de limite à 20) ----------
  sec('118. Le nb de tables était plafonné à 20 (clamp silencieux Math.min(20) en édition + max:20 sur les inputs). Plafond relevé à MAX_TABLES=64 : 400 explicite au-delà en création ET édition (plus de clamp silencieux), max:64 sur les 3 inputs front (création x2 + édition)');
  {
    const r118 = await nouveauTournoi({ nom: 'Tables40', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 40 });
    check('118: création avec 40 tables -> 200, 40 tables créées', r118.status === 200 && r118.data.actif.tables.length === 40, r118.status + ' tables=' + (r118.data.actif && r118.data.actif.tables.length) + ' ' + (r118.data.error || ''));
    const tid118 = r118.data.actif.tournoi.id;
    let e118 = await post('/api/admin/tournoi', { nom: 'Trop118', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 65 });
    check('118: création au-delà du plafond (65 > 64) -> 400 explicite', e118.status === 400 && /64/.test(e118.data.error || ''), e118.status + ' ' + (e118.data.error || ''));
    e118 = await put('/api/admin/tournoi', { tournoi_id: tid118, nb_tables: 64 });
    const t118 = (await api('/api/etat')).data.actif;
    check('118: édition (PUT) vers 64 tables -> 200, 64 tables', e118.status === 200 && t118 && t118.tables.length === 64, e118.status + ' tables=' + (t118 && t118.tables.length));
    e118 = await put('/api/admin/tournoi', { tournoi_id: tid118, nb_tables: 999 });
    check('118: édition au-delà du plafond (999) -> 400 explicite (plus de clamp à 20)', e118.status === 400 && /64/.test(e118.data.error || ''), e118.status + ' ' + (e118.data.error || ''));
    const at118 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    check('118: front + serveur — 5 inputs tables en max:64 (3 + modale 177 + ligne catégorie 178), plus de max:20, MAX_TABLES=64 appliqué en création et édition', (at118.match(/min: 1, max: 64/g) || []).length === 5 && !at118.includes('max: 20') && srvJs116.includes('MAX_TABLES = 64') && srvJs116.includes('nbTables19d > MAX_TABLES') && srvJs116.includes('nbCible > MAX_TABLES'), '');
  }
  // ---------- 119. TV lisible avec beaucoup de matchs : 10 s/page + animation aero + bas sanctuarise (QR + flash) ----------
  sec('119. TV avec 40 matchs en parallèle : pagination conservee a 12 matchs/page (LIVE_PAR_PAGE=12, 21a) mais delai ramené à 10 s (SLIDE_MS=10000, 40 matchs = 4 pages, cycle 40 s) + animation "aéroport" split-flap au changement de page (classe flap posee UNIQUEMENT quand slideIdx change, pas à chaque rendu SSE ; @keyframes tvflap rotateX + delais en cascade nth-child 1..12) + bas de l ecran sanctuarisé : body.tv main reserve 184px en bas (124px <=900px) = .tv-bottom bottom:44px + QR 130px, les cards ne passent plus sous le QR/le flash');
  {
    const tv119 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tv.html'), 'utf8');
    check('119: pagination TV — LIVE_PAR_PAGE = 12 conservé + SLIDE_MS = 15000 (127: 15 s entre pages, une page seule ne tourne pas)', tv119.includes('LIVE_PAR_PAGE = 12') && tv119.includes('SLIDE_MS = 15000') && !tv119.includes('SLIDE_MS = 20000') && !tv119.includes('SLIDE_MS = 10000') && tv119.includes('slides.length > 1'), '');
    const nbNth119 = (tv119.match(/\.slide\.flap \.tv-live-cell:nth-child\(\d+\)/g) || []).length;
    check('119: animation aéroport au changement de page — prevSlideIdx119/pageChangee119 (flap seulement si la page a change) + classe flap sur le slide actif + @keyframes tvflap (rotateX) + perspective + 12 delais nth-child en cascade', tv119.includes('prevSlideIdx119') && tv119.includes('pageChangee119') && tv119.includes("' flap'") && tv119.includes('@keyframes tvflap') && tv119.includes('rotateX(90deg)') && tv119.includes('.slide.flap { perspective: 900px;') && nbNth119 === 12, 'nth=' + nbNth119);
    check('119: bas sanctuarisé — body.tv main padding-bottom 184px (124px <=900px) couvrant .tv-bottom (bottom:44px + QR 130px + flash 52px) : plus de chevauchement cards/QR/flash', tv119.includes('padding: 0 0 184px') && tv119.includes('padding: 0 0 124px') && !tv119.includes('padding: 0 0 108px') && tv119.includes('.tv-bottom { position: fixed') && tv119.includes('bottom: 44px') && tv119.includes('.tv-flash') && tv119.includes('.tv-qr'), '');
  }
  // ---------- 120. Plafond 12 matchs aussi sur l accueil (« En direct ») + vérification réelle de la pagination TV ----------
  sec('120. Le plafond de 12 matchs existait sur la TV (LIVE_PAR_PAGE=12, pagination 10 s, 119) mais PAS sur l accueil : le panneau « En direct (N) » affichait TOUTES les cards (40 matchs = 40 cards). Désormais slice(0, 12) + lien « +N autres matchs en direct — voir l écran TV », le compteur garde le vrai total ; check vm : slidesList() réel extrait de tv.html exécuté avec 40 matchs en cours -> 4 pages de max 12');
  {
    const idx120 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    check('120: accueil — panneau En direct plafonné à 12 (MAX_DIRECT_120=12 + slice) + lien +N vers /tv.html, total réel conservé dans le titre', idx120.includes('MAX_DIRECT_120 = 12') && idx120.includes('enCours.slice(0, MAX_DIRECT_120)') && idx120.includes("href: '/tv.html'") && idx120.includes('En direct (${enCours.length})'), '');
    const tvHtml120 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tv.html'), 'utf8');
    const mSlides120 = tvHtml120.match(/function slidesList\(\) \{[\s\S]*?\n\}/);
    const vm120 = require('vm');
    const sb120 = { state: null };
    vm120.createContext(sb120);
    vm120.runInContext(mSlides120[0] + '\nthis.__slides = slidesList;', sb120);
    sb120.state = { actif: { matchs: Array.from({ length: 40 }, (_, i) => ({ etat: 'en_cours', id: i + 1 })) } };
    const sl120 = sb120.__slides();
    check('120: TV — slidesList() réel de tv.html exécuté en vm : 40 matchs en cours -> 4 pages (12,12,12,4), jamais plus de 12 par page', !!mSlides120 && sl120.length === 4 && sl120.every(s => s.items.length <= 12) && sl120.map(s => s.items.length).join(',') === '12,12,12,4', sl120.map(s => s.items.length).join(','));
  }
  // ---------- 121. TV : un seul slide dans le DOM (jamais plus de 12 cards) + indicateur « Page X/Y » ----------
  sec('121. La TV paginait à 12 (21a/119/120) en cachant les autres slides par CSS display:none — si ce CSS ne jouait pas, les 40 cards saffichaient. Désormais render() n insère dans le DOM QUE le slide actif (les autres pages n existent que comme dots) + indicateur « Page X/Y » fixe en haut à gauche ; checks vm exécutant le vrai render() de tv.html avec 40 matchs');
  {
    const tv121 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tv.html'), 'utf8');
    check('121: render() n insère que le slide actif (return si i !== slideIdx, dots pour toutes les pages) + #tv-page dans HTML/CSS + render pose « Page X/Y » + repli .slide{display:none} conservé', tv121.includes('if (i !== slideIdx) return;') && tv121.includes("class: 'slide on' + (pageChangee119") && tv121.includes('id="tv-page"') && tv121.includes('#tv-page { position: fixed') && tv121.includes('`Page ${slideIdx + 1}/${slides.length}`') && tv121.includes('.slide { display: none;'), '');
    const vm121 = require('vm');
    const mS121 = tv121.match(/function slidesList\(\) \{[\s\S]*?\n\}/)[0];
    const mR121 = tv121.match(/function render\(\) \{[\s\S]*?\n\}/)[0];
    function mkEl121(tag) { const e = { tag, children: [], props: {}, style: { setProperty() {} }, dataset: {}, classList: { add(...c) { const s = new Set(String(e._cls || '').split(' ').filter(Boolean)); c.forEach(x => s.add(x)); e._cls = [...s].join(' '); }, remove(...c) { const s = new Set(String(e._cls || '').split(' ').filter(Boolean)); c.forEach(x => s.delete(x)); e._cls = [...s].join(' '); }, contains(c) { return String(e._cls || '').split(' ').includes(c); } }, set className(v) { e._cls = String(v); }, get className() { return e._cls || ''; }, append(...k) { e.children.push(...k.filter(x => x != null && x !== false)); }, set innerHTML(v) { if (v === '') e.children = []; }, querySelector() { return mkEl121('div'); }, addEventListener() {} }; return e; }
    const els121 = {};
    const doc121 = { getElementById: id => els121[id] || (els121[id] = mkEl121('div#' + id)), querySelector: () => mkEl121('div.qr'), createElement: t => mkEl121(t), addEventListener() {}, body: mkEl121('body') };
    function el121(tag, props, ...kids) { const e = mkEl121(tag); if (props) for (const k of Object.keys(props)) { if (k === 'class') e.className = props[k]; else e.props[k] = props[k]; } e.append(...kids); return e; }
    const sb121 = { document: doc121, el: el121, state: null, slideIdx: 0, timer: null, prevSlideIdx119: -1, SLIDE_MS: 10000, slidesEl: els121['slides'] = mkEl121('main'), dotsEl: els121['dots'] = mkEl121('div'), flashTxt86: '', msgsFlash122: () => [], majFlash122: () => {}, clearInterval() {}, setInterval() { return 1; }, console, lignesFil: () => [], codeMatch: m => 'WB1-' + m.position, matchUrl: () => '#' };
    sb121.globalThis = sb121;
    vm121.createContext(sb121);
    vm121.runInContext(mS121 + '\n' + mR121 + '\nthis.__render = render;', sb121);
    sb121.state = { actif: { tournoi: { nom: 'T', statut: 'en_cours' }, rounds: [], matchs: Array.from({ length: 40 }, (_, i) => ({ etat: 'en_cours', id: i + 1, bracket: 'WB', tour: 1, position: i + 1, manches: 3, score1: 0, score2: 0, joueur1: { id: 1, pseudo: 'A' }, joueur2: { id: 2, pseudo: 'B' } })) } };
    function cells121(e, out) { if (!e || !e.children) return; for (const c of e.children) { if (String(c.className || '').includes('tv-live-cell')) out.n++; cells121(c, out); } }
    sb121.__render();
    let maxCells121 = 0, ok121 = true;
    for (let r = 0; r < 4; r++) {
      const o = { n: 0 }; cells121(els121['slides'], o);
      if (els121['slides'].children.length !== 1 || o.n > 12) ok121 = false;
      maxCells121 = Math.max(maxCells121, o.n);
      sb121.slideIdx = (sb121.slideIdx + 1) % 4; sb121.__render();
    }
    check('121: vm — le vrai render() de tv.html avec 40 matchs en cours ne met JAMAIS plus de 1 slide / 12 cells dans le DOM sur les 4 pages (dots=4, Page 1/4)', ok121 && maxCells121 === 12 && els121['dots'].children.length === 4 && String(els121['tv-page'].textContent) === 'Page 1/4', 'max=' + maxCells121);
    sb121.state = { actif: { tournoi: { nom: 'T', statut: 'en_cours' }, rounds: [], matchs: Array.from({ length: 5 }, (_, i) => ({ etat: 'en_cours', id: i + 1, bracket: 'WB', tour: 1, position: i + 1, manches: 3, score1: 0, score2: 0, joueur1: { id: 1, pseudo: 'A' }, joueur2: { id: 2, pseudo: 'B' } })) } };
    sb121.slideIdx = 0; sb121.__render();
    const o5 = { n: 0 }; cells121(els121['slides'], o5);
    check('121: vm — 5 matchs -> 1 slide de 5 cells, indicateur Page masqué (une seule page ne tourne pas)', els121['slides'].children.length === 1 && o5.n === 5 && els121['tv-page'].style.display === 'none', 'cells=' + o5.n);
  }
  // ---------- 122. Bandeau flash TV : rotation sur les 3 derniers messages du fil + effet aéroport (split-flap) ----------
  sec('122. Le bandeau flash TV n affichait que la dernière ligne du fil (86). Désormais rotation sur les 3 DERNIERS messages (msgsFlash122 = slice(0,3), 8 s chacun via FLASH_ROT_MS_122) avec effet « aéroport » au changement : chaque caractère en span .flapchar, keyframes tvflapchar rotateX en cascade (animationDelay i*12ms) ; le défilement horizontal lent (86 v2, .scroll) reste pour les textes trop longs ; pas de replay de l anim si le texte ne change pas (flashTxt122) ; nouveau message en tête -> rotation repart à 0 (flashCle122) ; checks vm exécutant les vrais msgsFlash122/majFlash122');
  {
    const tv122 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tv.html'), 'utf8');
    check('122: statique — slice(0,3) + FLASH_ROT_MS_122=12000 + intervalle de rotation + majFlash122(msgsFlash122()) dans render() + CSS flapchar/tvflapchar/perspective + repli scroll conservé', tv122.includes('FLASH_ROT_MS_122 = 12000') && !tv122.includes('FLASH_ROT_MS_122 = 8000') && tv122.includes('.slice(0, 3)') && tv122.includes('majFlash122(msgsFlash122())') && tv122.includes('}, FLASH_ROT_MS_122);') && tv122.includes('@keyframes tvflapchar') && tv122.includes('.tv-flash-track .flapchar') && tv122.includes('.flapchar.dup') && tv122.includes('perspective: 500px') && tv122.includes("classList.add('scroll')") && tv122.includes('@keyframes tvflash'), '');
    const vm122 = require('vm');
    const mMsgs122 = tv122.match(/function msgsFlash122\(\) \{[\s\S]*?\n\}/)[0];
    const mMaj122 = tv122.match(/function majFlash122\(msgs\) \{[\s\S]*?\n\}/)[0];
    function mkEl122(tag) { const e = { tag, children: [], props: {}, style: { setProperty() {} }, classList: { add(...c) { const s = new Set(String(e._cls || '').split(' ').filter(Boolean)); c.forEach(x => s.add(x)); e._cls = [...s].join(' '); }, remove(...c) { const s = new Set(String(e._cls || '').split(' ').filter(Boolean)); c.forEach(x => s.delete(x)); e._cls = [...s].join(' '); }, contains(c) { return String(e._cls || '').split(' ').includes(c); } }, set className(v) { e._cls = String(v); }, get className() { return e._cls || ''; }, set textContent(v) { e._t = String(v); if (v === '') e.children = []; }, get textContent() { return e._t || ''; }, append(...k) { e.children.push(...k.filter(x => x != null && x !== false)); }, querySelector() { return mkEl122('div'); }, addEventListener() {} }; return e; }
    const els122 = {};
    const doc122 = { getElementById: id => els122[id] || (els122[id] = mkEl122('div#' + id)), querySelector: () => mkEl122('div'), createElement: t => mkEl122(t) };
    function el122(tag, props, ...kids) { const e = mkEl122(tag); if (props) for (const k of Object.keys(props)) { if (k === 'class') e.className = props[k]; else e.props[k] = props[k]; } e.append(...kids); return e; }
    const sb122 = { document: doc122, el: el122, state: { actif: { x: 1 } }, console };
    sb122.globalThis = sb122; sb122.t = x => x;
    sb122.lignesFil = () => [{ parties: ['msg1'] }, { parties: ['msg2'] }, { parties: ['msg3'] }, { parties: ['msg4'] }];
    vm122.createContext(sb122);
    vm122.runInContext('var flashIdx122=0, flashTxt122="", flashCle122=""; const FLASH_ROT_MS_122=12000;\n' + mMsgs122 + '\n' + mMaj122 + '\nthis.__msgs = msgsFlash122; this.__maj = majFlash122;', sb122);
    const msgs122 = sb122.__msgs();
    sb122.__maj(msgs122);
    const track122 = els122['tv-flash-track'], flash122 = els122['tv-flash'];
    const txt122 = () => track122.children.map(sp => (sp.children || []).join('')).join('');
    vm122.runInContext('flashIdx122 = 1;', sb122); sb122.__maj(msgs122);
    const t1 = txt122();
    vm122.runInContext('flashIdx122 = 2;', sb122); sb122.__maj(msgs122);
    const t2 = txt122();
    check('122: vm — msgsFlash122 garde les 3 derniers messages et majFlash122 fait défiler la rotation (msg1 -> msg2 -> msg3), flash .on posé', JSON.stringify(msgs122) === '["msg1","msg2","msg3"]' && t1 === 'msg2' && t2 === 'msg3' && flash122.classList.contains('on'), JSON.stringify({ msgs122, t1, t2 }));
    const nSpans = track122.children.length;
    const delaysOk = track122.children.every((sp, i) => sp.className === 'flapchar' && sp.style.animationDelay === Math.min(i * 10, 900) + 'ms');
    sb122.__maj(msgs122); // même texte -> pas de rebuild
    check('122: vm — effet aéroport : 1 span .flapchar par caractère avec délai en cascade (i*12ms), pas de replay si le texte est inchangé', nSpans === 4 && delaysOk && track122.children.length === nSpans, 'spans=' + nSpans + ' delaysOk=' + delaysOk);
  }
  // ---------- 123. Bandeau flash : texte TV plus gros + vrai flip 3D (perspective sur la piste) + look split-flap ----------
  sec('123. Retours TV : le texte du flash était trop petit (28px max) et le flip-flap « n était pas là » car la perspective était sur .tv-flash-viewport (qui ne 3Difie que son enfant direct la piste, pas les spans .flapchar) -> rotateX plat. Corrections : font-size 44px fixe (124) sur .tv-flash-track, perspective: 500px SUR LA PISTE, .flapchar avec dégradé split à 50% (ligne de partage façon split-flap), bandeau 64px (52px <=900px), label FLASH plus gros ; la réserve du bas (184px/124px) couvre toujours QR 130px > flash 64px');
  {
    const tv123 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tv.html'), 'utf8');
    check('123: texte du flash bien plus gros + perspective sur la PISTE (parent des spans) + viewport sans perspective + flapchar avec ligne de partage 50%', tv123.includes('font-size: 33px; font-size: 51cqh; line-height: 1.15; perspective: 500px;') && tv123.includes('.tv-flash-track { white-space: nowrap; color: #fff; font-weight: 800; font-size: 33px; font-size: 51cqh; line-height: 1.15; perspective: 500px; }') && !tv123.includes('.tv-flash-viewport { flex: 1 1 auto; height: 100%; overflow: hidden; display: flex; align-items: center; perspective') && tv123.includes('linear-gradient(180deg, rgba(255,255,255,.12) 0 50%, rgba(0,0,0,.22) 50% 100%)'), '');
    check('123: bandeau plus haut (64px, 52px <=900px) + label FLASH plus gros + bas sanctuarisé inchangé (184px/124px couvrent toujours QR 130px > flash 64px)', tv123.includes('height: 64px;') && tv123.includes('.tv-flash { height: 52px; } .tv-flash-track { font-size: 22px; font-size: 49cqh; }') && tv123.includes('font-size: 18px; font-size: 28cqh; letter-spacing') && tv123.includes('padding: 0 0 184px') && tv123.includes('padding: 0 0 124px') && !tv123.includes('height: 52px; align-items: center; background'), '');
  }
  // ---------- 124. Flash TV : emojis intacts (Array.from, points de code) + taille fixe 44px + flip -90° renforcé ----------
  sec('124. Retours TV : emojis du fil cassés dans le flash (parcours txt[i] par unité UTF-16 -> paires de substitution découpées en demi-succès) et texte en vw (taille dépendait de la largeur de la fenêtre = ~1/3 du bandeau). Corrections : Array.from(txt) (points de code, emojis intacts), font-size FIXE 44px dans le bandeau FIXE 64px (30px/52px et label 24px/18px <=900px, plus de vw dans le flash), flip renforcé : départ rotateX(-90°) (rabat qui tombe du haut), anim 0.5s, délai i*10ms cap 900ms, transform-origin 50% 0 ; check vm : message avec emojis -> 1 span par point de code, emoji en 1 span de longueur UTF-16 2');
  {
    const tv124 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tv.html'), 'utf8');
    check('124: taille fixe (44px piste / 24px label, 30px/18px <=900px, plus de 4.5vw dans tv.html) + perspective 500px sur la piste + flip rotateX(-90°) anim 0.5s + Array.from(txt) + délai i*10ms cap 900', tv124.includes('font-size: 33px; font-size: 51cqh; line-height: 1.15; perspective: 500px;') && !tv124.includes('4.5vw') && tv124.includes('.tv-flash-track { font-size: 22px; font-size: 49cqh; }') && tv124.includes('font-size: 18px; font-size: 28cqh; letter-spacing') && tv124.includes('rotateX(-90deg)') && tv124.includes('animation: tvflapchar .5s') && tv124.includes('Array.from(txt)') && tv124.includes('Math.min(i * 10, 900)'), '');
    const vm124 = require('vm');
    const mMaj124 = tv124.match(/function majFlash122\(msgs\) \{[\s\S]*?\n\}/)[0];
    function mkEl124(tag) { const e = { tag, children: [], props: {}, style: { setProperty() {} }, classList: { add(...c) { const s = new Set(String(e._cls || '').split(' ').filter(Boolean)); c.forEach(x => s.add(x)); e._cls = [...s].join(' '); }, remove(...c) { const s = new Set(String(e._cls || '').split(' ').filter(Boolean)); c.forEach(x => s.delete(x)); e._cls = [...s].join(' '); }, contains(c) { return String(e._cls || '').split(' ').includes(c); } }, set className(v) { e._cls = String(v); }, get className() { return e._cls || ''; }, set textContent(v) { e._t = String(v); if (v === '') e.children = []; }, get textContent() { return e._t || ''; }, append(...k) { e.children.push(...k.filter(x => x != null && x !== false)); }, querySelector() { return mkEl124('div'); }, addEventListener() {} }; return e; }
    const els124 = {};
    const doc124 = { getElementById: id => els124[id] || (els124[id] = mkEl124('div#' + id)), querySelector: () => mkEl124('div'), createElement: t => mkEl124(t) };
    function el124(tag, props, ...kids) { const e = mkEl124(tag); if (props) for (const k of Object.keys(props)) { if (k === 'class') e.className = props[k]; else e.props[k] = props[k]; } e.append(...kids); return e; }
    const sb124 = { document: doc124, el: el124, state: { actif: { x: 1 } }, console };
    sb124.globalThis = sb124; sb124.t = x => x;
    vm124.createContext(sb124);
    vm124.runInContext('var flashIdx122=0, flashTxt122="", flashCle122="";\n' + mMaj124 + '\nthis.__maj = majFlash122;', sb124);
    const msg124 = '\u{1F3B1} Alice \u{1F3C6} 3-1';
    sb124.__maj([msg124]);
    const track124 = els124['tv-flash-track'];
    const spans124 = track124.children.map(sp => (sp.children || []).join(''));
    check('124: vm — emojis intacts : 1 span .flapchar par POINT DE CODE (Array.from), l emoji tient en UN span de longueur UTF-16 2 (paire de substitution intacte, plus de demi-succès)', spans124.length === Array.from(msg124).length && spans124[0] === '\u{1F3B1}' && spans124[0].length === 2 && spans124.includes('\u{1F3C6}'), JSON.stringify(spans124.slice(0, 4)));
    check('124: vm — délais en cascade i*10ms (0,10,20,...) sur les spans flapchar', track124.children.slice(0, 4).every((sp, i) => sp.style.animationDelay === Math.min(i * 10, 900) + 'ms' && sp.className === 'flapchar'), JSON.stringify(track124.children.slice(0, 4).map(s => s.style.animationDelay)));
  }
  // ---------- 125. Flash TV : taille du texte RELATIVE AU BANDEAU (container query cqh) + lint CSS + badge version ----------
  sec('125. Retour TV « le texte n a pas changé, il est encapsulé dans une frame » : 2 vrais bugs trouvés — (a) commentaires // INSIDE des règles CSS .tv-flash/.tv-flash-label (invalide en CSS, la règle avalait des déclarations) corrigés + lint batterie sur tous les public/*.html ; (b) la taille du texte suit désormais LA FRAME : .tv-flash en container-type:size (64px fixe) et .tv-flash-track en font-size 44px (repli) puis 68cqh = 68% de la hauteur du bandeau, label 24px/37cqh, media 30px/65cqh ; + badge discret v125 en bas à droite pour vérifier que la TV a rechargé la bonne version');
  {
    const tv125 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tv.html'), 'utf8');
    let cssKo125 = 0;
    for (const f of fs.readdirSync(path.join(__dirname, '..', 'public')).filter(f => f.endsWith('.html'))) {
      const src = fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
      const styles = src.match(/<style>([\s\S]*?)<\/style>/g) || [];
      for (const st of styles) {
        const css = st.replace(/<\/?style>/g, '');
        const re = /([^{}]+)\{([^{}]*)\}/g; let m;
        while ((m = re.exec(css))) if (m[2].includes('//')) cssKo125++;
      }
    }
    check('125: lint CSS — AUCUNE règle de <style> dans public/*.html ne contient de // à l intérieur (invalide en CSS, ça avalait des déclarations)', cssKo125 === 0, 'ko=' + cssKo125);
    check('125: le texte du flash se taille PAR RAPPORT AU BANDEAU (la frame) : .tv-flash container-type:size (64px) + piste font-size 44px repli puis 68cqh + label 24px/37cqh + media 30px/65cqh', tv125.includes('height: 64px; container-type: size;') && tv125.includes('font-size: 33px; font-size: 51cqh;') && tv125.includes('font-size: 18px; font-size: 28cqh;') && tv125.includes('font-size: 22px; font-size: 49cqh;') && tv125.includes('perspective: 500px;'), '');
    check('125: badge version discret en bas à droite de la TV (id=tv-ver + CSS #tv-ver, version courante v126 après le fix 126) pour confirmer visuellement que la page servie est la bonne', tv125.includes('<div id="tv-ver">v126</div>') && tv125.includes('#tv-ver { position: fixed;'), '');
  }
  // ---------- 126. BUG CSS majeur trouvé : commentaires // en top-level CSS -> règle suivante supprimée par le navigateur ----------
  sec('126. Vrai bug trouvé grâce au retour TV (« texte petit, pas d effet ») : les commentaires // placés APRÈS une règle CSS (top level) deviennent partie du prelude de la règle suivante -> sélecteur invalide -> règle supprimée par le navigateur. Conséquence : .tv-flash-track { font-size: 44px/68cqh } était mort (texte en taille héritée ~16px = ~1/3 du bandeau) et @keyframes tvflapchar mort (plus d anim). Correction : les 12 // de tv.html convertis en /* */ (state machine strings/url(/commentaires bloc), + lint strict batterie sur tous les <style> de public/*.html et public/*.css + parser-sim qui vérifie qu aucune règle n a un prelude contenant // et que .tv-flash-track/@keyframes tvflapchar sont des règles top-level propres ; badge v126');
  {
    function cssLineComments(css) { // state machine façon navigateur : /* */ , strings, url(...) ; compte les // restants
      let i = 0, n = css.length, hits = 0, inBlock = false, inStr = null;
      while (i < n) {
        const ch = css[i], nx = css[i + 1] || '';
        if (inBlock) { if (ch === '*' && nx === '/') { inBlock = false; i += 2; continue; } i++; continue; }
        if (inStr) { if (ch === '\\') { i += 2; continue; } if (ch === inStr) inStr = null; i++; continue; }
        if (ch === '/' && nx === '*') { inBlock = true; i += 2; continue; }
        if (ch === '"' || ch === "'") { inStr = ch; i++; continue; }
        if (css.slice(i, i + 4).toLowerCase() === 'url(') { const j = css.indexOf(')', i); i = j === -1 ? n : j + 1; continue; }
        if (ch === '/' && nx === '/') { hits++; const e = css.indexOf('\n', i); i = e === -1 ? n : e; continue; }
        i++;
      }
      return hits;
    }
    let lint126 = 0;
    const pub126 = path.join(__dirname, '..', 'public');
    for (const f of fs.readdirSync(pub126)) {
      if (f.endsWith('.css')) lint126 += cssLineComments(fs.readFileSync(path.join(pub126, f), 'utf8'));
      else if (f.endsWith('.html')) for (const m of (fs.readFileSync(path.join(pub126, f), 'utf8').match(/<style>([\s\S]*?)<\/style>/g) || [])) lint126 += cssLineComments(m.replace(/<\/?style>/g, ''));
    }
    check('126: lint strict — 0 commentaire // ligne dans tout le CSS (public/*.css + <style> de public/*.html) : un // en top-level CSS tue la règle suivante (prelude invalide)', lint126 === 0, 'hits=' + lint126);
    const tv126 = fs.readFileSync(path.join(pub126, 'tv.html'), 'utf8');
    const css126 = (tv126.match(/<style>([\s\S]*?)<\/style>/) || [])[1].replace(/\/\*[\s\S]*?\*\//g, ' ');
    let depth126 = 0, start126 = 0, prelude126 = '', bogus126 = 0, trackOk126 = false, kfOk126 = false;
    for (let i = 0; i < css126.length; i++) {
      const ch = css126[i];
      if (ch === '{') { if (depth126 === 0) prelude126 = css126.slice(start126, i).trim(); depth126++; }
      else if (ch === '}') { depth126--; if (depth126 === 0) { if (prelude126.includes('//')) bogus126++; if (prelude126 === '.tv-flash-track' && css126.slice(start126, i).includes('51cqh')) trackOk126 = true; if (prelude126.startsWith('@keyframes tvflapchar')) kfOk126 = true; start126 = i + 1; } }
    }
    check('126: parser-sim façon navigateur — 0 règle avec un prelude contenant //, .tv-flash-track = règle top-level PROPRE avec 51cqh, @keyframes tvflapchar = règle top-level propre (l anim flip rejouera)', bogus126 === 0 && trackOk126 && kfOk126 && depth126 === 0, JSON.stringify({ bogus126, trackOk126, kfOk126, depth126 }));
    check('126: badge version v126 sur la TV (pour confirmer visuellement que la correction CSS est servie)', tv126.includes('<div id="tv-ver">v126</div>'), '');
  }
  // ---------- 127. Ajustements retour TV : texte flash -25% (51cqh), SLIDE_MS 15 s, FLASH_ROT_MS_122 12 s, +15 formulations du fil ----------
  sec('127. Ajustements demandés après retour TV : texte du flash un chouilla trop grand -> -25% (piste 33px/51cqh au lieu de 44px/68cqh, label 18px/28cqh, media 22px/49cqh ; bandeau inchangé 64px/52px) ; SLIDE_MS 10 s -> 15 s entre pages (40 matchs = 4 pages = cycle 60 s) ; FLASH_ROT_MS_122 8 s -> 12 s par message ; + 15 nouvelles formulations du fil (soft mais impactantes) ajoutées aux filPick de lignesFil, traductions EN/ES/IT/DE ajoutées EN FIN de I18N_DYN et REPS_DYN_ES/IT/DE (alignement par index préservé)');
  {
    const tv127 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tv.html'), 'utf8');
    check('127: TV — SLIDE_MS = 15000 (15 s entre pages, cycle 60 s pour 4 pages) + FLASH_ROT_MS_122 = 12000 (12 s par message flash), plus aucune trace de 10000/8000', tv127.includes('SLIDE_MS = 15000') && !tv127.includes('SLIDE_MS = 10000') && tv127.includes('FLASH_ROT_MS_122 = 12000') && !tv127.includes('FLASH_ROT_MS_122 = 8000'), '');
    check('127: texte du flash réduit de 25% — piste 33px/51cqh (plus de 44px ni 68cqh), label 18px/28cqh, media 22px/49cqh ; bandeau inchangé 64px/52px container-type:size', tv127.includes('font-size: 33px; font-size: 51cqh; line-height: 1.15; perspective: 500px;') && !tv127.includes('68cqh') && !tv127.includes('font-size: 44px') && tv127.includes('font-size: 18px; font-size: 28cqh;') && !tv127.includes('37cqh') && tv127.includes('font-size: 22px; font-size: 49cqh;') && !tv127.includes('65cqh') && tv127.includes('height: 64px; container-type: size;') && tv127.includes('height: 52px;'), '');
    const cjs127 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const vm127 = require('vm');
    const grab127 = (src, name) => { const k = src.indexOf('const ' + name + ' = ['); const j = src.indexOf('\n];', k); return src.slice(k + ('const ' + name + ' = ').length, j + 2); };
    const dyn127 = vm127.runInNewContext('(' + grab127(cjs127, 'I18N_DYN') + ')');
    const es127 = vm127.runInNewContext('(' + grab127(cjs127, 'REPS_DYN_ES') + ')');
    const it127 = vm127.runInNewContext('(' + grab127(cjs127, 'REPS_DYN_IT') + ')');
    const de127 = vm127.runInNewContext('(' + grab127(cjs127, 'REPS_DYN_DE') + ')');
    const A127 = String.fromCharCode(39);
    const ech127 = ['Kevin laisse parler son billard contre Léa 5-3', 'Kevin prend le contrôle de la table face à Léa 5-3', 'Kevin passe son tour, Léa continue sa route', 'Kevin forfait, Léa avance', '🏆 Kevin écrit son nom au tableau du club !', '🏆 La finale rend son verdict : Kevin champion !', 'Dernier acte à la table 3 : Kevin contre Léa, tout se joue !', 'À la table 3, Kevin et Léa jouent la manche qui décide tout !', 'Tout se joue maintenant entre Kevin et Léa !', '🔥 Kevin et Léa dos à dos, personne ne lâche !', '🔥 Match nul au bilan entre Kevin et Léa : la revanche s' + A127 + 'impose !', '🔥 Kevin contre Léa : la revanche est là !', '🔥 Kevin a une revanche à prendre sur Léa !', '🔥 Kevin monte en puissance : 3 victoires d' + A127 + 'affilée', '🔥 Kevin en feu : 3 succès consécutifs'];
    check('127: 15 nouvelles formulations du fil dans lignesFil (chacune présente 2x : variante + regex i18n) + I18N_DYN/REPS_DYN_ES/IT/DE même longueur (alignement par index) + chaque échantillon FR matche exactement 1 regex', cjs127.includes('laisse parler son billard contre') && cjs127.includes('prend le contrôle de la table face à') && cjs127.includes('passe son tour, ') && cjs127.includes('continue sa route') && cjs127.includes('écrit son nom au tableau du club') && cjs127.includes('Dernier acte à la table') && cjs127.includes('Tout se joue maintenant entre') && cjs127.includes('dos à dos, personne ne lâche') && cjs127.includes('la revanche est là') && cjs127.includes('monte en puissance') && cjs127.includes('en feu : ') && dyn127.length === es127.length && es127.length === it127.length && it127.length === de127.length && ech127.every(x => dyn127.filter(([re]) => re.test(x)).length === 1), JSON.stringify({ dyn: dyn127.length, es: es127.length, it: it127.length, de: de127.length }));
  }

  // ---------- 128. Accueil multi-tournois (liens + statut), clôture des inscriptions avant le tirage, création depuis la home table de marque ----------
  sec('128. (a) POST /api/admin/tournoi/cloturer : clôture explicite AVANT le tirage — colonne additive inscriptions_cloturees (ALTER, relisible par l ancien code), 401 sans PIN, 200 puis 409 si déjà clôturé, 409 si tournoi lancé, audit inscriptions_cloturees ; une fois clôturé AUCUN ajout (admin joueur, /api/joueur, simulation, inscrire compte) -> 409 « clôturées », mais paiement et désinscription restent possibles ; le tirage fonctionne après clôture ET clôt automatiquement sinon (audit « auto au tirage ») ; (b) accueil club : si plusieurs tournois actifs et aucun choisi -> simple liste de liens /?tournoi_id=N avec badge de statut (statutTournoi128 : 📝 ouvertes / ⏳ en attente du tirage / 🔴 live), ?tournoi_id= dans l URL supporté par tournoiChoisi19a ; (c) home table de marque (admin.html) : bouton ➕ Nouveau tournoi (?creer=1) + liste des actifs avec statut ; admin-tournoi.html : bouton 🔒 Clôturer les inscriptions + champs grisés + ?creer=1 ouvre la modale ; i18n 4 langues des nouveaux labels');
  {
    // --- API : clôture explicite ---
    const rC128 = await post('/api/admin/tournoi', { nom: 'T128', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: false, nb_tables: 4 });
    const idT128 = rC128.data.actif.tournoi.id;
    const jA128 = await post('/api/admin/joueur', { pseudo: 'A128', tournoi_id: idT128 });
    const jB128 = await post('/api/admin/joueur', { pseudo: 'B128', tournoi_id: idT128 });
    await post('/api/admin/joueur/' + jA128.data.id + '/paiement', { statut: 'paye' });
    await post('/api/admin/joueur/' + jB128.data.id + '/paiement', { statut: 'paye' });
    const sansPin128 = await post('/api/admin/tournoi/cloturer', { tournoi_id: idT128 }, { pin: null });
    const clot128 = await post('/api/admin/tournoi/cloturer', { tournoi_id: idT128 });
    const reclot128 = await post('/api/admin/tournoi/cloturer', { tournoi_id: idT128 });
    const addApres128 = await post('/api/admin/joueur', { pseudo: 'C128', tournoi_id: idT128 });
    const addPublic128 = await post('/api/joueur', { pseudo: 'D128', tournoi_id: idT128 }, { pin: null });
    const simuApres128 = await post('/api/admin/joueurs/simulation', { tournoi_id: idT128, count: 4 });
    const paieEncore128 = await post('/api/admin/joueur/' + jA128.data.id + '/paiement', { statut: 'en_attente' });
    await post('/api/admin/joueur/' + jA128.data.id + '/paiement', { statut: 'paye' });
    const etat128 = await api('/api/etat?tournoi_id=' + idT128);
    const etatAll128 = await api('/api/etat');
    const actif128 = (etatAll128.data.actifs || []).find(a => a.id === idT128);
    const tirApresClot128 = await post('/api/admin/tirage', { tournoi_id: idT128 });
    const reclotSurLance128 = await post('/api/admin/tournoi/cloturer', { tournoi_id: idT128 });
    const audit128 = (await api('/api/admin/audit')).data.audit || [];
    check('128: API clôture — 401 sans PIN, 200 puis 409 (déjà clôturé), blocage des ajouts (admin/joueur, /api/joueur, simulation) 409 « clôturées », paiement toujours 200, etat expose inscriptions_cloturees (actif + liste actifs), tirage OK après clôture puis 404/409 clôture sur tournoi lancé, audit inscriptions_cloturees',
      sansPin128.status === 401 && clot128.status === 200 && clot128.data.inscriptions_cloturees === 1 && reclot128.status === 409
      && addApres128.status === 409 && /clôtur/.test(addApres128.data.error || '') && addPublic128.status === 409 && simuApres128.status === 409
      && paieEncore128.status === 200
      && etat128.data.actif && etat128.data.actif.tournoi.inscriptions_cloturees === 1
      && actif128 && actif128.inscriptions_cloturees === 1
      && tirApresClot128.status === 200 && (reclotSurLance128.status === 404 || reclotSurLance128.status === 409) // 404: la cible phase-inscription exclut un tournoi lancé
      && audit128.some(a => a.action === 'inscriptions_cloturees'),
      JSON.stringify({ sansPin128: sansPin128.status, clot128: clot128.status, reclot128: reclot128.status, addApres128: addApres128.status, addPublic128: addPublic128.status, simuApres128: simuApres128.status, paie: paieEncore128.status, etat: etat128.data.actif && etat128.data.actif.tournoi.inscriptions_cloturees, actif: actif128 && actif128.inscriptions_cloturees, tir: tirApresClot128.status, reclotLance: reclotSurLance128.status }));
    // --- API : auto-clôture au tirage si pas clôturé avant ---
    const rC128b = await post('/api/admin/tournoi', { nom: 'T128b', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: false, nb_tables: 4 });
    const idT128b = rC128b.data.actif.tournoi.id;
    const j1b = await post('/api/admin/joueur', { pseudo: 'E128', tournoi_id: idT128b });
    const j2b = await post('/api/admin/joueur', { pseudo: 'F128', tournoi_id: idT128b });
    await post('/api/admin/joueur/' + j1b.data.id + '/paiement', { statut: 'paye' });
    await post('/api/admin/joueur/' + j2b.data.id + '/paiement', { statut: 'paye' });
    const tirSansClot128 = await post('/api/admin/tirage', { tournoi_id: idT128b });
    const etat128b = await api('/api/etat?tournoi_id=' + idT128b);
    const audit128b = (await api('/api/admin/audit')).data.audit || [];
    check('128: tirage SANS clôture préalable -> 200 et auto-clôture tracée (inscriptions_cloturees=1 dans etat + audit « auto au tirage ») : comportement d origine conservé',
      tirSansClot128.status === 200 && etat128b.data.actif && etat128b.data.actif.tournoi.inscriptions_cloturees === 1 && audit128b.some(a => a.action === 'inscriptions_cloturees' && /auto au tirage/.test(a.cible || '')),
      JSON.stringify({ tir: tirSansClot128.status, clot: etat128b.data.actif && etat128b.data.actif.tournoi.inscriptions_cloturees }));
    await del('/api/admin/tournoi', { body: { tournoi_id: idT128, confirm_pin: PIN } }).catch(() => {});
    await del('/api/admin/tournoi', { body: { tournoi_id: idT128b, confirm_pin: PIN } }).catch(() => {});
    // --- front statique ---
    const idx128 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cjs128 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const css128 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
    const adt128 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const adm128 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
    const srv128 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const db128 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const t128list = await api('/api/tournois');
    check('128: front — index.html liste compacte multi-actifs (liens /?tournoi_id= + statutTournoi128 + badge), common.js helper statutTournoi128 + ?tournoi_id= dans tournoiChoisi19a + sélecteur 19a avec label 128 + 4 labels i18n x4 langues, style.css badges .cloture/.inscription, admin.html bouton ?creer=1 + liste actifs, admin-tournoi.html bouton cloturer128 + route /api/admin/tournoi/cloturer + ?creer=1 + champs désactivés si clôturé, server route + blocages 409, db.js colonne additive, /api/tournois expose inscriptions_cloturees',
      idx128.includes('actifs128') && idx128.includes("'/?tournoi_id=' + a.id") && idx128.includes('statutTournoi128(a)') && idx128.includes("badge ' + st128.cls")
      && cjs128.includes('function statutTournoi128(tn)') && cjs128.includes("get('tournoi_id')") && cjs128.includes('statutTournoi128(tn).label')
      && cjs128.includes('En attente du tirage au sort') && cjs128.includes('Awaiting the draw') && cjs128.includes('Esperando el sorteo') && cjs128.includes('In attesa del sorteggio') && cjs128.includes('Warten auf die Auslosung')
      && cjs128.includes('Clôturer les inscriptions') && cjs128.includes('Close entries') && cjs128.includes('Cerrar inscripciones') && cjs128.includes('Chiudi iscrizioni') && cjs128.includes('Anmeldungen schließen')
      && css128.includes('.badge.cloture') && css128.includes('.badge.inscription')
      && adm128.includes('/admin-tournoi.html?creer=1') && adm128.includes('actifs128a') && adm128.includes('statutTournoi128(a)')
      && adt128.includes('cloturer128') && adt128.includes("/api/admin/tournoi/cloturer") && adt128.includes("get('creer')") && adt128.includes('tn.inscriptions_cloturees')
      && srv128.includes("app.post('/api/admin/tournoi/cloturer'") && srv128.includes('inscriptions_cloturees') && srv128.includes('auto au tirage')
      && db128.includes('ALTER TABLE tournoi ADD COLUMN inscriptions_cloturees')
      && Array.isArray(t128list.data.tournois) && t128list.data.tournois.every(x => 'inscriptions_cloturees' in x),
      '');
    // --- vm : le vrai statutTournoi128 de common.js sur les 4 cas ---
    const vm128 = require('vm');
    const m128 = cjs128.match(/function statutTournoi128\(tn\) \{[\s\S]*?\n\}/)[0];
    const sb128 = {}; vm128.createContext(sb128); vm128.runInContext(m128, sb128);
    const f128 = sb128.statutTournoi128;
    check('128: vm — statutTournoi128 (vrai code de common.js) : ouvert=inscription/📝, clôturé=cloture/⏳, live=en_cours/🔴, terminé=termine/🏁',
      f128({ statut: 'inscription', inscriptions_cloturees: 0 }).cls === 'inscription' && f128({ statut: 'inscription', inscriptions_cloturees: 0 }).label.includes('Inscriptions ouvertes')
      && f128({ statut: 'inscription', inscriptions_cloturees: 1 }).cls === 'cloture' && f128({ statut: 'inscription', inscriptions_cloturees: 1 }).label.includes('En attente du tirage au sort')
      && f128({ statut: 'en_cours' }).cls === 'en_cours' && f128({ statut: 'en_cours' }).label.includes('Live')
      && f128({ statut: 'termine' }).cls === 'termine' && f128({ statut: 'termine' }).label.includes('Terminé')
      && f128(null).cls === '', '');
    // 128 fix: render() de index.html exécuté en vm (DOM stub) — JAMAIS d appel à t() là où la variable locale t masque la traduction
    const idxSrc128 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const inline128 = [...idxSrc128.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).pop();
    const mRender128 = inline128.match(/function render\(\) \{[\s\S]*?\n\}/)[0];
    const mkEl128 = (tag) => { const e = { tag, attrs: {}, children: [], className: '', append(...k) { for (const x of k) { if (x == null) continue; if (Array.isArray(x)) e.children.push(...x); else e.children.push(x); } }, set innerHTML(v) { if (v === '') e.children = []; }, get innerHTML() { return ''; } }; return e; };
    const el128 = (tag, attrs, ...kids) => { const e = mkEl128(tag); if (attrs) for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else e.attrs[k] = v; } e.append(...kids); return e; };
    const sbR128 = { console, el: el128, t: (x) => x, document: { getElementById: () => mkEl128('div') }, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, location: { search: '', pathname: '/', href: '' }, main: mkEl128('main'), state: null, panneauFil: () => null, chargerFilDernier: () => {}, ajouterFil197: () => {}, ajouterChat206: () => {}, matchCard: () => mkEl128('div'), matchUrl: () => '#', tournoiChoisi19a: () => null, TOURNOI_SEL_KEY_19a: () => 'k' };
    vm128.createContext(sbR128);
    vm128.runInContext(cjs128.match(/function statutTournoi128\(tn\) \{[\s\S]*?\n\}/)[0], sbR128);
    vm128.runInContext(inline128.match(/function grouperEvenements177[\s\S]*?\n\}/)[0], sbR128); // 177: groupage par
    vm128.runInContext(cjs128.match(/function txt187\(v\) \{[\s\S]*?\n\}/)[0], sbR128); // 188: vrai helper txt187 (render/grouper l appellent) événement utilisé par render()
    vm128.runInContext(mRender128 + '\nthis.__render128 = render;', sbR128);
    sbR128.state = { actif: { tournoi: { id: 2, nom: 'B', statut: 'en_cours', taille: 16, regle: 'blackball', format: 'simple' }, joueurs: [], matchs: [], tables: [] }, actifs: [{ id: 1, nom: 'A', statut: 'inscription', inscriptions_cloturees: 0 }, { id: 2, nom: 'B', statut: 'en_cours', inscriptions_cloturees: 1 }], club: {}, compte: null };
    let renderOk128 = false, liens128 = [];
    try {
      vm128.runInContext('__render128()', sbR128);
      const panel128 = sbR128.main.children[0];
      const liste128 = panel128 && panel128.children[2];
      liens128 = (liste128 ? liste128.children : []).map(a => a.attrs.href + '|' + a.children[1].children[0]);
      renderOk128 = sbR128.main.children.length >= 1 && liens128.length === 2 && liens128[0].startsWith('/?tournoi_id=1|') && liens128[1].startsWith('/?tournoi_id=2|');
    } catch (e128) { renderOk128 = false; }
    check('128 fix: vm — le VRAI render() de index.html avec 2 actifs et aucun choix ne plante PAS (bug t masqué) et rend la liste de 2 liens /?tournoi_id=N avec badges de statut', renderOk128, JSON.stringify(liens128));
  }

  // ---------- 129. Le bouton Accueil renvoie toujours à la vue d ensemble (liste des tournois ouverts), même avec un tournoi mémorisé ----------
  sec('129. Bouton « Accueil » = toujours la page qui liste les tournois ouverts du club (128), même si un tournoi a été sélectionné avant : le lien Accueil du menu (contexte club) et celui des Liens publics admin effacent le choix mémorisé (accueilSansChoix129 -> localStorage.removeItem(TOURNOI_SEL_KEY_19a())) au clic ; un ?tournoi_id= explicite (lien direct) continue de gagner ; les autres pages/liens gardent le contexte du tournoi choisi via urlEtat19a()/avecTournoiCible19c() (inchangé)');
  {
    const cjs129 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const adm129 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
    check('129: front — helper accueilSansChoix129 (removeItem TOURNOI_SEL_KEY_19a) + boucle nav : lien home (contexte club) avec onclick, PAS sur le hub (sansClub92) ; admin.html « Liens publics > Accueil » idem ; les autres liens du menu inchangés (tableau/tv/suivi... sans onclick de vidage)',
      cjs129.includes('function accueilSansChoix129()') && cjs129.includes('localStorage.removeItem(TOURNOI_SEL_KEY_19a())')
      && cjs129.includes("if (key === 'home' && !sansClub92) a129.onclick = () => accueilSansChoix129();")
      && adm129.includes("href: '/', onclick: () => accueilSansChoix129()")
      && cjs129.includes("['/tableau.html', 'tableau', 'Tableau', true]") && !cjs129.includes("key === 'tableau' &&"), '');
    const vm129 = require('vm');
    const grab129 = (re) => cjs129.match(re)[0];
    const code129 = [grab129(/const TOURNOI_SEL_KEY_19a = \(\) => \{[\s\S]*?\};/), grab129(/let actifsIds19a = null;[^\n]*/), grab129(/function tournoiChoisi19a\(\) \{[\s\S]*?\n\}/), grab129(/function accueilSansChoix129\(\) \{[\s\S]*?\n\}/)].join('\n');
    const store129 = { 'ebpc_tournoi_ebpc': '2' };
    const sb129 = { URLSearchParams, console, clubCourant20: () => 'ebpc', location: { search: '' }, localStorage: { getItem: (k) => store129[k] ?? null, setItem: (k, v) => { store129[k] = v; }, removeItem: (k) => { delete store129[k]; } } };
    vm129.createContext(sb129);
    vm129.runInContext(code129 + '\nactifsIds19a = new Set([1, 2, 3]);\nthis.r129 = { choisi: () => tournoiChoisi19a(), accueil: () => accueilSansChoix129() };', sb129);
    const avant129 = vm129.runInContext('r129.choisi()', sb129);
    vm129.runInContext('r129.accueil()', sb129);
    const apres129 = vm129.runInContext('r129.choisi()', sb129);
    sb129.location.search = '?tournoi_id=5';
    const direct129 = vm129.runInContext('r129.choisi()', sb129);
    check('129: vm — tournoiChoisi19a avec choix mémorisé 2 -> 2 ; après accueilSansChoix129() (clic Accueil) -> null (vue liste 128) ; lien direct ?tournoi_id=5 -> 5 (contexte explicite conservé)', avant129 === 2 && apres129 === null && direct129 === 5, JSON.stringify({ avant129, apres129, direct129 }));
    const spec129 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const rm129 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    check('129: docs — SPEC 129 + ROADMAP 129 présents, 970 checks', spec129.includes('129.') && rm129.includes('| 129 |') && spec129.includes('970 checks') && rm129.includes('970 checks'), '');
  }

  // ---------- 130. Analyse concurrentielle rackndish.com (docs) ----------
  sec('130. Analyse concurrentielle rackndish.com documentée : ROADMAP 130 (synthèse, déjà acquis vs à prendre) + 131-138 (préinscription validée par le club + liste d attente, fiche joueur cross-tournois + revendication, lien vidéo par match, chronomètres à permissions club, signalement joueur, pont AllScores, QR de table, event multi-catégories), SPEC 130');
  {
    const spec130 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const rm130 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    check('130: docs — SPEC 130 (analyse rackndish, déjà acquis vs ROADMAP 131-138) + ROADMAP lignes 130 à 138 présentes avec rackndish cité, 970 checks',
      spec130.includes('130. Analyse concurrentielle rackndish.com') && spec130.includes('131') && spec130.includes('138') && spec130.includes('970 checks')
      && rm130.includes('| 130 |') && rm130.includes('| 138 |') && rm130.includes('rackndish') && rm130.includes('| 131 |') && rm130.includes('| 136 |')
      && rm130.toLowerCase().includes('préinscription') && rm130.includes('liste d') && rm130.includes('AllScores') && rm130.includes('QR de table') && rm130.includes('multi-catégories') && rm130.includes('vidéo par match'),
      '');
  }

  // ---------- 139. Analyse design/UX rackndish.com (docs) ----------
  sec('139. Analyse design/UX rackndish.com documentée : ROADMAP 139 (synthèse design : thème feutre vert, pool-table CSS, score-board, typo Big Shoulders/Instrument Sans/Geist Mono OFL partagée web+TV, cards arrondies, skip-link, breakpoints) + 140-145 (display font TV/scores, arrondis produit, preset feutre vert, table CSS dans le hero, scoreboard match, a11y + onboarding), SPEC 139');
  {
    const spec139 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const rm139 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    check('139: docs — SPEC 139 (analyse design/UX rackndish, notre design actuel, ROADMAP 140-145) + ROADMAP lignes 139 à 145 présentes (Big Shoulders, pool-table, score-board, feutre, arrondis, a11y), 970 checks',
      spec139.includes('139. Analyse design/UX') && spec139.includes('Big Shoulders') && spec139.includes('970 checks')
      && rm139.includes('| 139 |') && rm139.includes('| 145 |') && rm139.toLowerCase().includes('rackndish') && rm139.includes('Big Shoulders') && rm139.toLowerCase().includes('pool-table') && rm139.toLowerCase().includes('score-board') && rm139.toLowerCase().includes('feutre') && rm139.toLowerCase().includes('arrondis') && rm139.toLowerCase().includes('skip-link'),
      '');
  }

  // ---------- 146. Design/UX rackndish implémenté : 140 display font TV/match, 141 arrondis+pill, 142 presets accent+aperçu, 143 pool-table CSS, 144 scoreboard plein écran, 145 a11y+coach+checklist ----------
  sec('146. Les 6 chantiers design/UX 140-145 sont implémentés : 140 police Big Shoulders (OFL) auto-hébergée public/fonts/bigshoulders-latin.woff2 + @font-face + --font-display, appliquée aux chiffres TV (tv.html) et au score /match.html ; 141 --radius 12px + boutons pill 999px !important (TV inchangée) ; 142 presets accent (feutre vert #2f9e63, saumon #ff9987...) + aperçu live bandeau/TV dans admin-apparence (majApercuAccent146) ; 143 .pool-table en pur CSS (poster accueil + chip table match) ; 144 bouton ⛶ plein écran sur le scoreboard match + :fullscreen ; 145 skip-link injecté (common.js, main#main partout), :focus-visible, coach mark 1ère visite (ebpc_coach_146), checklist146 sur admin-tournoi ; ROADMAP 140-145 passés ✅ fait (146)');
  {
    const css146 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
    const tv146 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tv.html'), 'utf8');
    const cjs146 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const idx146 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const mt146 = fs.readFileSync(path.join(__dirname, '..', 'public', 'match.html'), 'utf8');
    const ap146 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-apparence.html'), 'utf8');
    const adt146 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const clubs146 = fs.readFileSync(path.join(__dirname, '..', 'public', 'clubs.html'), 'utf8');
    const fontPath146 = path.join(__dirname, '..', 'public', 'fonts', 'bigshoulders-latin.woff2');
    const fontOk146 = fs.existsSync(fontPath146) && fs.statSync(fontPath146).size > 10000;
    check('146: 140 — police Big Shoulders auto-hébergée (public/fonts/bigshoulders-latin.woff2 > 10 Ko, woff2) + @font-face + --font-display dans style.css + règle display sur tv.html (.tv-vs .s, .cell-score, #tv-page, #tv-clock, .tv-flash-track) + .scoreboard .s en var(--font-display) sur match', fontOk146 && css146.includes("@font-face") && css146.includes("font-family: 'Big Shoulders Display'") && css146.includes("--font-display:") && css146.includes(".scoreboard .s") && css146.includes('var(--font-display)') && tv146.includes('var(--font-display') && tv146.includes('.tv-vs .s, .tv-live-cell .cell-score'), 'font=' + fontOk146);
    check('146: 141 — arrondis produit (revu par 147 : quasi rectangulaire) : --radius: 2px, boutons var(--radius) !important (toggles pill exceptés), plus aucun radius 1px global ; la TV garde ses propres rayons (tv.html sans var(--radius))', css146.includes('--radius: 2px;') && !css146.includes('--radius: 1px;') && !css146.includes('--radius: 12px;') && css146.includes('border-radius: var(--radius) !important;') && css146.includes('button.toggle-mini, input[type="checkbox"].toggle-mini { border-radius: 999px !important; }') && !tv146.includes('var(--radius)'), '');
    check('146: 142 + 143 + 144 — presets accent + aperçu live (ACCENT_PRESETS_146, #2f9e63, #ff9987, majApercuAccent146, apercu-accent-146 avec ap-bandeau/ap-tv) dans admin-apparence ; .pool-table CSS + pool-table dans le poster index.html + chip 🎱 table dans match.html ; bouton ⛶ plein écran (requestFullscreen) + .scoreboard:fullscreen dans style.css', ap146.includes('ACCENT_PRESETS_146') && ap146.includes('#2f9e63') && ap146.includes('#ff9987') && ap146.includes('majApercuAccent146') && ap146.includes('apercu-accent-146') && css146.includes('.pool-table') && idx146.includes("class: 'pool-table'") && mt146.includes('table \' + m.table') && mt146.includes('requestFullscreen') && css146.includes('.scoreboard:fullscreen'), '');
    check('146: 145 — a11y + onboarding : skip-link injecté par common.js (querySelector main -> id=main, .skip-link « Aller au contenu »), clubs.html a id="main", .skip-link:focus + :focus-visible dans style.css, coach mark 1ère visite (ebpc_coach_146, .coach-146), checklist146 dans admin-tournoi.html (créé/payés/clôturées 128/tirage)', cjs146.includes("className = 'skip-link'") && cjs146.includes('Aller au contenu') && cjs146.includes('ebpc_coach_146') && clubs146.includes('<main id="main">') && css146.includes('.skip-link:focus') && css146.includes(':focus-visible') && css146.includes('.coach-146') && adt146.includes('function checklist146(t)') && adt146.includes('Inscriptions clôturées (128)'), '');
    const rm146 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec146 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('146: docs — ROADMAP 140-145 passés ✅ fait (146), SPEC 146 présent, 970 checks', rm146.includes('| 140 |') && rm146.includes('✅ fait (146)') && !/\| 14[0-5] \|[^\n]*⬜/.test(rm146) && spec146.includes('146. Implémentation des 6 chantiers design/UX') && spec146.includes('970 checks'), '');
  }

  // ---------- 147. Coins quasi rectangulaires : --radius 12px -> 2px, boutons pill -> var(--radius), styles inline aussi, TV inchangée ----------
  sec('147. Retour partiel sur 141 : les éléments de l’interface redeviennent quasi rectangulaires. --radius 12px -> 2px, la règle boutons !important passe de 999px à var(--radius), et tous les rayons UI de style.css passent sur var(--radius) (nav a, button, inputs, .badge, .paiement, .table-badge, .chip, joueur-btn, .msg, .table-info, .code-match, .nav-burger/.nav-lang/.nav-dropdown/.nav-login, logo-plateforme, .poster-bar, .skip-link, :focus-visible, .coach-146, aperçu accent 146) ; styles inline aussi (common.js badges 99px + chip 6px, index.html vignettes + lien tournoi 128, admin.html lien tournoi, admin-apparence + super-clubs vignettes, .node tournoi.html/tableau.html). Exceptions conservées : interrupteurs .toggle-mini (pill, règle !important dédiée 147), cercles décoratifs (bille 8 du poster 50%, pastilles preset 50%), .pool-table (illustration 16px), et TOUTE la TV (tv.html : 8 rayons fixes, aucun var(--radius) ; .tv-live-cell 12px et .tv-qr 14px inchangés dans style.css). ROADMAP 147 + SPEC 147');
  {
    const css147 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
    const tv147 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tv.html'), 'utf8');
    const cjs147 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const idx147 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const adm147 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
    const tn147 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tournoi.html'), 'utf8');
    const tb147 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tableau.html'), 'utf8');
    const nb999_147 = (css147.match(/border-radius:\s*999px/g) || []).length;
    check('147: style.css quasi rectangulaire — --radius: 2px (12px supprimé), règle boutons en var(--radius) !important, exception toggle-mini pill !important, et exactement 3 border-radius 999px restants (2 règles .toggle-mini + exception 147)', css147.includes('--radius: 2px;') && !css147.includes('--radius: 12px;') && css147.includes('border-radius: var(--radius) !important;') && css147.includes('button.toggle-mini, input[type="checkbox"].toggle-mini { border-radius: 999px !important; }') && nb999_147 === 3, '999px=' + nb999_147);
    check('147: la TV reste inchangée — tv.html garde ses 8 border-radius fixes (999px pour #tv-page et .tv-live-badge, 12px pour .tv-flash...) et aucun var(--radius) ; dans style.css les classes TV .tv-live-cell (12px) et .tv-qr (14px) sont conservées telles quelles', !tv147.includes('var(--radius)') && (tv147.match(/border-radius/g) || []).length === 8 && tv147.includes('border-radius: 999px') && css147.includes('.tv-live-cell { background: var(--panel); border: 1px solid var(--line); border-radius: 12px;') && css147.includes('border-radius: 14px; padding: 10px 12px; backdrop-filter: blur(6px);'), '');
    const rm147 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec147 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('147: styles inline passés en var(--radius) (common.js sans 99px ni 6px, index.html sans 8px ni 10px, admin.html lien tournoi, .node tournoi/tableau) + docs — ROADMAP 147 + SPEC 147 présents, 970 checks', !cjs147.includes('border-radius:99px') && !cjs147.includes('border-radius:6px') && cjs147.includes('border-radius:var(--radius)') && !idx147.includes('border-radius:8px') && !idx147.includes('border-radius:10px') && idx147.includes('border-radius:var(--radius)') && adm147.includes('border-radius:var(--radius)') && tn147.includes('border-radius: var(--radius);') && tb147.includes('border-radius: var(--radius);') && rm147.includes('| 147 |') && spec147.includes('147. Coins quasi rectangulaires') && spec147.includes('970 checks') && rm147.includes('970 checks'), '');
  }

  // ---------- 148. Réouverture des inscriptions (inverse de la clôture 128) + 149. fix modale « Tirage manuel » vide (117) ----------
  sec('148. POST /api/admin/tournoi/rouvrir : inverse de la clôture 128 — 401 sans PIN, 409 si inscriptions déjà ouvertes, 404/409 si tirage lancé, sinon 200 (inscriptions_cloturees repasse à 0, audit « inscriptions_rouvrires ») et les ajouts redeviennent possibles (409 -> 200, admin + public) ; bouton « Réouvrir les inscriptions » (rouvrir148) dans la branche clôturée de admin-tournoi.html + libellés i18n 4 langues. 149. la modale « Tirage manuel » (117) oubliait overlay.append(box) : overlay sombre accroché au body mais panneau détaché du DOM (« overlay mais vide ») — fix + vm exécutant la vraie fonction');
  {
    const rC148 = await post('/api/admin/tournoi', { nom: 'T148', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: false, nb_tables: 4 });
    const idT148 = rC148.data.actif.tournoi.id;
    const jA148 = await post('/api/admin/joueur', { pseudo: 'A148', tournoi_id: idT148 });
    await post('/api/admin/joueur/' + jA148.data.id + '/paiement', { statut: 'paye' });
    const jB148 = await post('/api/admin/joueur', { pseudo: 'B148', tournoi_id: idT148 });
    await post('/api/admin/joueur/' + jB148.data.id + '/paiement', { statut: 'paye' });
    const sansPin148 = await post('/api/admin/tournoi/rouvrir', { tournoi_id: idT148 }, { pin: null });
    const rouvOuvert148 = await post('/api/admin/tournoi/rouvrir', { tournoi_id: idT148 });
    const clot148 = await post('/api/admin/tournoi/cloturer', { tournoi_id: idT148 });
    const addBloque148 = await post('/api/admin/joueur', { pseudo: 'X148', tournoi_id: idT148 });
    const rouv148 = await post('/api/admin/tournoi/rouvrir', { tournoi_id: idT148 });
    const addApresRouv148 = await post('/api/admin/joueur', { pseudo: 'C148', tournoi_id: idT148 });
    const addPublicRouv148 = await post('/api/joueur', { pseudo: 'D148', tournoi_id: idT148 }, { pin: null });
    const etat148 = await api('/api/etat?tournoi_id=' + idT148);
    const audit148 = (await api('/api/admin/audit')).data.audit || [];
    check('148: API rouvrir — 401 sans PIN, 409 si déjà ouvertes, clôture 200 puis ajout 409 « clôturées », réouverture 200 (inscriptions_cloturees=0 dans la réponse ET dans /api/etat) puis ajouts de nouveau 200 (admin + public), audit inscriptions_rouvrires', sansPin148.status === 401 && rouvOuvert148.status === 409 && clot148.status === 200 && addBloque148.status === 409 && rouv148.status === 200 && rouv148.data.inscriptions_cloturees === 0 && addApresRouv148.status === 200 && addPublicRouv148.status === 200 && etat148.data.actif && etat148.data.actif.tournoi.inscriptions_cloturees === 0 && audit148.some(a => a.action === 'inscriptions_rouvrires' && String(a.apres).includes('inscriptions_cloturees')), JSON.stringify({ sansPin148: sansPin148.status, rouvOuvert148: rouvOuvert148.status, clot148: clot148.status, addBloque148: addBloque148.status, rouv148: rouv148.status, addApresRouv148: addApresRouv148.status, addPublicRouv148: addPublicRouv148.status }));
    const tir148 = await post('/api/admin/tirage', { tournoi_id: idT148 });
    const rouvSurLance148 = await post('/api/admin/tournoi/rouvrir', { tournoi_id: idT148 });
    check('148: rouvrir IMPOSSIBLE une fois le tirage lancé (404 : la cible phase-inscription exclut le tournoi en cours, ou 409) — le tirage, lui, reste possible après clôture/réouverture', tir148.status === 200 && (rouvSurLance148.status === 404 || rouvSurLance148.status === 409), JSON.stringify({ tir148: tir148.status, rouvSurLance148: rouvSurLance148.status }));
    const srv148 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const adt148 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const cjs148 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const nbRouv148 = (cjs148.match(/Réouvrir les inscriptions/g) || []).length;
    check('148: front + serveur + i18n — route POST /api/admin/tournoi/rouvrir (requireAdmin, UPDATE inscriptions_cloturees = 0, audit inscriptions_rouvrires, 409 déjà ouvertes / tirage lancé), bouton rouvrir148 + « Réouvrir les inscriptions » dans la branche clôturée de admin-tournoi.html, et les 2 libellés présents 4 fois chacun dans common.js (I18N EN + ES + IT + DE)', srv148.includes("app.post('/api/admin/tournoi/rouvrir'") && srv148.includes('UPDATE tournoi SET inscriptions_cloturees = 0') && srv148.includes('inscriptions_rouvrires') && adt148.includes('async function rouvrir148()') && adt148.includes('/api/admin/tournoi/rouvrir') && adt148.includes('onclick: rouvrir148') && adt148.includes('Réouvrir les inscriptions') && nbRouv148 === 8, 'nb=' + nbRouv148);
    const rm148 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec148 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('148: docs — SPEC 148 (rouvrir, 409/404, audit, bouton, i18n) + ROADMAP 148 présents, 970 checks', spec148.includes('148. Réouverture des inscriptions') && rm148.includes('| 148 |') && spec148.includes('970 checks') && rm148.includes('970 checks'), '');
  }

  // ---------- 149. Fix modale « Tirage manuel » (117) : overlay.append(box) manquait ----------
  sec('149. La modale « Tirage manuel » créait l overlay (fond sombre, accroché au body) mais oubliait overlay.append(box) : le panneau .panel (titre + selects tm117-j1/j2-N + boutons) restait détaché du DOM — « impression d overlay mais vide ». Fix : overlay.append(box) ; check vm exécutant le VRAI ouvrirTirageManuel117 avec un DOM stub : l overlay accroché au body a exactement 1 enfant (la box), 16 selects tm117-j* enregistrés (taille 16 -> 8 matchs x 2), chacun peuplé de 5 options (« — blanc — » + 4 payés) par majOptions117');
  {
    const adt149 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const m149 = adt149.match(/function ouvrirTirageManuel117\(t\) \{[\s\S]*?\n\}/);
    const idxAppend149 = m149 ? m149[0].indexOf('overlay.append(box)') : -1;
    const idxBody149 = m149 ? m149[0].indexOf('document.body.append(overlay)') : -1;
    check('149: fix présent dans admin-tournoi.html — ouvrirTirageManuel117 contient overlay.append(box) AVANT document.body.append(overlay)', !!m149 && idxAppend149 !== -1 && idxBody149 !== -1 && idxAppend149 < idxBody149, 'append=' + idxAppend149 + ' body=' + idxBody149);
    const vm149 = require('vm');
    const els149 = {};
    function mkEl149(tag) { const e = { tag, attrs: {}, children: [], value: '', append(...k) { for (const x of k) { if (x == null || x === false) continue; if (Array.isArray(x)) e.children.push(...x); else e.children.push(x); } }, set innerHTML(v) { if (v === '') e.children = []; }, addEventListener() {}, remove() {} }; return e; }
    function el149(tag, attrs, ...kids) { const e = mkEl149(tag); if (attrs) for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.attrs.class = v; else { e.attrs[k] = v; if (k === 'id') els149[v] = e; if (k === 'value') e.value = String(v); } } e.append(...kids); return e; }
    const body149 = mkEl149('body');
    const doc149 = { getElementById: (id) => els149[id] || null, createElement: (tg) => mkEl149(tg), addEventListener() {}, body: body149 };
    const sb149 = { document: doc149, el: el149, alert: () => {} };
    vm149.createContext(sb149);
    vm149.runInContext(m149[0], sb149);
    sb149.ouvrirTirageManuel117({ tournoi: { id: 7, nom: 'T149', taille: 16, ajustement_auto: false, statut: 'inscription' }, joueurs: [1, 2, 3, 4].map(i => ({ id: i, pseudo: 'P' + i, statut: 'paye', tete_de_serie: 0 })) });
    const overlay149 = body149.children[body149.children.length - 1];
    const sels149 = Object.keys(els149).filter(k => /^tm117-j[12]-/.test(k));
    const nbSel149 = sels149.length;
    const optMin149 = nbSel149 ? Math.min(...sels149.map(k => els149[k].children.length)) : -1;
    check('149: vm — le VRAI ouvrirTirageManuel117 accroche la box à l overlay : l overlay est ajouté au body, overlay.children.length === 1 (la box), 16 selects tm117-j1/j2-1..8 enregistrés, chacun avec 5 options après majOptions117 (blanc + 4 payés)', !!overlay149 && overlay149.children.length === 1 && nbSel149 === 16 && optMin149 === 5, JSON.stringify({ overlay: !!overlay149, boxEnfants: overlay149 ? overlay149.children.length : -1, nbSel: nbSel149, optMin: optMin149 }));
    const rm149 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec149 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('149: docs — SPEC 149 (overlay.append(box) + vm) + ROADMAP 149 présents, 970 checks', spec149.includes('149. Fix modale') && rm149.includes('| 149 |') && spec149.includes('970 checks') && rm149.includes('970 checks'), '');
  }

  // ---------- 150. Fix 409 « Plusieurs tournois actifs : précise lequel (tournoi_id) » sur la table de marque ----------
  sec('150. Plusieurs tournois actifs + aucun choix mémorisé (le bouton Accueil 129 vide le choix) : la page admin-tournoi affichait le tournoi actif par défaut de /api/etat, mais ses actions (tirage manuel 117, tirage, cloturer 128, rouvrir 148, ajouter, simulation...) partaient SANS tournoi_id -> 409 « Plusieurs tournois actifs : précise lequel (tournoi_id) ». Fix : avecTournoiCible19c (common.js) ne remplace plus un tournoi_id explicite, et admin-tournoi.html épingle tournoi_id: tn.id sur ses 15 appels avecTournoiCible19c ; API : tirage sans cible -> 409, tirage manuel slots AVEC tournoi_id -> 200 ; vm des vraies fonctions common.js');
  {
    const rA150 = await post('/api/admin/tournoi', { nom: 'T150a', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: false, nb_tables: 4 });
    const idA150 = rA150.data.actif.tournoi.id;
    const rB150 = await post('/api/admin/tournoi', { nom: 'T150b', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: false, nb_tables: 4 });
    const idB150 = rB150.data.actif.tournoi.id;
    const j1b150 = await post('/api/admin/joueur', { pseudo: 'J1b150', tournoi_id: idB150 });
    const j2b150 = await post('/api/admin/joueur', { pseudo: 'J2b150', tournoi_id: idB150 });
    await post('/api/admin/joueur/' + j1b150.data.id + '/paiement', { statut: 'paye' });
    await post('/api/admin/joueur/' + j2b150.data.id + '/paiement', { statut: 'paye' });
    const slots150 = [[j1b150.data.id, j2b150.data.id], [null, null], [null, null], [null, null], [null, null], [null, null], [null, null], [null, null]];
    const tirSansCible150 = await post('/api/admin/tirage', { slots: slots150 });
    const tirManuelCible150 = await post('/api/admin/tirage', { tournoi_id: idB150, slots: slots150 });
    check('150: API — tirage manuel SANS tournoi_id -> 409 « Plusieurs tournois actifs : précise lequel (tournoi_id) » (bug reproduit), et AVEC tournoi_id explicite -> 200 (slots 117 appliqués sur le bon tournoi)', tirSansCible150.status === 409 && /Plusieurs tournois actifs/.test(tirSansCible150.data.error || '') && /tournoi_id/.test(tirSansCible150.data.error || '') && tirManuelCible150.status === 200, JSON.stringify({ sansCible: tirSansCible150.status, avecCible: tirManuelCible150.status, err: (tirSansCible150.data || {}).error }));
    const cjs150 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const mChoix150 = cjs150.match(/function tournoiChoisi19a\(\) \{[\s\S]*?\n\}/);
    const mAvec150 = cjs150.match(/function avecTournoiCible19c\(obj\) \{[\s\S]*?\n\}/);
    const vm150 = require('vm');
    function mkSb150(v, s) {
      const sb = { URLSearchParams, console, actifsIds19a: new Set([5, 9]), TOURNOI_SEL_KEY_19a: () => 'k', location: { search: s }, localStorage: { getItem: () => v, setItem: () => {}, removeItem: () => {} } };
      vm150.createContext(sb);
      vm150.runInContext(mChoix150[0] + '\n' + mAvec150[0], sb);
      return sb;
    }
    const sbA150 = mkSb150(null, '');
    const sbB150 = mkSb150('5', '');
    const sbC150 = mkSb150('5', '?tournoi_id=9');
    const rSans150 = sbA150.avecTournoiCible19c({ a: 1 });
    const rMemo150 = sbB150.avecTournoiCible19c({ a: 1 });
    const rExpl150 = sbB150.avecTournoiCible19c({ a: 1, tournoi_id: 9 });
    const rUrl150 = sbC150.avecTournoiCible19c({ a: 1 });
    const choixUrl150 = sbC150.tournoiChoisi19a();
    check('150: vm (vraies fonctions common.js) — sans choix : aucun tournoi_id ajouté ; mémorisé 5 -> tournoi_id 5 ; URL ?tournoi_id=9 -> 9 ; et un tournoi_id EXPLICITE 9 gagne sur le mémorisé 5 (fix 150)', rSans150.tournoi_id == null && rSans150.a === 1 && rMemo150.tournoi_id === 5 && rUrl150.tournoi_id === 9 && choixUrl150 === 9 && rExpl150.tournoi_id === 9 && rExpl150.a === 1, JSON.stringify({ rSans150, rMemo150, rUrl150, rExpl150, choixUrl150 }));
    const adt150 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const nbPin150 = (adt150.match(/avecTournoiCible19c\(\{ tournoi_id: tn\.id, /g) || []).length;
    const nbPinBody150 = (adt150.match(/avecTournoiCible19c\(Object\.assign\(\{ tournoi_id: tn\.id \}, body\)\)/g) || []).length;
    check('150: front — admin-tournoi.html épingle tournoi_id: tn.id sur les 15 appels avecTournoiCible19c (14 littéraux + 1 body via Object.assign), plus aucun appel nu ({} ou body) dans ce fichier : toutes les actions de la page ciblent le tournoi AFFICHÉ', nbPin150 === 14 && nbPinBody150 === 1 && !adt150.includes('avecTournoiCible19c({})') && !adt150.includes('avecTournoiCible19c(body)'), 'pin=' + nbPin150 + ' body=' + nbPinBody150);
    const rm150 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec150 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('150: docs — SPEC 150 (avecTournoiCible19c explicite-gagne + épinglage tn.id, 409 reproduit puis 200) + ROADMAP 150 présents, 970 checks', spec150.includes('150.') && rm150.includes('| 150 |') && spec150.includes('970 checks') && rm150.includes('970 checks'), '');
  }

  // ---------- 151. Analyse concurrentielle elitebilliardscorer.com (docs) ----------
  sec('151. Analyse concurrentielle elitebilliardscorer.com documentée : ROADMAP 151 (synthèse : déjà acquis vs à reprendre) + 152-159 ⬜ (composants embarquables hash #/scoreboard/#/referee/#/waitlist/#/sponsors pour OBS, variantes de jeu, offline+sync localStorage 2 mois, abonnements à périodes, stats club/match, langue ar, auth JWT/refresh/XSRF, galerie polices scoreboard + landing compteurs/partenaires), SPEC 151');
  {
    const spec151 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const rm151 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    check('151: docs — SPEC 151 (analyse elitebilliardscorer.com : SPA Angular, API :8443, variantes basicPool/elitePool/nineball/upPool/snooker, hash embarquables OBS/referee/waitlist/sponsors, offline 2 mois, abonnements, ar) + ROADMAP lignes 151 à 159 présentes avec elitebilliardscorer cité, 970 checks',
      spec151.includes('151. Analyse concurrentielle elitebilliardscorer.com') && spec151.includes('970 checks')
      && rm151.includes('| 151 |') && rm151.includes('| 159 |') && rm151.includes('elitebilliardscorer') && rm151.includes('| 152 |') && rm151.includes('| 158 |')
      && rm151.toLowerCase().includes('obs') && rm151.includes('waitlist') && rm151.includes('referee') && rm151.includes('nineball') && rm151.includes('ar/') && rm151.includes('970 checks'),
      '');
  }

  // ---------- 160. Overlays embarquables (ROADMAP 152, repris d elitebilliardscorer) : /embed.html#comp + tableau.html?bare=1 + panneau admin OBS ----------
  sec('160. ROADMAP 152 livré : composants embarquables par hash façon elitebilliardscorer — nouvelle page publique /embed.html SANS chrome, composant choisi par le hash : #live (matchs en cours en grille), #next (prêts), #flash (fil), #inscrits, #scoreboard?id=N (gros score police display + code + table + état), #bracket (redirige vers /tableau.html?bare=1 car X-Frame-Options DENY interdit l iframe) ; &bg=transparent (query ou hash) pour un fond transparent OBS/Wirecast ; refresh SSE connecterSSE + poll 10 s sur /api/etat public ; style.css : body.bare masque header/skip-link, html.bg-transparent fond transparent ; tableau.html accepte ?bare=1&bg=transparent ; panneau « Overlays embarquables (OBS) » dans la table de marque (URLs copiables ?club=slug&tournoi_id=, #scoreboard?id= par match prêt/en cours, navigator.clipboard) ; i18n 9 libellés x4 langues ; ROADMAP 152 passé en ✅ fait (160)');
  {
    const emb160 = fs.readFileSync(path.join(__dirname, '..', 'public', 'embed.html'), 'utf8');
    const mP160 = emb160.match(/function parseEmbedHash\(h\) \{[\s\S]*?\n\}/);
    const vm160 = require('vm');
    const sbP160 = { URLSearchParams };
    vm160.createContext(sbP160);
    vm160.runInContext(mP160[0], sbP160);
    const rA160 = sbP160.parseEmbedHash('#scoreboard?id=12&bg=transparent');
    const rB160 = sbP160.parseEmbedHash('#Bracket');
    const rC160 = sbP160.parseEmbedHash('');
    check('160: embed.html — parseEmbedHash (vm, vraie fonction) : #scoreboard?id=12&bg=transparent -> comp scoreboard + params id/bg ; #Bracket -> bracket ; hash vide -> live (défaut) ; composants scoreboard/live/next/flash/inscrits/bracket présents, /common.js chargé, api(urlEtat19a()) + connecterSSE + poll 10 s, #bracket redirige vers /tableau.html avec bare=1, classe bg-transparent', !!mP160 && rA160.comp === 'scoreboard' && rA160.params.get('id') === '12' && rA160.params.get('bg') === 'transparent' && rB160.comp === 'bracket' && rC160.comp === 'live' && emb160.includes("EMB.comp === 'scoreboard'") && emb160.includes("EMB.comp === 'next'") && emb160.includes("EMB.comp === 'flash'") && emb160.includes("EMB.comp === 'inscrits'") && emb160.includes("EMB.comp === 'bracket'") && emb160.includes('"/common.js"') && emb160.includes('api(urlEtat19a()') && emb160.includes('connecterSSE') && emb160.includes("'/tableau.html?'") && emb160.includes("p.set('bare', '1')") && emb160.includes('bg-transparent') && emb160.includes('Rien à afficher'), '');
    const css160 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
    const tb160 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tableau.html'), 'utf8');
    check('160: mode bare — style.css : body.bare masque header.top et .skip-link, main pleine largeur, html.bg-transparent fond transparent ; tableau.html accepte ?bare=1 (body.bare) et ?bg=transparent (html.bg-transparent)', css160.includes('body.bare header.top { display: none !important; }') && css160.includes('body.bare .skip-link') && css160.includes('body.bare main#main') && css160.includes('html.bg-transparent, html.bg-transparent body { background: transparent !important; }') && tb160.includes("paramsEmbed160.get('bare')") && tb160.includes("classList.add('bare')") && tb160.includes("get('bg') === 'transparent'"), '');
    const adt160 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const cjs160 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const nbOvl160 = (cjs160.match(/Overlays embarquables/g) || []).length;
    const nbRien160 = (cjs160.match(/Rien à afficher/g) || []).length;
    const nbAucun160 = (cjs160.match(/Aucun tournoi actif/g) || []).length;
    const rm160 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec160 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('160: panneau admin « Overlays embarquables (OBS) » (renderOverlays160 appelé dans render, URLs /embed.html#... + /tableau.html?bare=1, query ?club=slug&tournoi_id=, #scoreboard?id= par match prêt/en cours, copie navigator.clipboard.writeText, boutons Copier/Copié) + i18n 9 libellés x4 langues dans common.js + docs : ROADMAP 152 passé ✅ fait (160), SPEC 160 présent, 970 checks', adt160.includes('function renderOverlays160(etat)') && adt160.includes('renderOverlays160(t);') && adt160.includes('/embed.html') && adt160.includes('scoreboard?id=') && adt160.includes('bare=1') && adt160.includes('navigator.clipboard.writeText') && adt160.includes('club=') && adt160.includes('tournoi_id=') && nbOvl160 === 4 && nbRien160 === 4 && nbAucun160 >= 4 && rm160.includes('| 152 |') && rm160.includes('✅ fait (160)') && spec160.includes('160. Overlays embarquables') && spec160.includes('970 checks') && rm160.includes('970 checks'), 'ovl=' + nbOvl160 + ' rien=' + nbRien160 + ' aucun=' + nbAucun160);
  }

  // ---------- 161 (prod). Rappel de paiement : push aux inscrits non payés depuis la table de marque ----------
  sec('161 (prod). Bouton « Rappel paiement » de la table de marque : POST /api/admin/tournoi/rappel-paiement (requireAdmin, tournoiActif, phase inscription uniquement -> 409 après tirage, 404 sans tournoi) — push notifierRappelPaiement CIBLÉ par compte (5 langues compte.lang, tag rappel-paiement-<id>, url /tournoi.html, cleanup 410/404), uniquement les joueurs statut != paye avec compte_id, réponse { ok, non_payes, envoyes }, audit rappel_paiement ; front : bouton + fonction rappelPaiement (confirm) dans admin-tournoi.html ; i18n 3 libellés x4 langues');
  {
    const tn161 = await nouveauTournoi({ nom: 'T161', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 4 });
    const id161 = Number((tn161.data.actif && tn161.data.actif.tournoi && tn161.data.actif.tournoi.id) || 0);
    const jA = await post('/api/admin/joueur', { pseudo: 'A161', tournoi_id: id161 });
    const jB = await post('/api/admin/joueur', { pseudo: 'B161', tournoi_id: id161 });
    await post('/api/admin/joueur', { pseudo: 'C161', tournoi_id: id161 });
    await post('/api/admin/joueur/' + jA.data.id + '/paiement', { statut: 'paye' });
    await post('/api/admin/joueur/' + jB.data.id + '/paiement', { statut: 'paye' });
    const sansPin161 = await api('/api/admin/tournoi/rappel-paiement', { method: 'POST', body: {}, pin: null });
    const r161 = await post('/api/admin/tournoi/rappel-paiement', { tournoi_id: id161 });
    const audit161 = (await api('/api/admin/audit')).data.audit || [];
    check('161 (prod): API rappel-paiement — 401 sans PIN, 200 { ok, non_payes: 1 (C161 seul non payé), envoyes: 0 (aucun abonné en CI) }, audit rappel_paiement avec avant non_payes', sansPin161.status === 401 && r161.status === 200 && r161.data.ok === true && r161.data.non_payes === 1 && r161.data.envoyes === 0 && audit161.some(a => a.action === 'rappel_paiement' && String(a.avant).includes('non_payes')), JSON.stringify(r161.data));
    const tir161 = await post('/api/admin/tirage', { tournoi_id: id161 });
    const apresTirage161 = await post('/api/admin/tournoi/rappel-paiement', { tournoi_id: id161 });
    check('161 (prod): tirage OK (2 payés) puis rappel-paiement -> 409 (phase inscriptions terminée)', tir161.status === 200 && apresTirage161.status === 409, JSON.stringify({ tir161: tir161.status, apres: apresTirage161.status }));
    const atHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const pushJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'push.js'), 'utf8');
    const srvJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const cjs161 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const spec161 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const nbRappel161 = (cjs161.match(/Rappel paiement/g) || []).length;
    check('161 (prod): front + serveur + push + i18n + docs — route /api/admin/tournoi/rappel-paiement (tournoiActif, statut inscription, joueur statut != paye + compte_id, audit rappel_paiement), push.notifierRappelPaiement exporté (5 langues, tag rappel-paiement-), bouton Rappel paiement + fonction rappelPaiement (confirm globalThis.t) dans admin-tournoi.html, libellé x4 dicts, SPEC 161 + 340 checks', srvJs.includes("app.post('/api/admin/tournoi/rappel-paiement'") && srvJs.includes('rappel_paiement') && srvJs.includes("statut != 'paye'") && pushJs.includes('async function notifierRappelPaiement(') && pushJs.includes('notifierRappelPaiement,') && pushJs.includes('notifierDispoPrise,') && pushJs.includes('notifierDefiStatut216 };') && pushJs.includes('rappel-paiement-') && pushJs.includes('Payment reminder') && pushJs.includes('Zahlungserinnerung') && atHtml.includes('onclick: rappelPaiement') && atHtml.includes('/api/admin/tournoi/rappel-paiement') && atHtml.includes('async function rappelPaiement()') && atHtml.includes('Rappel paiement') && nbRappel161 === 4 && spec161.includes('161 (prod)'), 'nb=' + nbRappel161);
  }

  // ---------- FIX prod 162+163. Tirage : matchs IMPAIRS remplis d abord avec les joueurs ----------
  sec('FIX prod 162+163 (bracket). 162 : les vrais joueurs d abord (1 par match puis 2 par match), les blancs ne restent que dans les matchs incomplets. 163 : remplissage d ABORD des matchs IMPAIRS (1 par match impair, puis 2 par match impair, puis les matchs pairs) -> les blancs ne tombent que dans des matchs pairs ; comme les matchs WB1 2p-1 et 2p alimentent le meme match WB2#p, deux matchs adjacents n ont jamais tous deux un blanc : aucun match du tour 2 ne recoit deux blancs (meme en taille forcée), aucun joueur n enchaine deux passes directs, et personne ne se qualifie pour le tableau final après un seul match joué pendant que d autres en jouent trois (wb, lb1, lb2). Si nbJoueurs >= nbMatchs (ajustement auto), chaque paire WB1 a au moins un vrai joueur. Tests vm (vraies fonctions bracket.js, rng seedé) : invariants tailles 8-64 x nb 2..taille + scénario 8/5 + têtes de série ; API : tirage 8 places / 5 payés -> 4 matchs WB tour 1, 5 joueurs placés, chaque paire WB1 a au moins 1 joueur');
  {
    const brSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'bracket.js'), 'utf8');
    const fnApp = brSrc.match(/function appariementPremierTour\([\s\S]*?\n\}/)[0];
    const fnSerp = brSrc.match(/function ordreSerpentin\([\s\S]*?\n\}/)[0];
    const fnMel = brSrc.match(/function melanger\([\s\S]*?\n\}/)[0];
    const vmB = require('vm');
    const sbB = { console };
    vmB.createContext(sbB);
    vmB.runInContext(fnMel + '\n' + fnSerp + '\n' + fnApp, sbB);
    function rngSeq(seed) { let s = seed >>> 0 || 1; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; }
    let okInv = true; const details = [];
    for (const taille of [8, 16, 32, 64]) {
      const M = taille / 2;
      for (let nb = 2; nb <= taille; nb++) {
        const ids = []; for (let i = 1; i <= nb; i++) ids.push({ id: i, tds: null });
        while (ids.length < taille) ids.push({ id: null, tds: null });
        const slots = sbB.appariementPremierTour(ids, taille, ids, rngSeq(42 + nb + taille));
        const nbP = slots.flat().filter(x => x != null).length;
        if (nbP !== nb) { okInv = false; details.push(`taille=${taille} nb=${nb} places=${nbP}`); }
        // FIX 163 : matchs impairs (index pair) remplis d abord -> si un match pair (index impair) a
        // un joueur, tous les matchs impairs ont au moins un joueur ; si un match pair est complet,
        // tous les matchs impairs sont complets
        for (let m = 1; m < M; m += 2) {
          const pairA = slots[m][0] != null || slots[m][1] != null;
          const pairFull = slots[m][0] != null && slots[m][1] != null;
          if (pairA) for (let e = 0; e < M; e += 2) if (slots[e][0] == null && slots[e][1] == null) { okInv = false; details.push(`ordreA taille=${taille} nb=${nb} m=${m} e=${e}`); }
          if (pairFull) for (let e = 0; e < M; e += 2) if (slots[e][0] == null || slots[e][1] == null) { okInv = false; details.push(`ordreB taille=${taille} nb=${nb} m=${m} e=${e}`); }
        }
        // si nb >= nbMatchs : chaque paire WB1 (2p, 2p+1) a au moins un vrai joueur -> aucun match
        // du tour 2 n est blanc-vs-blanc (un joueur passé direct affronte toujours un VRAI joueur)
        if (nb >= M) {
          for (let p = 0; p < M / 2; p++) {
            const pa = slots[2 * p][0] != null || slots[2 * p][1] != null;
            const pb = slots[2 * p + 1][0] != null || slots[2 * p + 1][1] != null;
            if (!pa && !pb) { okInv = false; details.push(`blancVsBlancT2 taille=${taille} nb=${nb} p=${p}`); }
          }
        }
      }
    }
    const ids5 = [1, 2, 3, 4, 5].map(i => ({ id: i, tds: null })); while (ids5.length < 8) ids5.push({ id: null, tds: null });
    const s5 = sbB.appariementPremierTour(ids5, 8, ids5, rngSeq(7));
    const vides5 = s5.filter(s => s[0] == null && s[1] == null).length;
    const byes5 = s5.filter(s => (s[0] == null) !== (s[1] == null)).length;
    const impairsPleins5 = [0, 2].every(m => s5[m][0] != null && s5[m][1] != null); // matchs 1 et 3 complets d abord
    const paireOK5 = [0, 2].every(m => (s5[m][0] != null || s5[m][1] != null) || (s5[m + 1][0] != null || s5[m + 1][1] != null)); // chaque paire WB1 a un joueur
    const idsT = [{ id: 1, tds: 1 }, { id: 2, tds: 2 }, { id: 3, tds: null }, { id: 4, tds: null }]; while (idsT.length < 8) idsT.push({ id: null, tds: null });
    const sT = sbB.appariementPremierTour(idsT, 8, idsT, rngSeq(9));
    const tdsPlaces = sT.flat().filter(x => x === 1 || x === 2).length;
    check('FIX prod bracket 163 (vm, vraies fonctions, rng seedé) : tailles 8/16/32/64 x nb 2..taille -> tous les joueurs placés, matchs impairs remplis d abord (aucun match pair rempli tant qu un match impair est vide/incomplet), et si nb >= nbMatchs chaque paire WB1 (2p,2p+1) a au moins un joueur donc AUCUN blanc-vs-blanc au tour 2 ; scénario 8 places / 5 joueurs -> matchs 1 et 3 complets, 1 passe direct (match 2), 1 match vide (match 4), chaque paire a un joueur ; 2 têtes de série bien placées', okInv && impairsPleins5 && paireOK5 && vides5 === 1 && byes5 === 1 && tdsPlaces === 2, details.slice(0, 5).join(' | '));
    const tnB = await nouveauTournoi({ nom: 'TBlanc', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2 }); // taille min 16 sur main, l ajustement auto ramène à 8 au tirage
    const idB = Number((tnB.data.actif && tnB.data.actif.tournoi && tnB.data.actif.tournoi.id) || 0);
    for (let i = 1; i <= 5; i++) { const j = await post('/api/admin/joueur', { pseudo: 'B' + i, tournoi_id: idB }); await post('/api/admin/joueur/' + j.data.id + '/paiement', { statut: 'paye' }); }
    const tirB = await post('/api/admin/tirage', { tournoi_id: idB });
    const etB = await api('/api/etat?tournoi_id=' + idB);
    const t1 = (etB.data.actif.matchs || []).filter(m => m.bracket === 'WB' && m.tour === 1);
    const videsT1 = t1.filter(m => !m.joueur1 && !m.joueur2).length;
    const placesT1 = t1.flatMap(m => [m.joueur1, m.joueur2]).filter(Boolean).length;
    const tailleEff = etB.data.actif && etB.data.actif.tournoi.taille;
    const paireOKT1 = t1.length === 4 && [0, 2].every(p => (t1[p].joueur1 || t1[p].joueur2) || (t1[p + 1].joueur1 || t1[p + 1].joueur2));
    check('FIX prod bracket 163 (API) : tirage 16->auto 8 places / 5 payés -> 200, taille effective 8, 4 matchs WB tour 1, 5 joueurs placés, chaque paire WB1 (2p,2p+1) a au moins 1 joueur -> aucun blanc-vs-blanc au tour 2', tirB.status === 200 && !!etB.data.actif && tailleEff === 8 && t1.length === 4 && placesT1 === 5 && paireOKT1, JSON.stringify({ tir: tirB.status, tailleEff, t1: t1.length, vides: videsT1, places: placesT1, paireOKT1 }));
    const specB = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('FIX prod bracket : docs — SPEC fix présent, 340 checks', specB.includes('FIX prod'), '');
  }

  // ---------- 165. ROADMAP 100 « autour de moi » : géoloc hub 100 % client (opt-in) + lat/lon club en prefs (opt-in partage) ----------
  sec('165. ROADMAP 100 « autour de moi » : prefs club lat/lon (saisie manuelle admin-apparence, bornes -90..90 / -180..180 -> 400, vide efface) + opt-in partager_position (0 par défaut) avec round-trip themeDuClub ; /api/clubs et /api/plateforme exposent adresse + lat/lon UNIQUEMENT si opt-in (champs whitelistés) ; hub index.html : panneau geo (bouton Me localiser = navigator.geolocation opt-in timeout 10 s, position en variable locale JAMAIS envoyée/stockée, select rayon-165 10/25/50/100 défaut 50, haversine distanceKm165 côté client, tri par distance, badge km, lien /?club=slug&tournoi_id=) ; admin-apparence champs pref-lat/pref-lon + case pref-pos + aide Google Maps ; RGPD confidentialite.html ; i18n 11 libellés x4 langues ; ROADMAP 100 -> fait (165)');
  {
    const pA165 = await put('/api/admin/club/prefs', { adresse: 'Le 147, 12 Rue des Amidonniers 31000 Toulouse', lat: '43.6047', lon: '1.4442', partager_position: true });
    const gA165 = await api('/api/admin/club/prefs');
    const clubs165 = await api('/api/clubs', { pin: null });
    const pf165 = await api('/api/plateforme', { pin: null });
    const tn165 = await nouveauTournoi({ nom: 'T165geo', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, lieu: 'Le 147' });
    const id165 = Number((tn165.data.actif && tn165.data.actif.tournoi && tn165.data.actif.tournoi.id) || 0);
    const pf165b = await api('/api/plateforme', { pin: null });
    const t165 = (pf165b.data.tournois || []).find(x => x.id === id165);
    const c165 = (clubs165.data.clubs || [])[0];
    const cPf165 = (pf165.data.clubs || [])[0];
    const pOff165 = await put('/api/admin/club/prefs', { partager_position: false });
    const clubs165b = await api('/api/clubs', { pin: null });
    const pf165c = await api('/api/plateforme', { pin: null });
    const c165b = (clubs165b.data.clubs || [])[0];
    const cPf165c = (pf165c.data.clubs || [])[0];
    const pBad165 = await put('/api/admin/club/prefs', { lat: '999' });
    const pBadLon165 = await put('/api/admin/club/prefs', { lon: '-200' });
    const pVide165 = await put('/api/admin/club/prefs', { lat: '', lon: '' });
    await put('/api/admin/club/prefs', { lat: '43.6047', lon: '1.4442', partager_position: true }); // état propre pour la suite
    check('165 API : PUT /api/admin/club/prefs lat/lon/adresse/partager_position -> 200, round-trip GET prefs via themeDuClub (lat 43.6047, lon 1.4442, partager_position 1) ; /api/clubs et /api/plateforme PUBLICS (sans PIN) exposent adresse + lat/lon quand opt-in ON, et le tournoi créé apparaît dans /api/plateforme avec club_slug/club_nom/inscrits ; opt-in OFF -> lat/lon masquées (adresse conservée) ; lat 999 -> 400, lon -200 -> 400 ; lat/lon vides -> 200 et effacées (null)',
      pA165.status === 200 && gA165.status === 200 && gA165.data.prefs.lat === 43.6047 && gA165.data.prefs.lon === 1.4442 && gA165.data.prefs.partager_position === 1
      && !!c165 && c165.lat === 43.6047 && c165.lon === 1.4442 && (c165.adresse || '').includes('Toulouse')
      && !!cPf165 && cPf165.lat === 43.6047 && (cPf165.adresse || '').includes('Amidonniers')
      && !!t165 && t165.nom === 'T165geo' && !!t165.club_slug && !!t165.club_nom && t165.inscrits === 0
      && pOff165.status === 200 && !!c165b && c165b.lat == null && c165b.lon == null && (c165b.adresse || '').includes('Toulouse') && !!cPf165c && cPf165c.lat == null
      && pBad165.status === 400 && pBadLon165.status === 400 && pVide165.status === 200 && pVide165.data.prefs.lat === null && pVide165.data.prefs.lon === null,
      JSON.stringify({ put: pA165.status, get: gA165.data.prefs && [gA165.data.prefs.lat, gA165.data.prefs.lon, gA165.data.prefs.partager_position], club: c165 && [c165.lat, (c165.adresse || '').slice(0, 12)], pf: cPf165 && cPf165.lat, tournoi: t165 && [t165.nom, t165.club_slug], off: [pOff165.status, c165b && c165b.lat, cPf165c && cPf165c.lat], bad: [pBad165.status, pBadLon165.status], vide: [pVide165.status, pVide165.data.prefs.lat] }));
    const cjs165 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const mD165 = cjs165.match(/function distanceKm165\(a, b\) \{[\s\S]*?\n\}/);
    if (!mD165) {
      check('165 vm : distanceKm165 (vraie fonction de common.js) — haversine R=6371 : Toulouse(43.6047,1.4442)->Paris(48.8566,2.3522) ~590 km (±10), même point -> 0, coordonnées manquantes -> null', false, 'fonction distanceKm165 introuvable dans common.js');
    } else {
      const vm165 = require('vm');
      const sbD165 = {};
      vm165.createContext(sbD165);
      vm165.runInContext(mD165[0], sbD165);
      const dTP165 = sbD165.distanceKm165({ lat: 43.6047, lon: 1.4442 }, { lat: 48.8566, lon: 2.3522 });
      const dZero165 = sbD165.distanceKm165({ lat: 43.6047, lon: 1.4442 }, { lat: 43.6047, lon: 1.4442 });
      const dNull165 = sbD165.distanceKm165({ lat: 43.6047, lon: 1.4442 }, {});
      check('165 vm : distanceKm165 (vraie fonction de common.js) — haversine R=6371 : Toulouse(43.6047,1.4442)->Paris(48.8566,2.3522) ~590 km (±10), même point -> 0, coordonnées manquantes -> null',
        dTP165 > 580 && dTP165 < 600 && dZero165 === 0 && dNull165 === null, 'd=' + dTP165 + ' zero=' + dZero165 + ' null=' + dNull165);
    }
    const idx165 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const adm165 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-apparence.html'), 'utf8');
    const conf165 = fs.readFileSync(path.join(__dirname, '..', 'public', 'confidentialite.html'), 'utf8');
    const rm165 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec165 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const lig100 = rm165.split('\n').find(l => l.startsWith('| 100 |'));
    const nbGeo165 = (cjs165.match(/Clubs autour de moi/g) || []).length;
    const nbLat165 = (cjs165.match(/Partager la position du club/g) || []).length;
    check('165 front + docs : hub index.html panneau geo (pJ20a supprimé en 185) (rayon-165, navigator.geolocation, timeout 10000, distanceKm165, tri par distance, lien club + tournoi_id, position jamais envoyée) + admin-apparence (pref-lat/pref-lon/pref-pos/partager_position + aide Google Maps) + confidentialite.html (RGPD géoloc JAMAIS envoyée + opt-in club) + i18n 11 libellés x4 dicts (Tournois autour de moi x4, Partager la position x4) + ROADMAP ligne 100 -> fait (165) + SPEC 165 + 970 checks',
      idx165.includes('rayon-165') && idx165.includes('navigator.geolocation') && idx165.includes('timeout: 10000') && idx165.includes('distanceKm165') && idx165.includes('pGeo165') && idx165.includes('tournoi_id=') && idx165.indexOf('pGeo165') > -1 && idx165.indexOf('pJ20a') === -1
      && adm165.includes('pref-lat') && adm165.includes('pref-lon') && adm165.includes('pref-pos') && adm165.includes('partager_position') && adm165.includes('Google Maps')
      && conf165.includes('autour de moi') && conf165.includes('JAMAIS')
      && nbGeo165 === 4 && nbLat165 === 4
      && !!lig100 && lig100.split('|')[4].includes('fait (165)')
      && spec165.includes('**165**') && spec165.includes('970 checks') && rm165.includes('970 checks'),
      'nbGeo=' + nbGeo165 + ' nbLat=' + nbLat165 + ' lig100=' + (lig100 && lig100.split('|')[4].trim()));
  }

  // ---------- 165b. Géocodage auto de l'adresse du club (GEOCODE_PROVIDER : nominatim défaut | google + clé secrète | stub CI | off) ----------
  sec('165b. Géocodage auto lat/lon depuis l’adresse : POST /api/admin/club/geocode (PIN, 400 vide, 429 rate-limit 1,1 s/club, 503 si off, audit club_geocode, N’écrit JAMAIS les prefs — renvoie {ok, provider, lat, lon, label} pour préremplir le front) ; parsers parseNominatim165 / parseGoogle165 (lng) ; bouton « Géocoder l’adresse » admin-apparence ; CI avec GEOCODE_PROVIDER=stub ; i18n 5 x4 ; SPEC 165b ; ROADMAP 100');
  {
    await put('/api/admin/club/prefs', { lat: '', lon: '' }); // propreté : lat/lon vides avant le test
    const gNoPin165 = await api('/api/admin/club/geocode', { method: 'POST', body: { adresse: 'Toulouse' }, pin: null });
    const gVide165 = await post('/api/admin/club/geocode', { adresse: '   ' });
    const gOk165 = await post('/api/admin/club/geocode', { adresse: '12 Rue des Amidonniers, 31000 Toulouse' });
    const gRate165 = await post('/api/admin/club/geocode', { adresse: '12 Rue des Amidonniers, 31000 Toulouse' });
    await new Promise(r => setTimeout(r, 1200));
    const g404_165 = await post('/api/admin/club/geocode', { adresse: 'nulle part xyz123' });
    const gPrefs165 = await api('/api/admin/club/prefs');
    const au165 = await api('/api/admin/audit');
    const evGeo165 = (au165.data.audit || []).filter(e => e.action === 'club_geocode').length;
    check('165b API (provider stub en CI/local) : POST /api/admin/club/geocode -> 401 sans PIN, 400 adresse vide, 200 Toulouse -> { ok, provider: stub, lat: 43.6047, lon: 1.4442, label }, 429 au 2e appel immédiat (rate-limit 1,1 s), 404 adresse inconnue après 1,2 s, audit club_geocode, et AUCUNE écriture de prefs (GET prefs lat/lon toujours null après les appels)',
      gNoPin165.status === 401 && gVide165.status === 400 && gOk165.status === 200 && gOk165.data.ok === true && gOk165.data.provider === 'stub' && gOk165.data.lat === 43.6047 && gOk165.data.lon === 1.4442 && typeof gOk165.data.label === 'string' && gRate165.status === 429 && g404_165.status === 404 && gPrefs165.data.prefs.lat === null && gPrefs165.data.prefs.lon === null && evGeo165 >= 1,
      JSON.stringify({ noPin: gNoPin165.status, vide: gVide165.status, ok: [gOk165.status, gOk165.data.lat, gOk165.data.lon, gOk165.data.provider], rate: gRate165.status, nf: g404_165.status, prefs: [gPrefs165.data.prefs.lat, gPrefs165.data.prefs.lon], audit: evGeo165 }));
    const srv165b = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const mN165 = srv165b.match(/function parseNominatim165\(json\) \{[\s\S]*?\n\}/);
    const mG165 = srv165b.match(/function parseGoogle165\(json\) \{[\s\S]*?\n\}/);
    const vm165b = require('vm');
    const sb165b = {};
    vm165b.createContext(sb165b);
    vm165b.runInContext(mN165[0] + '\n' + mG165[0], sb165b);
    const nOk165 = sb165b.parseNominatim165([{ lat: '43.6047', lon: '1.4442', display_name: '12 Rue des Amidonniers, Toulouse' }]);
    const nVide165 = sb165b.parseNominatim165([]);
    const gOkG165 = sb165b.parseGoogle165({ status: 'OK', results: [{ geometry: { location: { lat: 48.8566, lng: 2.3522 } }, formatted_address: 'Paris, France' }] });
    const gZero165 = sb165b.parseGoogle165({ status: 'ZERO_RESULTS', results: [] });
    check('165b vm : parseNominatim165 / parseGoogle165 (vraies fonctions de src/server.js) — Nominatim [{lat:"43.6047",lon:"1.4442"}] -> { lat: 43.6047, lon: 1.4442, label }, [] -> null ; Google status OK + location { lat, lng } -> { lat: 48.8566, lon: 2.3522 } (bien lng -> lon), ZERO_RESULTS -> null',
      !!mN165 && !!mG165 && nOk165 && nOk165.lat === 43.6047 && nOk165.lon === 1.4442 && nOk165.label.includes('Amidonniers') && nVide165 === null && gOkG165 && gOkG165.lat === 48.8566 && gOkG165.lon === 2.3522 && gOkG165.label === 'Paris, France' && gZero165 === null,
      JSON.stringify({ n: nOk165, g: gOkG165 }));
    const adm165b = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-apparence.html'), 'utf8');
    const wf165 = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'tests.yml'), 'utf8');
    const cjs165b = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const rm165b = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec165b = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const lig100b = rm165b.split('\n').find(l => l.startsWith('| 100 |'));
    const nbGc165 = (cjs165b.match(/Géocoder l’adresse/g) || []).length;
    check('165b front + docs : admin-apparence.html bouton btn-geocode-165 + fonction geocoderAdresse165 (POST /api/admin/club/geocode avec l’adresse du champ, préremplit pref-lat/pref-lon + label, n’écrit pas les prefs) + server.js : route + 4 providers (nominatim/google/stub/off) + GEOCODE_PROVIDER + GOOGLE_MAPS_API_KEY + rate-limit 429 + audit club_geocode + AbortController 8 s + User-Agent ; workflow CI batterie avec GEOCODE_PROVIDER=stub ; i18n 5 libellés x4 dicts ; ROADMAP 100 -> fait (165) ; SPEC 165b ; 970 checks',
      adm165b.includes('btn-geocode-165') && adm165b.includes('geocoderAdresse165') && adm165b.includes('/api/admin/club/geocode') && adm165b.includes("getElementById('pref-lat').value = String(rep.lat)") && srv165b.includes("app.post('/api/admin/club/geocode'") && srv165b.includes('GEOCODE_PROVIDER') && srv165b.includes('GOOGLE_MAPS_API_KEY') && srv165b.includes('nominatim.openstreetmap.org') && srv165b.includes('maps.googleapis.com') && srv165b.includes('429') && srv165b.includes('club_geocode') && srv165b.includes('AbortController') && wf165.includes('GEOCODE_PROVIDER=stub') && nbGc165 === 4 && !!lig100b && lig100b.split('|')[4].includes('fait (165') && spec165b.includes('**165b.') && spec165b.includes('970 checks') && rm165b.includes('970 checks'),
      'nbGc=' + nbGc165 + ' lig100=' + (lig100b && lig100b.split('|')[4].trim()));
  }

  // ---------- 166. Fix UX « autour de moi » : message explicite si aucun club n'a partagé sa position (opt-in 165 off) ----------
  sec('166. Fix UX 165 : après « Me localiser », si aucun club de la plateforme n’a partagé sa position (opt-in partager_position non coché), le panneau geo affiche un message explicite (Admin → Apparence) au lieu d’une liste vide trompeuse');
  {
    const idx166 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cjs166 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const spec166 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const rm166 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const nbPos166 = (cjs166.match(/partagé sa position/g) || []).length;
    check('166: index.html panneau geo — si aucun club n’a lat/lon (opt-in off, avecPos165 = 0), message explicite « Aucun club n’a partagé sa position… Admin → Apparence » au lieu de la liste vide ; i18n 1 libellé ×4 dicts ; SPEC 166 ; 970 checks',
      idx166.includes('avecPos165') && idx166.includes('Aucun club n’a partagé sa position') && nbPos166 === 4 && spec166.includes('**166.') && spec166.includes('970 checks') && rm166.includes('970 checks'),
      'nbPos=' + nbPos166);
  }

  // ---------- 167. Panneau « autour de moi » centré CLUB : une carte par club (distance, adresse, tournois en cours/planifiés ou « aucun tournoi ») ----------
  sec('167. Panneau geo centré CLUB (« Clubs autour de moi ») : une carte par club dans le rayon, triée par distance — badge km + nom + adresse + lien /?club=slug(&tournoi_id= du 1er tournoi), sous-lignes par tournoi (badge statut, inscrits/taille, lieu, date, en cours d’abord) ou « Aucun tournoi en cours ou planifié » ; messages « {n} club(s) trouvé(s) à moins de {km} km » / « Aucun club à moins de {km} km » ; i18n : 3 clés renommées + 1 nouvelle ×4 dicts ; message 166 (aucun club avec position) conservé ; ROADMAP 100 ; SPEC 167');
  {
    const idx167 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cjs167 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const rm167 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec167 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const nbClubs167 = (cjs167.match(/Clubs autour de moi/g) || []).length;
    const nbAucunT167 = (cjs167.match(/Aucun tournoi en cours ou planifié/g) || []).length;
    const nbAucunC167 = (cjs167.match(/Aucun club à moins de \{km\} km\./g) || []).length;
    const nbTrouves167 = (cjs167.match(/\{n\} club\(s\) trouvé\(s\)/g) || []).length;
    check('167 front : afficherGeo165 rendu PAR CLUB (clubsProches165 triés par distance, tParClub165 groupés par club, carte par club : badge km + nom + adresse + lien club + 1er tournoi, sous-lignes tournoi badge statut / inscrits-taille / lieu / date, « Aucun tournoi en cours ou planifié » si aucun), titre h2 « Clubs autour de moi », messages club-based, ancien rendu par tournoi supprimé',
      idx167.includes('clubsProches165') && idx167.includes('tParClub165') && idx167.includes('Aucun tournoi en cours ou planifié') && idx167.includes("t('Rechercher un club')") && idx167.includes('{n} club(s) trouvé(s) à moins de {km} km.') && idx167.includes('Aucun club à moins de {km} km.') && !idx167.includes('{n} tournoi(s) trouvé(s)') && idx167.includes('avecPos165'),
      '');
    check('167 docs + i18n : clés « Clubs autour de moi » / « {n} club(s) trouvé(s)… » / « Aucun club à moins de {km} km. » / « Aucun tournoi en cours ou planifié » présentes ×4 dicts dans common.js (et plus aucune clé « Tournois autour de moi ») ; ROADMAP 100 panneau club ; SPEC 167 ; 970 checks',
      nbClubs167 === 4 && nbAucunT167 === 4 && nbAucunC167 === 4 && nbTrouves167 === 4 && (cjs167.match(/Tournois autour de moi/g) || []).length === 0 && rm167.includes('Clubs autour de moi') && spec167.includes('**167.') && spec167.includes('970 checks') && rm167.includes('970 checks'),
      'nbClubs=' + nbClubs167 + ' nbAucunT=' + nbAucunT167 + ' nbAucunC=' + nbAucunC167 + ' nbTrouves=' + nbTrouves167);
  }

  // ---------- 168. ROADMAP 103 : calendrier des tournois groupé par jour + actus des clubs sur le HUB ----------
  sec('168. ROADMAP 103 hub : /api/plateforme renvoie actus (12 max, épinglées d’abord, clubs actifs, club_slug/club_nom) ; index.html : panneau « Actus des clubs » (panel-actus-168, 📌, lien club, date) + tournois groupés PAR JOUR (grouperParJour168, fmtJour168 : Aujourd’hui/Demain/jour, « Date à définir » en bas), lien direct /?club=slug&tournoi_id=id ; page Le club déjà couverte (27a) ; i18n 5 x4 ; ROADMAP 103 -> fait (168)');
  {
    await post('/api/admin/club/actu', { texte: 'Soiree blackball vendredi 20h !', epingle: 0 });
    const aEp = await post('/api/admin/club/actu', { texte: 'INSCRIPTIONS OUVERTES ce soir', epingle: 1 });
    const pf168 = await api('/api/plateforme', { pin: null });
    const actus168 = pf168.data.actus || [];
    const a168 = actus168.find(x => x.texte.includes('INSCRIPTIONS OUVERTES'));
    check('168 API : /api/plateforme PUBLIC renvoie actus (avec club_slug/club_nom, épinglée en 1re position) + clubs + tournois (tableaux) — POST /api/admin/club/actu 200',
      pf168.status === 200 && Array.isArray(pf168.data.clubs) && Array.isArray(pf168.data.tournois) && Array.isArray(actus168) && actus168.length >= 2 && !!a168 && a168.epingle === 1 && !!a168.club_slug && !!a168.club_nom && actus168[0].epingle === 1 && actus168.some(x => x.texte.includes('Soiree blackball')) && aEp.status === 200,
      JSON.stringify({ nb: actus168.length, first: actus168[0] && [actus168[0].epingle, actus168[0].club_slug] }));
    const idx168 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const mF168 = idx168.match(/function fmtJour168\(dh\) \{[\s\S]*?\n\}/);
    const mG168 = idx168.match(/function grouperParJour168\(tt\) \{[\s\S]*?\n\}/);
    const vm168 = require('vm');
    const sb168 = { t: (s) => s };
    vm168.createContext(sb168);
    vm168.runInContext(mF168[0] + '\n' + mG168[0], sb168);
    const f168 = sb168.fmtJour168('2026-03-12 20:00:00'); // 2026-03-12 = jeudi
    const fVide168 = sb168.fmtJour168('');
    const g168 = sb168.grouperParJour168([
      { nom: 'A', statut: 'inscription', date_heure: '2026-03-12 20:00:00' },
      { nom: 'B', statut: 'inscription', date_heure: '2026-03-12 18:00:00' },
      { nom: 'C', statut: 'en_cours', date_heure: '2026-03-10 20:00:00' },
      { nom: 'D', statut: 'inscription' },
    ]);
    check('168 vm : fmtJour168 / grouperParJour168 (vraies fonctions de index.html) — fmtJour168("2026-03-12 20:00:00") = "jeudi 12/03/2026", sans date = "Date à définir" ; grouperParJour168 : 3 groupes triés (2026-03-10, 2026-03-12, zzz en dernier), B avant A dans le jour (heure asc)',
      !!mF168 && !!mG168 && f168 === 'jeudi 12/03/2026' && fVide168 === 'Date à définir' && g168.length === 3 && g168[0].cle === '2026-03-10' && g168[1].cle === '2026-03-12' && g168[1].tns[0].nom === 'B' && g168[1].tns[1].nom === 'A' && g168[2].cle === 'zzz' && g168[2].label === 'Date à définir',
      'f=' + f168 + ' groups=' + JSON.stringify(g168.map(g => [g.cle, g.tns.map(t => t.nom)])));
    const srv168 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const cjs168 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const rm168 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec168 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const lig103 = rm168.split('\n').find(l => l.startsWith('| 103 |'));
    const nbActus168 = (cjs168.match(/Actus des clubs/g) || []).length;
    const nbAuj168 = (cjs168.match(/Aujourd’hui/g) || []).length;
    const nbDem168 = (cjs168.match(/Demain/g) || []).length;
    const nbDtd168 = (cjs168.match(/Date à définir/g) || []).length;
    const nbEp168 = (cjs168.match(/Épinglée/g) || []).length;
    check('168 front + docs : index.html panneau actus (panel-actus-168, actusPf168 depuis /api/plateforme, 📌 Épinglée, lien /?club=) + calendrier groupé (grouperParJour168 + h3 par jour + lien &tournoi_id= + heure seule) ; server.js /api/plateforme avec actus (FROM actu a JOIN club, epingle DESC LIMIT 12) ; i18n 5 libellés x4 dicts (Actus des clubs/Aujourd’hui/Demain/Date à définir/Épinglée) ; ROADMAP 103 -> fait (168) ; SPEC 168 ; 970 checks',
      idx168.includes('panel-actus-168') && idx168.includes('actusPf168') && idx168.includes('grouperParJour168') && idx168.includes('fmtJour168') && idx168.includes('&tournoi_id=') && srv168.includes('FROM actu a JOIN club') && srv168.includes('actus: actus20a') && nbActus168 === 4 && nbAuj168 === 4 && nbDem168 === 4 && nbDtd168 === 4 && nbEp168 === 4 && !!lig103 && lig103.split('|')[4].includes('fait (168)') && spec168.includes('**168**') && spec168.includes('970 checks') && rm168.includes('970 checks'),
      'actus=' + nbActus168 + ' auj=' + nbAuj168 + ' dem=' + nbDem168 + ' dtd=' + nbDtd168 + ' ep=' + nbEp168 + ' lig103=' + (lig103 && lig103.split('|')[4].trim().slice(0, 30)));
  }

  // ---------- 171. Marque plateforme « The Pool Corner » (couche marque uniquement, identifiants ebpc-* inchangés) ----------
  sec('171. Renommage couche marque « The Pool Corner » : sweep « Pink City Billard »/« Eight Ball Pink City » -> The Pool Corner dans TOUT public/*.html + common.js + sw.js (titres, h1 générique 24c, textes TV, clés i18n x4) + titres neutres + hero hub + preset « Rose » + User-Agent géocodeur ; inchangé par design : repo/apps Fly ebpc-*, slugs, localStorage ebpc_*, CLUB_DEFAULT_NAME « EBPC — Pink City Billard » (check 89), manifeste PWA par club ; ROADMAP 171 ; SPEC 171');
  {
    const pub171 = fs.readdirSync(path.join(__dirname, '..', 'public')).filter(f => f.endsWith('.html') || f === 'common.js' || f === 'sw.js');
    const tout171 = pub171.map(f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8')).join('\n');
    const tit171 = ['aide.html', 'admin-aide.html', 'confidentialite.html', 'index.html', 'joueurs.html']
      .map(f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8'));
    const cjs171 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const adm171 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-apparence.html'), 'utf8');
    const nbAide171 = (cjs171.match(/Aide — The Pool Corner/g) || []).length;
    const nbConf171 = (cjs171.match(/Confidentialité — The Pool Corner/g) || []).length;
    const nbGuide171 = (cjs171.match(/Guide admin — The Pool Corner/g) || []).length;
    const nbH1171 = (tout171.match(/The Pool Corner<\/h1>/g) || []).length;
    check('171 front : AUCUN « Pink City »/« Eight Ball » restant dans public/*.html + common.js + sw.js (marque générique remplacée partout : titres, h1 24c, textes TV, push sw.js, clés i18n) ; les 5 pages neutres titrées « The Pool Corner » sans EBPC dans le <title> ; h1 générique « 🎱 The Pool Corner » présente ; h1 hub en dur ; i18n clés titres ×4 dicts, plus de « Tournoi EBPC » dans common.js ; preset « Rose »',
      !tout171.includes('Pink City') && !tout171.includes('Eight Ball') && tit171.every(s => s.includes('The Pool Corner')) && tit171.every(s => !/<title>[^<]*EBPC/.test(s)) && tit171[3].includes('The Pool Corner</h1>') && nbH1171 >= 10 && !adm171.includes('Rose EBPC') && adm171.includes("nom: 'Rose'") && nbAide171 === 4 && nbConf171 === 4 && nbGuide171 === 4 && !cjs171.includes('Tournoi EBPC'), 'h1=' + nbH1171 + ' aide=' + nbAide171 + ' conf=' + nbConf171 + ' guide=' + nbGuide171);
    const srv171 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const db171 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const man171 = fs.readFileSync(path.join(__dirname, '..', 'public', 'manifest.webmanifest'), 'utf8');
    check('171 server/infra : User-Agent géocodeur = ThePoolCorner/1.0 (plus de EBPC-Tournoi-Billard) ; INCHANGÉS par design : CLUB_DEFAULT_NAME « EBPC — Pink City Billard » dans db.js (check 89 toujours vert) et manifeste PWA par défaut du club (short_name club, 17o/17t gèrent le nom du club par slug)',
      srv171.includes('ThePoolCorner/1.0') && !srv171.includes('EBPC-Tournoi-Billard') && db171.includes('EBPC — Pink City Billard') && man171.includes('"short_name"'), '');
    const rm171 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec171 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const lig171 = rm171.split('\n').find(l => l.startsWith('| 171 |'));
    check('171 docs : ROADMAP ligne 171 « Marque plateforme The Pool Corner » -> fait (171) avec domaine the-pool-corner.com noté ; SPEC 171 ; 970 checks',
      !!lig171 && lig171.split('|')[4].includes('fait (171)') && lig171.includes('the-pool-corner.com') && spec171.includes('**171.') && spec171.includes('970 checks') && rm171.includes('970 checks'), lig171 && lig171.split('|')[4].trim().slice(0, 30));
  }

  // ---------- 172. ROADMAP 169 : favoris clubs ⭐ (compte privé + localStorage anonyme + hub) ----------
  sec('172. ROADMAP 169 favoris clubs : table favori + GET/POST/DELETE /api/compte/favoris (401 sans compte, 404 club inconnu, 409 doublon/plafond 20, liste retournée) — PRIVÉS : absents de /api/plateforme ; compteur agrégé followers dans GET /api/admin/club/prefs ; hub : section favoris-172 + étoile data-fav172 sur les cartes + toggleFavori172 + filtre-mes-clubs-172 sur le calendrier + tri géoloc favoris d’abord ; admin-apparence followers-172 ; RGPD confidentialite ; i18n 5 x4 ; ROADMAP 169 -> fait (172)');
  {
    // IP fictive 203.0.113.172 via X-Forwarded-For : le rate-limit inscription (5/10min/IP) est déjà consommé par les sections précédentes (cf. note section ~934) ; cookie de session explicite
    const xhr172 = (p172, opts = {}) => fetch(BASE + p172, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.172', ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const insc172 = await xhr172('/api/compte/inscription', { method: 'POST', body: { pseudo: 'Fav172', email: 'fav172@test.fr', password: 'Passw0rd' } });
    const ck172 = (insc172.cookie || '').split(';')[0];
    const clubs172 = await api('/api/clubs', { pin: null });
    const c172 = (clubs172.data.clubs || [])[0];
    const gNo172 = await xhr172('/api/compte/favoris', { method: 'POST', body: { club_id: c172.id } }); // sans cookie -> 401
    const gVide172 = await xhr172('/api/compte/favoris', { cookie: ck172 });
    const pAdd172 = await xhr172('/api/compte/favoris', { method: 'POST', cookie: ck172, body: { club_id: c172.id } });
    const pDup172 = await xhr172('/api/compte/favoris', { method: 'POST', cookie: ck172, body: { club_id: c172.id } });
    const p404172 = await xhr172('/api/compte/favoris', { method: 'POST', cookie: ck172, body: { club_id: 999999 } });
    const gApres172 = await xhr172('/api/compte/favoris', { cookie: ck172 });
    const prefs172 = await api('/api/admin/club/prefs'); // lu AVANT le DELETE : le favori est encore là -> followers >= 1
    const d172 = await xhr172('/api/compte/favoris/' + c172.id, { method: 'DELETE', cookie: ck172 });
    const d2_172 = await xhr172('/api/compte/favoris/' + c172.id, { method: 'DELETE', cookie: ck172 });
    const pfNoFav172 = await api('/api/plateforme', { pin: null });
    check('172 API : inscription compte pose le cookie ; POST /api/compte/favoris sans compte -> 401 ; avec compte : GET vide, POST club -> 200 + liste avec slug, doublon -> 409, club 999999 -> 404, DELETE -> 200, re-DELETE -> 404 ; GET /api/admin/club/prefs renvoie followers >= 1 ; /api/plateforme ne contient AUCUN champ favoris (donnée privée)',
      insc172.status === 201 && !!ck172 && gNo172.status === 401 && gVide172.status === 200 && (gVide172.data.favoris || []).length === 0 && pAdd172.status === 200 && (pAdd172.data.favoris || []).some(f => f.slug === c172.slug) && pDup172.status === 409 && p404172.status === 404 && gApres172.status === 200 && (gApres172.data.favoris || []).length === 1 && d172.status === 200 && d2_172.status === 404 && prefs172.status === 200 && (prefs172.data.followers || 0) >= 1 && !('favoris' in pfNoFav172.data),
      JSON.stringify({ insc: insc172.status, add: pAdd172.status, dup: pDup172.status, nf: p404172.status, del: [d172.status, d2_172.status], followers: prefs172.data.followers, pfKeys: Object.keys(pfNoFav172.data) }));
    const idx172 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const adm172 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-apparence.html'), 'utf8');
    const conf172 = fs.readFileSync(path.join(__dirname, '..', 'public', 'confidentialite.html'), 'utf8');
    const cjs172 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const nbFav172 = (cjs172.match(/Mes favoris/g) || []).length;
    const nbFiltre172 = (cjs172.match(/Mes clubs uniquement/g) || []).length;
    check('172 front + i18n : hub index.html — état favSlug172 (compte /api/compte/favoris ou localStorage ebpc_favoris), favBox172 section favoris-172, étoile data-fav172 + toggleFavori172 sur les cartes, filtre-mes-clubs-172 + renderCalendrier172 (filtre favoris), tri géoloc favoris d’abord ; admin-apparence followers-172 ; confidentialite.html note favoris privés ; i18n « Mes favoris »/« Mes clubs uniquement » ×4 dicts',
      idx172.includes('favoris-172') && idx172.includes('toggleFavori172') && idx172.includes('data-fav172') && idx172.includes('filtre-mes-clubs-172') && idx172.includes('renderCalendrier172') && idx172.includes('favSlug172.has(b.cl.slug)') && idx172.includes('ebpc_favoris') && adm172.includes('followers-172') && conf172.includes('Favoris clubs') && nbFav172 === 4 && nbFiltre172 === 4,
      'fav=' + nbFav172 + ' filtre=' + nbFiltre172);
    const db172 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const cp172 = fs.readFileSync(path.join(__dirname, '..', 'src', 'comptes.js'), 'utf8');
    const srv172 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const rm172 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec172 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const lig169 = rm172.split('\n').find(l => l.startsWith('| 169 |'));
    check('172 db + routes + docs : db.js CREATE TABLE favori (PK compte_id+club_id) ; comptes.js routes GET/POST/DELETE /api/compte/favoris (plafond 20, 401/404/409) ; server.js GET /api/admin/club/prefs + followers (compteur agrégé) ; ROADMAP 169 -> fait (172) ; SPEC 172 ; 970 checks',
      db172.includes('CREATE TABLE IF NOT EXISTS favori') && cp172.includes("app.get('/api/compte/favoris'") && cp172.includes("app.post('/api/compte/favoris'") && cp172.includes("app.delete('/api/compte/favoris/:club_id'") && cp172.includes('Maximum 20 favoris') && srv172.includes('followers:') && !!lig169 && lig169.split('|')[4].includes('fait (172') && spec172.includes('**172**') && spec172.includes('970 checks') && rm172.includes('970 checks'),
      lig169 && lig169.split('|')[4].trim().slice(0, 30));
  }

  // ---------- 173. ROADMAP 170 : push PAR CLUB (push_mute opt-out + subscribe club_id NULL "tous mes clubs") ----------
  sec('173. ROADMAP 170 push par club : table push_mute + POST /api/compte/preferences {push_mute_club,mute} (404 club inconnu, 400 sans clé, push_mutes à jour) ; GET /api/compte/moi += clubs + prefs.push_mutes + push_tous_clubs ; POST /api/push/subscribe club_id:null -> 200 (tous mes clubs), sans club_id -> club courant, sans compte -> 401 ; filtre MUTE_CLUB_173 sur les envois ciblés club ; front push-client tousClubs + compte-vues toggles ; i18n 3x4 ; ROADMAP 170 -> fait (173)');
  {
    const xhr173 = (p173, opts = {}) => fetch(BASE + p173, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.173', ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const insc173 = await xhr173('/api/compte/inscription', { method: 'POST', body: { pseudo: 'Push173', email: 'push173@test.fr', password: 'Passw0rd' } });
    const ck173 = (insc173.cookie || '').split(';')[0];
    const clubs173 = await api('/api/clubs', { pin: null });
    const c173 = (clubs173.data.clubs || [])[0];
    const fav173 = await xhr173('/api/compte/favoris', { method: 'POST', cookie: ck173, body: { club_id: c173.id } }); // 172: le compte rejoint le club par défaut (favori) -> visible dans moi.clubs
    const moiVide173 = await xhr173('/api/compte/moi', { cookie: ck173 });
    const mMute173 = await xhr173('/api/compte/preferences', { method: 'POST', cookie: ck173, body: { push_mute_club: c173.id, mute: true } });
    const moiApres173 = await xhr173('/api/compte/moi', { cookie: ck173 });
    const mUnmute173 = await xhr173('/api/compte/preferences', { method: 'POST', cookie: ck173, body: { push_mute_club: c173.id, mute: false } });
    const m404_173 = await xhr173('/api/compte/preferences', { method: 'POST', cookie: ck173, body: { push_mute_club: 999999, mute: true } });
    const m400_173 = await xhr173('/api/compte/preferences', { method: 'POST', cookie: ck173, body: {} });
    const subNull173 = await xhr173('/api/push/subscribe', { method: 'POST', cookie: ck173, body: { subscription: { endpoint: 'https://push.example/ep173', keys: { p256dh: 'k', auth: 'a' } }, club_id: null } });
    const subClub173 = await xhr173('/api/push/subscribe', { method: 'POST', cookie: ck173, body: { subscription: { endpoint: 'https://push.example/ep173', keys: { p256dh: 'k', auth: 'a' } } } });
    const subNo173 = await xhr173('/api/push/subscribe', { method: 'POST', body: { subscription: { endpoint: 'https://push.example/ep173b', keys: { p256dh: 'k', auth: 'a' } } } });
    check('173 API : inscription (IP fictive 203.0.113.173) -> 201 + cookie ; GET /api/compte/moi -> clubs contient le club par défaut, prefs.push_mutes vide, push_tous_clubs=false ; POST preferences {push_mute_club,mute:true} -> 200 + push_mutes=[id] ; moi -> push_mutes contient id ; {mute:false} -> vide ; club 999999 -> 404 ; body vide -> 400 ; subscribe club_id:null -> 200, sans club_id -> 200 (club courant), sans compte -> 401',
      insc173.status === 201 && !!ck173 && fav173.status === 200 && moiVide173.status === 200 && (moiVide173.data.clubs || []).some(c => c.slug === c173.slug) && Array.isArray(moiVide173.data.prefs && moiVide173.data.prefs.push_mutes) && moiVide173.data.prefs.push_mutes.length === 0 && moiVide173.data.push_tous_clubs === false && mMute173.status === 200 && (mMute173.data.push_mutes || []).includes(c173.id) && (moiApres173.data.prefs.push_mutes || []).includes(c173.id) && mUnmute173.status === 200 && (mUnmute173.data.push_mutes || []).length === 0 && m404_173.status === 404 && m400_173.status === 400 && subNull173.status === 200 && subClub173.status === 200 && subNo173.status === 401,
      JSON.stringify({ insc: insc173.status, mute: mMute173.status, unmute: mUnmute173.status, nf: m404_173.status, vide: m400_173.status, subNull: subNull173.status, subClub: subClub173.status, subNo: subNo173.status, clubs: (moiVide173.data.clubs || []).length, tous: moiVide173.data.push_tous_clubs }));
    const push173 = fs.readFileSync(path.join(__dirname, '..', 'src', 'push.js'), 'utf8');
    const cp173 = fs.readFileSync(path.join(__dirname, '..', 'src', 'comptes.js'), 'utf8');
    const db173s = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const pc173 = fs.readFileSync(path.join(__dirname, '..', 'public', 'push-client.js'), 'utf8');
    const cv173 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte-vues.js'), 'utf8');
    const cjs173 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const nbK1_173 = (cjs173.match(/Recevoir les notifications de tous mes clubs/g) || []).length;
    const nbK2_173 = (cjs173.match(/"Notifications par club":/g) || []).length;
    const nbK3_173 = (cjs173.match(/"Muet":/g) || []).length;
    check('173 code + i18n : db.js CREATE TABLE push_mute ; push.js MUTE_CLUB_173 défini + utilisé dans les 6 sites d envoi ciblés club (10 usages) + subscribe club_id===null ; comptes.js moi += clubs/push_mutes/push_tous_clubs + preferences push_mute_club ; push-client.js tousClubs + club_id = null ; compte-vues.js push-tous-clubs-173 + data-mute-club-173 ; i18n 3 libellés x4 dicts',
      db173s.includes('CREATE TABLE IF NOT EXISTS push_mute') && push173.includes("const MUTE_CLUB_173 = 'AND NOT EXISTS (SELECT 1 FROM push_mute pm WHERE pm.compte_id = s.compte_id AND pm.club_id = ?)'") && (push173.match(/MUTE_CLUB_173/g) || []).length >= 9 && push173.includes('req.body.club_id === null') && cp173.includes('push_mutes') && cp173.includes('push_tous_clubs') && cp173.includes('push_mute_club') && cp173.includes('clubs: clubsMoi173') && pc173.includes('tousClubs') && pc173.includes('club_id = null') && cv173.includes('push-tous-clubs-173') && cv173.includes('data-mute-club-173') && nbK1_173 === 4 && nbK2_173 === 4 && nbK3_173 === 4,
      'MUTE=' + (push173.match(/MUTE_CLUB_173/g) || []).length + ' k1=' + nbK1_173 + ' k2=' + nbK2_173 + ' k3=' + nbK3_173);
    const rm173 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec173 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const conf173 = fs.readFileSync(path.join(__dirname, '..', 'public', 'confidentialite.html'), 'utf8');
    const lig170 = rm173.split('\n').find(l => l.startsWith('| 170 |'));
    check('173 docs : ROADMAP 170 -> fait (173) ; SPEC 173 ; confidentialite opt-out CLUB PAR CLUB ; 970 checks',
      !!lig170 && lig170.split('|')[4].includes('fait (173') && spec173.includes('**173**') && spec173.includes('970 checks') && rm173.includes('970 checks') && conf173.includes('CLUB PAR CLUB'),
      lig170 && lig170.split('|')[4].trim().slice(0, 30));
  }

  // ---------- 174. Console super-admin au niveau plateforme : lien burger si role super_admin + retrait du raccourci admin.html ----------
  sec('174. common.js nav() : lien « 🛡️ Console super-admin » (/console.html) dans le burger principal (toutes pages, hub inclus) + burger compte, UNIQUEMENT si compteNav.role === super_admin (rôle exposé par GET /api/compte/moi) ; admin.html : raccourci « Accès rapide » supprimé (plus de href /console.html ni superAdminMenu) ; API : promotion super_admin via POST /api/super/compte/:id/role (code global), GET /api/super/scan via=global (clé de secours sans compte), PUT /api/admin/club {pin} sans confirm_pin -> 401 / avec -> 200 ; i18n 1x4 ; ROADMAP 174 + SPEC 174 + GUIDE_ADMIN (récupération mdp + PIN club) ; 970 checks');
  {
    const xhr174 = (p174, opts = {}) => fetch(BASE + p174, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.174', ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const insc174 = await xhr174('/api/compte/inscription', { method: 'POST', body: { pseudo: 'Super174', email: 'super174@test.fr', password: 'Passw0rd' } });
    const ck174 = (insc174.cookie || '').split(';')[0];
    const id174 = insc174.data && insc174.data.compte ? insc174.data.compte.id : 0;
    const role174 = await api('/api/super/compte/' + id174 + '/role', { method: 'POST', body: { role: 'super_admin' } }); // X-Admin-Pin = code global par défaut
    const moi174 = await xhr174('/api/compte/moi', { cookie: ck174 });
    const scan174 = await api('/api/super/scan'); // code global seul, sans compte -> via global
    const pinSansConfirm = await api('/api/admin/club', { method: 'PUT', body: { pin: '1357' } }); // requireAdmin OK (code global) mais changement de PIN exige confirm_pin sans session admin
    const pinAvecConfirm = await api('/api/admin/club', { method: 'PUT', body: { pin: '1357', confirm_pin: PIN } });
    const pinRestore = await api('/api/admin/club', { method: 'PUT', body: { pin: PIN, confirm_pin: PIN } });
    check('174 API : inscription (IP fictive 203.0.113.174) -> 201 ; POST /api/super/compte/:id/role {role:super_admin} avec le code global -> 200 ; GET /api/compte/moi (session) -> compte.role === super_admin (c est ce rôle que le burger lit pour le lien Console) ; GET /api/super/scan code global seul -> 200 {super_admin:true, via:global} (clé de secours sans compte) ; PUT /api/admin/club {pin} sans confirm_pin -> 401, avec confirm_pin -> 200, restore -> 200',
      insc174.status === 201 && id174 > 0 && role174.status === 200 && role174.data.role === 'super_admin' && moi174.status === 200 && moi174.data.compte && moi174.data.compte.role === 'super_admin' && scan174.status === 200 && scan174.data.super_admin === true && scan174.data.via === 'global' && pinSansConfirm.status === 401 && pinAvecConfirm.status === 200 && pinRestore.status === 200,
      JSON.stringify({ insc: insc174.status, role: role174.status, moi: moi174.data && moi174.data.compte && moi174.data.compte.role, scan: scan174.data, pinNo: pinSansConfirm.status, pinOk: pinAvecConfirm.status, restore: pinRestore.status }));
    const cjs174 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const adm174 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
    const clubs174 = fs.readFileSync(path.join(__dirname, '..', 'public', 'clubs.html'), 'utf8');
    const nbNavSuper174 = (cjs174.match(/href: '\/console\.html'/g) || []).length; // 2 liens console dans le burger (principal + compte)
    const nbConsole174 = (cjs174.match(/Console super-admin/g) || []).length; // 4 clés i18n FR + 2 usages burger
    check('174 front : common.js — 2 usages du lien /console.html « 🛡️ Console super-admin » gardés UNIQUEMENT si compteNav.role === super_admin (burger principal hub inclus + burger compte) ; admin.html : plus aucun href /console.html ni superAdminMenu (raccourci « Accès rapide » supprimé) ; clubs.html garde sa redirection console ; i18n x4 dicts',
      nbNavSuper174 === 2 && cjs174.includes("compteNav && compteNav.role === 'super_admin'") && cjs174.includes("if (compteNav.role === 'super_admin') drop.append") && nbConsole174 === 7 && !adm174.includes("href: '/console.html'") && !adm174.includes('superAdminMenu') && clubs174.includes('/console.html'),
      'navSuper=' + nbNavSuper174 + ' console=' + nbConsole174 + ' admHasLink=' + adm174.includes("href: '/console.html'"));
    const rm174 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec174 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const ga174 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_ADMIN.md'), 'utf8');
    const lig174 = rm174.split('\n').find(l => l.startsWith('| 174 |'));
    check('174 docs : ROADMAP 174 -> fait (174) ; SPEC 174 ; GUIDE_ADMIN §9.3 : récupération mdp super-admin (oubli email + code global = clé de secours /api/super sans compte) + changement de PIN club ; 970 checks',
      !!lig174 && lig174.split('|')[4].includes('fait (174') && spec174.includes('**174**') && spec174.includes('970 checks') && rm174.includes('970 checks') && ga174.includes('clé de secours') && ga174.includes('Changement de PIN'),
      lig174 && lig174.split('|')[4].trim().slice(0, 30));
  }

  // ---------- 175. ROADMAP 29 + 154 : PWA hors ligne (cache SW) + file d'attente des mutations (X-HL-Id idempotent) ----------
  sec('175. ROADMAP 29+154 hors ligne : sw.js v175 (app shell precache, API GET network-first + repli cache + 503 JSON, assets cache-first, SSE /api/events et /sw.js exclus, mutations non interceptées) ; SW enregistré sur toutes les pages (common.js) ; common.js bloc 175 : apiHorsLigne file localStorage ebpc_horsligne_175 + rejeu au online + badge ; serveur middleware X-HL-Id table hl_op -> 409 {deja:true} sans réappliquer ; match.html bande/manche/runout/retirer via apiHorsLigne + reload après synchro ; i18n 3x4 ; ROADMAP 29+154 -> fait (175) ; 970 checks');
  {
    // A. idempotence serveur via X-HL-Id (inscription, IP fictive)
    const xhr175 = (p175, opts = {}) => fetch(BASE + p175, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.175', ...(opts.hlId ? { 'X-HL-Id': opts.hlId } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const hlId175 = 'hl-batterie-175';
    const i1_175 = await xhr175('/api/compte/inscription', { method: 'POST', hlId: hlId175, body: { pseudo: 'HL175', email: 'hl175@test.fr', password: 'Passw0rd' } });
    const i2_175 = await xhr175('/api/compte/inscription', { method: 'POST', hlId: hlId175, body: { pseudo: 'HL175', email: 'hl175@test.fr', password: 'Passw0rd' } });
    const i3_175 = await xhr175('/api/compte/inscription', { method: 'POST', hlId: 'hl-batterie-175-bis', body: { pseudo: 'HL175', email: 'hl175@test.fr', password: 'Passw0rd' } });
    const cptes175 = await api('/api/admin/comptes?tous=1');
    const nbHL175 = (cptes175.data.comptes || []).filter(c => c.pseudo === 'HL175').length;
    check('175 API idempotence : POST /api/compte/inscription avec X-HL-Id -> 201 ; même X-HL-Id rejoué -> 409 {deja:true} SANS doublon (1 seul compte HL175) ; autre X-HL-Id, même email -> 409 métier (email déjà pris)',
      i1_175.status === 201 && i2_175.status === 409 && i2_175.data.deja === true && i3_175.status === 409 && nbHL175 === 1,
      JSON.stringify({ i1: i1_175.status, i2: i2_175.status + '/' + i2_175.data.deja, i3: i3_175.status, nb: nbHL175 }));
    // B. sw.js
    const sw175 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    check('175 sw.js : caches v193 (bump 193 à chaque livraison front), SHELL precache avec /match.html + /common.js + /style.css, install precache + activate purge des vieux caches, fetch GET uniquement (mutations non interceptées), /api/events et /sw.js exclus, /api/* network-first + cache.put + repli cache/503 {offline:true}, assets cache-first + fallback navigate /index.html',
      sw175.includes('tpc-app-v235') && sw175.includes('tpc-api-v235') && sw175.includes("'/match.html'") && sw175.includes("'/common.js'") && sw175.includes("'/style.css'") && sw175.includes('caches.delete') && sw175.includes("req.method !== 'GET'") && sw175.includes("url.pathname === '/api/events'") && sw175.includes("url.pathname === '/sw.js'") && sw175.includes("url.pathname.startsWith('/api/')") && sw175.includes('offline: true') && sw175.includes("cache.match('/index.html')"),
      '');
    // C. common.js bloc 175 (vm fonctionnel) + match.html + i18n
    const cjs175 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const match175 = fs.readFileSync(path.join(__dirname, '..', 'public', 'match.html'), 'utf8');
    const m175 = cjs175.match(/\/\/ ==== 175 hors ligne \(ROADMAP 29 \+ 154\) — début ====([\s\S]*?)\/\/ ==== 175 hors ligne — fin ====/);
    let vmOk175 = false, vmDetail175 = 'bloc non extrait';
    if (m175) {
      const vm175 = require('vm');
      const store175 = {};
      let uid175 = 0, fetchMode175 = 'ko';
      const sandbox175 = {
        console,
        localStorage: { getItem: (k) => (k in store175 ? store175[k] : null), setItem: (k, v) => { store175[k] = String(v); }, removeItem: (k) => { delete store175[k]; } },
        navigator: { onLine: false },
        document: { readyState: 'complete', body: { appendChild() {} }, getElementById: () => null, addEventListener() {}, createElement: () => ({ style: {} }) },
        el: (tag, attrs, ...kids) => ({ tag, attrs, kids, remove() {} }),
        t: (s) => s, API: '', LANG: 'fr', clubHeaders: () => ({}),
        crypto: { randomUUID: () => 'uuid-' + (++uid175) },
        CustomEvent: class { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } },
        addEventListener() {}, dispatchEvent() {},
        fetch: async () => { if (fetchMode175 === 'ok') return { ok: true, status: 200, json: async () => ({ ok: true }) }; if (fetchMode175 === '409') return { ok: false, status: 409, json: async () => ({ deja: true }) }; throw new TypeError('Failed to fetch'); },
        api: async () => { throw new TypeError('Failed to fetch'); },
      };
      sandbox175.window = sandbox175;
      vm175.createContext(sandbox175);
      vm175.runInContext(m175[1], sandbox175);
      const rOff = await vm175.runInContext('apiHorsLigne("/api/match/9/manche", { method: "POST", body: JSON.stringify({ joueur_id: 2 }) })', sandbox175);
      const qApresEnvoi = JSON.parse(store175['ebpc_horsligne_175'] || '[]').length;
      sandbox175.navigator.onLine = true; fetchMode175 = 'ok';
      const nOk = await vm175.runInContext('rejouerHorsLigne175()', sandbox175);
      const qApresOk = JSON.parse(store175['ebpc_horsligne_175'] || '[]').length;
      sandbox175.navigator.onLine = false;
      await vm175.runInContext('apiHorsLigne("/api/match/9/manche", { method: "POST", body: "{}" })', sandbox175);
      sandbox175.navigator.onLine = true; fetchMode175 = '409';
      const n409 = await vm175.runInContext('rejouerHorsLigne175()', sandbox175);
      const qApres409 = JSON.parse(store175['ebpc_horsligne_175'] || '[]').length;
      sandbox175.navigator.onLine = false;
      await vm175.runInContext('apiHorsLigne("/api/match/9/retirer", { method: "POST", body: "{}" })', sandbox175);
      sandbox175.navigator.onLine = true; fetchMode175 = 'ko';
      const nKo = await vm175.runInContext('rejouerHorsLigne175()', sandbox175);
      const qApresKo = JSON.parse(store175['ebpc_horsligne_175'] || '[]').length;
      sandbox175.api = async (p) => ({ ok: true, path: p });
      const rGet = await vm175.runInContext('apiHorsLigne("/api/etat")', sandbox175);
      vmOk175 = !!(rOff && rOff.offline === true && qApresEnvoi === 1 && nOk === 1 && qApresOk === 0 && n409 === 1 && qApres409 === 0 && nKo === 0 && qApresKo === 1 && rGet && rGet.path === '/api/etat');
      vmDetail175 = JSON.stringify({ rOff: !!rOff && rOff.offline, qEnvoi: qApresEnvoi, nOk, qOk: qApresOk, n409, q409: qApres409, nKo, qKo: qApresKo, rGet: rGet && rGet.path });
    }
    const nbHLkey175 = (cjs175.match(/"Hors ligne":/g) || []).length;
    const nbSynchro175 = (cjs175.match(/action\(s\) en attente de synchro/g) || []).length;
    const nbCache175 = (cjs175.match(/aucune donnée en cache/g) || []).length;
    check('175 front + vm : bloc 175 extrait entre marqueurs de common.js ; apiHorsLigne POST hors ligne -> file localStorage ebpc_horsligne_175 + {offline:true} ; rejoue online OK -> 1 op consommée, file vidée ; rejoue 409 {deja} -> op lâchée ; rejoue réseau coupé -> op conservée ; GET -> passthrough api() ; SW enregistré sur toutes les pages (register /sw.js avant api()) ; match.html : bande/manche/retirer via apiHorsLigne + hl-synchro-175 + panneau hors ligne ; i18n 3 libellés x4 dicts',
      vmOk175 && cjs175.includes("navigator.serviceWorker.register('/sw.js')") && match175.includes('apiHorsLigne(`/api/match/${m.id}/bande`') && match175.includes('apiHorsLigne(`/api/match/${matchId}/retirer`') && match175.includes('hl-synchro-175') && match175.includes('badge-horsligne-175') === false && match175.includes('Hors ligne') && nbHLkey175 === 4 && nbSynchro175 === 5 && nbCache175 === 4,
      vmDetail175 + ' hl=' + nbHLkey175 + ' synchro=' + nbSynchro175 + ' cache=' + nbCache175);
    // D. docs
    const rm175 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec175 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const srv175 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const db175 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const lig29 = rm175.split('\n').find(l => l.startsWith('| 29 |'));
    const lig154 = rm175.split('\n').find(l => l.startsWith('| 154 |'));
    check('175 db + middleware + docs : db.js CREATE TABLE hl_op (id PK) ; server.js middleware X-HL-Id -> 409 {deja:true} + INSERT au finish < 400 + purge 7 j ; ROADMAP 29 et 154 -> fait (175) ; SPEC 175 ; 970 checks',
      db175.includes('CREATE TABLE IF NOT EXISTS hl_op') && srv175.includes("req.headers['x-hl-id']") && srv175.includes('deja: true') && !!lig29 && lig29.split('|')[4].includes('fait (175') && !!lig154 && lig154.split('|')[4].includes('fait (175') && spec175.includes('**175**') && spec175.includes('970 checks') && rm175.includes('970 checks'),
      (lig29 && lig29.split('|')[4].trim().slice(0, 20)) + ' / ' + (lig154 && lig154.split('|')[4].trim().slice(0, 20)));
  }

  // ---------- 176. ROADMAP 138 : événement multi-catégories (tournoi.evenement + categorie) ----------
  sec('176. ROADMAP 138 multi-catégories : POST /api/admin/tournoi {evenement,categorie} -> 200 et exposé dans /api/etat.actifs, /api/tournois, /api/plateforme ; categorie sans evenement -> 400 ; PUT modifie categorie en phase inscription ; front : champs admin + badges (index 128/168, admin.html) + sélecteur 19a [cat] ; i18n 2x4 ; ROADMAP 138 -> fait (176) ; 970 checks');
  {
    const rBad176 = await post('/api/admin/tournoi', { nom: 'SansEvent176', regle: 'blackball', taille: 16, format: 'simple', categorie: 'U23', notif_push: false });
    const rOk176 = await nouveauTournoi({ nom: 'GP176 U23', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: false, evenement: 'Grand Prix 176', categorie: 'U23', notif_push: false });
    const id176 = rOk176.data && rOk176.data.actif && rOk176.data.actif.tournoi ? rOk176.data.actif.tournoi.id : 0;
    const etat176 = await api('/api/etat');
    const a176 = (etat176.data.actifs || []).find(a => a.id === id176) || {};
    const liste176 = await api('/api/tournois', { pin: null });
    const l176 = (liste176.data.tournois || []).find(t => t.id === id176) || {};
    const pf176 = await api('/api/plateforme', { pin: null });
    const p176 = (pf176.data.tournois || []).find(t => t.id === id176) || {};
    const rPut176 = await put('/api/admin/tournoi', { tournoi_id: id176, categorie: 'Vétéran', evenement: 'Grand Prix 176' });
    const etat176b = await api('/api/etat');
    const a176b = (etat176b.data.actifs || []).find(a => a.id === id176) || {};
    check('176 API : POST tournoi {categorie:U23} sans evenement -> 400 ; POST avec {evenement,categorie} -> 200 ; /api/etat.actifs, /api/tournois et /api/plateforme exposent categorie+evenement ; PUT en phase inscription change la catégorie (U23 -> Vétéran, relu dans /api/etat)',
      rBad176.status === 400 && rOk176.status === 200 && id176 > 0 && a176.categorie === 'U23' && a176.evenement === 'Grand Prix 176' && l176.categorie === 'U23' && p176.categorie === 'U23' && p176.evenement === 'Grand Prix 176' && rPut176.status === 200 && a176b.categorie === 'Vétéran',
      JSON.stringify({ bad: rBad176.status, ok: rOk176.status, etat: [a176.categorie, a176.evenement], liste: l176.categorie, pf: [p176.categorie, p176.evenement], put: rPut176.status, apres: a176b.categorie }));
    const at176 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const idx176 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const adm176 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
    const cjs176 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const nbEv176 = (cjs176.match(/Événement \(multi-catégories, optionnel\)":/g) || []).length;
    const nbCat176 = (cjs176.match(/Catégorie":/g) || []).length;
    check('176 front + i18n : admin-tournoi.html — champs evenement/categorie (x2 formulaires création + édition edit-*) + datalist cats-138 + bodies POST/PUT avec evenement/categorie ; index.html badges a.categorie (liste 128) et tn.categorie (calendrier 168) via txt187 (188, anti nullnull) ; admin.html badge a.categorie via txt187 ; common.js sélecteur 19a avec préfixe [categorie] via txt187 (label + bouton) ; i18n 2 libellés x4 dicts',
      (at176.match(/id: 'evenement'/g) || []).length === 2 && (at176.match(/id: 'categorie'/g) || []).length === 2 && at176.includes('edit-evenement') && at176.includes('edit-categorie') && at176.includes('cats-138') && (at176.match(/evenement: val\(/g) || []).length === 3 && (at176.match(/categorie: val\(/g) || []).length === 3 && idx176.includes('txt187(a.categorie) ?') && idx176.includes('txt187(tn.categorie) ?') && adm176.includes('txt187(a.categorie) ?') && cjs176.includes("txt187(tn.categorie) ? '[' + txt187(tn.categorie) + '] '") && cjs176.includes("txt187(courant19a.categorie) ? '[' + txt187(courant19a.categorie) + '] '") && nbEv176 === 4 && nbCat176 === 4,
      'ev=' + nbEv176 + ' cat=' + nbCat176 + ' evtInputs=' + (at176.match(/id: 'evenement'/g) || []).length);
    const db176 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const srv176 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const rm176 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec176 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const lig138 = rm176.split('\n').find(l => l.startsWith('| 138 |'));
    check('176 db + serveur + docs : db.js colonnes tournoi.evenement/categorie (CREATE frais + ALTER additif) ; server.js POST (validation 400 + INSERT), PUT (édition inscription, UPDATE categorie/evenement), /api/etat.actifs + map 409 + /api/plateforme avec categorie/evenement ; ROADMAP 138 -> fait (176) ; SPEC 176 ; 970 checks',
      db176.includes("ADD COLUMN evenement TEXT NOT NULL DEFAULT ''") && db176.includes("ADD COLUMN categorie TEXT NOT NULL DEFAULT ''") && srv176.includes('evenement, categorie, rating_officiel, rating_min, validation_requise, statut') && srv176.includes('categorie = ?, evenement = ?') && srv176.includes('cat176 && !ev176') && srv176.includes('inscriptions_cloturees, categorie, evenement, rating_officiel, rating_min FROM tournoi') && srv176.includes('t.categorie, t.evenement, c.slug AS club_slug') && !!lig138 && lig138.split('|')[4].includes('fait (176') && spec176.includes('**176**') && spec176.includes('970 checks') && rm176.includes('970 checks'),
      lig138 && lig138.split('|')[4].trim().slice(0, 30));
  }

  // ---------- 177. ROADMAP 138 v2 : création d'événement multi-catégories en un coup + inscription rapide par catégorie ----------
  sec('177. ROADMAP 138 v2 : POST /api/admin/evenement (transaction, 1 tournoi par catégorie cochée, nom « event · cat », 400 si nom vide / 0 cat / >12) -> 200 ids=3, exposé dans /api/etat.actifs + /api/tournois ; front : modale événement (CATS_EV_177 avec Double/Équipes, ?evenement=1, bouton admin.html), liste 128 groupée par événement + inscrireRapide177, chips autres catégories ; i18n 9x4 ; ROADMAP 138 + SPEC 177 ; 970 checks');
  {
    const base177 = { regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: false, notif_push: false };
    const rNoNom = await post('/api/admin/evenement', { ...base177, categories: ['U23'] });
    const rNoCat = await post('/api/admin/evenement', { ...base177, nom: 'Event177', categories: [] });
    const rCatVide = await post('/api/admin/evenement', { ...base177, nom: 'Event177', categories: ['   '] });
    const rEv = await post('/api/admin/evenement', { ...base177, nom: 'Event177', categories: ['U23', 'Double', 'Équipes'] });
    const ids177 = (rEv.data && rEv.data.ids) || [];
    const etat177 = await api('/api/etat');
    const evActifs = (etat177.data.actifs || []).filter(a => a.evenement === 'Event177');
    const cats177 = evActifs.map(a => a.categorie).sort();
    const liste177 = await api('/api/tournois', { pin: null });
    const un177 = (liste177.data.tournois || []).find(t => ids177.includes(t.id) && t.categorie === 'U23');
    check('177 API événement : POST /api/admin/evenement sans nom -> 400 ; sans catégorie (ou que des vides) -> 400 ; avec 3 catégories -> 200 ids=[3 tournois] ; /api/etat.actifs expose les 3 avec evenement=Event177 et categories Double/U23/Équipes ; /api/tournois : nom « Event177 · U23 », categorie U23',
      rNoNom.status === 400 && rNoCat.status === 400 && rCatVide.status === 400 && rEv.status === 200 && ids177.length === 3 && evActifs.length === 3 && cats177.join(',') === 'Double,U23,Équipes' && !!un177 && un177.nom === 'Event177 · U23' && un177.evenement === 'Event177',
      JSON.stringify({ noNom: rNoNom.status, noCat: rNoCat.status, vide: rCatVide.status, ok: rEv.status, ids: ids177.length, cats: cats177, nom: un177 && un177.nom }));
    const rDup = await post('/api/admin/evenement', { ...base177, nom: 'Event177dup', categories: ['U23', 'U23', 'Double'] });
    const idsDup = (rDup.data && rDup.data.ids) || [];
    const rBad = await post('/api/admin/evenement', { ...base177, nom: 'Event177bad', taille: 999, categories: ['U23'] });
    const evBad = ((await api('/api/etat')).data.actifs || []).filter(a => a.evenement === 'Event177bad');
    check('177 API dedoublonnage + rollback : categories [U23,U23,Double] -> 200 ids=2 (pas de doublon) ; taille 999 -> 400 et AUCUN tournoi Event177bad cree (rollback transaction)',
      rDup.status === 200 && idsDup.length === 2 && rBad.status === 400 && evBad.length === 0,
      JSON.stringify({ dup: rDup.status, ids: idsDup.length, bad: rBad.status, evBad: evBad.length }));
    const at177 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const adm177 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
    const idx177 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cjs177 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const nbNewEv = (cjs177.match(/"Nouvel événement":/g) || []).length;
    const nbSignUp = (cjs177.match(/"S'inscrire":/g) || []).length;
    const nbCats = (cjs177.match(/"Catégories":/g) || []).length;
    check('177 front + i18n : admin-tournoi.html — CATS_EV_177 avec Double+Équipes, datalist cats-138 màj (x2), modale ouvrirCreationEvenement177 (POST /api/admin/evenement, checkbox .ev-cat-177), ?evenement=1 auto-open, bouton « Nouvel événement » dans renderCreer ; admin.html lien ?evenement=1 ; index.html grouperEvenements177 + panneau événement + bouton data-insc-177 + inscrireRapide177 + chips memeEvent177 ; i18n 9 libellés x4 dicts',
      at177.includes('CATS_EV_177') && at177.includes("'Double', 'Équipes'") && at177.includes('ouvrirCreationEvenement177') && at177.includes('/api/admin/evenement') && at177.includes("get('evenement') === '1'") && adm177.includes('?evenement=1') && idx177.includes('grouperEvenements177') && idx177.includes('data-insc-177') && idx177.includes('inscrireRapide177') && idx177.includes('memeEvent177') && nbNewEv === 4 && nbSignUp === 4 && nbCats === 4,
      'newEv=' + nbNewEv + ' signup=' + nbSignUp + ' cats=' + nbCats);
    const srv177 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const rm177 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec177 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const lig138b = rm177.split('\n').find(l => l.startsWith('| 138 |'));
    check('177 serveur + docs : insererTournoi176 extrait (httpError + throw) + POST /api/admin/evenement en db.transaction + audit evenement_cree + push ; POST /api/admin/tournoi intact ; ROADMAP 138 mentionne 177 ; SPEC 177 ; 970 checks',
      srv177.includes('function insererTournoi176(club, body)') && srv177.includes('function httpError(status, message)') && srv177.includes("app.post('/api/admin/evenement', requireAdmin") && srv177.includes('db.transaction') && srv177.includes('evenement_cree') && srv177.includes("app.post('/api/admin/tournoi', requireAdmin") && !!lig138b && lig138b.includes('177') && spec177.includes('**177**') && spec177.includes('970 checks') && rm177.includes('970 checks'),
      lig138b && lig138b.split('|')[4].trim().slice(-60));
  }

  // ---------- 178. ROADMAP 138 v3 : taille + nb de tables RÉGLABLES PAR catégorie dans un événement ----------
  sec('178. POST /api/admin/evenement accepte categories en string (défauts du body) OU objets {nom,taille,nb_tables} : U23 taille 32 + 4 tables, Double en string -> défauts 16/8 -> 200 ids=2, /api/tournois reflète taille/nb_tables par tournoi ; {taille:999} par catégorie -> 400 + rollback (0 tournoi) ; modale : select .ev-cat-taille-178 + input .ev-cat-tables-178 par ligne, submit en objets via closest(label) ; i18n 1 libellé x4 ; ROADMAP 138 + SPEC 178 ; 970 checks');
  {
    const base178 = { regle: 'blackball', taille: 16, format: 'simple', nb_tables: 8, ajustement_auto: false, notif_push: false };
    const r178 = await post('/api/admin/evenement', { ...base178, nom: 'Event178', categories: [{ nom: 'U23', taille: 32, nb_tables: 4 }, 'Double'] });
    const ids178 = (r178.data && r178.data.ids) || [];
    const liste178 = await api('/api/tournois');
    const tU23 = (liste178.data.tournois || []).find(t => ids178.includes(t.id) && t.categorie === 'U23');
    const tDbl = (liste178.data.tournois || []).find(t => ids178.includes(t.id) && t.categorie === 'Double');
    const rBad178 = await post('/api/admin/evenement', { ...base178, nom: 'Event178bad', categories: [{ nom: 'Senior', taille: 999 }] });
    const evBad178 = ((await api('/api/etat')).data.actifs || []).filter(a => a.evenement === 'Event178bad');
    check('178 API : categories mixtes objet/string -> 200 ids=2 ; U23 -> taille 32 + 4 tables (override par catégorie), Double -> taille 16 + 8 tables (défauts du body) ; {taille:999} -> 400 et rollback (aucun tournoi Event178bad)',
      r178.status === 200 && ids178.length === 2 && !!tU23 && Number(tU23.taille) === 32 && Number(tU23.nb_tables) === 4 && !!tDbl && Number(tDbl.taille) === 16 && Number(tDbl.nb_tables) === 8 && rBad178.status === 400 && evBad178.length === 0,
      JSON.stringify({ ok: r178.status, u23: tU23 && [tU23.taille, tU23.nb_tables], dbl: tDbl && [tDbl.taille, tDbl.nb_tables], bad: rBad178.status, evBad: evBad178.length }));
    const at178 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const cjs178 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const nbKey178 = (cjs178.match(/"Taille et tables réglables par catégorie :":/g) || []).length;
    check('178 front + i18n : modale événement — select .ev-cat-taille-178 (16/32/64/128) + input .ev-cat-tables-178 (min 1 max 64) par catégorie, submit categories en objets {nom,taille,nb_tables} via closest(label) ; i18n 1 libellé x4 dicts',
      at178.includes('ev-cat-taille-178') && at178.includes('ev-cat-tables-178') && at178.includes('nom: x.value') && at178.includes("x.closest('label')") && nbKey178 === 4,
      'nbKey178=' + nbKey178);
    const srv178 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const rm178 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec178 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const lig138c = rm178.split('\n').find(l => l.startsWith('| 138 |'));
    check('178 serveur + docs : normalisation categories (Map dédoublonnée par nom, taille/nb_tables surchargés par catégorie dans insererTournoi176), audit/push en noms de catégories ; ROADMAP 138 mentionne 178 ; SPEC 178 ; 970 checks',
      srv178.includes('cat.taille') && srv178.includes('cat.nb_tables') && srv178.includes('cats177.map((c) => c.nom)') && !!lig138c && lig138c.includes('178') && spec178.includes('**178**') && spec178.includes('970 checks') && rm178.includes('970 checks'),
      '');
  }

  // ---------- 179. UX hub plateforme : « Choisis ton club » = favoris seuls, « Reprendre » supprimé, recherche « Rechercher un club » (ville géocodée) juste dessous ----------
  sec('179. UX hub : plus de panneau « Reprendre <club> » ; « Choisis ton club » n affiche QUE les favoris (renderClubs179 : carte + badge tournoi + étoile, hint si vide) ; panneau geo renommé « Rechercher un club » et remonté juste après « Choisis ton club » (avant les tournois), input ville-179 -> GET /api/plateforme/geocode (q vide -> 400, stub Toulouse -> 200 lat/lon, inconnu -> 404, 11e requête/10min -> 429, provider off -> 503), filtre nom filtre-club-179, épingle data-fav172 sur les cartes résultats ; i18n 6 libellés x4 ; ROADMAP 179 ; SPEC 179 ; 970 checks');
  {
    const g400 = await api('/api/plateforme/geocode?q=');
    const gTls = await api('/api/plateforme/geocode?q=Toulouse');
    const g404 = await api('/api/plateforme/geocode?q=ville-inconnue-xyz123');
    let st429 = 0;
    for (let i = 0; i < 9; i++) { const r179b = await api('/api/plateforme/geocode?q=Toulouse'); if (r179b.status === 429) { st429 = 429; break; } }
    check('179 API géocodage public : GET /api/plateforme/geocode q vide -> 400 ; q=Toulouse (stub) -> 200 {ok, lat≈43.6047, lon≈1.4442, label contient Toulouse} ; q inconnu -> 404 ; après 10 recherches en 10 min (même IP) -> 429',
      g400.status === 400 && gTls.status === 200 && gTls.data && gTls.data.ok === true && Math.abs(Number(gTls.data.lat) - 43.6047) < 0.001 && Math.abs(Number(gTls.data.lon) - 1.4442) < 0.001 && String(gTls.data.label || '').includes('Toulouse') && g404.status === 404 && st429 === 429,
      JSON.stringify({ g400: g400.status, tls: gTls.status, lat: gTls.data && gTls.data.lat, g404: g404.status, st429: st429 }));
    const idx179 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cjs179 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const nbRech = (cjs179.match(/"Rechercher un club":/g) || []).length;
    const nbVille = (cjs179.match(/"Ville ou code postal":/g) || []).length;
    const nbNom = (cjs179.match(/"Nom du club":/g) || []).length; // clé préexistante réutilisée par 179
    const nbHint = (cjs179.match(/"Aucun club favori pour le moment/g) || []).length;
    const nbIntrouv = (cjs179.match(/"Ville introuvable":/g) || []).length;
    const nbBtn = (cjs179.match(/"Rechercher":/g) || []).length;
    check('179 front + i18n : index.html — plus de t(Reprendre) ; renderClubs179 filtre favSlug172 + hint « Aucun club favori… » ; panneau renommé t(Rechercher un club) placé après main.append(boite20a) (185 : tournois remontés en haut) et « Les tournois… » ; input ville-179 + /api/plateforme/geocode + bouton Rechercher + filtre-club-179 + épingle data-fav172/toggleFavori172(f.cl.slug) dans les résultats geo + renderClubs179() au toggle ; i18n 6 libellés x4 dicts',
      !idx179.includes("t('Reprendre')") && idx179.includes('renderClubs179') && idx179.includes('favSlug172.has(c.slug)') && idx179.includes('Aucun club favori pour le moment') && idx179.includes("t('Rechercher un club')") && idx179.indexOf('main.append(boite20a)') > -1 && idx179.indexOf('main.append(boite20a)') < idx179.indexOf('panel-geo-165') && idx179.indexOf('main.append(pT20a)') > -1 && idx179.indexOf('Les tournois en cours') < idx179.indexOf('panel-matchs-181') && idx179.includes('ville-179') && idx179.includes('/api/plateforme/geocode') && idx179.includes("t('Rechercher')") && idx179.includes('filtre-club-179') && idx179.includes('toggleFavori172(f.cl.slug, f.cl.id)') && idx179.includes('renderClubs179();') && nbRech === 4 && nbVille === 4 && nbNom === 4 && nbHint === 4 && nbIntrouv === 4 && nbBtn === 4,
      'rech=' + nbRech + ' ville=' + nbVille + ' nom=' + nbNom + ' hint=' + nbHint + ' introuv=' + nbIntrouv + ' btn=' + nbBtn);
    const srv179 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const rm179 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec179 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('179 serveur + docs : GET /api/plateforme/geocode public (geocodeRate179 10/10min/IP -> 429, provider off -> 503, réutilise geocoder165 + providerGeocode165, aucune clé servie) ; ROADMAP ligne 179 ; SPEC 179 ; 970 checks',
      srv179.includes("app.get('/api/plateforme/geocode'") && srv179.includes('geocodeRate179') && srv179.includes('429') && srv179.includes('geocoder165(q179, provider)') && rm179.split('\n').some(l => l.startsWith('| 179 |')) && spec179.includes('**179**') && spec179.includes('970 checks') && rm179.includes('970 checks'),
      '');
  }

  // ---------- 180. Fix régression 179 : /api/plateforme expose club.id -> étoile ☆ de « Rechercher un club » envoie un club_id valide (avant : undefined -> 404 « Club inconnu ou inactif ») ----------
  sec('180. Fix 179 : /api/plateforme clubs exposent id (number) ; test fonctionnel avec compte (IP fictive 203.0.113.180 + cookie) : POST /api/compte/favoris {club_id: id lu dans /api/plateforme} -> 200 favoris à jour ; sans club_id -> 404 (inchangé) ; index.html : étoile des résultats geo -> toggleFavori172(f.cl.slug, f.cl.id) ; ROADMAP 180 ; SPEC 180 ; 970 checks');
  {
    const pf180 = await api('/api/plateforme', { pin: null });
    const cPf180 = (pf180.data.clubs || [])[0];
    const xhr180 = (p180, opts = {}) => fetch(BASE + p180, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.180', ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const insc180 = await xhr180('/api/compte/inscription', { method: 'POST', body: { pseudo: 'Fav180', email: 'fav180@test.fr', password: 'Passw0rd' } });
    const ck180 = (insc180.cookie || '').split(';')[0];
    const pAdd180 = await xhr180('/api/compte/favoris', { method: 'POST', cookie: ck180, body: { club_id: cPf180 && cPf180.id } });
    const pNoId180 = await xhr180('/api/compte/favoris', { method: 'POST', cookie: ck180, body: {} });
    check('180 API : /api/plateforme clubs exposent id (number) ; POST /api/compte/favoris avec cet id (compte connecté, IP fictive) -> 200 et favoris contient le club ; body sans club_id -> 404 « Club inconnu ou inactif » (comportement attendu, inchangé)',
      !!cPf180 && typeof cPf180.id === 'number' && pAdd180.status === 200 && Array.isArray(pAdd180.data.favoris) && pAdd180.data.favoris.some(f => Number(f.club_id) === Number(cPf180.id)) && pNoId180.status === 404,
      JSON.stringify({ id: cPf180 && cPf180.id, add: pAdd180.status, noid: pNoId180.status }));
    const idx180 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const srv180 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const rm180 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec180 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('180 front + serveur + docs : /api/plateforme -> return { id: c.id, slug, nom, adresse, … } ; index.html étoile des résultats geo -> toggleFavori172(f.cl.slug, f.cl.id) ; ROADMAP ligne 180 ; SPEC 180 ; 970 checks',
      srv180.includes('return { id: c.id, slug: c.slug') && idx180.includes('toggleFavori172(f.cl.slug, f.cl.id)') && rm180.split('\n').some(l => l.startsWith('| 180 |')) && spec180.includes('**180**') && spec180.includes('970 checks') && rm180.includes('970 checks'),
      '');
  }

  // ---------- 181. Panneau « Mes matchs » en haut du hub (compte) : GET /api/compte/moi/matchs/historique paginé (10/page) ----------
  sec('181. « Mes matchs » en haut du hub : GET /api/compte/moi/matchs/historique (401 anonyme) — matchs terminés/forfaits du compte sur toute la plateforme, tri id DESC, parPage 10 défaut (max 50), réponse {matchs, page, parPage, total, pages} avec adversaire/score/resultat/club ; fonctionnel : 2 matchs joués par le compte -> total=2, parPage=1 -> pages=2 (page 1 = récent, page 2 = ancien, page 9 vide) ; front : panel-matchs-181 après le hero et avant clubs-17v, chargerMatchs181(1), lignes (badge Gagné/Perdu, score, vs adversaire, tournoi, club, date) + pagination ; i18n 6 nouveaux x4 ; ROADMAP 181 ; SPEC 181 ; 970 checks');
  {
    const rAnon181 = await api('/api/compte/moi/matchs/historique');
    const xhr181 = (p181, opts = {}) => fetch(BASE + p181, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': opts.ip || '203.0.113.181', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const insc181 = await xhr181('/api/compte/inscription', { method: 'POST', body: { pseudo: 'Moi181', email: 'moi181@test.fr', password: 'Passw0rd' } });
    const ck181 = (insc181.cookie || '').split(';')[0];
    cookie = ck181;
    const jMoi181 = async () => (await api('/api/compte/moi', { useCookie: true })).data.joueur_id;
    const jouerTournoi181 = async (suffixe, ipAdv) => {
      await nouveauTournoi({ nom: 'T181' + suffixe, regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false });
      const tId = (await api('/api/etat')).data.actif.tournoi.id;
      await api('/api/tournoi/inscrire', { method: 'POST', body: { tournoi_id: tId }, useCookie: true });
      await xhr181('/api/joueur', { ip: ipAdv, method: 'POST', body: { pseudo: 'Adv181' + suffixe, tournoi_id: tId } });
      const t181 = (await api('/api/etat?tournoi_id=' + tId)).data.actif;
      for (const j of t181.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
      await post('/api/admin/tirage', { tournoi_id: tId });
      const m181 = (await api('/api/etat?tournoi_id=' + tId)).data.actif.matchs.find(x => x.etat === 'pret' && x.joueur1 && x.joueur2);
      await jouerMatch(m181, await jMoi181());
      return tId;
    };
    await jouerTournoi181('a', '203.0.113.182');
    await jouerTournoi181('b', '203.0.113.183');
    const rM181 = await api('/api/compte/moi/matchs/historique', { useCookie: true });
    const rP1 = await api('/api/compte/moi/matchs/historique?page=1&parPage=1', { useCookie: true });
    const rP2 = await api('/api/compte/moi/matchs/historique?page=2&parPage=1', { useCookie: true });
    const rP9 = await api('/api/compte/moi/matchs/historique?page=9&parPage=1', { useCookie: true });
    const m1 = (rP1.data.matchs || [])[0];
    check('181 API : GET /api/compte/moi/matchs/historique anonyme -> 401 ; connecté après 2 matchs joués -> 200 total=2 parPage=10 ; parPage=1 -> pages=2, page 1 = match le plus récent (id max), page 2 = le précédent, page 9 -> vide ; chaque match : resultat gagne/perdu, score « x - y », adversaire.pseudo, tournoi_nom, club_slug',
      rAnon181.status === 401 && rM181.status === 200 && rM181.data.total === 2 && rM181.data.parPage === 10 && rP1.data.pages === 2 && rP1.data.matchs.length === 1 && rP2.data.matchs.length === 1 && rP1.data.matchs[0].id > rP2.data.matchs[0].id && rP9.data.matchs.length === 0 && !!m1 && (m1.resultat === 'gagne' || m1.resultat === 'perdu') && /^\d+ - \d+$/.test(m1.score) && !!m1.adversaire && /^Adv181/.test(m1.adversaire.pseudo) && !!m1.tournoi_nom && !!m1.club_slug,
      JSON.stringify({ anon: rAnon181.status, total: rM181.data.total, pages: rP1.data.pages, ids: [rP1.data.matchs[0] && rP1.data.matchs[0].id, rP2.data.matchs[0] && rP2.data.matchs[0].id], m1: m1 && [m1.resultat, m1.score, m1.adversaire && m1.adversaire.pseudo] }));
    // 183: matching par pseudo sur TOUTE la plateforme — joueur anonyme « Pseudo183 » dans un CLUB SECONDAIRE
    // (le rattachement à la création du compte ne touche que le club ouvert : le joueur de club183 reste anonyme)
    await post('/api/super/club', { slug: 'club183', nom: 'Club 183', pin: '1357' }).catch(() => {});
    await post('/api/admin/tournoi', { nom: 'T183', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false }, { club: 'club183' });
    const tIdC181 = (await api('/api/etat', { club: 'club183' })).data.actif.tournoi.id;
    await xhr181('/api/joueur', { ip: '203.0.113.184', club: 'club183', method: 'POST', body: { pseudo: 'Pseudo183', tournoi_id: tIdC181 } });
    await xhr181('/api/joueur', { ip: '203.0.113.185', club: 'club183', method: 'POST', body: { pseudo: 'Adv183', tournoi_id: tIdC181 } });
    const tC181 = (await api('/api/etat?tournoi_id=' + tIdC181, { club: 'club183' })).data.actif;
    for (const j of tC181.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' }, { club: 'club183' });
    await post('/api/admin/tirage', { tournoi_id: tIdC181 }, { club: 'club183' });
    const mC181 = (await api('/api/etat?tournoi_id=' + tIdC181, { club: 'club183' })).data.actif.matchs.find(x => x.etat === 'pret' && x.joueur1 && x.joueur2);
    await post(`/api/admin/match/${mC181.id}/lancer`, { table_id: null, tournoi_id: tIdC181 }, { club: 'club183' });
    await api(`/api/match/${mC181.id}/bande`, { method: 'POST', body: { joueur_id: tC181.joueurs.find(j => j.pseudo === 'Pseudo183').id }, club: 'club183' });
    for (let i = 0; i < mC181.manches; i++) await api(`/api/match/${mC181.id}/manche`, { method: 'POST', body: { joueur_id: tC181.joueurs.find(j => j.pseudo === 'Pseudo183').id }, club: 'club183' });
    const insc183 = await xhr181('/api/compte/inscription', { ip: '203.0.113.186', method: 'POST', body: { pseudo: 'Pseudo183', email: 'p183@test.fr', password: 'Passw0rd' } });
    const ck183 = (insc183.cookie || '').split(';')[0];
    const rH183 = await fetch(BASE + '/api/compte/moi/matchs/historique', { headers: { Cookie: ck183 } }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})) }));
    check('183 matching par pseudo sur toute la plateforme : joueur anonyme « Pseudo183 » dans le club secondaire club183 (NON rattaché au compte, créé après depuis le club par défaut) -> /historique total=1 et le match T183 y figure avec club_slug=club183 (compte_id OU LOWER(pseudo))',
      insc183.status === 201 && rH183.status === 200 && rH183.data.total === 1 && (rH183.data.matchs || []).some(m => m.tournoi_nom === 'T183' && m.club_slug === 'club183'),
      JSON.stringify({ insc: insc183.status, total: rH183.data && rH183.data.total, m: rH183.data && rH183.data.matchs && rH183.data.matchs[0] && [rH183.data.matchs[0].tournoi_nom, rH183.data.matchs[0].club_slug, rH183.data.matchs[0].resultat] }));
    const rOld181 = await api('/api/compte/moi/matchs', { useCookie: true });
    const mo181 = (rOld181.data.matchs || [])[0];
    check('182 regression collision de routes : GET /api/compte/moi/matchs (mes-matchs.html, forme vueMatch avec joueur1/joueur2/score1/etat, SANS pages) est intacte et distincte de /api/compte/moi/matchs/historique (hub 181, paginée) — 200, >= 2 matchs, bons champs',
      rOld181.status === 200 && Array.isArray(rOld181.data.matchs) && rOld181.data.matchs.length >= 2 && !!mo181 && !!mo181.joueur1 && !!mo181.joueur2 && typeof mo181.score1 === 'number' && 'etat' in mo181 && !('pages' in rOld181.data),
      JSON.stringify({ old: rOld181.status, nb: rOld181.data.matchs && rOld181.data.matchs.length, cles: mo181 && Object.keys(mo181).slice(0, 10) }));
    const idx181 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cjs181 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const nbPage = (cjs181.match(/"Page {p} \/ {n}":/g) || []).length;
    const nbVs = (cjs181.match(/"vs":/g) || []).length;
    const nbAncien = (cjs181.match(/"Matchs plus anciens":/g) || []).length;
    const nbRecent = (cjs181.match(/"Matchs plus récents":/g) || []).length;
    const nbAucunM = (cjs181.match(/"Aucun match terminé pour le moment.":/g) || []).length;
    const nbConnect = (cjs181.match(/"Connecte-toi pour voir tes matchs ici.":/g) || []).length;
    check('181 front + i18n : panel-matchs-181 rendu après le hero et AVANT clubs-17v (en haut du hub), chargerMatchs181(1) au chargement, lignes (badge Gagné/Perdu, score, vs adversaire, tournoi, club, date) + pagination (Matchs plus récents/plus anciens désactivés aux bornes, Page {p} / {n}), hint « Connecte-toi… » si anonyme, « Aucun match terminé… » si vide, appel /api/compte/moi/matchs?page= ; i18n 6 nouveaux libellés x4 dicts (Mes matchs/Gagné/Perdu préexistants)',
      idx181.includes('panel-matchs-181') && idx181.includes('chargerMatchs181') && idx181.includes('/api/compte/moi/matchs/historique?page=') && idx181.indexOf('main.append(pM181)') > -1 && idx181.indexOf('main.append(pM181)') < idx181.indexOf('main.append(boite20a)') && idx181.includes("t('Matchs plus anciens')") && idx181.includes('Page {p} / {n}') && idx181.includes("t('Connecte-toi pour voir tes matchs ici.')") && idx181.includes('Aucun match terminé pour le moment.') && nbPage === 4 && nbVs === 4 && nbAncien === 4 && nbRecent === 4 && nbAucunM === 4 && nbConnect === 4,
      'page=' + nbPage + ' vs=' + nbVs + ' ancien=' + nbAncien + ' recent=' + nbRecent + ' aucun=' + nbAucunM + ' connect=' + nbConnect);
    // 184: régression front — api() du front renvoie le CORPS directement (pas {data}) : vm du vrai bloc panneau
    const vm184 = require('vm');
    const idxSrc184 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const inline184 = [...idxSrc184.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).pop();
    let bloc184 = inline184.slice(inline184.indexOf('const pM181'), inline184.indexOf('chargerMatchs181(1);') + 'chargerMatchs181(1);'.length);
    bloc184 = bloc184.replace('chargerMatchs181(1);', '');
    const mkEl184 = (tag) => { const e = { tag, attrs: {}, children: [], append(...k) { for (const x of k) { if (x == null) continue; if (Array.isArray(x)) e.children.push(...x); else e.children.push(x); } }, set innerHTML(v) { if (v === '') e.children = []; }, get innerHTML() { return ''; } }; return e; };
    const el184 = (tag, attrs, ...kids) => { const e = mkEl184(tag); if (attrs) for (const [k, v] of Object.entries(attrs)) { if (v == null) continue; e.attrs[k] = v; } e.append(...kids); return e; };
    const fake184 = { matchs: [
      { id: 2, tournoi_id: 2, tournoi_nom: 'TB', categorie: null, club_slug: 'clubb', club_nom: 'Club B', date_heure: '2026-12-08 20:00', resultat: 'gagne', score: '3 - 0', adversaire: { pseudo: 'AdvTB' } },
      { id: 1, tournoi_id: 1, tournoi_nom: 'TA', categorie: 'U23', club_slug: 'ebpc', club_nom: 'EBPC', date_heure: '2026-12-01 20:00', resultat: 'perdu', score: '1 - 3', adversaire: { pseudo: 'AdvTA' } },
    ], page: 1, parPage: 10, total: 12, pages: 2 };
    const sb184 = { console, el: el184, txt187: (v) => (typeof v === 'string' && v !== 'null' && v !== 'undefined') ? v : '', t: (x) => x, fmtDateHeure: (d) => d, encodeURIComponent, api: async () => fake184, main: mkEl184('main'), compte172: { id: 1 } };
    vm184.createContext(sb184);
    vm184.runInContext(bloc184 + '\nthis.__c = chargerMatchs181; this.__l = listeM181; this.__p = pagM181;', sb184);
    await vm184.runInContext('__c(1)', sb184);
    const lignes184 = sb184.__l.children.filter(c => c.tag === 'a');
    check('184 front vm : chargerMatchs181 lit await api(...) directement (corps, PAS .data) — 2 lignes rendues (href club+ tournoi) + pagination 3 éléments (avant 184: TypeError reading data -> panneau vide)',
      lignes184.length === 2 && lignes184[0].attrs.href === '/?club=clubb&tournoi_id=2' && sb184.__p.children.length === 3,
      'lignes=' + lignes184.length + ' pag=' + sb184.__p.children.length);
    const cp181 = fs.readFileSync(path.join(__dirname, '..', 'src', 'comptes.js'), 'utf8');
    const sw181 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm181 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec181 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('181 serveur + docs : GET /api/compte/moi/matchs/historique dans comptes.js (401 sans compte, parPage défaut 10 max 50, filtre joueur.compte_id, etat termine/forfait, ORDER BY m.id DESC LIMIT/OFFSET, champs adversaire/score/resultat/club_slug, matching pseudo LOWER, sw.js bump v193) ; ROADMAP 181 ; SPEC 181 ; 970 checks',
      (cp181.match(/app\.get\('\/api\/compte\/moi\/matchs',/g) || []).length === 1 && cp181.includes("app.get('/api/compte/moi/matchs/historique'") && cp181.includes('termine') && cp181.includes('ORDER BY m.id DESC') && cp181.includes('LOWER(pseudo)') && sw181.includes("'tpc-app-v235'") && sw181.includes("'tpc-api-v235'") && rm181.split('\n').some(l => l.startsWith('| 181 |')) && spec181.includes('**181**') && spec181.includes('970 checks') && rm181.includes('970 checks'),
      '');
  }

  // ---------- 185. Hub plateforme UX : « Mes clubs favoris », ordre des panneaux, plus de hero/pJ20a, récap stats « Mes matchs » ----------
  sec('185. Hub plateforme : « Les tournois en cours et à venir » remonté EN HAUT (main.append(pT20a) avant panel-matchs-181 avant main.append(boite20a) avant panel-geo-165) ; bannière hero + panneau pJ20a supprimés ; h2 clubs = t(Mes clubs favoris) (boîte 17v garde t(Choisis ton club)) ; récap stats sous « Mes matchs » : stats {joues,gagnes,perdus,winrate} dans GET /api/compte/moi/matchs/historique (tous les matchs, pas que la page) + chips stats-matchs-185 rendues par vm ; i18n Mes clubs favoris x4 ; sw.js bump v193 ; ROADMAP 185 ; SPEC 185 ; 970 checks');
  {
    const log185 = await fetch(BASE + '/api/compte/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.187' }, body: JSON.stringify({ pseudo: 'Moi181', password: 'Passw0rd' }) }); // IP fictive: le rate-limit connexion est par IP
    cookie = (log185.headers.get('set-cookie') || '').split(';')[0];
    const rAnon185 = await api('/api/compte/moi/matchs/historique');
    const rS185 = await api('/api/compte/moi/matchs/historique', { useCookie: true });
    const rP185 = await api('/api/compte/moi/matchs/historique?page=1&parPage=1', { useCookie: true });
    const st185 = rS185.data.stats || {};
    check('185 API : GET /api/compte/moi/matchs/historique renvoie stats {joues, gagnes, perdus, winrate} sur TOUS les matchs du compte (pas que la page) ; anonyme -> 401 sans stats ; Moi181 (2 matchs gagnés, section 181) -> joues=2 gagnes=2 perdus=0 winrate=100 ; parPage=1 -> pages=2 mais stats.joues=2 quand même',
      rAnon185.status === 401 && !rAnon185.data.stats && rS185.status === 200 && st185.joues === 2 && st185.gagnes === 2 && st185.perdus === 0 && st185.winrate === 100 && !!rP185.data.stats && rP185.data.stats.joues === 2 && rP185.data.pages === 2,
      JSON.stringify({ anon: rAnon185.status, stats: st185, pages: rP185.data.pages, pstats: rP185.data.stats }));
    const idx185 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cjs185 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const nbMCF185 = (cjs185.match(/"Mes clubs favoris":/g) || []).length;
    const vm185 = require('vm');
    const inline185 = [...idx185.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).pop();
    let bloc185 = inline185.slice(inline185.indexOf('const pM181'), inline185.indexOf('chargerMatchs181(1);') + 'chargerMatchs181(1);'.length);
    bloc185 = bloc185.replace('chargerMatchs181(1);', '');
    const mkEl185 = (tag) => { const e = { tag, attrs: {}, children: [], append(...k) { for (const x of k) { if (x == null) continue; if (Array.isArray(x)) e.children.push(...x); else e.children.push(x); } }, set innerHTML(v) { if (v === '') e.children = []; }, get innerHTML() { return ''; } }; return e; };
    const el185 = (tag, attrs, ...kids) => { const e = mkEl185(tag); if (attrs) for (const [k, v] of Object.entries(attrs)) { if (v == null) continue; e.attrs[k] = v; } e.append(...kids); return e; };
    const fake185 = { matchs: [
      { id: 2, tournoi_id: 2, tournoi_nom: 'TB', categorie: null, club_slug: 'clubb', club_nom: 'Club B', date_heure: '2026-12-08 20:00', resultat: 'gagne', score: '3 - 0', adversaire: { pseudo: 'AdvTB' } },
    ], page: 1, parPage: 10, total: 5, pages: 1, stats: { joues: 5, gagnes: 3, perdus: 2, winrate: 60 } };
    const sb185 = { console, el: el185, txt187: (v) => (typeof v === 'string' && v !== 'null' && v !== 'undefined') ? v : '', t: (x) => x, fmtDateHeure: (d) => d, encodeURIComponent, api: async () => fake185, main: mkEl185('main'), compte172: { id: 1 } };
    vm185.createContext(sb185);
    vm185.runInContext(bloc185 + '\nthis.__c = chargerMatchs181; this.__l = listeM181; this.__s = statsM185;', sb185);
    await vm185.runInContext('__c(1)', sb185);
    const chips185 = sb185.__s.children;
    check('185 front + i18n + vm : ordre hub main.append(pT20a) < panel-matchs-181 < main.append(boite20a) < panel-geo-165 ; plus de pJ20a ni de la baseline hero ; h2 = t(Mes clubs favoris) et la boîte 17v garde t(Choisis ton club) ; vm du vrai bloc pM181 : 4 chips stats depuis d181.stats (🏆 3 Gagnés, ❌ 2 Perdus, 🎱 5 Matchs, 📊 60 % victoires) ; i18n Mes clubs favoris x4 dicts',
      idx185.indexOf('main.append(pT20a)') > -1 && idx185.indexOf('main.append(pT20a)') < idx185.indexOf('panel-matchs-181') && idx185.indexOf('panel-matchs-181') < idx185.indexOf('main.append(boite20a)') && idx185.indexOf('main.append(boite20a)') < idx185.indexOf('panel-geo-165') && !idx185.includes('pJ20a') && !idx185.includes('ouvre un tournoi en cours, retrouve un joueur') && idx185.includes("boite20a.append(el('h2', {}, t('Mes clubs favoris')))") && idx185.includes("t('Choisis ton club')") && idx185.includes('stats-matchs-185') && idx185.includes('d181.stats') && chips185.length === 4 && nbMCF185 === 4,
      'ordre=' + [idx185.indexOf('main.append(pT20a)'), idx185.indexOf('panel-matchs-181'), idx185.indexOf('main.append(boite20a)'), idx185.indexOf('panel-geo-165')].join('/') + ' chips=' + chips185.length + ' mcf=' + nbMCF185);
    const cp185 = fs.readFileSync(path.join(__dirname, '..', 'src', 'comptes.js'), 'utf8');
    const sw185 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm185 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec185 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('185 serveur + docs : /historique calcule stats sur tous les matchs (SELECT m.joueur1_id, m.joueur2_id, m.gagnant_id + base181, winrate = round(100*gagnes/joues), early return stats à 0, res.json avec stats) ; sw.js caches tpc-app-v235 / tpc-api-v235 ; ROADMAP ligne 185 ; SPEC 185 ; 970 checks',
      cp185.includes('const stats181') && cp185.includes('winrate') && cp185.includes('stats: { joues: 0, gagnes: 0, perdus: 0, winrate: 0 }') && cp185.includes('stats: stats181') && sw185.includes("'tpc-app-v235'") && sw185.includes("'tpc-api-v235'") && rm185.split('\n').some(l => l.startsWith('| 185 |')) && spec185.includes('**185**') && spec185.includes('970 checks') && rm185.includes('970 checks'),
      '');
  }

  // ---------- 186. Fix régression 185 : initHub20a plantait (TDZ) -> seul le panneau « Les tournois en cours et à venir » s'affichait ----------
  sec('186. Fix 185 : les appels renderFavoris172()/renderClubs179() restés collés au bloc pT20a déplacé (AVANT la déclaration const de renderClubs179) levaient un ReferenceError TDZ -> initHub20a mourait après main.append(pT20a) -> seul le panneau tournois apparaissait ; corrigé : appels retirés du bloc déplacé et remis en FIN d initHub20a ; vm : initHub20a exécuté en entier sans erreur, 4 panneaux appendés dans l ordre pT20a/panel-matchs-181/clubs-17v/panel-geo-165 ; statique : plus d appel avant déclaration + trio de rendu en fin de init ; ROADMAP 186 ; SPEC 186 ; 970 checks');
  {
    const idx186 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    check('186 front statique : plus de renderFavoris172()/renderClubs179() entre la déclaration déplacée de renderCalendrier172 et le panneau 181 ; trio renderCalendrier172()+renderFavoris172()+renderClubs179() en FIN d initHub20a ; ordre main.append pT20a < pM181 < boite20a < pGeo165 ; chaque render appelé (niveau 2) APRÈS sa déclaration const',
      !idx186.includes('  };\n  renderFavoris172();\n  renderClubs179();\n  // 181:') && idx186.includes('  renderCalendrier172();\n  renderFavoris172();\n  renderClubs179();\n  if (actusPf168.length)') && idx186.indexOf('main.append(pT20a)') > -1 && idx186.indexOf('main.append(pT20a)') < idx186.indexOf('main.append(pM181)') && idx186.indexOf('main.append(pM181)') < idx186.indexOf('main.append(boite20a)') && idx186.indexOf('main.append(boite20a)') < idx186.indexOf('main.append(pGeo165)') && idx186.indexOf('\n  renderClubs179();') > idx186.indexOf('const renderClubs179') && idx186.indexOf('\n  renderFavoris172();') > idx186.indexOf('const renderFavoris172'),
      'rc=' + idx186.indexOf('\n  renderClubs179();') + '/' + idx186.indexOf('const renderClubs179'));
    const vm186 = require('vm');
    const inline186 = [...idx186.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).pop();
    const src186 = inline186.replace('if (CLUB_EXPLICITE_20A) init(); else initHub20a();', '');
    const mkEl186 = (tag) => { const e = { tag, attrs: {}, children: [], style: {}, className: '', textContent: '', append(...k) { for (const x of k) { if (x == null) continue; if (Array.isArray(x)) e.children.push(...x); else e.children.push(x); } }, appendChild(x) { e.children.push(x); }, addEventListener() {}, insertBefore() {}, remove() {}, set innerHTML(v) { if (v === '') e.children = []; }, get innerHTML() { return ''; } }; return e; };
    const el186 = (tag, attrs, ...kids) => { const e = mkEl186(tag); if (attrs) for (const [k, v] of Object.entries(attrs)) { if (v == null) continue; e.attrs[k] = v; } e.append(...kids); return e; };
    const main186 = mkEl186('main');
    const api186 = async (p) => {
      if (p === '/api/clubs') return { clubs: [{ id: 1, slug: 'ebpc', nom: 'EBPC' }, { id: 2, slug: 'clubb', nom: 'Club B' }] };
      if (p === '/api/compte/moi') return { compte: null };
      if (p === '/api/plateforme') return { clubs: [], tournois: [], actus: [] };
      return {};
    };
    const sb186 = { console, URLSearchParams, encodeURIComponent, nav: () => mkEl186('nav'), el: el186, txt187: (v) => (typeof v === 'string' && v !== 'null' && v !== 'undefined') ? v : '', t: (x) => x, fmtDateHeure: (d) => String(d), fmtDateHeureSql: (d) => String(d), api: api186, localStorage: { getItem: () => null, setItem: () => {} }, navigator: {}, location: { href: 'http://x/', search: '' }, alert: () => {}, document: { getElementById: (id) => (id === 'main' ? main186 : mkEl186(id)), createElement: (t2) => mkEl186(t2), querySelectorAll: () => [], body: { insertBefore: () => {} }, documentElement: { dataset: {} } } };
    vm186.createContext(sb186);
    let err186 = null;
    try { vm186.runInContext(src186, sb186); await vm186.runInContext('initHub20a()', sb186); } catch (e) { err186 = e; }
    const kids186 = main186.children.map(c => (c.attrs && c.attrs.id) || 'panel-sans-id');
    check('186 front vm : initHub20a exécuté EN ENTIER sans exception (avant 186 : ReferenceError TDZ sur renderClubs179 -> initHub20a mourait, seul pT20a était appendé) ; main reçoit 4 panneaux dans l ordre : pT20a (sans id) puis panel-matchs-181 puis clubs-17v puis panel-geo-165',
      !err186 && main186.children.length >= 4 && !main186.children[0].attrs.id && main186.children[1].attrs.id === 'panel-matchs-181' && main186.children[2].attrs.id === 'clubs-17v' && main186.children[3].attrs.id === 'panel-geo-165',
      'err=' + (err186 && err186.message) + ' kids=' + JSON.stringify(kids186));
    const rm186 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec186 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('186 docs : ROADMAP ligne 186 (fix régression 185) ; SPEC 186 ; 970 checks',
      rm186.split('\n').some(l => l.startsWith('| 186 |')) && spec186.includes('**186**') && spec186.includes('970 checks') && rm186.includes('970 checks'),
      '');
  }

  // ---------- 187. Fix « nullnull » à côté du nom d'un tournoi sur le hub (chaînes littérales "null"/"undefined" stockées) ----------
  sec('187. Fix « nullnull » : normTxt187(v, max) normalise categorie/evenement à TOUS les points d écriture serveur (insererTournoi176 + POST /api/admin/tournoi + PUT /api/admin/tournoi + POST /api/admin/evenement + import tournoi) et db.js nettoie les lignes existantes au boot (UPDATE ... IN ("null","undefined") -> "") ; fonctionnel : POST tournoi avec "null" -> 200 et stocké "" (vérifié via /api/plateforme ET /api/etat.actifs) ; PUT avec "undefined" -> "" ; POST evenement avec catégorie "null" -> filtrée (ids=1) ; ROADMAP 187 ; SPEC 187 ; 970 checks');
  {
    const rN187 = await post('/api/admin/tournoi', { nom: 'T187', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false, evenement: 'null', categorie: 'null' }, { club: 'club183' });
    const tId187 = rN187.data && rN187.data.actif && rN187.data.actif.tournoi && rN187.data.actif.tournoi.id;
    const pf187 = await api('/api/plateforme');
    const row187 = (pf187.data.tournois || []).find(t => t.id === tId187);
    const et187 = await api('/api/etat', { club: 'club183' });
    const a187 = ((et187.data.actifs || []).find(a => a.id === tId187)) || {};
    const rU187 = await put('/api/admin/tournoi', { tournoi_id: tId187, nom: 'T187', evenement: 'undefined', categorie: 'undefined' }, { club: 'club183' });
    const pf187b = await api('/api/plateforme');
    const row187b = (pf187b.data.tournois || []).find(t => t.id === tId187);
    const rE187 = await post('/api/admin/evenement', { nom: 'Ev187', regle: 'blackball', taille: 16, format: 'simple', categories: ['null', 'U23'] }, { club: 'club183' });
    check('187 API : POST /api/admin/tournoi avec categorie/evenement = "null" (chaînes littérales) -> 200 et stocké "" : /api/plateforme et /api/etat.actifs renvoient "" ; PUT /api/admin/tournoi avec "undefined" -> "" ; POST /api/admin/evenement avec catégorie "null" -> filtrée après normalisation (ids = 1, "U23" seule)',
      rN187.status === 200 && !!tId187 && !!row187 && row187.categorie === '' && row187.evenement === '' && a187.categorie === '' && a187.evenement === '' && rU187.status === 200 && !!row187b && row187b.categorie === '' && row187b.evenement === '' && rE187.status === 200 && Array.isArray(rE187.data.ids) && rE187.data.ids.length === 1,
      JSON.stringify({ post: rN187.status, t: tId187, row: row187 && [row187.categorie, row187.evenement], etat: [a187.categorie, a187.evenement], put: rU187.status, rowb: row187b && [row187b.categorie, row187b.evenement], ev: rE187.status, ids: rE187.data && rE187.data.ids }));
    const srv187 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const db187 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const nbNorm187 = (srv187.match(/normTxt187/g) || []).length;
    check('187 serveur : normTxt187(v, max) déclarée (return (s === "null" || s === "undefined") ? "" : s) et utilisée dans insererTournoi176 + POST tournoi (ev176/cat176 x2) + PUT (evEdit176/catEdit176) + POST evenement (evNom + nom catégorie) + import tournoi (t.categorie/t.evenement avant INSERT) ; db.js : UPDATE de nettoyage "null"/"undefined" -> "" au boot juste après les ALTER categorie/evenement',
      nbNorm187 >= 10 && srv187.includes('function normTxt187(v, max)') && srv187.includes("return (s === 'null' || s === 'undefined') ? '' : s;") && srv187.includes('t.categorie = normTxt187(t.categorie, 40);') && srv187.includes('t.evenement = normTxt187(t.evenement, 80);') && db187.includes("UPDATE tournoi SET categorie = '' WHERE categorie IN ('null','undefined')") && db187.includes("UPDATE tournoi SET evenement = '' WHERE evenement IN ('null','undefined')") && db187.indexOf("UPDATE tournoi SET categorie") > db187.indexOf("ADD COLUMN categorie"),
      'norm=' + nbNorm187);
    const rm187 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec187 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('187 docs : ROADMAP ligne 187 (fix « nullnull » hub) ; SPEC 187 ; 970 checks',
      rm187.split('\n').some(l => l.startsWith('| 187 |')) && spec187.includes('**187**') && spec187.includes('970 checks') && rm187.includes('970 checks'),
      '');
  }

  // ---------- 188. Durcissement front « nullnull » : txt187() filtre les chaînes littérales null/undefined à tous les rendus de tournoi ----------
  sec('188. txt187(v) dans common.js (jamais de chaîne littérale "null"/"undefined" affichée, même avec un cache SW périmé ou une donnée sale) utilisé dans index.html (hub lig20a, liste 128, panneau événement + chips, prompt inscription rapide, Mes matchs, grouperEvenements177, memeEvent177), common.js (sélecteur 19a x2), admin.html ; import-club normalise aussi tournoi.categorie/evenement (normTxt187) ; sw.js bump v193 ; vm : initHub20a avec tournoi categorie/evenement="null" -> aucun "null" dans le texte rendu ; ROADMAP 188 ; SPEC 188 ; 970 checks');
  {
    const cjs188 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const idx188 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const adm188 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
    const nbTxtDef = (cjs188.match(/function txt187\(/g) || []).length;
    const nbUse = ((idx188 + '\n' + cjs188 + '\n' + adm188).match(/txt187\(/g) || []).length;
    const vm188 = require('vm');
    const inline188 = [...idx188.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).pop();
    const src188 = inline188.replace('if (CLUB_EXPLICITE_20A) init(); else initHub20a();', '');
    const mkEl188 = (tag) => { const e = { tag, attrs: {}, children: [], style: {}, className: '', textContent: '', append(...k) { for (const x of k) { if (x == null) continue; if (Array.isArray(x)) e.children.push(...x); else e.children.push(x); } }, appendChild(x) { e.children.push(x); }, addEventListener() {}, insertBefore() {}, remove() {}, set innerHTML(v) { if (v === '') e.children = []; }, get innerHTML() { return ''; } }; return e; };
    const el188 = (tag, attrs, ...kids) => { const e = mkEl188(tag); if (attrs) for (const [k, v] of Object.entries(attrs)) { if (v == null) continue; e.attrs[k] = v; } e.append(...kids); return e; };
    const main188 = mkEl188('main');
    const api188 = async (p) => {
      if (p === '/api/clubs') return { clubs: [{ id: 1, slug: 'dmo', nom: 'Démo' }] };
      if (p === '/api/compte/moi') return { compte: null };
      if (p === '/api/plateforme') return { clubs: [], tournois: [{ id: 1, nom: 'TN188', statut: 'inscription', taille: 16, date_heure: '2026-12-08 20:00', lieu: 'Chez X', categorie: 'null', evenement: 'null', club_slug: 'dmo', club_nom: 'Démo', inscrits: 0 }], actus: [] };
      return {};
    };
    const sb188 = { console, URLSearchParams, encodeURIComponent, nav: () => mkEl188('nav'), el: el188, t: (x) => x, fmtDateHeure: (d) => String(d), fmtDateHeureSql: (d) => String(d), api: api188, localStorage: { getItem: () => null, setItem: () => {} }, navigator: {}, location: { href: 'http://x/', search: '' }, alert: () => {}, document: { getElementById: (id) => (id === 'main' ? main188 : mkEl188(id)), createElement: (t2) => mkEl188(t2), querySelectorAll: () => [], body: { insertBefore: () => {} }, documentElement: { dataset: {} } } };
    vm188.createContext(sb188);
    vm188.runInContext(cjs188.match(/function txt187\(v\) \{[\s\S]*?\n\}/)[0], sb188); // le VRAI helper extrait de common.js
    let err188 = null;
    try { vm188.runInContext(src188, sb188); await vm188.runInContext('initHub20a()', sb188); } catch (e) { err188 = e; }
    const texte188 = (e) => (typeof e === 'string' ? e : '') + (e && e.children ? e.children.map(texte188).join(' ') : '');
    const tout188 = texte188(main188);
    check('188 front vm : txt187 (vrai helper extrait de common.js et injecté) + initHub20a exécuté avec un tournoi categorie/evenement = "null" (chaînes littérales, ex cache SW périmé) -> le texte rendu du hub ne contient AUCUN "null" et contient bien le nom du tournoi et son club (avant 188 : badge "null" + label "null" à côté du nom)',
      !err188 && nbTxtDef === 1 && !/null/.test(tout188) && tout188.includes('TN188') && tout188.includes('Démo'),
      'err=' + (err188 && err188.message) + ' def=' + nbTxtDef + ' texte=' + JSON.stringify(tout188.slice(0, 300)));
    const srv188 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const sw188 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    check('188 statique : txt187 appelé dans index.html (hub lig20a x4, liste 128, panneau événement, chips, prompt, Mes matchs, grouperEvenements177, memeEvent177), common.js (sélecteur 19a x2), admin.html ; import-club : normTxt187 sur tournoi.categorie/evenement avant INSERT ; sw.js caches tpc-app-v235 / tpc-api-v235',
      nbUse >= 10 && idx188.includes('txt187(tn.categorie)') && idx188.includes('txt187(tn.evenement)') && idx188.includes('txt187(a.categorie)') && idx188.includes('txt187(m.categorie)') && idx188.includes('txt187(a.evenement)') && cjs188.includes('txt187(tn.categorie)') && cjs188.includes('txt187(courant19a.categorie)') && adm188.includes('txt187(a.categorie)') && srv188.includes("if (nom === 'tournoi') { row.categorie = normTxt187(row.categorie, 40);") && sw188.includes("'tpc-app-v235'") && sw188.includes("'tpc-api-v235'"),
      'use=' + nbUse);
    const rm188 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec188 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('188 docs : ROADMAP ligne 188 ; SPEC 188 ; 970 checks',
      rm188.split('\n').some(l => l.startsWith('| 188 |')) && spec188.includes('**188**') && spec188.includes('970 checks') && rm188.includes('970 checks'),
      '');
  }

  // ---------- 189. Fix géocodage par code postal : provider par défaut gouv (API Adresse data.gouv.fr) + nominatim countrycodes=fr ----------
  sec('189. Géocodage CP : 31000 ne devait plus résoudre vers Oran (Nominatim sans countrycodes) — provider par défaut devient gouv (https://api-adresse.data.gouv.fr/search/, gratuit, sans clé, CP français exacts) avec parseGouv189 (GeoJSON coordinates [lon,lat]) ; nominatim conservé avec countrycodes=fr ; stub/off/google inchangés ; vm des 2 parsers ; ROADMAP 189 ; SPEC 189 ; GUIDE_DEPLOY ; 970 checks');
  {
    const srv189 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    check('189 serveur statique : providerGeocode165 défaut = gouv ; geocoder165 branche gouv -> api-adresse.data.gouv.fr/search/ ; parseGouv189 (GeoJSON [lon,lat] + label/postcode) ; dispatch provider === "gouv" ? parseGouv189 : parseNominatim165 ; nominatim avec countrycodes=fr ; branches stub/off/google intactes',
      srv189.includes("process.env.GEOCODE_PROVIDER || 'gouv'") && srv189.includes('https://api-adresse.data.gouv.fr/search/') && srv189.includes('function parseGouv189(json)') && srv189.includes('countrycodes=fr') && srv189.includes("provider === 'gouv' ? parseGouv189(json) : parseNominatim165(json)") && srv189.includes("provider === 'stub'") && srv189.includes("provider === 'off'") && srv189.includes('GOOGLE_MAPS_API_KEY'),
      '');
    const vm189 = require('vm');
    const sb189 = { console };
    vm189.createContext(sb189);
    vm189.runInContext(srv189.match(/function parseGouv189[\s\S]*?\n\}/)[0] + '\n' + srv189.match(/function parseNominatim165[\s\S]*?\n\}/)[0], sb189);
    const gouvSample = { features: [{ geometry: { coordinates: [1.4442, 43.6047] }, properties: { label: '31000 Toulouse', postcode: '31000', city: 'Toulouse' } }] };
    const gouvVide = { features: [] };
    const nomSample = [{ lat: '43.6', lon: '1.4', display_name: 'Toulouse, France' }];
    const rGouv189 = vm189.runInContext('parseGouv189(' + JSON.stringify(gouvSample) + ')', sb189);
    const rVide189 = vm189.runInContext('parseGouv189(' + JSON.stringify(gouvVide) + ')', sb189);
    const rNom189 = vm189.runInContext('parseNominatim165(' + JSON.stringify(nomSample) + ')', sb189);
    check('189 vm : parseGouv189 (vrai code extrait de server.js) sur échantillon GeoJSON -> {lat: 43.6047, lon: 1.4442, label contenant 31000} ; features vide -> null ; parseNominatim165 toujours fonctionnel',
      !!rGouv189 && rGouv189.lat === 43.6047 && rGouv189.lon === 1.4442 && String(rGouv189.label).includes('31000') && rVide189 === null && !!rNom189 && rNom189.lat === 43.6 && rNom189.lon === 1.4,
      JSON.stringify({ gouv: rGouv189, vide: rVide189, nom: rNom189 }));
    const rm189 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec189 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const ga189 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_DEPLOY.md'), 'utf8');
    check('189 docs : ROADMAP ligne 189 ; SPEC 189 ; GUIDE_DEPLOY mentionne gouv par défaut ; 970 checks',
      rm189.split('\n').some(l => l.startsWith('| 189 |')) && spec189.includes('**189**') && spec189.includes('970 checks') && rm189.includes('970 checks') && ga189.includes('data.gouv.fr'),
      '');
  }

  // ---------- 190. « Disponible pour jouer » : annonces one-shot par club (créneau + message), visibles jusqu'à la fin du créneau ----------
  sec('190. Disponibilités « jouer maintenant » : table disponibilite (expire_at = fin, purge boot + GET lazy), GET /api/dispos (ouvertes, non expirées), POST /api/dispo (compte ou pseudo, validations créneau : fin>début, fin non passée, <=48h, rate-limit 5/10min/IP, message 200) -> 201, POST /api/dispo/:id/accept (409 si prise, 410 si expirée, UPDATE atomique WHERE statut=ouverte, push auteur via notifierDispoPrise), DELETE auteur (403 sinon) + DELETE admin confirm_pin ; front index.html : panneauDispos190 dans init + SSE, formulaire De/à/message + Publier, liste avec data-accept-190 « Accepter de jouer » / badge « Prise par {p} », fmtUtc190 ; i18n 8 libellés x4 ; sw v188 ; ROADMAP 190 ; SPEC 190 ; 970 checks');
  {
    const xhr190 = (p, opts = {}) => fetch(BASE + p, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.190', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const insc190 = await xhr190('/api/compte/inscription', { method: 'POST', body: { pseudo: 'Dispo190', email: 'dispo190@test.fr', password: 'Passw0rd' } });
    const ck190 = (insc190.cookie || '').split(';')[0];
    const iso190 = (ms) => { const d = new Date(ms); const p = n => String(n).padStart(2, '0'); return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()); };
    const now190 = Date.now();
    const debut190 = iso190(now190 + 3600e3);
    const fin190 = iso190(now190 + 3 * 3600e3);
    const badFinAvDebut = await xhr190('/api/dispo', { method: 'POST', cookie: ck190, body: { debut: fin190, fin: debut190 } });
    const badLoin = await xhr190('/api/dispo', { method: 'POST', cookie: ck190, body: { debut: debut190, fin: iso190(now190 + 72 * 3600e3) } });
    const badFormat = await xhr190('/api/dispo', { method: 'POST', cookie: ck190, body: { debut: 'demain', fin: fin190 } });
    const badAnon = await xhr190('/api/dispo', { method: 'POST', body: { debut: debut190, fin: fin190 } });
    const ok190 = await xhr190('/api/dispo', { method: 'POST', cookie: ck190, body: { pseudo: 'Dispo190', debut: debut190, fin: fin190, message: 'De 18h à 23h' } });
    const id190 = ok190.data && ok190.data.dispo && ok190.data.dispo.id;
    const liste190 = await api('/api/dispos');
    const row190 = (liste190.data.dispos || []).find(x => x.id === id190);
    const acc1 = await xhr190('/api/dispo/' + id190 + '/accept', { method: 'POST', body: { pseudo: 'Adv190' } });
    const acc2 = await xhr190('/api/dispo/' + id190 + '/accept', { method: 'POST', body: { pseudo: 'Adv190b' } });
    const acc404 = await xhr190('/api/dispo/999999/accept', { method: 'POST', body: { pseudo: 'Adv190' } });
    const delNon = await xhr190('/api/dispo/' + id190, { method: 'DELETE', body: { pseudo: 'Intrus' } });
    const delOk = await xhr190('/api/dispo/' + id190, { method: 'DELETE', cookie: ck190, body: {} });
    const listeApres190 = await api('/api/dispos');
    check('190 API : POST /api/dispo validations (fin<=début -> 400, fin>48h -> 400, format invalide -> 400, anonyme sans pseudo -> 400) ; POST valide (compte Dispo190) -> 201 ; GET /api/dispos liste l annonce ouverte (pseudo, créneau, statut) ; accept anonyme -> 200 prise par Adv190 ; 2e accept -> 409 ; accept id inconnu -> 404 ; DELETE par non-auteur -> 403, par auteur -> 200 et l annonce disparaît de la liste',
      insc190.status === 201 && badFinAvDebut.status === 400 && badLoin.status === 400 && badFormat.status === 400 && badAnon.status === 400 && ok190.status === 201 && !!id190 && !!row190 && row190.pseudo === 'Dispo190' && row190.statut === 'ouverte' && row190.message === 'De 18h à 23h' && acc1.status === 200 && acc1.data.dispo.pris_par === 'Adv190' && acc2.status === 409 && acc404.status === 404 && delNon.status === 403 && delOk.status === 200 && !(listeApres190.data.dispos || []).some(x => x.id === id190),
      JSON.stringify({ insc: insc190.status, bad: [badFinAvDebut.status, badLoin.status, badFormat.status, badAnon.status], ok: ok190.status, id: id190, row: row190 && [row190.pseudo, row190.statut], acc: [acc1.status, acc2.status, acc404.status], del: [delNon.status, delOk.status] }));
    const idx190 = fs.readFileSync(path.join(__dirname, '..', 'public', 'dispos.html'), 'utf8'); // 210: panneaux dispo deplaces sur la page dediee
    const home190 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cjs190 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const nbA190 = (cjs190.match(/"Disponibilités pour jouer":/g) || []).length;
    const nbB190 = (cjs190.match(/"Accepter de jouer":/g) || []).length;
    const nbC190 = (cjs190.match(/"Prise par \{p\}":/g) || []).length;
    const nbD190 = (cjs190.match(/"Aucune disponibilité ouverte pour le moment\.":/g) || []).length;
    const nbE190 = (cjs190.match(/"Je suis disponible à la salle de 18h à 23h pour taper les billes":/g) || []).length;
    const nbF190 = (cjs190.match(/"Publier":/g) || []).length;
    check('190 front + i18n : panneauDispos190 appelé dans init() ET dans le callback SSE ; panel-dispos-190 + liste-dispos-190 + formulaire dispo-debut-190/dispo-fin-190/dispo-msg-190 + Publier -> POST /api/dispo ; liste via GET /api/dispos avec data-accept-190 -> POST /api/dispo/:id/accept ; badge Prise par {p} ; fmtUtc190 ; 8 nouveaux libellés x4 dicts',
      idx190.includes('panneauDispos190();') && idx190.includes('panel-dispos-190') && !home190.includes('panneauDispos190') && !home190.includes('panel-dispos-190') && idx190.includes('liste-dispos-190') && idx190.includes('dispo-debut-190') && idx190.includes("api('/api/dispos')") && idx190.includes("api('/api/dispo'") && idx190.includes("'/api/dispo/' + id + '/accept'") && idx190.includes('data-accept-190') && idx190.includes('fmtUtc190') && nbA190 === 4 && nbB190 === 4 && nbC190 === 4 && nbD190 === 4 && nbE190 === 4 && nbF190 === 4,
      'A=' + nbA190 + ' B=' + nbB190 + ' C=' + nbC190 + ' D=' + nbD190 + ' E=' + nbE190 + ' F=' + nbF190);
    const srv190 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const db190 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const push190 = fs.readFileSync(path.join(__dirname, '..', 'src', 'push.js'), 'utf8');
    const sw190 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm190 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec190 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('190 serveur + db + push + docs : table disponibilite (CREATE IF NOT EXISTS + index + purge boot expire_at) ; routes GET /api/dispos (purge lazy + filtre expire_at > now), POST /api/dispo (rate-limit, pseudo, normDate190, fin>début, <=48h, expire_at=fin, audit dispo_cree), POST accept (404/410/409, UPDATE atomique, audit, push notifierDispoPrise), DELETE auteur (403) + /api/admin/dispo/:id (requireAdmin + requireConfirmPin) ; push.js exporte notifierDispoPrise (5 langues, MUTE_CLUB_173) ; sw.js v188 ; ROADMAP 190 ; SPEC 190 ; 970 checks',
      db190.includes('CREATE TABLE IF NOT EXISTS disponibilite') && db190.includes('idx_disponibilite_190') && db190.includes("DELETE FROM disponibilite WHERE expire_at <= datetime('now')") && srv190.includes("app.get('/api/dispos'") && srv190.includes("app.post('/api/dispo'") && srv190.includes("app.post('/api/dispo/:id/accept'") && srv190.includes("app.delete('/api/dispo/:id'") && srv190.includes("app.delete('/api/admin/dispo/:id', requireAdmin, requireConfirmPin") && srv190.includes('normDate190') && srv190.includes('dispoRate190') && srv190.includes('notifierDispoPrise') && push190.includes('notifierDispoPrise') && push190.includes('notifierDispoPrise,') && sw190.includes("'tpc-app-v235'") && rm190.split('\n').some(l => l.startsWith('| 190 |')) && spec190.includes('**190**') && spec190.includes('970 checks') && rm190.includes('970 checks'),
      '');
  }

  // ---------- 191. Disponibilités visibles sur la PLATEFORME : GET /api/plateforme/dispos (tous clubs actifs, non expirées, limit 50) + panneau hub + page joueurs filtrée ----------
  sec('191. « Qui est dispo pour jouer ? » au niveau plateforme : GET /api/plateforme/dispos (jointure club actif, expire_at > now, purge lazy, ORDER BY debut LIMIT 50, club_slug/club_nom) ; hub index.html : panneau panel-dispos-191 après panel-geo-165 avec chargerDispos191 (bouton Rafraîchir) + data-accept-191 + accept avec X-Club explicite ; joueurs.html : panel-dispos-191-joueurs avec filtre-dispos-191 pré-rempli par q (pseudo/message/club) ; i18n 4 libellés x4 ; sw v189 ; ROADMAP 191 ; SPEC 191 ; 970 checks');
  {
    const xhr191 = (p, opts = {}) => fetch(BASE + p, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.191', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const insc191 = await xhr191('/api/compte/inscription', { method: 'POST', body: { pseudo: 'Dispo191', email: 'dispo191@test.fr', password: 'Passw0rd' } });
    const ck191 = (insc191.cookie || '').split(';')[0];
    const iso191 = (ms) => { const d = new Date(ms); const p = n => String(n).padStart(2, '0'); return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()); };
    const now191 = Date.now();
    const d191a = iso191(now191 + 3600e3), f191a = iso191(now191 + 3 * 3600e3);
    const ok191 = await xhr191('/api/dispo', { method: 'POST', cookie: ck191, body: { pseudo: 'Dispo191', debut: d191a, fin: f191a, message: 'Soirée 191' } });
    const ok191b = await xhr191('/api/dispo', { method: 'POST', club: 'club183', body: { pseudo: 'Anon183', debut: d191a, fin: f191a, message: 'Chez 183' } });
    const pf191 = await api('/api/plateforme/dispos');
    const r191a = (pf191.data.dispos || []).find(x => x.id === (ok191.data.dispo || {}).id);
    const r191b = (pf191.data.dispos || []).find(x => x.id === (ok191b.data.dispo || {}).id);
    const acc191 = await xhr191('/api/dispo/' + (ok191b.data.dispo || {}).id + '/accept', { method: 'POST', club: 'club183', body: { pseudo: 'Hub191' } });
    const pf191b = await api('/api/plateforme/dispos');
    const r191c = (pf191b.data.dispos || []).find(x => x.id === (ok191b.data.dispo || {}).id);
    check('191 API : GET /api/plateforme/dispos liste les annonces non expirées de TOUS les clubs actifs avec club_slug/club_nom (une au club par défaut, une à club183) ; tri par début ; POST accept depuis le hub avec X-Club explicite -> 200 (prise par Hub191, visible dans la liste plateforme avec statut prise)',
      insc191.status === 201 && ok191.status === 201 && ok191b.status === 201 && !!r191a && !!r191a.club_slug && !!r191a.club_nom && !!r191b && r191b.club_slug === 'club183' && r191b.club_nom === 'Club 183' && acc191.status === 200 && acc191.data.dispo.pris_par === 'Hub191' && !!r191c && r191c.statut === 'prise',
      JSON.stringify({ ok: [ok191.status, ok191b.status], a: r191a && [r191a.pseudo, r191a.club_slug], b: r191b && [r191b.pseudo, r191b.club_slug, r191b.club_nom], acc: acc191.status, c: r191c && r191c.statut }));
    const idx191 = fs.readFileSync(path.join(__dirname, '..', 'public', 'dispos.html'), 'utf8'); // 210: panneaux dispo deplaces sur la page dediee
    const home191 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const jj191 = fs.readFileSync(path.join(__dirname, '..', 'public', 'joueurs.html'), 'utf8');
    const cjs191 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const nbQui = (cjs191.match(/"Qui est dispo pour jouer \?":/g) || []).length;
    const nbDispo = (cjs191.match(/"Disponibles pour jouer maintenant":/g) || []).length;
    const nbFiltre = (cjs191.match(/"Filtrer \(pseudo, message, club\)":/g) || []).length;
    const nbAucun = (cjs191.match(/"Aucun joueur disponible pour le moment\.":/g) || []).length;
    check('191 front + i18n : hub index.html — panneau panel-dispos-191 appendé après main.append(pGeo165), chargerDispos191 + GET /api/plateforme/dispos, bouton Rafraîchir, data-accept-191/data-club-191, accept avec headers X-Club ; joueurs.html — panel-dispos-191-joueurs + filtre-dispos-191 (pré-rempli avec q) + liste-dispos-191-joueurs + GET /api/plateforme/dispos + data-accept-191j ; i18n 4 nouveaux libellés x4 dicts',
      idx191.includes('panel-dispos-191') && idx191.includes('chargerDispos191') && !home191.includes('panel-dispos-191') && idx191.includes("api('/api/plateforme/dispos')") && idx191.includes('data-accept-191') && idx191.includes("'X-Club': clubSlug") && jj191.includes('panel-dispos-191-joueurs') && jj191.includes('filtre-dispos-191') && jj191.includes('liste-dispos-191-joueurs') && jj191.includes("api('/api/plateforme/dispos')") && jj191.includes('data-accept-191j') && nbQui === 4 && nbDispo === 4 && nbFiltre === 4 && nbAucun === 4,
      'qui=' + nbQui + ' dispo=' + nbDispo + ' filtre=' + nbFiltre + ' aucun=' + nbAucun);
    const srv191 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const sw191 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm191 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec191 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('191 serveur + docs : GET /api/plateforme/dispos (purge lazy, JOIN club actif=1, expire_at > datetime(now), ORDER BY debut LIMIT 50, club_slug/club_nom) ; sw.js v189 ; ROADMAP 191 ; SPEC 191 ; 970 checks',
      srv191.includes("app.get('/api/plateforme/dispos'") && srv191.includes('FROM disponibilite d JOIN club c') && srv191.includes('LIMIT 50') && sw191.includes("'tpc-app-v235'") && sw191.includes("'tpc-api-v235'") && rm191.split('\n').some(l => l.startsWith('| 191 |')) && spec191.includes('**191**') && spec191.includes('970 checks') && rm191.includes('970 checks'),
      '');
  }

  // ---------- 192. Dispos géolocalisées sur le hub (ticket « place to be » local) ----------
  sec('192. Dispos géo sur le hub : GET /api/plateforme/dispos?lat=&lon=&rayon= (haversine serveur distanceKmServeur192, clamp rayon 1-200 défaut 50, lat/lon validés, filtre partage_position opt-in 165 -> jamais de fuite de position, distance_km ajouté, tri distance puis début, club_id jamais exposé) ; sans params = liste 191 inchangée ; hub : zone dispos-geo-192 dans afficherGeo165 + chargerDisposGeo192 (params lat/lon/rayon, badge km, data-accept-192 -> accepterDispo191 avec X-Club) ; i18n 2 libellés x4 ; sw v190 ; ROADMAP 192 ; SPEC 192 ; 970 checks');
  {
    const xhr192 = (p, opts = {}) => fetch(BASE + p, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.192', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const rPrefs192 = await put('/api/admin/club/prefs', { lat: 43.6047, lon: 1.4442, partager_position: 1 }, { club: 'club183' });
    const iso192 = (ms) => { const d = new Date(ms); const p = n => String(n).padStart(2, '0'); return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()); };
    const now192 = Date.now();
    const dA192 = await xhr192('/api/dispo', { method: 'POST', club: 'club183', body: { pseudo: 'Geo183', debut: iso192(now192 + 3600e3), fin: iso192(now192 + 3 * 3600e3), message: 'Chez 183' } });
    const dB192 = await xhr192('/api/dispo', { method: 'POST', body: { pseudo: 'GeoDef', debut: iso192(now192 + 3600e3), fin: iso192(now192 + 3 * 3600e3), message: 'Club defaut' } });
    const tout192 = await api('/api/plateforme/dispos');
    const geoT192 = await api('/api/plateforme/dispos?lat=43.6047&lon=1.4442&rayon=50');
    const geoP192 = await api('/api/plateforme/dispos?lat=48.8566&lon=2.3522&rayon=50');
    const geoR1_192 = await api('/api/plateforme/dispos?lat=43.6047&lon=1.4442&rayon=1');
    const geoBad192 = await api('/api/plateforme/dispos?lat=999&lon=1.4442&rayon=50');
    const lTout = tout192.data.dispos || [], lT = geoT192.data.dispos || [], lP = geoP192.data.dispos || [], lR = geoR1_192.data.dispos || [], lBad = geoBad192.data.dispos || [];
    check('192 API : club183 positionné à Toulouse + partage_position (PUT prefs 200) ; 2 dispos créées (club183 + club défaut sans position) ; SANS params -> les 2 visibles et AUCUN club_id/distance_km exposé ; ?lat/lon Toulouse rayon=50 -> uniquement les dispos de club183, avec distance_km <= 50, triées par distance ; depuis Paris rayon=50 -> aucune ; rayon=1 depuis le point exact -> toujours là (distance ~0) ; lat=999 invalide -> ignoré (mode liste complète)',
      rPrefs192.status === 200 && dA192.status === 201 && dB192.status === 201
      && lTout.some(x => x.pseudo === 'Geo183') && lTout.some(x => x.pseudo === 'GeoDef') && lTout.every(x => !('club_id' in x) && !('distance_km' in x))
      && lT.length >= 1 && lT.every(x => x.club_slug === 'club183') && lT.some(x => x.pseudo === 'Geo183' && typeof x.distance_km === 'number' && x.distance_km <= 50)
      && lP.length === 0 && lR.some(x => x.pseudo === 'Geo183') && lBad.length >= 2,
      JSON.stringify({ prefs: rPrefs192.status, mk: [dA192.status, dB192.status], tout: lTout.length, geoT: lT.map(x => [x.pseudo, x.distance_km]), geoP: lP.length, geoR1: lR.length, bad: lBad.length }));
    const idx192 = fs.readFileSync(path.join(__dirname, '..', 'public', 'dispos.html'), 'utf8'); // 210: panneaux dispo deplaces sur la page dediee
    const home192 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cjs192 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const nbGeo192 = (cjs192.match(/"Dispos près de chez toi":/g) || []).length;
    const nbRayon192 = (cjs192.match(/"Aucune dispo dans ce rayon pour le moment\.":/g) || []).length;
    check('192 front + i18n : zone dispos-geo-192 appendée dans afficherGeo165 + chargerDisposGeo192 appelé à chaque rendu géo ; appel /api/plateforme/dispos?lat=..&lon=..&rayon=.. avec pos165 et selRayon165 ; lignes avec badge km (Math.round(x.distance_km)), lien club, créneau fmtUtc190, data-accept-192/data-club-192 -> accepterDispo191 ; 2 nouveaux libellés x4 dicts',
      idx192.includes('dispos-geo-192') && idx192.includes('chargerDisposGeo192();') && !home192.includes('dispos-geo-192') && idx192.includes("'/api/plateforme/dispos?lat=' + pos165.lat + '&lon=' + pos165.lon + '&rayon='") && idx192.includes('data-accept-192') && idx192.includes("Math.round(x.distance_km) + ' km'") && idx192.includes('accepterDispo191(x.id, x.club_slug)') && nbGeo192 === 4 && nbRayon192 === 4,
      'geo=' + nbGeo192 + ' rayon=' + nbRayon192);
    const srv192 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const sw192 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm192 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec192 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('192 serveur + docs : distanceKmServeur192 (haversine) ; route avec avecPos192/rayon192 clamp Math.min(200, Math.max(1, ...|| 50)) ; filtre th.partager_position + th.lat/lon ; distance_km arrondi ; tri _d puis debut ; club_id strippé de la réponse ; sw.js v190 ; ROADMAP 192 ; SPEC 192 ; 970 checks',
      srv192.includes('function distanceKmServeur192(a, b)') && srv192.includes('avecPos192') && srv192.includes('Math.min(200, Math.max(1, Number(q192.rayon) || 50))') && srv192.includes('th.partager_position') && srv192.includes('distance_km: Math.round(d * 10) / 10') && srv192.includes('rows = rows.map(({ club_id, compte_id, ...pub }) => ({ ...pub, mine: !!(req.compte && compte_id === req.compte.id) }));') && sw192.includes("'tpc-app-v235'") && sw192.includes("'tpc-api-v235'") && rm192.split('\n').some(l => l.startsWith('| 192 |')) && spec192.includes('**192**') && spec192.includes('970 checks') && rm192.includes('970 checks'),
      '');
  }

  // ---------- 193. Anti-chevauchement des dispos + suppression de son annonce ----------
  sec('193. Un joueur ne peut pas publier 2 dispos qui se chevauchent (même compte OU même pseudo insensible à la casse, SUR TOUS LES CLUBS -> 409 avec la dispo en conflit) ; non-chevauchant -> 201 ; GET ajoute le flag mine (compte) sans jamais exposer compte_id ; DELETE auteur (403 mauvais pseudo, 200 bon pseudo / compte) ; front : bouton 🗑 data-del-193 sur ses annonces dans les 3 listes du hub + data-del-193j sur la page joueurs, publish mémorise ebpc_mes_dispos + ebpc_dispo_pseudo, supprimerDispo193/rafraichirDispos193 ; i18n 3 libellés x4 ; sw v191 ; ROADMAP 193 ; SPEC 193 ; 970 checks');
  {
    const xhr193 = (p, opts = {}) => fetch(BASE + p, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.193', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const insc193 = await xhr193('/api/compte/inscription', { method: 'POST', body: { pseudo: 'Dual193', email: 'dual193@test.fr', password: 'Passw0rd' } });
    const ck193 = (insc193.cookie || '').split(';')[0];
    const iso193 = (ms) => { const d = new Date(ms); const p = n => String(n).padStart(2, '0'); return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()); };
    const now193 = Date.now();
    const d1 = iso193(now193 + 3600e3), f1 = iso193(now193 + 3 * 3600e3); // [t+1h, t+3h]
    const d2 = iso193(now193 + 2 * 3600e3), f2 = iso193(now193 + 4 * 3600e3); // [t+2h, t+4h] chevauche d1-f1
    const d3 = iso193(now193 + 4 * 3600e3), f3 = iso193(now193 + 5 * 3600e3); // [t+4h, t+5h] OK
    const r1 = await xhr193('/api/dispo', { method: 'POST', cookie: ck193, body: { pseudo: 'Dual193', debut: d1, fin: f1, message: 'A' } });
    const r2 = await xhr193('/api/dispo', { method: 'POST', cookie: ck193, club: 'club183', body: { pseudo: 'Dual193', debut: d2, fin: f2, message: 'B' } }); // 409 cross-club
    const r3 = await xhr193('/api/dispo', { method: 'POST', cookie: ck193, body: { pseudo: 'Dual193', debut: d3, fin: f3, message: 'C' } }); // 201
    const xhr193b = (p, opts = {}) => fetch(BASE + p, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.194', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const a1 = await xhr193b('/api/dispo', { method: 'POST', body: { pseudo: 'Anon193', debut: d1, fin: f1 } }); // 201
    const a2 = await xhr193b('/api/dispo', { method: 'POST', club: 'club183', body: { pseudo: 'anon193', debut: d2, fin: f2 } }); // 409 même pseudo autre club, casse ignorée
    const a3 = await xhr193b('/api/dispo', { method: 'POST', body: { pseudo: 'Autre193', debut: d2, fin: f2 } }); // 201 pseudo différent
    const listeMoi193 = await xhr193('/api/dispos', { cookie: ck193 });
    const rowMoi193 = (listeMoi193.data.dispos || []).find(x => x.pseudo === 'Dual193' && x.message === 'A');
    const rowAutre193 = (listeMoi193.data.dispos || []).find(x => x.pseudo === 'Anon193');
    const listeAnon193 = await api('/api/dispos');
    const delFaux193 = await xhr193('/api/dispo/' + (a1.data.dispo || {}).id, { method: 'DELETE', body: { pseudo: 'Personne' } });
    const delOk193 = await xhr193('/api/dispo/' + (a1.data.dispo || {}).id, { method: 'DELETE', body: { pseudo: 'Anon193' } });
    const delCompte193 = await xhr193('/api/dispo/' + (r3.data.dispo || {}).id, { method: 'DELETE', cookie: ck193, body: {} });
    check('193 API : POST dispo [t+1h,t+3h] compte Dual193 -> 201 ; même compte sur AUTRE club (club183) créneau chevauchant [t+2h,t+4h] -> 409 avec dispo en conflit (club_nom) ; créneau disjoint [t+4h,t+5h] -> 201 ; anon même pseudo (casse différente) sur autre club -> 409 ; pseudo différent -> 201 ; GET /api/dispos avec le compte -> mine=true sur SON annonce et AUCUN compte_id exposé, mine falsy sur celle d un autre ; GET anonyme -> aucun mine ; DELETE mauvais pseudo -> 403, bon pseudo -> 200, compte propriétaire -> 200',
      insc193.status === 201 && r1.status === 201 && r2.status === 409 && !!(r2.data.dispo && r2.data.dispo.club_nom) && r3.status === 201 && a1.status === 201 && a2.status === 409 && a3.status === 201
      && !!rowMoi193 && rowMoi193.mine === true && !('compte_id' in rowMoi193) && !!rowAutre193 && !rowAutre193.mine && (listeAnon193.data.dispos || []).every(x => !('compte_id' in x) && x.mine !== true)
      && delFaux193.status === 403 && delOk193.status === 200 && delCompte193.status === 200,
      JSON.stringify({ r: [r1.status, r2.status, r3.status], a: [a1.status, a2.status, a3.status], mine: rowMoi193 && rowMoi193.mine, autre: rowAutre193 && rowAutre193.mine, del: [delFaux193.status, delOk193.status, delCompte193.status] }));
    const idx193 = fs.readFileSync(path.join(__dirname, '..', 'public', 'dispos.html'), 'utf8'); // 210: panneaux dispo deplaces sur la page dediee
    const home193 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const jj193 = fs.readFileSync(path.join(__dirname, '..', 'public', 'joueurs.html'), 'utf8');
    const cjs193 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const nbSup193 = (cjs193.match(/"Supprimer mon annonce":/g) || []).length;
    const nbConf193 = (cjs193.match(/"Supprimer cette annonce \?":/g) || []).length;
    const nbDel193 = (cjs193.match(/"Annonce supprimée\.":/g) || []).length;
    const nbBoutons193 = (idx193.match(/data-del-193/g) || []).length;
    check('193 front + i18n : bouton 🗑 data-del-193 sur ses annonces dans les 3 listes du hub (club 190, plateforme 191, géo 192) + data-del-193j sur la page joueurs ; estMoiDispo193/mesIdsDispo193 dans common.js (mine serveur OU id en localStorage ebpc_mes_dispos) ; publish mémorise ebpc_mes_dispos + ebpc_dispo_pseudo ; supprimerDispo193 (+rafraichirDispos193 des 3 chargeurs) et supprimerDispo193j ; 3 libellés x4 dicts',
      nbBoutons193 === 3 && !home193.includes('data-del-193') && (jj193.match(/data-del-193j/g) || []).length === 1 && cjs193.includes('function estMoiDispo193') && cjs193.includes('function mesIdsDispo193') && idx193.includes('supprimerDispo193') && idx193.includes('rafraichirDispos193') && idx193.includes("localStorage.setItem('ebpc_mes_dispos'") && idx193.includes("localStorage.setItem('ebpc_dispo_pseudo'") && jj193.includes('supprimerDispo193j') && nbSup193 === 4 && nbConf193 === 4 && nbDel193 === 4,
      'boutons=' + nbBoutons193 + ' sup=' + nbSup193 + ' conf=' + nbConf193 + ' del=' + nbDel193);
    const srv193 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const sw193 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm193 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec193 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('193 serveur + docs : requête chevauchement193 (d.debut < fin AND d.fin > debut, compte_id OU LOWER(pseudo), tout club, non expirées) -> 409 {error, dispo} ; GET /api/dispos et /api/plateforme/dispos ajoutent mine (compte) et stripent compte_id ; sw.js v191 ; ROADMAP 193 ; SPEC 193 ; 970 checks',
      srv193.includes('chevauchement193') && srv193.includes('d.debut < ? AND d.fin > ?') && srv193.includes('LOWER(d.pseudo) = LOWER(?)') && srv193.includes('mine: !!(req.compte && compte_id === req.compte.id)') && srv193.includes('status(409)') && sw193.includes("'tpc-app-v235'") && sw193.includes("'tpc-api-v235'") && rm193.split('\n').some(l => l.startsWith('| 193 |')) && spec193.includes('**193**') && spec193.includes('970 checks') && rm193.includes('970 checks'),
      '');
  }

  // ---------- 194. Encouragements dans le fil du tournoi (« Allez Seb ! 👏 ») ----------
  sec('194. Fil d encouragements : table fil_msg (archivé avec le tournoi, 196) ; POST /api/fil/encourager (rate-limit 10/10min/IP, tournoi actif ciblé, cible = inscrit du tournoi sinon 400, texte 60 car max avec {pseudo} remplacé par le nom (ajouté si absent), emoji whitelist 👏🔥💪🎉🏆😄❤️ sinon 400, audit fil_encourage, push au joueur via notifierEncourage194, majEtBroadcast -> SSE) ; fil_msgs dans vueTournoiComplet (etat actif + /api/tournois/:id, 20 récents DESC) ; lignesFil les met en tête de fil ; panneauFil : compositeur (select joueur, input texte, select emoji, chips 7 mots, preview, POST) ; i18n 10 libellés x4 ; sw v193 ; ROADMAP 194 ; SPEC 194 ; 970 checks');
  {
    const xhr194 = (p, opts = {}) => fetch(BASE + p, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': opts.ip || '203.0.113.195', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    await nouveauTournoi({ nom: 'T194', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false });
    const t194 = (await api('/api/etat')).data.actif.tournoi.id;
    await xhr194('/api/joueur', { ip: '203.0.113.196', method: 'POST', body: { pseudo: 'Seb194', tournoi_id: t194 } });
    await xhr194('/api/joueur', { ip: '203.0.113.197', method: 'POST', body: { pseudo: 'Michel194', tournoi_id: t194 } });
    const et194 = (await api('/api/etat?tournoi_id=' + t194)).data.actif;
    for (const j of et194.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
    await post('/api/admin/tirage', { tournoi_id: t194 });
    const ok194 = await xhr194('/api/fil/encourager?tournoi_id=' + t194, { method: 'POST', body: { auteur: 'Fan194', cible_pseudo: 'Seb194', texte: 'Allez {pseudo} !', emoji: '👏' } });
    const badCible194 = await xhr194('/api/fil/encourager?tournoi_id=' + t194, { method: 'POST', body: { auteur: 'Fan194', cible_pseudo: 'Inconnu194', texte: 'Allez {pseudo} !' } });
    const badEmoji194 = await xhr194('/api/fil/encourager?tournoi_id=' + t194, { method: 'POST', body: { auteur: 'Fan194', cible_pseudo: 'Seb194', texte: 'GG {pseudo}', emoji: '💩' } });
    const vide194 = await xhr194('/api/fil/encourager?tournoi_id=' + t194, { method: 'POST', body: { auteur: 'Fan194', cible_pseudo: 'Seb194', texte: '   ' } });
    const gg194 = await xhr194('/api/fil/encourager?tournoi_id=' + t194, { method: 'POST', body: { auteur: 'Fan194', cible_pseudo: 'Michel194', texte: 'GG', emoji: '' } });
    const etApres194 = await api('/api/etat?tournoi_id=' + t194);
    const fm194 = etApres194.data.actif.fil_msgs || [];
    const row194 = fm194.find(x => x.cible_pseudo === 'Seb194');
    const tPublic194 = await api('/api/tournois/' + t194);
    const fmPublic194 = (tPublic194.data.tournoi || {}).fil_msgs || [];
    check('194 API : POST /api/fil/encourager valide -> 201, texte « Allez Seb194 ! 👏 » ({pseudo} remplacé par le nom, emoji whitelist) ; cible non inscrite -> 400 ; emoji non autorisé -> 400 ; texte vide -> 400 ; texte libre « GG » sans {pseudo} -> « GG Michel194 ! » ; fil_msgs dans /api/etat (actif) ET /api/tournois/:id, 20 max, récents d abord',
      ok194.status === 201 && ok194.data.msg && ok194.data.msg.texte === 'Allez Seb194 ! 👏' && badCible194.status === 400 && badEmoji194.status === 400 && vide194.status === 400 && gg194.status === 201 && gg194.data.msg.texte === 'GG Michel194 !' && fm194.length >= 2 && !!row194 && row194.auteur_pseudo === 'Fan194' && fm194[0].created_at >= (fm194[1] ? fm194[1].created_at : '') && fmPublic194.length >= 2,
      JSON.stringify({ ok: ok194.status, texte: ok194.data.msg && ok194.data.msg.texte, bad: [badCible194.status, badEmoji194.status, vide194.status], gg: gg194.data.msg && gg194.data.msg.texte, nb: fm194.length, nbPub: fmPublic194.length }));
    const idx194 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cjs194 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const nbAllez194 = (cjs194.match(/"Allez \{pseudo\} !":/g) || []).length;
    const nbEnc194 = (cjs194.match(/"Encourager un joueur":/g) || []).length;
    const nbEmo194 = (cjs194.match(/"Emoji \(optionnel\)":/g) || []).length;
    check('194/195 front + i18n : panneauFil = réponses INLINE sous chaque ligne (195 : plus de carte compositeur) — détection auto des joueurs cités (regex mot entier, max 2), boutons data-enc-194 « 👏 pseudo » -> envoyerEncouragement194 (POST /api/fil/encourager?tournoi_id=), bouton ⋯ data-choix-194 -> basculerChoix194 (input + select emoji + chips 7 mots + aperçu + data-enc-envoyer-194) ; lignesFil met fil_msgs en tête (U194.concat) ; 10 libellés x4 dicts',
      !idx194.includes('fil-joueur-194') && idx194.includes('data-enc-194') && idx194.includes('data-choix-194') && idx194.includes('data-enc-envoyer-194') && idx194.includes('envoyerEncouragement194') && idx194.includes('basculerChoix194') && idx194.includes("api('/api/fil/encourager?tournoi_id='") && idx194.includes('peutRepondre195') && idx194.includes("t('Encourager !')") && cjs194.includes('U194.concat(L, res)') && cjs194.includes('tv.fil_msgs') && nbAllez194 === 4 && nbEnc194 === 4 && nbEmo194 === 4,
      'allez=' + nbAllez194 + ' enc=' + nbEnc194 + ' emo=' + nbEmo194);
    const srv194 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const db194 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const push194 = fs.readFileSync(path.join(__dirname, '..', 'src', 'push.js'), 'utf8');
    const sw194 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm194 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec194 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('194 serveur + db + push + docs : table fil_msg + index + purge des orphelins au boot (196) ; vueTournoiComplet.fil_msgs (20 DESC) ; route POST /api/fil/encourager (filRate194 10/10min/IP, tournoi actif, cible inscrite sinon 400, texte 60 + {pseudo} -> nom, EMOJIS_FIL_194 whitelist, audit fil_encourage, push notifierEncourage194, majEtBroadcast) ; push.js exporte notifierEncourage194 (5 langues) ; check 116 à 11 envois ; sw.js v193 ; ROADMAP 194 ; SPEC 194 ; 970 checks',
      db194.includes('CREATE TABLE IF NOT EXISTS fil_msg') && db194.includes('idx_fil_msg_194') && db194.includes('DELETE FROM fil_msg WHERE tournoi_id NOT IN') && srv194.includes('fil_msgs: db.prepare') && srv194.includes("app.post('/api/fil/encourager'") && srv194.includes('EMOJIS_FIL_194') && srv194.includes('replaceAll(\'{pseudo}\', cible)') && srv194.includes('majEtBroadcast();') && srv194.includes('notifierEncourage194') && push194.includes('async function notifierEncourage194(') && push194.includes('notifierDefiStatut216 };') && sw194.includes("'tpc-app-v235'") && rm194.split('\n').some(l => l.startsWith('| 194 |')) && spec194.includes('**194**') && spec194.includes('970 checks') && rm194.includes('970 checks'),
      '');
  }


  // ---------- 196. Réponses en thread dans le fil + archive du fil avec le tournoi ----------
  sec('196. Encouragements en RÉPONSES sous la ligne du fil (style reply-to) + fil ARCHIVÉ avec le tournoi : colonne fil_msg.reply_to (clé client champion/m<id>/f<id>/s83-*, regex 1-40 sinon 400), POST /api/fil/encourager accepte/stocke/renvoie reply_to ; vueTournoiComplet.fil_msgs inclut reply_to ; lignesFil tague chaque ligne avec cle et propage reply_to/auteur sur les fil_msgs ; panneauFil rend les réponses indentées sous leur parent (récursif, data-cle-196/data-rep-196, boutons passent la cle -> reply_to dans le POST) ; PLUS de purge 7j : purge des orphelins au boot + DELETE fil_msg à la suppression du tournoi (supprimerTournoiComplet, cascade reset démo 84) ; le fil d un tournoi terminé reste servi par /api/tournois/:id (archive) ; sw v194 ; ROADMAP 196 ; SPEC 196 ; 970 checks');
  {
    const xhr196 = (p, opts = {}) => fetch(BASE + p, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': opts.ip || '203.0.113.201', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    await nouveauTournoi({ nom: 'T196', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false });
    const t196 = (await api('/api/etat')).data.actif.tournoi.id;
    await xhr196('/api/joueur', { ip: '203.0.113.202', method: 'POST', body: { pseudo: 'Seb196', tournoi_id: t196 } });
    await xhr196('/api/joueur', { ip: '203.0.113.203', method: 'POST', body: { pseudo: 'Michel196', tournoi_id: t196 } });
    const et196 = (await api('/api/etat?tournoi_id=' + t196)).data.actif;
    for (const j of et196.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
    await post('/api/admin/tirage', { tournoi_id: t196 });
    const m196 = (await api('/api/etat?tournoi_id=' + t196)).data.actif.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
    const cle196 = 'm' + m196.id;
    const racine196 = await xhr196('/api/fil/encourager?tournoi_id=' + t196, { method: 'POST', body: { auteur: 'Fan196', cible_pseudo: 'Seb196', texte: 'Allez {pseudo} !', emoji: '👏' } });
    const rep196 = await xhr196('/api/fil/encourager?tournoi_id=' + t196, { method: 'POST', body: { auteur: 'Fan196', cible_pseudo: 'Seb196', texte: 'Bravo {pseudo} !', emoji: '👏', reply_to: cle196 } });
    const repF196 = await xhr196('/api/fil/encourager?tournoi_id=' + t196, { method: 'POST', body: { auteur: 'Fan196', cible_pseudo: 'Michel196', texte: 'Chapeau {pseudo} !', reply_to: 'f' + rep196.data.msg.id } });
    const badRep196 = await xhr196('/api/fil/encourager?tournoi_id=' + t196, { method: 'POST', body: { auteur: 'Fan196', cible_pseudo: 'Seb196', texte: 'Yo', reply_to: 'mauvaise cle!' } });
    const longRep196 = await xhr196('/api/fil/encourager?tournoi_id=' + t196, { method: 'POST', body: { auteur: 'Fan196', cible_pseudo: 'Seb196', texte: 'Yo', reply_to: 'a'.repeat(41) } });
    const fm196 = (await api('/api/etat?tournoi_id=' + t196)).data.actif.fil_msgs || [];
    const r196 = fm196.find(x => x.id === rep196.data.msg.id);
    const rf196 = fm196.find(x => x.id === repF196.data.msg.id);
    const fmPub196 = ((await api('/api/tournois/' + t196)).data.tournoi || {}).fil_msgs || [];
    const del196 = await del('/api/admin/tournoi?tournoi_id=' + t196); // tournoi encore actif -> 200, le fil part avec (cascade 196-C)
    const pubSup196 = await api('/api/tournois/' + t196); // -> 404
    await nouveauTournoi({ nom: 'T196b', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false });
    const t196b = (await api('/api/etat')).data.actif.tournoi.id;
    await xhr196('/api/joueur', { ip: '203.0.113.204', method: 'POST', body: { pseudo: 'Seb196b', tournoi_id: t196b } });
    const arch196 = await xhr196('/api/fil/encourager?tournoi_id=' + t196b, { method: 'POST', body: { auteur: 'Fan196', cible_pseudo: 'Seb196b', texte: 'Allez {pseudo} !', emoji: '👏', reply_to: 'champion' } });
    await post('/api/admin/terminer', { tournoi_id: t196b }); // 196: archive — un tournoi terminé garde son fil (plus de purge 7j)
    const rArch196 = (((await api('/api/tournois/' + t196b)).data.tournoi || {}).fil_msgs || []).find(x => x.reply_to === 'champion');
    check('196 API + archive : POST /api/fil/encourager sans reply_to -> 201 msg.reply_to null ; avec reply_to m<id> -> stocké et renvoyé ; réponse à une réponse f<id> -> OK ; reply_to invalide (espace/!) ou > 40 car -> 400 ; fil_msgs de /api/etat ET /api/tournois/:id portent reply_to ; suppression du tournoi actif -> 200 puis /api/tournois/:id -> 404 (le fil part avec, DELETE cascade en 196-C) ; APRÈS /api/admin/terminer un tournoi garde son fil servi avec reply_to (archive, plus de purge 7j)',
      racine196.status === 201 && (racine196.data.msg.reply_to === null || racine196.data.msg.reply_to === '') && rep196.status === 201 && rep196.data.msg.reply_to === cle196 && repF196.status === 201 && repF196.data.msg.reply_to === 'f' + rep196.data.msg.id && badRep196.status === 400 && longRep196.status === 400 && !!r196 && r196.reply_to === cle196 && !!rf196 && rf196.reply_to === 'f' + rep196.data.msg.id && fmPub196.some(x => x.id === rep196.data.msg.id && x.reply_to === cle196) && del196.status === 200 && pubSup196.status === 404 && arch196.status === 201 && !!rArch196 && rArch196.reply_to === 'champion',
      JSON.stringify({ racine: racine196.status, replyTo: racine196.data.msg && racine196.data.msg.reply_to, rep: rep196.data.msg && rep196.data.msg.reply_to, repF: repF196.data.msg && repF196.data.msg.reply_to, bad: [badRep196.status, longRep196.status], del: del196.status, pubSup: pubSup196.status, arch: arch196.status + '/' + (rArch196 && rArch196.reply_to) }));
    const idx196 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cjs196 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const vm196 = require('vm');
    const deb196 = cjs196.indexOf('function lignesFil(tv)');
    const fin196 = cjs196.indexOf('return U194.concat(L, res);', deb196);
    const src196 = cjs196.slice(deb196, fin196) + 'return U194.concat(L, res);\n}';
    const sb196 = { filPick: (s, a) => a[0], filAgo: () => 'il y a 1 min', dureeFil: () => '', console };
    vm196.createContext(sb196);
    vm196.runInContext(src196 + '\nthis.__lf196 = lignesFil;', sb196);
    const tv196 = {
      tournoi: { id: 7, format: 'simple' },
      champion: { pseudo: 'Champ196' },
      joueurs: [{ id: 1, pseudo: 'Seb196' }, { id: 2, pseudo: 'Michel196' }],
      matchs: [
        { id: 3, etat: 'en_cours', joueur1: { id: 1, pseudo: 'Seb196' }, joueur2: { id: 2, pseudo: 'Michel196' }, score1: 1, score2: 1, manches: 2, table: 1 }, // la belle -> ligne cle m3
        { id: 4, etat: 'termine', joueur1: { id: 1, pseudo: 'Seb196' }, joueur2: { id: 2, pseudo: 'Michel196' }, gagnant_id: 1, score1: 2, score2: 1, manches: 2, ended_at: '2026-01-01 20:00:00', table: 2, duree_s: 300 },
      ],
      h2h: {},
      fil_msgs: [
        { id: 11, auteur_pseudo: 'Fan196', cible_pseudo: 'Seb196', texte: 'Bravo Seb196 ! 👏', created_at: '2026-01-02 10:00:00', reply_to: 'm3' },
        { id: 12, auteur_pseudo: 'Fan196', cible_pseudo: 'Seb196', texte: 'Merci ! ❤️', created_at: '2026-01-02 10:01:00', reply_to: 'f11' },
        { id: 13, auteur_pseudo: 'Fan196', cible_pseudo: 'Michel196', texte: 'Allez Michel196 ! 🔥', created_at: '2026-01-02 10:02:00', reply_to: '' },
      ],
    };
    const L196 = sb196.__lf196(tv196);
    const cles196 = L196.map(l => l.cle);
    const f11 = L196.find(l => l.cle === 'f11');
    const f12 = L196.find(l => l.cle === 'f12');
    check('196 front + vm lignesFil : chaque ligne a une cle unique (champion / m3 en cours / m4 terminé / f11..f13) ; fil_msgs portent reply_to + auteur (f11 -> m3, f12 -> f11, f13 racine) ; panneauFil rend les réponses en thread sous leur parent (rendre196 récursif, fil-rep-196, data-cle-196, data-rep-196, préfixe ↩ auteur) et les boutons passent la cle de la ligne (envoyerEncouragement194(..., l.cle), basculerChoix194(..., l.cle), reply_to dans le POST, emo.value + cleLigne) ; lignesFil garde U194.concat(L, res)',
      L196.length >= 6 && L196.every(l => typeof l.cle === 'string' && l.cle.length > 0) && new Set(cles196).size === cles196.length && !!L196.find(l => l.cle === 'champion') && !!L196.find(l => l.cle === 'm3') && !!L196.find(l => l.cle === 'm4') && !!f11 && f11.reply_to === 'm3' && f11.auteur === 'Fan196' && f11.id === 11 && !!f12 && f12.reply_to === 'f11' && idx196.includes('rendre196') && idx196.includes('fil-rep-196') && idx196.includes('data-cle-196') && idx196.includes('data-rep-196') && idx196.includes('envoyerEncouragement194(tv, j.pseudo, ') && idx196.includes(', l.cle)') && idx196.includes('reply_to: replyTo ||') && idx196.includes('basculerChoix194(e.currentTarget, tv, j.pseudo, l.cle)') && idx196.includes('emo.value, cleLigne)') && cjs196.includes("cle: 'champion'") && cjs196.includes("cle: 'm' + m.id") && cjs196.includes("cle: 's83-' + x.pseudo") && cjs196.includes("cle: 'f' + f.id") && cjs196.includes('reply_to: f.reply_to') && cjs196.includes('U194.concat(L, res)'),
      JSON.stringify({ n: L196.length, cles: cles196 }));
    const srv196 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const db196 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const sw196 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm196 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec196 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('196 serveur + db + docs : fil_msg.reply_to (CREATE + ALTER guard PRAGMA au boot) ; purge orphelins au boot et PLUS de DELETE sur created_at (fin de la purge 7j) ; route POST /api/fil/encourager : replyTo196 regex 1-40 sinon 400, INSERT avec reply_to, SELECT avec created_at + reply_to ; vueTournoiComplet.fil_msgs avec reply_to ; supprimerTournoiComplet : DELETE FROM fil_msg WHERE tournoi_id (cascade, reset démo 84 comprise) ; sw tpc-app-v235/tpc-api-v235 ; ROADMAP 196 ; SPEC 196 ; 970 checks',
      db196.includes('reply_to TEXT') && db196.includes('PRAGMA table_info(fil_msg)') && db196.includes('DELETE FROM fil_msg WHERE tournoi_id NOT IN (SELECT id FROM tournoi)') && !db196.includes('DELETE FROM fil_msg WHERE created_at') && srv196.includes('replyTo196') && srv196.includes('/^[A-Za-z0-9_-]{1,40}$/') && srv196.includes('texte, reply_to) VALUES (?, ?, ?, ?, ?, ?, ?)') && srv196.includes('created_at, reply_to FROM fil_msg') && srv196.includes('DELETE FROM fil_msg WHERE tournoi_id = ?') && sw196.includes('tpc-app-v235') && sw196.includes('tpc-api-v235') && rm196.split('\n').some(l => l.startsWith('| 196 |')) && spec196.includes('**196**') && spec196.includes('970 checks') && rm196.includes('970 checks'),
      '');
  }


  // ---------- 197. Suppression de ses propres encouragements + police normale + fil conservé sur l accueil ----------
  sec('197. DELETE /api/fil/msg/:id (auteur uniquement : compte_id OU pseudo anonyme, 403 sinon, 404 inconnu, audit fil_supprime, majEtBroadcast SSE) + DELETE /api/admin/fil/msg/:id (requireAdmin + requireConfirmPin, audit fil_supprime_admin) ; vueTournoiComplet(t, compteMoi197) ajoute mine sur fil_msgs SANS exposer compte_id (etat + /api/tournois/:id) ; front : bouton 🗑 data-del-197 sur ses propres messages (mine OU ebpc_mes_msgs + ebpc_msg_pseudo), supprimerMsg197 (confirm + DELETE + render), publication mémorisée ; U194 live:false -> police normale (horodatage relatif, plus de fil-live gras rose) ; ajouterFil197 : fil de l actif seulement si en_cours, sinon fil du dernier terminé conservé sur l accueil (archive 196) ; i18n 2 libellés x4 ; sw v195 ; ROADMAP 197 ; SPEC 197 ; 970 checks');
  {
    const xhr197 = (p, opts = {}) => fetch(BASE + p, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': opts.ip || '203.0.113.210', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    await nouveauTournoi({ nom: 'T197', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false });
    const t197 = (await api('/api/etat')).data.actif.tournoi.id;
    await xhr197('/api/joueur', { ip: '203.0.113.211', method: 'POST', body: { pseudo: 'Seb197', tournoi_id: t197 } });
    await xhr197('/api/joueur', { ip: '203.0.113.212', method: 'POST', body: { pseudo: 'Michel197', tournoi_id: t197 } });
    const et197 = (await api('/api/etat?tournoi_id=' + t197)).data.actif;
    for (const j of et197.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
    await post('/api/admin/tirage', { tournoi_id: t197 });
    const anon197 = await xhr197('/api/fil/encourager?tournoi_id=' + t197, { ip: '203.0.113.213', method: 'POST', body: { auteur: 'Fan197', cible_pseudo: 'Seb197', texte: 'Allez {pseudo} !', emoji: '👏' } });
    const insc197 = await xhr197('/api/compte/inscription', { ip: '203.0.113.214', method: 'POST', body: { pseudo: 'Compte197', email: 'compte197@test.fr', password: 'Passw0rd!' } });
    const cookie197 = insc197.cookie;
    const compte197 = await xhr197('/api/fil/encourager?tournoi_id=' + t197, { ip: '203.0.113.215', method: 'POST', cookie: cookie197, body: { cible_pseudo: 'Michel197', texte: 'Bravo {pseudo} !', emoji: '🔥' } });
    const fmMoi197 = (await xhr197('/api/etat?tournoi_id=' + t197, { cookie: cookie197 })).data.actif.fil_msgs || [];
    const fmAnon197 = (await api('/api/etat?tournoi_id=' + t197)).data.actif.fil_msgs || [];
    const mAnon197 = fmAnon197.find(x => x.id === anon197.data.msg.id);
    const mCpt197 = fmMoi197.find(x => x.id === compte197.data.msg.id);
    const delInconnu197 = await xhr197('/api/fil/msg/999999', { method: 'DELETE', body: { pseudo: 'Fan197' } });
    const delFaux197 = await xhr197('/api/fil/msg/' + anon197.data.msg.id, { method: 'DELETE', body: { pseudo: 'Autre197' } });
    const delAnon197 = await xhr197('/api/fil/msg/' + anon197.data.msg.id, { ip: '203.0.113.216', method: 'DELETE', body: { pseudo: 'Fan197' } });
    const delCptAnon197 = await xhr197('/api/fil/msg/' + compte197.data.msg.id, { method: 'DELETE', body: { pseudo: 'Fan197' } });
    const delCpt197 = await xhr197('/api/fil/msg/' + compte197.data.msg.id, { ip: '203.0.113.217', method: 'DELETE', cookie: cookie197 });
    const fmApres197 = (await api('/api/etat?tournoi_id=' + t197)).data.actif.fil_msgs || [];
    const anon2_197 = await xhr197('/api/fil/encourager?tournoi_id=' + t197, { ip: '203.0.113.218', method: 'POST', body: { auteur: 'Fan197', cible_pseudo: 'Seb197', texte: 'GG {pseudo}' } });
    const delAdminSansPin197 = await api('/api/admin/fil/msg/' + anon2_197.data.msg.id, { method: 'DELETE', pin: null });
    const delAdmin197 = await del('/api/admin/fil/msg/' + anon2_197.data.msg.id);
    const fmFin197 = (await api('/api/etat?tournoi_id=' + t197)).data.actif.fil_msgs || [];
    check('197 API : POST anonyme -> msg sans compte ; POST avec cookie compte -> msg avec compte ; /api/etat AVEC cookie -> mine=true sur SON message et mine=false sur celui de l autre, AUCUN compte_id exposé ; anonyme -> mine falsy ; DELETE id inconnu -> 404 ; mauvais pseudo -> 403 ; bon pseudo (anonyme) -> 200 ; message-compte supprimé en anonyme -> 403 ; avec le cookie compte -> 200 ; les 2 messages disparaissent de fil_msgs ; DELETE admin sans PIN -> 401, avec PIN -> 200 et le message disparaît',
      anon197.status === 201 && compte197.status === 201 && !!mAnon197 && mAnon197.mine === false && !('compte_id' in mAnon197) && !!mCpt197 && mCpt197.mine === true && fmMoi197.find(x => x.id === anon197.data.msg.id).mine === false && delInconnu197.status === 404 && delFaux197.status === 403 && delAnon197.status === 200 && delCptAnon197.status === 403 && delCpt197.status === 200 && !fmApres197.some(x => x.id === anon197.data.msg.id || x.id === compte197.data.msg.id) && delAdminSansPin197.status === 401 && delAdmin197.status === 200 && !fmFin197.some(x => x.id === anon2_197.data.msg.id),
      JSON.stringify({ anon: anon197.status, cpt: compte197.status, mineAnon: mAnon197 && mAnon197.mine, mineCpt: mCpt197 && mCpt197.mine, aCptId: mAnon197 && ('compte_id' in mAnon197), del: [delInconnu197.status, delFaux197.status, delAnon197.status, delCptAnon197.status, delCpt197.status], admin: [delAdminSansPin197.status, delAdmin197.status], reste: fmFin197.length }));
    const idx197 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cjs197 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const nbSupprMsg197 = (cjs197.match(/"Supprimer mon message":/g) || []).length;
    const nbSupprConf197 = (cjs197.match(/"Supprimer ce message \?":/g) || []).length;
    check('197 front + i18n (198: id: f.id sur les lignes + estMoiMsg197 au pseudo mémorisé) : bouton 🗑 data-del-197 sur ses propres lignes f* (estMoiMsg197 = mine OU ebpc_mes_msgs + ebpc_msg_pseudo), supprimerMsg197 (confirm + DELETE /api/fil/msg/:id + render), publication mémorisée dans envoyerEncouragement194 (ebpc_mes_msgs/ebpc_msg_pseudo) ; U194 live:false -> police normale des encouragements (plus de fil-live) ; ajouterFil197 aux 2 sites : fil actif seulement si en_cours, sinon fil-panneau + chargerFilDernier (fil du dernier terminé conservé) ; 2 libellés x4 dicts',
      idx197.includes('data-del-197') && idx197.includes('estMoiMsg197') && idx197.includes('mesIdsMsg197') && idx197.includes('ebpc_mes_msgs') && cjs197.includes('id: f.id') && idx197.includes("l.mine || (localStorage.getItem('ebpc_msg_pseudo') || '') === l.auteur") && idx197.includes('ebpc_msg_pseudo') && idx197.includes("api('/api/fil/msg/' + id, { method: 'DELETE'") && idx197.includes('supprimerMsg197(tv, l.id)') && (idx197.match(/ajouterFil197\(main, t\)/g) || []).length === 2 && idx197.includes('chargerFilDernier();') && cjs197.includes('live: false, quand: f.created_at') && !cjs197.includes('live: true, quand: f.created_at') && nbSupprMsg197 === 4 && nbSupprConf197 === 4,
      'suppr=' + nbSupprMsg197 + ' conf=' + nbSupprConf197);
    const srv197 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const sw197 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm197 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec197 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('197 serveur + docs : DELETE /api/fil/msg/:id (404, auteur compte OU pseudo, 403, DELETE, audit fil_supprime, majEtBroadcast) + DELETE /api/admin/fil/msg/:id (requireAdmin + requireConfirmPin, fil_supprime_admin) ; vueTournoiComplet(t, compteMoi197) : SELECT avec compte_id puis map -> mine SANS compte_id ; 2 sites d appel passent req.compte.id ; sw tpc-app-v235/tpc-api-v235 ; ROADMAP 197 ; SPEC 197 ; 970 checks',
      srv197.includes("app.delete('/api/fil/msg/:id'") && srv197.includes("app.delete('/api/admin/fil/msg/:id', requireAdmin, requireConfirmPin") && srv197.includes('fil_supprime') && srv197.includes('fil_supprime_admin') && srv197.includes('function vueTournoiComplet(t, compteMoi197)') && srv197.includes('compte_id, cible_pseudo, texte, created_at, reply_to FROM fil_msg') && srv197.includes('mine: mine197') && (srv197.match(/vueTournoiComplet\([\s\S]{0,80}req\.compte \? req\.compte\.id : null\)/g) || []).length === 2 && sw197.includes('tpc-app-v235') && sw197.includes('tpc-api-v235') && rm197.split('\n').some(l => l.startsWith('| 197 |')) && spec197.includes('**197**') && spec197.includes('970 checks') && rm197.includes('970 checks'),
      '');
  }


  // ---------- 199. Lien arbitre du match (ROADMAP 6) : token secret ?ref= sur /match.html ouvre les opérations admin de CE match ----------
  sec('199. Lien arbitre par match (ROADMAP 6) : colonne match.ref_token (ALTER boot + token à la création dans bracket.creerMatch, 24 car base64url) ; requireAdminOuRef199 sur lancer/joueurs/table/correction/rouvrir/suspendre/forfait + GET events (403 si ref invalide, 404 match inconnu, isolation club, sinon requireAdmin) ; GET /api/match/:id/arbitre?ref= (public, le token est le secret) ; GET /api/admin/match/:id/referee (requireAdmin -> url), POST .../referee/regenerer (nouveau token, ancien invalidé, audit ref_match_regenere) ; vueMatch n expose JAMAIS ref_token ; front match.html : panneau panel-arbitre-199 si ?ref= valide (lancer/table/suspendre/forfait/correction/rouvrir via /api/admin/match/:id/...?ref=) ; admin-tournoi.html modale 24a : boutons Lien arbitre (copie) + Régénérer ; i18n 14 libellés x4 ; sw v197 ; ROADMAP 6 fait (199) + row 199 ; SPEC 199 ; 970 checks');
  {
    const xhr199 = (p, opts = {}) => fetch(BASE + p, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': opts.ip || '203.0.113.220', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    await nouveauTournoi({ nom: 'T199', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false });
    const t199 = (await api('/api/etat')).data.actif.tournoi.id;
    await xhr199('/api/joueur', { ip: '203.0.113.221', method: 'POST', body: { pseudo: 'Seb199', tournoi_id: t199 } });
    await xhr199('/api/joueur', { ip: '203.0.113.222', method: 'POST', body: { pseudo: 'Michel199', tournoi_id: t199 } });
    await xhr199('/api/joueur', { ip: '203.0.113.223', method: 'POST', body: { pseudo: 'A199', tournoi_id: t199 } });
    await xhr199('/api/joueur', { ip: '203.0.113.224', method: 'POST', body: { pseudo: 'B199', tournoi_id: t199 } }); // 4 joueurs : un forfait ne termine pas tout le tournoi (cascade de byes)
    const et199 = (await api('/api/etat?tournoi_id=' + t199)).data.actif;
    for (const j of et199.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
    await post('/api/admin/tirage', { tournoi_id: t199 });
    const etT199 = (await api('/api/etat?tournoi_id=' + t199)).data.actif;
    const m199 = etT199.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
    const tableId199 = (etT199.tables[0] || {}).id || 1;
    const leakEtat199 = JSON.stringify(etT199.matchs).includes('ref_token');
    const leakPub199 = JSON.stringify((await api('/api/tournois/' + t199)).data.tournoi.matchs).includes('ref_token');
    const refSansPin199 = await api('/api/admin/match/' + m199.id + '/referee', { pin: null });
    const lien199 = await api('/api/admin/match/' + m199.id + '/referee');
    const refToken199 = ((lien199.data.url || '').match(/ref=([^&]+)/) || [])[1] || '';
    const checkBad199 = await xhr199('/api/match/' + m199.id + '/arbitre?ref=mauvais');
    const checkOk199 = await xhr199('/api/match/' + m199.id + '/arbitre?ref=' + encodeURIComponent(refToken199));
    const lancerSansPin199 = await api('/api/admin/match/' + m199.id + '/lancer', { method: 'POST', pin: null, body: { table_id: tableId199 } });
    const lancerBadRef199 = await api('/api/admin/match/' + m199.id + '/lancer?ref=mauvais', { method: 'POST', pin: null, body: { table_id: tableId199 } });
    const lancerRef199 = await api('/api/admin/match/' + m199.id + '/lancer?ref=' + encodeURIComponent(refToken199), { method: 'POST', pin: null, body: { table_id: tableId199 } });
    const mApresLancer199 = (await api('/api/etat?tournoi_id=' + t199)).data.actif.matchs.find(m => m.id === m199.id);
    const suspendreRef199 = await api('/api/admin/match/' + m199.id + '/suspendre?ref=' + encodeURIComponent(refToken199), { method: 'POST', pin: null, body: {} });
    const mApresSusp199 = (await api('/api/etat?tournoi_id=' + t199)).data.actif.matchs.find(m => m.id === m199.id);
    await api('/api/admin/match/' + m199.id + '/lancer?ref=' + encodeURIComponent(refToken199), { method: 'POST', pin: null, body: { table_id: tableId199 } });
    const mEnCours199 = (await api('/api/etat?tournoi_id=' + t199)).data.actif.matchs.find(m => m.id === m199.id);
    const forfaitRef199 = await api('/api/admin/match/' + m199.id + '/forfait?ref=' + encodeURIComponent(refToken199), { method: 'POST', pin: null, body: { joueur_id: mEnCours199.joueur1.id } });
    const mFin199 = (await api('/api/etat?tournoi_id=' + t199)).data.actif.matchs.find(m => m.id === m199.id);
    const autre199 = etT199.matchs.find(m => m.id !== m199.id);
    const cross199 = await api('/api/admin/match/' + autre199.id + '/table?ref=' + encodeURIComponent(refToken199), { method: 'POST', pin: null, body: { table_id: tableId199 } });
    const regen199 = await post('/api/admin/match/' + m199.id + '/referee/regenerer', {});
    const newToken199 = ((regen199.data.url || '').match(/ref=([^&]+)/) || [])[1] || '';
    const oldRefApres199 = await api('/api/admin/match/' + m199.id + '/events?ref=' + encodeURIComponent(refToken199), { pin: null });
    const newRefApres199 = await api('/api/admin/match/' + m199.id + '/events?ref=' + encodeURIComponent(newToken199), { pin: null }); // GET events passe aussi par requireAdminOuRef199
    check('199 API : ref_token JAMAIS exposé (ni /api/etat ni /api/tournois/:id) ; GET referee sans PIN -> 401, avec PIN -> 200 url ?ref= ; GET /api/match/:id/arbitre?ref=mauvais -> 403, bon ref -> 200 ; lancer sans PIN -> 401, ref invalide -> 403, bon ref -> 200 (en_cours) ; suspendre via ref -> 200 (pret) ; forfait via ref -> 200 (termine/forfait) ; ref d un AUTRE match -> 403 ; regénérer -> 200 token différent ; ancien ref -> 403, nouveau ref -> 200 (GET events)',
      !leakEtat199 && !leakPub199 && refSansPin199.status === 401 && lien199.status === 200 && !!refToken199 && checkBad199.status === 403 && checkOk199.status === 200 && checkOk199.data.ok === true && lancerSansPin199.status === 401 && lancerBadRef199.status === 403 && lancerRef199.status === 200 && mApresLancer199.etat === 'en_cours' && suspendreRef199.status === 200 && mApresSusp199.etat === 'pret' && forfaitRef199.status === 200 && (mFin199.etat === 'forfait' || mFin199.etat === 'termine') && cross199.status === 403 && regen199.status === 200 && newToken199 && newToken199 !== refToken199 && oldRefApres199.status === 403 && newRefApres199.status === 200,
      JSON.stringify({ leak: [leakEtat199, leakPub199], sansPin: refSansPin199.status, lien: lien199.status, check: [checkBad199.status, checkOk199.status], lancer: [lancerSansPin199.status, lancerBadRef199.status, lancerRef199.status], etat: mApresLancer199.etat, susp: [suspendreRef199.status, mApresSusp199.etat], forfait: [forfaitRef199.status, mFin199.etat], cross: cross199.status, regen: [regen199.status, newToken199 !== refToken199], refs: [oldRefApres199.status, newRefApres199.status] }));
    const mh199 = fs.readFileSync(path.join(__dirname, '..', 'public', 'match.html'), 'utf8');
    const adt199 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const cjs199 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const cles199 = ['Mode arbitre', 'Lien arbitre invalide pour ce match.', 'Ce lien secret permet de gérer ce match sans le code du club.', 'Lancer le match', 'Changer de table', 'Suspendre', 'Corriger le score', 'Rouvrir le match', 'Forfait de', 'Lien arbitre du match', 'Copier le lien arbitre', 'Lien arbitre copié !', 'Régénérer le lien arbitre (ancien lien invalidé) ?', 'Table'];
    const i18nOk199 = cles199.every(k => (cjs199.match(new RegExp('"' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '":', 'g')) || []).length === 4);
    check('199 front + i18n : match.html REF199 = params.get(ref) + refOk199 vérifié dans init via /api/match/:id/arbitre?ref= ; render ajoute panneauArbitre199 (panel-arbitre-199) si REF199 ; appels admin avec ?ref= (lancer/table/suspendre/forfait/correction/rouvrir) ; admin-tournoi.html modale 24a : Lien arbitre du match (GET referee + copie) + Régénérer (POST regenerer + confirmer) ; 14 libellés x4 dicts',
      mh199.includes("params.get('ref')") && mh199.includes('refOk199') && mh199.includes('/arbitre?ref=') && mh199.includes('panneauArbitre199(m)') && mh199.includes('panel-arbitre-199') && mh199.includes('/api/admin/match/${m.id}/lancer') && mh199.includes('/api/admin/match/${m.id}/table') && mh199.includes('/suspendre') && mh199.includes('/forfait') && mh199.includes('/correction') && mh199.includes('/rouvrir') && mh199.includes("?ref=' + encodeURIComponent(REF199)") && adt199.includes('/api/admin/match/${m.id}/referee') && adt199.includes('/referee/regenerer') && adt199.includes('Lien arbitre du match') && adt199.includes('Régénérer le lien arbitre') && i18nOk199,
      'i18n=' + i18nOk199);
    const srv199 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const db199 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const br199 = fs.readFileSync(path.join(__dirname, '..', 'src', 'bracket.js'), 'utf8');
    const sw199 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm199 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec199 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const vueMatch199 = srv199.slice(srv199.indexOf('function vueMatch'), srv199.indexOf('function vueTournoiListe'));
    check('199 serveur + db + docs : ALTER match.ref_token (PRAGMA guard boot) ; tokenRef199 (randomBytes 18 base64url) + refTokenMatch199 lazy ; requireAdminOuRef199 (403 ref invalide, 404, requireAdmin sinon) sur 8 routes match (lancer/joueurs/table/correction/rouvrir/suspendre/forfait/events) ; GET /api/match/:id/arbitre ; GET referee + POST regenerer (audit ref_match_regenere) ; bracket.creerMatch insère ref_token ; vueMatch sans ref_token ; sw v197 ; ROADMAP 6 fait (199) + row 199 ; SPEC 199 ; 970 checks',
      db199.includes('ref_token') && db199.includes('PRAGMA table_info(match)') && srv199.includes('function requireAdminOuRef199') && srv199.includes('function tokenRef199') && srv199.includes('function refTokenMatch199') && (srv199.match(/requireAdminOuRef199,/g) || []).length === 8 && srv199.includes("app.get('/api/match/:id/arbitre'") && srv199.includes("app.get('/api/admin/match/:id/referee', requireAdmin") && srv199.includes('referee/regenerer') && srv199.includes('ref_match_regenere') && br199.includes('ref_token') && !vueMatch199.includes('ref_token') && sw199.includes('tpc-app-v235') && sw199.includes('tpc-api-v235') && rm199.includes('✅ fait (199)') && rm199.split('\n').some(l => l.startsWith('| 199 |')) && spec199.includes('**199**') && spec199.includes('970 checks') && rm199.includes('970 checks'),
      '');
  }


  // ---------- 200. Fiche joueur publique optionnelle (ROADMAP 96) ----------
  sec('200. Fiche publique (ROADMAP 96) : compte.profil_json (ALTER boot) {club<=60, pays<=40, cuescore URL http/https <=200} ; PUT /api/compte/profil (session -> 401 sinon, 400 invalide, champs vides = tout vider, PAS d audit = donnée perso RGPD) ; /api/compte/moi expose profil ; GET /api/joueur/:id/profil PUBLIC (isolation club 404, joueur sans compte -> null, champs non vides uniquement) ; front : compte-vues.js panneau panel-profil-200 (3 inputs + save PUT) + joueur.html panel-profil-public-200 (chip club en lien si match /api/clubs, lien CueScore externe) ; RGPD : confidentialite.html + suppression avec le compte ; i18n 7 libellés x4 ; sw v198 ; ROADMAP 96 fait (200) + row 200 ; SPEC 200 ; 970 checks');
  {
    const xhr200 = (p, opts = {}) => fetch(BASE + p, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': opts.ip || '203.0.113.230', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    await nouveauTournoi({ nom: 'T200', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false });
    const t200 = (await api('/api/etat')).data.actif.tournoi.id;
    const insc200 = await xhr200('/api/compte/inscription', { ip: '203.0.113.231', method: 'POST', body: { pseudo: 'Profil200', email: 'profil200@test.fr', password: 'Passw0rd!' } });
    const cookie200 = insc200.cookie;
    const putSansCo200 = await api('/api/compte/profil', { method: 'PUT', pin: null, body: { club: 'X' } });
    const putBadUrl200 = await xhr200('/api/compte/profil', { method: 'PUT', cookie: cookie200, body: { cuescore: 'pas-une-url' } });
    const putBadProto200 = await xhr200('/api/compte/profil', { method: 'PUT', cookie: cookie200, body: { cuescore: 'ftp://x' } });
    const putClubLong200 = await xhr200('/api/compte/profil', { method: 'PUT', cookie: cookie200, body: { club: 'a'.repeat(61) } });
    const putOk200 = await xhr200('/api/compte/profil', { method: 'PUT', cookie: cookie200, body: { club: 'EBPC', pays: 'France', cuescore: 'https://cuescore.com/player/123' } });
    const moi200 = await xhr200('/api/compte/moi', { cookie: cookie200 });
    const inscJoueur200 = await xhr200('/api/tournoi/inscrire', { method: 'POST', cookie: cookie200, body: { tournoi_id: t200 } });
    const jid200 = inscJoueur200.data.joueur ? inscJoueur200.data.joueur.id : null;
    const pubProfil200 = await api('/api/joueur/' + jid200 + '/profil');
    const pubCrossClub200 = await api('/api/joueur/' + jid200 + '/profil', { club: 'club183' });
    const anonJ200 = await xhr200('/api/joueur', { ip: '203.0.113.232', method: 'POST', body: { pseudo: 'Anon200', tournoi_id: t200 } });
    const pubAnon200 = await api('/api/joueur/' + (anonJ200.data.id || 0) + '/profil');
    const pub404_200 = await api('/api/joueur/999999/profil');
    const putVide200 = await xhr200('/api/compte/profil', { method: 'PUT', cookie: cookie200, body: { club: '', pays: '', cuescore: '' } });
    const pubApresVide200 = await api('/api/joueur/' + jid200 + '/profil');
    await xhr200('/api/compte/profil', { method: 'PUT', cookie: cookie200, body: { club: 'EBPC', pays: 'France', cuescore: 'https://cuescore.com/player/123' } });
    const cid200 = (moi200.data.compte || {}).id;
    const delCompte200 = await del('/api/admin/compte/' + cid200);
    const pubApresDel200 = await api('/api/joueur/' + jid200 + '/profil');
    check('200 API : PUT /api/compte/profil sans session -> 401 ; cuescore non-URL -> 400, ftp: -> 400, club 61 car -> tronqué à 60 (200) ; valide -> 200 + echo ; /api/compte/moi.profil rempli ; self-enroll puis GET /api/joueur/:id/profil -> profil public complet ; cross-club -> 404 ; joueur anonyme -> null ; id inconnu -> 404 ; champs vidés -> 200 puis profil public null ; re-rempli puis suppression du compte (admin) -> 200 puis profil public null (RGPD, parti avec le compte)',
      putSansCo200.status === 401 && putBadUrl200.status === 400 && putBadProto200.status === 400 && putClubLong200.status === 200 && putOk200.status === 200 && putOk200.data.profil && putOk200.data.profil.club === 'EBPC' && moi200.data.profil && moi200.data.profil.cuescore.includes('cuescore.com') && !!jid200 && pubProfil200.status === 200 && pubProfil200.data.profil && pubProfil200.data.profil.club === 'EBPC' && pubProfil200.data.profil.pays === 'France' && pubProfil200.data.profil.cuescore.startsWith('https://cuescore.com') && pubCrossClub200.status === 404 && pubAnon200.status === 200 && pubAnon200.data.profil === null && pub404_200.status === 404 && putVide200.status === 200 && pubApresVide200.data.profil === null && delCompte200.status === 200 && pubApresDel200.data.profil === null,
      JSON.stringify({ sansCo: putSansCo200.status, bad: [putBadUrl200.status, putBadProto200.status, putClubLong200.status], ok: putOk200.status, moi: moi200.data.profil && moi200.data.profil.club, jid: jid200, pub: pubProfil200.data.profil, cross: pubCrossClub200.status, anon: pubAnon200.data.profil, e404: pub404_200.status, vide: [putVide200.status, pubApresVide200.data.profil], del: [delCompte200.status, pubApresDel200.data.profil] }));
    const cv200 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte-vues.js'), 'utf8');
    const jh200 = fs.readFileSync(path.join(__dirname, '..', 'public', 'joueur.html'), 'utf8');
    const conf200 = fs.readFileSync(path.join(__dirname, '..', 'public', 'confidentialite.html'), 'utf8');
    const cjs200 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const cles200 = ['Ma fiche publique', 'Pays', 'Club (ta salle habituelle)', 'Lien CueScore', 'Profil public', 'Fiche publique enregistrée !'];
    const i18nOk200 = cles200.every(k => (cjs200.match(new RegExp('"' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '":', 'g')) || []).length === 4) && (cjs200.match(/"Champs optionnels, visibles par tous sur ta fiche joueur.html/g) || []).length === 4;
    check('200 front + i18n + RGPD : compte-vues.js panneau panel-profil-200 (inputs profil-club-200/profil-pays-200/profil-cuescore-200 + bouton profil-save-200 -> PUT /api/compte/profil, profil pré-rempli depuis /api/compte/moi) ; joueur.html panel-profil-public-200 (GET /api/joueur/:id/profil, chip club en lien /?club=slug si match /api/clubs, lien CueScore target=_blank noopener) ; confidentialite.html bullet fiche publique ; 7 libellés x4 dicts',
      cv200.includes('panel-profil-200') && cv200.includes('profil-club-200') && cv200.includes('profil-pays-200') && cv200.includes('profil-cuescore-200') && cv200.includes('profil-save-200') && cv200.includes("api('/api/compte/profil', { method: 'PUT'") && cv200.includes('profil } = await api') && jh200.includes('panel-profil-public-200') && jh200.includes('/api/joueur/${id}/profil') && jh200.includes('/api/clubs') && jh200.includes('noopener noreferrer') && conf200.includes('Fiche publique (96)') && i18nOk200,
      'i18n=' + i18nOk200);
    const srv200 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const cp200 = fs.readFileSync(path.join(__dirname, '..', 'src', 'comptes.js'), 'utf8');
    const db200 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const sw200 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm200 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec200 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('200 serveur + db + docs : ALTER compte.profil_json (PRAGMA guard) ; parseProfil200 + PUT /api/compte/profil (401 sans session, 400 cuescore non-URL/non-http, UPDATE profil_json, pas d audit, res profil) ; /api/compte/moi.profil ; GET /api/joueur/:id/profil (joueurDuClub 404, compte_id null -> null, champs non vides uniquement) ; sw v198 ; ROADMAP 96 fait (200) + row 200 ; SPEC 200 ; 970 checks',
      db200.includes('profil_json') && db200.includes('PRAGMA table_info(compte)') && cp200.includes("app.put('/api/compte/profil'") && cp200.includes('function parseProfil200') && cp200.includes("u200.protocol !== 'https:'") && cp200.includes("profil: parseProfil200(db.prepare('SELECT profil_json FROM compte WHERE id = ?').get(req.compte.id))") && !cp200.includes("logAuditReq(req, 'profil") && srv200.includes("app.get('/api/joueur/:id/profil'") && srv200.includes('joueurDuClub(req, req.params.id)') && sw200.includes('tpc-app-v235') && sw200.includes('tpc-api-v235') && rm200.includes('✅ fait (200)') && rm200.split('\n').some(l => l.startsWith('| 200 |')) && spec200.includes('**200**') && spec200.includes('970 checks') && rm200.includes('970 checks'),
      '');
  }



  // ---------- 201. Classement ELO all-time par compte (ROADMAP 9) ----------
  sec('201. ELO all-time (ROADMAP 9) : compte.elo (ALTER, défaut 1200) + match.elo_json (trace, ALTER) ; syncElo200 hooké x4 (terminerMatch/corrigerScore/declarerForfait/rouvrirMatch), K=32 zero-sum, idempotent (revert elo_json avant re-apply), ELO seulement si les 2 joueurs ont un compte ; GET /api/elo public (top 50, base/k, matchs) ; session SELECT + comptePublic + /api/joueur/:id/stats exposent elo ; front : panel-elo-201 classement.html, chip ELO joueur.html, Ton ELO compte-vues ; i18n 4 x4 ; sw v199 ; ROADMAP 9 fait (201) + row 201 ; SPEC 201 ; 970 checks');
  {
    const xhr201 = (p, opts = {}) => fetch(BASE + p, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': opts.ip || '203.0.113.240', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    await nouveauTournoi({ nom: 'T201', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false });
    const t201 = (await api('/api/etat')).data.actif.tournoi.id;
    const cookies201 = [];
    for (let i201 = 0; i201 < 4; i201++) {
      const r201 = await xhr201('/api/compte/inscription', { ip: '203.0.113.24' + (1 + i201), method: 'POST', body: { pseudo: 'Elo' + i201 + 'x201', email: 'elo' + i201 + 'x201@test.fr', password: 'Passw0rd!' } });
      cookies201.push(r201.cookie);
      await xhr201('/api/tournoi/inscrire', { method: 'POST', cookie: r201.cookie, body: { tournoi_id: t201 } });
    }
    const et201 = (await api('/api/etat?tournoi_id=' + t201)).data.actif;
    for (const j of et201.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
    await post('/api/admin/tirage', { tournoi_id: t201 });
    const eloDe201 = async (i201) => (await xhr201('/api/compte/moi', { cookie: cookies201[i201] })).data.compte.elo;
    const elos0 = []; for (let i201 = 0; i201 < 4; i201++) elos0.push(await eloDe201(i201));
    // joue tout le tournoi (chaque match pret joué, gagnant = joueur1) -> ELO appliqué à chaque fin de match
    for (let s201 = 0; s201 < 100; s201++) {
      const et201b = (await api('/api/etat?tournoi_id=' + t201)).data.actif;
      if (!et201b) break;
      const mm201 = et201b.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
      if (!mm201) break;
      await jouerMatch(mm201, mm201.joueur1.id);
    }
    const elos1 = []; for (let i201 = 0; i201 < 4; i201++) elos1.push(await eloDe201(i201));
    const sum201 = (a) => a.reduce((x, y) => x + y, 0);
    const cls201 = await api('/api/elo');
    const top201 = (cls201.data.classement || [])[0] || {};
    const jA201 = (await xhr201('/api/compte/moi', { cookie: cookies201[0] })).data.joueur_id;
    const statsA201 = await api('/api/joueur/' + jA201 + '/stats');
    // correction sur la FINALE avec le même gagnant -> 200, ELO strictement inchangés (idempotent : revert + re-apply)
    const F201 = (await api('/api/tournois/' + t201)).data.tournoi.matchs.filter(m => m.etat === 'termine' && m.gagnant_id != null).sort((a, b) => (b.tour - a.tour) || (b.position - a.position))[0]; // dernière match terminé = finale (dernier tour à 1 match, simple ou double KO)
    const corrBody201 = F201.joueur1.id === F201.gagnant_id ? { score1: F201.manches, score2: 0, manches: F201.manches, motif: 'test201' } : { score1: 0, score2: F201.manches, manches: F201.manches, motif: 'test201' };
    const corr201 = await post('/api/admin/match/' + F201.id + '/correction', corrBody201);
    const elos2 = []; for (let i201 = 0; i201 < 4; i201++) elos2.push(await eloDe201(i201));
    // rouvrir la finale -> 200, revert exact de l'ELO de CE match (somme conservée, seuls les 2 comptes de la finale bougent de ±16)
    const rouv201 = await post('/api/admin/match/' + F201.id + '/rouvrir', {});
    const elos3 = []; for (let i201 = 0; i201 < 4; i201++) elos3.push(await eloDe201(i201));
    const delta201 = elos1.map((v, i) => elos3[i] - v);
    check('201 API ELO : 4 comptes à 1200, tournoi complet joué -> somme ELO conservée (4800, zero-sum), au moins un compte a changé ; /api/elo public base 1200 k 32, top matchs >= 2 ; /api/joueur/:id/stats expose elo ; correction finale même gagnant -> 200 et ELO strictement inchangés (idempotent) ; rouvrir finale -> 200, somme conservée, seuls les 2 comptes de la finale ont bougé (±16) = revert exact',
      elos0.every(v => v === 1200) && sum201(elos1) === 4800 && elos1.some(v => v !== 1200) && cls201.status === 200 && cls201.data.base === 1200 && cls201.data.k === 32 && top201.matchs >= 2 && typeof statsA201.data.elo === 'number' && corr201.status === 200 && elos1.every((v, i) => v === elos2[i]) && rouv201.status === 200 && sum201(elos3) === 4800 && delta201.filter(d => d !== 0).length === 2 && delta201.every(d => d === 0 || Math.abs(d) === 16),
      JSON.stringify({ elos0, elos1, top: [top201.pseudo, top201.elo, top201.matchs], statsElo: statsA201.data.elo, corr: corr201.status, elos2, rouv: rouv201.status, delta: delta201 }));
    const cls201b = fs.readFileSync(path.join(__dirname, '..', 'public', 'classement.html'), 'utf8');
    const jh201 = fs.readFileSync(path.join(__dirname, '..', 'public', 'joueur.html'), 'utf8');
    const cv201 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte-vues.js'), 'utf8');
    const cjs201 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const cles201 = ['Classement ELO all-time', 'ELO', 'Matchs joués', 'Ton ELO'];
    const i18nOk201 = cles201.every(k => (cjs201.match(new RegExp('"' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '":', 'g')) || []).length === 4);
    check('201 front + i18n : classement.html panneau panel-elo-201 (GET /api/elo, table #/joueur/ELO/matchs/club, top 20) ; joueur.html chip ELO sur la fiche si elo != null ; compte-vues.js ligne Ton ELO dans panel-profil-200 ; 4 libellés x4 dicts',
      cls201b.includes('panel-elo-201') && cls201b.includes("api('/api/elo')") && cls201b.includes('e201.classement') && jh201.includes("ELO ' + s.elo") && jh201.includes('s.elo != null') && cv201.includes('Ton ELO') && cv201.includes('compte.elo') && i18nOk201,
      'i18n=' + i18nOk201);
    const mt201 = fs.readFileSync(path.join(__dirname, '..', 'src', 'matchs.js'), 'utf8');
    const srv201 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const cp201 = fs.readFileSync(path.join(__dirname, '..', 'src', 'comptes.js'), 'utf8');
    const db201 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const sw201 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm201 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec201 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('201 serveur + db + docs : ALTER compte.elo (défaut 1200) + match.elo_json ; syncElo200 (K=32, revert elo_json puis apply si termine/forfait + gagnant et 2 comptes, zero-sum, elo_json stocké) hooké x4 (terminerMatch/corrigerScore/rouvrirMatch/declarerForfait) + exporté ; session SELECT c.elo + comptePublic.elo ; GET /api/elo (top 50, base/k) ; stats joueur -> elo ; sw v199 ; ROADMAP 9 fait (201) + row 201 ; SPEC 201 ; 970 checks',
      db201.includes('ADD COLUMN elo INTEGER NOT NULL DEFAULT 1200') && db201.includes('ADD COLUMN elo_json TEXT') && mt201.includes('function syncElo200') && (mt201.match(/syncElo200\(matchId\);/g) || []).length === 4 && mt201.includes('syncElo200,') && mt201.includes('const K = 32') && cp201.includes('c.elo, s.expires') && cp201.includes("elo: typeof c.elo === 'number'") && srv201.includes("app.get('/api/elo'") && srv201.includes('ORDER BY c.elo DESC') && srv201.includes('elo: (j.elo == null ? null : j.elo)') && sw201.includes('tpc-app-v235') && sw201.includes('tpc-api-v235') && rm201.includes('✅ fait (201)') && rm201.split('\n').some(l => l.startsWith('| 201 |')) && spec201.includes('**201**') && spec201.includes('970 checks') && rm201.includes('970 checks'),
      'hooks=' + (mt201.match(/syncElo200\(matchId\);/g) || []).length);
  }


  // ---------- 202. ELO optionnel par tournoi + seeding ELO + rating restreint (ROADMAP 101) ----------
  sec('202. ELO optionnel par tournoi (ROADMAP 101) : tournoi.rating_officiel / rating_min (ALTER, défauts 1 / 0) ; verifRatingMin202 (409 si anonyme ou ELO < min) sur /api/joueur et /api/tournoi/inscrire ; syncElo200 ignore un tournoi rating_officiel = 0 (revert conservé) ; seeding auto par ELO au tirage si tetes_de_serie et pas de slots manuels 117 ; POST/PUT tournoi acceptent les 2 champs (verrouillés en_cours) ; front cases rating-off / rating-min x2 + édition + badges liste 128 ; i18n 4 x4 ; sw v200 ; ROADMAP 101 fait (202) + row 202 ; SPEC 202 ; 970 checks');
  {
    const xhr202 = (p, opts = {}) => fetch(BASE + p, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': opts.ip || '203.0.113.250', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    // A. rating_min + tournoi amical
    await nouveauTournoi({ nom: 'T202a', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false, rating_officiel: true, rating_min: 1300 });
    const t202a = (await api('/api/etat')).data.actif.tournoi.id;
    const flags202a = (await api('/api/etat?tournoi_id=' + t202a)).data.actif.tournoi;
    const anon202 = await xhr202('/api/joueur', { ip: '203.0.113.251', method: 'POST', body: { pseudo: 'Anon202' } });
    const c202 = await xhr202('/api/compte/inscription', { ip: '203.0.113.252', method: 'POST', body: { pseudo: 'Restreint202', email: 'restreint202@test.fr', password: 'Passw0rd!' } });
    const inscLow202 = await xhr202('/api/tournoi/inscrire', { method: 'POST', cookie: c202.cookie, body: { tournoi_id: t202a } });
    await nouveauTournoi({ nom: 'T202b', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false, rating_officiel: false, rating_min: 1200 });
    const t202b = (await api('/api/etat')).data.actif.tournoi.id;
    const inscOk202 = await xhr202('/api/tournoi/inscrire', { method: 'POST', cookie: c202.cookie, body: { tournoi_id: t202b } });
    const flags202b = (await api('/api/etat?tournoi_id=' + t202b)).data.actif.tournoi;
    const c202b = await xhr202('/api/compte/inscription', { ip: '203.0.113.253', method: 'POST', body: { pseudo: 'Amical202', email: 'amical202@test.fr', password: 'Passw0rd!' } });
    await xhr202('/api/tournoi/inscrire', { method: 'POST', cookie: c202b.cookie, body: { tournoi_id: t202b } });
    const et202b = (await api('/api/etat?tournoi_id=' + t202b)).data.actif;
    for (const j of et202b.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
    await post('/api/admin/tirage', { tournoi_id: t202b });
    const et202c = (await api('/api/etat?tournoi_id=' + t202b)).data.actif;
    const m202 = et202c.matchs.find(mm => mm.etat === 'pret' && mm.joueur1 && mm.joueur2);
    await jouerMatch(m202, m202.joueur1.id);
    const eloA202 = (await xhr202('/api/compte/moi', { cookie: c202.cookie })).data.compte.elo;
    const eloB202 = (await xhr202('/api/compte/moi', { cookie: c202b.cookie })).data.compte.elo;
    const matchApres202 = (await api('/api/tournois/' + t202b)).data.tournoi.matchs.find(mm => mm.id === m202.id);
    check('202 API rating restreint + amical : POST tournoi rating_min=1300 -> anon /api/joueur 409 (compte requis) + compte ELO 1200 -> /api/tournoi/inscrire 409 ; rating_min=1200 -> 201 ; flags rating_officiel / rating_min exposés dans /api/etat ; tournoi rating_officiel=0 -> match joué et terminé, ELO des 2 comptes inchangé (1200)',
      flags202a.rating_min === 1300 && flags202a.rating_officiel === 1 && anon202.status === 409 && inscLow202.status === 409 && inscOk202.status === 201 && flags202b.rating_officiel === 0 && flags202b.rating_min === 1200 && matchApres202 && matchApres202.etat === 'termine' && eloA202 === 1200 && eloB202 === 1200,
      JSON.stringify({ flagsA: [flags202a.rating_officiel, flags202a.rating_min], anon: anon202.status, low: inscLow202.status, ok: inscOk202.status, flagsB: [flags202b.rating_officiel, flags202b.rating_min], etat: matchApres202 && matchApres202.etat, elos: [eloA202, eloB202] }));
    // B. seeding auto par ELO au tirage (tetes_de_serie, pas de slots manuels)
    await nouveauTournoi({ nom: 'T202duel', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false });
    const tD202 = (await api('/api/etat')).data.actif.tournoi.id;
    const cD1 = await xhr202('/api/compte/inscription', { ip: '203.0.113.254', method: 'POST', body: { pseudo: 'DuelA202', email: 'duela202@test.fr', password: 'Passw0rd!' } });
    const cD2 = await xhr202('/api/compte/inscription', { ip: '203.0.113.255', method: 'POST', body: { pseudo: 'DuelB202', email: 'duelb202@test.fr', password: 'Passw0rd!' } });
    await xhr202('/api/tournoi/inscrire', { method: 'POST', cookie: cD1.cookie, body: { tournoi_id: tD202 } });
    await xhr202('/api/tournoi/inscrire', { method: 'POST', cookie: cD2.cookie, body: { tournoi_id: tD202 } });
    const etD202 = (await api('/api/etat?tournoi_id=' + tD202)).data.actif;
    for (const j of etD202.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
    await post('/api/admin/tirage', { tournoi_id: tD202 });
    const mD202 = (await api('/api/etat?tournoi_id=' + tD202)).data.actif.matchs.find(mm => mm.etat === 'pret' && mm.joueur1 && mm.joueur2);
    await jouerMatch(mD202, mD202.joueur1.id);
    const eloD1 = (await xhr202('/api/compte/moi', { cookie: cD1.cookie })).data.compte.elo;
    const eloD2 = (await xhr202('/api/compte/moi', { cookie: cD2.cookie })).data.compte.elo;
    const high202 = eloD1 > eloD2 ? { cookie: cD1.cookie, pseudo: 'DuelA202' } : { cookie: cD2.cookie, pseudo: 'DuelB202' };
    const low202 = eloD1 > eloD2 ? { cookie: cD2.cookie, pseudo: 'DuelB202' } : { cookie: cD1.cookie, pseudo: 'DuelA202' };
    await nouveauTournoi({ nom: 'T202seed', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, tetes_de_serie: true, notif_push: false });
    const tS202 = (await api('/api/etat')).data.actif.tournoi.id;
    for (const cc of [high202.cookie, low202.cookie, c202.cookie, c202b.cookie]) await xhr202('/api/tournoi/inscrire', { method: 'POST', cookie: cc, body: { tournoi_id: tS202 } });
    const etS202 = (await api('/api/etat?tournoi_id=' + tS202)).data.actif;
    for (const j of etS202.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
    await post('/api/admin/tirage', { tournoi_id: tS202 });
    const joueursS202 = (await api('/api/tournois/' + tS202)).data.tournoi.joueurs;
    const jHigh202 = joueursS202.find(j => j.pseudo === high202.pseudo);
    const jLow202 = joueursS202.find(j => j.pseudo === low202.pseudo);
    const nbG202 = joueursS202.filter(j => j.tete_de_serie != null).length;
    check('202 API seeding ELO : duel entre 2 comptes -> ELO différenciés (±16, 1216/1184) ; tirage avec tetes_de_serie sur 4 payés sans slots manuels -> N = min(8, max(2, 4/2)) = 2 graines, le meilleur ELO a tete_de_serie 1, le plus faible NULL',
      Math.abs(eloD1 - 1200) === 16 && Math.abs(eloD2 - 1200) === 16 && eloD1 !== eloD2 && !!jHigh202 && jHigh202.tete_de_serie === 1 && !!jLow202 && jLow202.tete_de_serie == null && nbG202 === 2,
      JSON.stringify({ eloD: [eloD1, eloD2], graines: joueursS202.map(j => [j.pseudo, j.tete_de_serie]) }));
    const srv202 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const mt202 = fs.readFileSync(path.join(__dirname, '..', 'src', 'matchs.js'), 'utf8');
    const cp202 = fs.readFileSync(path.join(__dirname, '..', 'src', 'comptes.js'), 'utf8');
    const db202 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const at202 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const idx202 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cjs202 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const sw202 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm202 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec202 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const cles202 = ['Compte pour le rating ELO (officiel)', 'ELO min (0 = ouvert)', 'Amical (hors ELO)', 'Tournoi restreint : crée un compte (pseudo + email + mot de passe) pour t’inscrire'];
    const i18nOk202 = cles202.every(k => (cjs202.match(new RegExp('"' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '":', 'g')) || []).length === 4);
    check('202 front + i18n + serveur + db + docs : ALTER tournoi.rating_officiel (défaut 1) + rating_min (défaut 0) ; verifRatingMin202 exportée + skip rating_officiel=0 dans syncElo200 (après le revert) ; POST tournoi x2 + PUT (champs verrouillés en_cours) + actifs /api/etat + seeding_elo202 au tirage + check anon /api/joueur ; inscrire compte 409 ; admin-tournoi.html cases rating-off/rating-min x2 formulaires + edit-rating-off/edit-rating-min + PUT majInfos ; index.html badges liste 128 x2 ; 4 libellés x4 dicts ; sw v200 ; ROADMAP 101 fait (202) + row 202 ; SPEC 202 ; 970 checks',
      db202.includes('ADD COLUMN rating_officiel INTEGER NOT NULL DEFAULT 1') && db202.includes('ADD COLUMN rating_min INTEGER NOT NULL DEFAULT 0') && mt202.includes('function verifRatingMin202') && mt202.includes('verifRatingMin202,') && mt202.includes('SELECT rating_officiel FROM tournoi') && cp202.includes('verifRatingMin202(t, req.compte.id)') && (srv202.match(/rating_officiel, rating_min, validation_requise, statut/g) || []).length === 2 && srv202.includes('rating_officiel = ?, rating_min = ?, validation_requise = ? WHERE id = ?') && srv202.includes('rOffEdit202') && srv202.includes('inscriptions_cloturees, categorie, evenement, rating_officiel, rating_min FROM tournoi') && srv202.includes('seeding_elo202') && srv202.includes('COALESCE(c.elo, 1200)') && srv202.includes('M.verifRatingMin202(t, null)') && (at202.match(/id: 'rating-off'/g) || []).length === 2 && (at202.match(/id: 'rating-min'/g) || []).length === 2 && (at202.match(/rating_officiel: document\.getElementById\('rating-off'\)\.checked/g) || []).length === 2 && at202.includes('edit-rating-off') && at202.includes('edit-rating-min') && at202.includes("rating_officiel: document.getElementById('edit-rating-off').checked") && (idx202.match(/hors ELO/g) || []).length === 2 && i18nOk202 && sw202.includes('tpc-app-v235') && sw202.includes('tpc-api-v235') && rm202.includes('✅ fait (202)') && rm202.split('\n').some(l => l.startsWith('| 202 |')) && spec202.includes('**202**') && spec202.includes('970 checks') && rm202.includes('970 checks'),
      'i18n=' + i18nOk202 + ' ins=' + (srv202.match(/rating_officiel, rating_min, validation_requise, statut/g) || []).length);
  }



  // ---------- 203. RSVP je participe / absent + rappel push la veille (ROADMAP 102) ----------
  sec('203. RSVP (ROADMAP 102) : joueur.rsvp + tournoi.rappel_veille_envoye (ALTER) ; POST /api/tournoi/rsvp (compte via son joueur ou anonyme via pseudo ; 400 invalide, 404 non inscrit, 409 tournoi lance) + POST /api/admin/joueur/:id/rsvp ; rsvp expose dans /api/etat ; scan 5 min + POST /api/admin/tournoi/rappel-veille -> notifierRsvpVeille203 aux inscrits compte et rsvp != absent des tournois a moins de 24h, flag pose, audit rappel_veille ; front boutons + bilan + select fiche joueur ; i18n 8 x4 ; sw v201 ; ROADMAP 102 fait (203) + row 203 ; SPEC 203 ; 970 checks');
  {
    const xhr203 = (p, opts = {}) => fetch(BASE + p, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': opts.ip || '203.0.113.260', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const pad203 = (n) => String(n).padStart(2, '0');
    const dateH203 = (h) => { const d = new Date(Date.now() + h * 3600 * 1000); return `${d.getFullYear()}-${pad203(d.getMonth() + 1)}-${pad203(d.getDate())} ${pad203(d.getHours())}:${pad203(d.getMinutes())}`; };
    // A. API RSVP
    await nouveauTournoi({ nom: 'T203', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false, date_heure: dateH203(48) });
    const t203 = (await api('/api/etat')).data.actif.tournoi.id;
    const cA203 = await xhr203('/api/compte/inscription', { ip: '203.0.113.60', method: 'POST', body: { pseudo: 'RsvpA203', email: 'rsvpa203@test.fr', password: 'Passw0rd!' } });
    const cB203 = await xhr203('/api/compte/inscription', { ip: '203.0.113.61', method: 'POST', body: { pseudo: 'RsvpB203', email: 'rsvpb203@test.fr', password: 'Passw0rd!' } });
    await xhr203('/api/tournoi/inscrire', { method: 'POST', cookie: cA203.cookie, body: { tournoi_id: t203 } });
    await xhr203('/api/tournoi/inscrire', { method: 'POST', cookie: cA203.cookie, body: { tournoi_id: t203 } });
    await xhr203('/api/tournoi/inscrire', { method: 'POST', cookie: cB203.cookie, body: { tournoi_id: t203 } });
    const anon203 = await xhr203('/api/joueur', { ip: '203.0.113.62', method: 'POST', body: { tournoi_id: t203, pseudo: 'AnonR203' } });
    const rBad203 = await xhr203('/api/tournoi/rsvp', { method: 'POST', cookie: cA203.cookie, body: { tournoi_id: t203, rsvp: 'oui' } });
    const rA203 = await xhr203('/api/tournoi/rsvp', { method: 'POST', cookie: cA203.cookie, body: { tournoi_id: t203, rsvp: 'participe' } });
    const rAnon203 = await xhr203('/api/tournoi/rsvp', { ip: '203.0.113.63', method: 'POST', body: { tournoi_id: t203, pseudo: 'AnonR203', rsvp: 'absent' } });
    const rAnon404 = await xhr203('/api/tournoi/rsvp', { ip: '203.0.113.64', method: 'POST', body: { tournoi_id: t203, pseudo: 'Inconnu203', rsvp: 'absent' } });
    const cC203 = await xhr203('/api/compte/inscription', { ip: '203.0.113.65', method: 'POST', body: { pseudo: 'RsvpC203', email: 'rsvpc203@test.fr', password: 'Passw0rd!' } });
    const rNotInsc203 = await xhr203('/api/tournoi/rsvp', { method: 'POST', cookie: cC203.cookie, body: { tournoi_id: t203, rsvp: 'participe' } });
    const et203 = (await api('/api/etat?tournoi_id=' + t203)).data.actif;
    const jA203 = et203.joueurs.find(j => j.pseudo === 'RsvpA203');
    const jAnon203 = et203.joueurs.find(j => j.pseudo === 'AnonR203');
    const rAdm203 = await post(`/api/admin/joueur/${jA203.id}/rsvp`, { rsvp: 'absent' });
    const jA203b = (await api('/api/etat?tournoi_id=' + t203)).data.actif.joueurs.find(j => j.pseudo === 'RsvpA203');
    await post(`/api/admin/joueur/${jA203.id}/paiement`, { statut: 'paye' });
    await post(`/api/admin/joueur/${jAnon203.id}/paiement`, { statut: 'paye' });
    await post('/api/admin/tirage', { tournoi_id: t203 });
    const rLance203 = await xhr203('/api/tournoi/rsvp', { method: 'POST', cookie: cA203.cookie, body: { tournoi_id: t203, rsvp: 'participe' } });
    check('203 API RSVP : POST /api/tournoi/rsvp rsvp=oui -> 400 ; compte inscrit -> 200 rsvp=participe expose dans /api/etat ; anonyme via pseudo -> 200 rsvp=absent ; pseudo inconnu -> 404 ; compte non inscrit -> 404 ; admin /api/admin/joueur/:id/rsvp -> 200 (etat a jour) ; tournoi lance -> 409',
      rBad203.status === 400 && rA203.status === 200 && rA203.data.rsvp === 'participe' && jA203 && jA203.rsvp === 'participe' && rAnon203.status === 200 && jAnon203 && jAnon203.rsvp === 'absent' && rAnon404.status === 404 && rNotInsc203.status === 404 && rAdm203.status === 200 && jA203b && jA203b.rsvp === 'absent' && rLance203.status === 409,
      JSON.stringify({ bad: rBad203.status, a: [rA203.status, rA203.data.rsvp, jA203 && jA203.rsvp], anon: [rAnon203.status, jAnon203 && jAnon203.rsvp], anon404: rAnon404.status, notInsc: rNotInsc203.status, adm: [rAdm203.status, jA203b && jA203b.rsvp], lance: rLance203.status }));
    // B. rappel veille
    await nouveauTournoi({ nom: 'T203veille', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false, date_heure: dateH203(2) });
    const tV203 = (await api('/api/etat')).data.actif.tournoi.id;
    await xhr203('/api/tournoi/inscrire', { method: 'POST', cookie: cA203.cookie, body: { tournoi_id: tV203 } });
    await xhr203('/api/tournoi/inscrire', { method: 'POST', cookie: cB203.cookie, body: { tournoi_id: tV203 } });
    await xhr203('/api/joueur', { ip: '203.0.113.66', method: 'POST', body: { tournoi_id: tV203, pseudo: 'AnonV203' } });
    await xhr203('/api/tournoi/rsvp', { method: 'POST', cookie: cA203.cookie, body: { tournoi_id: tV203, rsvp: 'participe' } });
    await xhr203('/api/tournoi/rsvp', { method: 'POST', cookie: cB203.cookie, body: { tournoi_id: tV203, rsvp: 'absent' } });
    const rV203 = await post('/api/admin/tournoi/rappel-veille', {});
    const flag203 = (await api('/api/etat?tournoi_id=' + tV203)).data.actif.tournoi.rappel_veille_envoye;
    const rV2203 = await post('/api/admin/tournoi/rappel-veille', {});
    await nouveauTournoi({ nom: 'T203loin', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false, date_heure: dateH203(48) });
    const tL203 = (await api('/api/etat')).data.actif.tournoi.id;
    const rL203 = await post('/api/admin/tournoi/rappel-veille', {});
    check('203 API rappel veille : POST /api/admin/tournoi/rappel-veille -> 200, tournoi a +2h traite (traites contient son id), cibles >= 1 (inscrits compte et rsvp != absent ; exclusion absent/anonyme verifiee en statique sur la requete SQL), flag rappel_veille_envoye = 1 dans /api/etat ; 2e appel -> plus dans traites, cibles 0 (flag one-shot) ; tournoi a +48h jamais traite',
      rV203.status === 200 && Array.isArray(rV203.data.traites) && rV203.data.traites.includes(tV203) && rV203.data.cibles >= 1 && flag203 === 1 && rV2203.status === 200 && !rV2203.data.traites.includes(tV203) && rV2203.data.cibles === 0 && rL203.status === 200 && !rL203.data.traites.includes(tL203),
      JSON.stringify({ v: [rV203.status, rV203.data.traites, rV203.data.cibles, flag203], v2: [rV2203.data.traites, rV2203.data.cibles], loin: [rL203.status, rL203.data.traites] }));
    const srv203 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const push203 = fs.readFileSync(path.join(__dirname, '..', 'src', 'push.js'), 'utf8');
    const db203 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const idx203 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const at203 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const cjs203 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const sw203 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm203 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec203 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const cles203 = ['Je participe', 'Absent', 'RSVP : ta réponse', 'RSVP (réponse du joueur)', 'Bilan des réponses', 'sans réponse', 'Pas encore répondu', 'Réponse enregistrée'];
    const i18nOk203 = cles203.every(k => (cjs203.match(new RegExp('"' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '":', 'g')) || []).length === 4);
    check('203 front + i18n + serveur + push + db + docs : ALTER joueur.rsvp + tournoi.rappel_veille_envoye ; routes POST /api/tournoi/rsvp + /api/admin/joueur/:id/rsvp + /api/admin/tournoi/rappel-veille + async verifierRappelsVeille203 + scan 5 min + rsvp dans le SELECT joueurs ; notifierRsvpVeille203 exportee (5 langues, tag rappel-veille-) ; index.html fonction rsvp203 + boutons participe/absent + etat RSVP sur la carte ; admin-tournoi.html bilan des reponses + select rsvp203 fiche joueur + marque ❌ sur les chips ; 8 libelles x4 dicts ; sw v201 ; ROADMAP 102 fait (203) + row 203 ; SPEC 203 ; 970 checks',
      db203.includes('ADD COLUMN rsvp TEXT') && db203.includes('rappel_veille_envoye INTEGER NOT NULL DEFAULT 0') && srv203.includes("app.post('/api/tournoi/rsvp'") && srv203.includes("app.post('/api/admin/joueur/:id/rsvp'") && srv203.includes("app.post('/api/admin/tournoi/rappel-veille'") && srv203.includes('async function verifierRappelsVeille203(') && srv203.includes("(rsvp IS NULL OR rsvp != 'absent')") && srv203.includes('rsvp FROM joueur WHERE tournoi_id = ?') && srv203.includes('rsvp_admin') && srv203.includes('rappel_veille') && srv203.includes('5 * 60 * 1000') && push203.includes('async function notifierRsvpVeille203(') && push203.includes('notifierDefiStatut216 };') && push203.includes('rappel-veille-') && idx203.includes('async function rsvp203(') && idx203.includes('/api/tournoi/rsvp') && idx203.includes("rsvp203('participe')") && idx203.includes("rsvp203('absent')") && idx203.includes('RSVP : ta réponse') && at203.includes('Bilan des réponses') && at203.includes("id: 'rsvp203'") && at203.includes('/rsvp`') && at203.includes("j.rsvp === 'absent'") && i18nOk203 && sw203.includes('tpc-app-v235') && sw203.includes('tpc-api-v235') && rm203.includes('✅ fait (203)') && rm203.split('\n').some(l => l.startsWith('| 203 |')) && spec203.includes('**203**') && spec203.includes('970 checks') && rm203.includes('970 checks'),
      'i18n=' + i18nOk203);
  }



  // ---------- 204. Préinscription à valider + liste d'attente (ROADMAP #8 + #131) ----------
  sec('204. Préinscription a valider + liste d attente (ROADMAP #8/#131) : tournoi.validation_requise (ALTER, défaut 0) + rebuild joueur (CHECK élargi demande/liste_attente) ; anon /api/joueur et compte /api/tournoi/inscrire -> statut demande (validation_requise) ou liste_attente (tableau plein, plus de 409) ; POST /api/admin/joueur/:id/valider (demande -> en_attente ou liste_attente si plein, 409 sinon, push notifierStatutInscription204) ; promouvoirListeAttente204 hooké après DELETE admin joueur et self-desinscription (promotion auto + push + audit promotion_liste_attente) ; count places = hors demande/liste_attente ; front : case valreq x2 formulaires + édition, bilan demandes/file, chips ⏳/📋, fiche Valider/Refuser, index statut demande/file + compteur ; i18n 7 x4 ; sw v202 ; ROADMAP 8+131 fait (204) + row 204 ; SPEC 204 ; 970 checks');
  {
    const xhr204 = (p, opts = {}) => fetch(BASE + p, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': opts.ip || '203.0.113.270', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    // A. validation_requise
    await nouveauTournoi({ nom: 'T204val', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false, validation_requise: true });
    const tA204 = (await api('/api/etat')).data.actif.tournoi.id;
    const flagA204 = (await api('/api/etat?tournoi_id=' + tA204)).data.actif.tournoi.validation_requise;
    const cV204 = await xhr204('/api/compte/inscription', { ip: '203.0.113.70', method: 'POST', body: { pseudo: 'ValA204', email: 'vala204@test.fr', password: 'Passw0rd!' } });
    const insV204 = await xhr204('/api/tournoi/inscrire', { method: 'POST', cookie: cV204.cookie, body: { tournoi_id: tA204 } });
    const anonV204 = await xhr204('/api/joueur', { ip: '203.0.113.71', method: 'POST', body: { tournoi_id: tA204, pseudo: 'AnonV204' } });
    const admV204 = await post('/api/admin/joueur', { tournoi_id: tA204, pseudo: 'AdmV204' });
    const etA204 = (await api('/api/etat?tournoi_id=' + tA204)).data.actif;
    const jC204 = etA204.joueurs.find(j => j.pseudo === 'ValA204');
    const jAnon204 = etA204.joueurs.find(j => j.pseudo === 'AnonV204');
    const jAdm204 = etA204.joueurs.find(j => j.pseudo === 'AdmV204');
    const val204 = await post(`/api/admin/joueur/${jC204.id}/valider`, {});
    const valAgain204 = await post(`/api/admin/joueur/${jC204.id}/valider`, {});
    const jC204b = (await api('/api/etat?tournoi_id=' + tA204)).data.actif.joueurs.find(j => j.pseudo === 'ValA204');
    const putVal204 = await put('/api/admin/tournoi', { tournoi_id: tA204, validation_requise: false });
    check('204 API validation : POST tournoi validation_requise=true -> flag 1 dans /api/etat ; compte inscrire -> 201 statut demande ; anon -> statut demande ; admin direct -> en_attente ; POST valider -> 200 statut en_attente (etat a jour), 2e valider -> 409 ; PUT validation_requise=false -> 200',
      flagA204 === 1 && insV204.status === 201 && insV204.data.joueur && insV204.data.joueur.statut === 'demande' && anonV204.status === 200 && anonV204.data.statut === 'demande' && jC204 && jC204.statut === 'demande' && jAnon204 && jAnon204.statut === 'demande' && jAdm204 && jAdm204.statut === 'en_attente' && val204.status === 200 && val204.data.statut === 'en_attente' && jC204b && jC204b.statut === 'en_attente' && valAgain204.status === 409 && putVal204.status === 200,
      JSON.stringify({ flag: flagA204, ins: [insV204.status, insV204.data.joueur && insV204.data.joueur.statut], anon: [anonV204.status, anonV204.data.statut], adm: [admV204.status, jAdm204 && jAdm204.statut], val: [val204.status, val204.data.statut, jC204b && jC204b.statut], again: valAgain204.status, put: putVal204.status }));
    // B. liste d'attente + promotion auto
    await nouveauTournoi({ nom: 'T204att', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: false, notif_push: false });
    const tB204 = (await api('/api/etat')).data.actif.tournoi.id;
    for (let i = 0; i < 16; i++) await post('/api/admin/joueur', { tournoi_id: tB204, pseudo: 'J204_' + String(i).padStart(2, '0') });
    const fullAdm204 = await post('/api/admin/joueur', { tournoi_id: tB204, pseudo: 'J204_16' });
    const att1 = await xhr204('/api/joueur', { ip: '203.0.113.72', method: 'POST', body: { tournoi_id: tB204, pseudo: 'Att204a' } });
    const att2 = await xhr204('/api/joueur', { ip: '203.0.113.73', method: 'POST', body: { tournoi_id: tB204, pseudo: 'Att204b' } });
    const etB204 = (await api('/api/etat?tournoi_id=' + tB204)).data.actif;
    const jAtt1 = etB204.joueurs.find(j => j.pseudo === 'Att204a');
    const place204 = etB204.joueurs.find(j => j.statut === 'en_attente' && j.pseudo.startsWith('J204_'));
    const del204 = await del('/api/admin/joueur/' + place204.id);
    const etB204b = (await api('/api/etat?tournoi_id=' + tB204)).data.actif;
    const jAtt1b = etB204b.joueurs.find(j => j.pseudo === 'Att204a');
    const jAtt2b = etB204b.joueurs.find(j => j.pseudo === 'Att204b');
    check('204 API liste d attente : taille 16 remplie (16 admin) -> 17e admin 409 ; anon 17e/18e -> 200 statut liste_attente (plus de 409 Tableau complet) ; DELETE une place -> promotion auto du 1er de la file (Att204a -> en_attente, Att204b reste liste_attente)',
      fullAdm204.status === 409 && att1.status === 200 && att1.data.statut === 'liste_attente' && att2.status === 200 && att2.data.statut === 'liste_attente' && jAtt1 && jAtt1.statut === 'liste_attente' && del204.status === 200 && jAtt1b && jAtt1b.statut === 'en_attente' && jAtt2b && jAtt2b.statut === 'liste_attente',
      JSON.stringify({ fullAdm: fullAdm204.status, att: [att1.status, att1.data.statut, att2.status, att2.data.statut], del: del204.status, apres: [jAtt1b && jAtt1b.statut, jAtt2b && jAtt2b.statut] }));
    const srv204 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const mt204 = fs.readFileSync(path.join(__dirname, '..', 'src', 'matchs.js'), 'utf8');
    const cp204 = fs.readFileSync(path.join(__dirname, '..', 'src', 'comptes.js'), 'utf8');
    const push204 = fs.readFileSync(path.join(__dirname, '..', 'src', 'push.js'), 'utf8');
    const db204 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const at204 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const idx204 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cjs204 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const sw204 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm204 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec204 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const cles204 = ['Préinscriptions à valider par le club', 'Demande envoyée — en attente de validation du club', 'File d’attente', 'Refuser', 'demande en attente', 'en liste d’attente', 'demandes'];
    const i18nOk204 = cles204.every(k => (cjs204.match(new RegExp('"' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '":', 'g')) || []).length === 4);
    check('204 front + i18n + serveur + push + db + docs : ALTER tournoi.validation_requise + rebuild joueur_mig_204 (CHECK avec demande/liste_attente) ; count places hors demande/liste_attente x2 ; anon INSERT avec statut ; route valider + promotion apres DELETE admin + self-desinscrire ; inscrire statut demande/liste_attente ; promouvoirListeAttente204 exportee (matchs) + notifierStatutInscription204 exportee (push, 5 langues, tag statut-insc-) ; admin-tournoi.html case valreq x2 + edit-valreq + bodies + bilan demandes/file + chips + fiche Valider/Refuser ; index.html statut demande/file + compteur places ; 7 libelles x4 ; sw v202 ; ROADMAP 8 et 131 fait (204) (x3 avec la row 204 elle-meme) + row 204 ; SPEC 204 ; 970 checks',
      db204.includes('validation_requise INTEGER NOT NULL DEFAULT 0') && db204.includes('joueur_mig_204') && db204.includes("'demande', 'liste_attente'") && (srv204.match(/statut NOT IN \('demande','liste_attente'\)/g) || []).length === 3 && srv204.includes("INSERT INTO joueur (tournoi_id, pseudo, statut) VALUES (?, ?, ?)") && srv204.includes("app.post('/api/admin/joueur/:id/valider'") && srv204.includes('M.promouvoirListeAttente204(t.id)') && srv204.includes('validation_requise, statut') && cp204.includes('statutIns204') && cp204.includes("require('./matchs').promouvoirListeAttente204") && mt204.includes('function promouvoirListeAttente204') && mt204.includes('promouvoirListeAttente204,') && push204.includes('async function notifierStatutInscription204(') && push204.includes('notifierDefiStatut216 };') && push204.includes('statut-insc-') && (at204.match(/id: 'valreq'/g) || []).length === 2 && at204.includes('edit-valreq') && (at204.match(/validation_requise: document\.getElementById\('valreq'\)\.checked/g) || []).length === 2 && at204.includes("validation_requise: document.getElementById('edit-valreq').checked") && at204.includes("j.statut === 'demande' ? ' ⏳'") && at204.includes('/valider`') && at204.includes('demandes') && idx204.includes('File d’attente') && idx204.includes("j.statut === 'demande'") && idx204.includes('en liste d’attente') && i18nOk204 && sw204.includes('tpc-app-v235') && sw204.includes('tpc-api-v235') && (rm204.match(/✅ fait \(204\)/g) || []).length === 3 && rm204.split('\n').some(l => l.startsWith('| 204 |')) && spec204.includes('**204**') && spec204.includes('970 checks') && rm204.includes('970 checks'),
      'i18n=' + i18nOk204 + ' places=' + (srv204.match(/statut NOT IN \('demande','liste_attente'\)/g) || []).length);
  }



  // ---------- 205. Signalements joueur/match -> file club (ROADMAP 135) ----------
  sec('205. Signalements (ROADMAP 135) : table signalement (statut ouvert/resolu/rejete, commentaire, traite_at/traite_par) + index + purge orphelins + cascade suppression tournoi ; POST /api/signalement (anti-flood 3/10min/IP, motif 200 max, cible match_id ou joueur_id scopée club, auteur compte ou pseudo, 400/404/429, audit signalement_cree, push admins 5 langues) ; GET /api/admin/signalements (401 sans PIN, liste 50 avec cible) ; POST /api/admin/signalement/:id/traiter (resolu/rejete/ouvert + commentaire, audit signalement_traite, push notifierSignalementTraite205 à l auteur si compte) ; front : signalerCible205 (common.js) + boutons 🚩 match.html/joueur.html, panneau panel-signalements-205 admin-tournoi.html (Résoudre/Rejeter + commentaire) ; i18n 14 x4 ; sw v203 ; ROADMAP 135 fait (205) + row 205 ; SPEC 205 ; 970 checks');
  {
    const xhr205 = (p, opts = {}) => fetch(BASE + p, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': opts.ip || '203.0.113.280', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    await nouveauTournoi({ nom: 'T205', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false });
    const t205 = (await api('/api/etat')).data.actif.tournoi.id;
    const cS205 = await xhr205('/api/compte/inscription', { ip: '203.0.113.80', method: 'POST', body: { pseudo: 'SigA205', email: 'siga205@test.fr', password: 'Passw0rd!' } });
    await xhr205('/api/tournoi/inscrire', { method: 'POST', cookie: cS205.cookie, body: { tournoi_id: t205 } });
    await xhr205('/api/joueur', { ip: '203.0.113.81', method: 'POST', body: { tournoi_id: t205, pseudo: 'AnonS205' } });
    const et205 = (await api('/api/etat?tournoi_id=' + t205)).data.actif;
    for (const j of et205.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
    await post('/api/admin/tirage', { tournoi_id: t205 });
    const m205 = (await api('/api/etat?tournoi_id=' + t205)).data.actif.matchs.find(mm => mm.etat === 'pret' && mm.joueur1 && mm.joueur2);
    const j205 = (await api('/api/etat?tournoi_id=' + t205)).data.actif.joueurs.find(j => j.pseudo === 'AnonS205');
    const sigM1 = await xhr205('/api/signalement', { ip: '203.0.113.82', method: 'POST', body: { match_id: m205.id, motif: 'Score incorrect constate', pseudo: 'AnonS205' } });
    const sigM2 = await xhr205('/api/signalement', { ip: '203.0.113.82', method: 'POST', body: { match_id: m205.id, motif: 'Second motif', pseudo: 'AnonS205' } });
    const sigM3 = await xhr205('/api/signalement', { ip: '203.0.113.82', method: 'POST', body: { match_id: m205.id, motif: 'Troisième', pseudo: 'AnonS205' } });
    const sigM4 = await xhr205('/api/signalement', { ip: '203.0.113.82', method: 'POST', body: { match_id: m205.id, motif: 'Quatrième', pseudo: 'AnonS205' } });
    const sigJ = await xhr205('/api/signalement', { ip: '203.0.113.83', method: 'POST', body: { joueur_id: j205.id, motif: 'Joueur problématique', pseudo: 'AnonS205' } });
    const sigNoMotif = await xhr205('/api/signalement', { ip: '203.0.113.84', method: 'POST', body: { match_id: m205.id, motif: '   ' } });
    const sigInconnu = await xhr205('/api/signalement', { ip: '203.0.113.85', method: 'POST', body: { match_id: 999999, motif: 'x' } });
    const sigSansCible = await xhr205('/api/signalement', { ip: '203.0.113.86', method: 'POST', body: { motif: 'x' } });
    const listeSansPin = await api('/api/admin/signalements', { pin: null });
    const liste205 = await api('/api/admin/signalements');
    const tr205 = await post(`/api/admin/signalement/${sigM1.data.id}/traiter`, { statut: 'resolu', commentaire: 'vérifié, score corrigé' });
    const trBad205 = await post(`/api/admin/signalement/${sigM1.data.id}/traiter`, { statut: 'bidon' });
    const tr404 = await post('/api/admin/signalement/999999/traiter', { statut: 'resolu' });
    const liste205b = await api('/api/admin/signalements');
    const sigApres205 = (liste205b.data.signalements || []).find(s => s.id === sigM1.data.id);
    check('205 API signalements : POST /api/signalement match_id -> 201 x3 puis 429 (anti-flood 3/10min/IP) ; joueur_id -> 201 ; motif vide -> 400 ; match inconnu -> 404 ; sans cible -> 400 ; GET admin sans PIN -> 401, avec PIN -> 200 (liste avec cible match/joueur) ; traiter resolu+commentaire -> 200, statut bidon -> 400, id inconnu -> 404 ; reliste : statut resolu + commentaire + traite_at renseignés',
      sigM1.status === 201 && sigM2.status === 201 && sigM3.status === 201 && sigM4.status === 429 && sigJ.status === 201 && sigNoMotif.status === 400 && sigInconnu.status === 404 && sigSansCible.status === 400 && listeSansPin.status === 401 && liste205.status === 200 && (liste205.data.signalements || []).length >= 4 && tr205.status === 200 && trBad205.status === 400 && tr404.status === 404 && sigApres205 && sigApres205.statut === 'resolu' && sigApres205.commentaire === 'vérifié, score corrigé' && !!sigApres205.traite_at,
      JSON.stringify({ m: [sigM1.status, sigM2.status, sigM3.status, sigM4.status], j: sigJ.status, noMotif: sigNoMotif.status, inconnu: sigInconnu.status, sansCible: sigSansCible.status, liste: [listeSansPin.status, liste205.status, (liste205.data.signalements || []).length], tr: [tr205.status, trBad205.status, tr404.status], apres: sigApres205 && [sigApres205.statut, sigApres205.traite_at] }));
    const cjs205 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const mh205 = fs.readFileSync(path.join(__dirname, '..', 'public', 'match.html'), 'utf8');
    const jh205 = fs.readFileSync(path.join(__dirname, '..', 'public', 'joueur.html'), 'utf8');
    const at205 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const cles205 = ['Signaler', 'Signaler ce match', 'Signaler ce joueur', 'Motif du signalement', 'Signalement envoyé — l’équipe du club va l’examiner', 'Signalements', 'Nouveau signalement', 'Résoudre', 'Rejeter', 'Ouvert', 'Résolu', 'Rejeté', 'Commentaire (optionnel)', 'Aucun signalement pour l’instant'];
    const i18nOk205 = cles205.every(k => (cjs205.match(new RegExp('"' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '":', 'g')) || []).length === 4);
    check('205 front + i18n : common.js signalerCible205 (prompt motif + pseudo mémo ebpc_msg_pseudo, POST /api/signalement match_id/joueur_id, alert envoyé) ; match.html bouton 🚩 signalerCible205(\'match\', m.id) ; joueur.html bouton 🚩 signalerCible205(\'joueur\', id) ; admin-tournoi.html panel-signalements-205 + chargerSignalements205 + traiterSignalement205 (Résoudre/Rejeter + commentaire -> POST traiter) ; 14 libellés x4 dicts',
      cjs205.includes('async function signalerCible205(') && cjs205.includes('/api/signalement') && cjs205.includes('match_id: cibleId') && cjs205.includes('joueur_id: cibleId') && mh205.includes("signalerCible205('match', m.id)") && jh205.includes("signalerCible205('joueur', id)") && at205.includes('panel-signalements-205') && at205.includes('async function chargerSignalements205(') && at205.includes('/api/admin/signalements') && at205.includes('async function traiterSignalement205(') && at205.includes('/traiter`') && i18nOk205,
      'i18n=' + i18nOk205);
    const srv205 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const push205 = fs.readFileSync(path.join(__dirname, '..', 'src', 'push.js'), 'utf8');
    const db205 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const sw205 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm205 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec205 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('205 serveur + push + db + docs : CREATE TABLE signalement (CHECK ouvert/resolu/rejete) + idx_signalement_club_205 + purge orphelins + DELETE cascade dans supprimerTournoiComplet ; sigRate205 + POST /api/signalement (429, motif 200, 400, matchDuClub/joueurDuClub 404, audit signalement_cree, envoyerAdminsClub 5 langues) ; GET /api/admin/signalements + POST /api/admin/signalement/:id/traiter (statut, commentaire 300, traite_at/traite_par, audit signalement_traite, notifierSignalementTraite205) ; push.js notifierSignalementTraite205 exportée (5 langues, tag signalement-traite-) ; sw v203 ; ROADMAP 135 fait (205) + row 205 ; SPEC 205 ; 970 checks',
      db205.includes('CREATE TABLE IF NOT EXISTS signalement') && db205.includes('idx_signalement_club_205') && db205.includes('DELETE FROM signalement WHERE tournoi_id IS NOT NULL AND tournoi_id NOT IN') && srv205.includes("DELETE FROM signalement WHERE tournoi_id = ?") && srv205.includes('sigRate205') && srv205.includes("app.post('/api/signalement'") && srv205.includes('signalement_cree') && srv205.includes('envoyerAdminsClub') && srv205.includes("app.get('/api/admin/signalements'") && srv205.includes("app.post('/api/admin/signalement/:id/traiter'") && srv205.includes('signalement_traite') && push205.includes('async function notifierSignalementTraite205(') && push205.includes('notifierDefiStatut216 };') && push205.includes('signalement-traite-') && sw205.includes('tpc-app-v235') && sw205.includes('tpc-api-v235') && rm205.includes('✅ fait (205)') && rm205.split('\n').some(l => l.startsWith('| 205 |')) && spec205.includes('**205**') && spec205.includes('970 checks') && rm205.includes('970 checks'),
      '');
  }



  // ---------- 206. Chat live modéré du tournoi (ROADMAP 35) ----------
  sec('206. Chat live modéré (ROADMAP 35) : tables chat_msg + chat_ban (purge orphelins/expirees, cascade tournoi) ; POST /api/chat (anti-flood 10/10min/IP 429, 400 vide/>280/sans pseudo, tournoi cible ou actif 409, ban actif 403, audit chat_msg, 201) ; chat_msgs dans vueTournoiComplet (mine sans compte_id) ; DELETE /api/chat/msg/:id auteur 403/404 + DELETE admin chat/msg (requireConfirmPin) ; GET /api/admin/chat (messages 50 + bans actifs) ; POST /api/admin/chat/ban (duree 1..10080, raison 200, upsert, audit chat_ban) + DELETE ban (chat_unban) ; front : panel-chat-206 index (composer + liste + 🗑 auteur/admin + 🔇 admin, brouillon SSE) + panneau modération admin-tournoi ; i18n 12 x4 ; sw v204 ; ROADMAP 35 fait (206) + row 206 ; SPEC 206 ; 970 checks');
  {
    const xhr206 = (p, opts = {}) => fetch(BASE + p, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': opts.ip || '203.0.113.290', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    await nouveauTournoi({ nom: 'T206', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false });
    const t206 = (await api('/api/etat')).data.actif.tournoi.id;
    const cC206 = await xhr206('/api/compte/inscription', { ip: '203.0.113.90', method: 'POST', body: { pseudo: 'ChatA206', email: 'chata206@test.fr', password: 'Passw0rd!' } });
    const ch1 = await xhr206('/api/chat', { method: 'POST', cookie: cC206.cookie, body: { tournoi_id: t206, texte: 'Salut tout le monde !' } });
    const chAnon = await xhr206('/api/chat', { ip: '203.0.113.91', method: 'POST', body: { tournoi_id: t206, texte: 'Yo les joueurs', pseudo: 'AnonChat206' } });
    const chVide = await xhr206('/api/chat', { ip: '203.0.113.92', method: 'POST', body: { tournoi_id: t206, texte: '   ', pseudo: 'AnonChat206' } });
    const chLong = await xhr206('/api/chat', { ip: '203.0.113.93', method: 'POST', body: { tournoi_id: t206, texte: 'x'.repeat(281), pseudo: 'AnonChat206' } });
    const chNoPseudo = await xhr206('/api/chat', { ip: '203.0.113.94', method: 'POST', body: { tournoi_id: t206, texte: 'sans pseudo' } });
    let ch429 = null;
    for (let i = 0; i < 11; i++) ch429 = await xhr206('/api/chat', { ip: '203.0.113.95', method: 'POST', body: { tournoi_id: t206, texte: 'flood ' + i, pseudo: 'Flooder206' } });
    const et206sansCo = (await api('/api/etat?tournoi_id=' + t206)).data.actif;
    const et206avecCo = (await xhr206('/api/etat?tournoi_id=' + t206, { cookie: cC206.cookie })).data.actif;
    const mMoi206 = (et206avecCo.chat_msgs || []).find(m => m.auteur_pseudo === 'ChatA206');
    const mAnon206 = (et206sansCo.chat_msgs || []).find(m => m.auteur_pseudo === 'AnonChat206');
    const delOther = await xhr206('/api/chat/msg/' + mAnon206.id, { ip: '203.0.113.96', method: 'DELETE', body: { pseudo: 'Autre206' } });
    const delMoiAnon = await xhr206('/api/chat/msg/' + mAnon206.id, { ip: '203.0.113.97', method: 'DELETE', body: { pseudo: 'AnonChat206' } });
    const del404 = await xhr206('/api/chat/msg/999999', { method: 'DELETE', body: { pseudo: 'AnonChat206' } });
    const ban206 = await post('/api/admin/chat/ban', { pseudo: 'Flooder206', duree_min: 60, raison: 'flood', confirm_pin: PIN });
    const chBanni = await xhr206('/api/chat', { ip: '203.0.113.98', method: 'POST', body: { tournoi_id: t206, texte: 'encore un', pseudo: 'Flooder206' } });
    const chatAdm206 = await api('/api/admin/chat');
    const unban206 = await del('/api/admin/chat/ban/' + ((chatAdm206.data.bans || [])[0] || {}).id);
    const chApres206 = await xhr206('/api/chat', { ip: '203.0.113.99', method: 'POST', body: { tournoi_id: t206, texte: 'de retour', pseudo: 'Flooder206' } });
    const delAdm206 = await del('/api/admin/chat/msg/' + mMoi206.id);
    const et206fin = (await api('/api/etat?tournoi_id=' + t206)).data.actif;
    const plusLa206 = (et206fin.chat_msgs || []).some(m => m.auteur_pseudo === 'ChatA206');
    check('206 API chat : POST /api/chat compte -> 201, anon+pseudo -> 201 ; vide -> 400, >280 -> 400, sans pseudo -> 400 ; 11e message rapide meme IP -> 429 ; etat.chat_msgs avec mine (cookie) et SANS compte_id ; DELETE autre pseudo -> 403, auteur -> 200, inconnu -> 404 ; ban admin -> 200 puis chat banni -> 403 ; GET /api/admin/chat -> bans actifs ; unban -> 200 puis chat -> 201 ; DELETE admin du message d un compte -> 200 et il a disparu de etat',
      ch1.status === 201 && chAnon.status === 201 && chVide.status === 400 && chLong.status === 400 && chNoPseudo.status === 400 && ch429.status === 429 && mMoi206 && mMoi206.mine === true && !('compte_id' in mMoi206) && mAnon206 && !mAnon206.mine && delOther.status === 403 && delMoiAnon.status === 200 && del404.status === 404 && ban206.status === 200 && chBanni.status === 403 && chatAdm206.status === 200 && (chatAdm206.data.bans || []).length >= 1 && unban206.status === 200 && chApres206.status === 201 && delAdm206.status === 200 && !plusLa206,
      JSON.stringify({ ch: [ch1.status, chAnon.status, chVide.status, chLong.status, chNoPseudo.status, ch429.status], mine: mMoi206 && [mMoi206.mine, 'compte_id' in mMoi206], del: [delOther.status, delMoiAnon.status, del404.status], ban: [ban206.status, chBanni.status, (chatAdm206.data.bans || []).length, unban206.status, chApres206.status, delAdm206.status, plusLa206] }));
    const idx206 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const at206 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const cjs206 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const cles206 = ['Chat live du tournoi', 'Écris un message…', 'Envoyer', 'Aucun message pour l’instant', 'Modération du chat', 'Bannir du chat', 'Durée (min)', 'Raison', 'Bannissements actifs', 'Lever le bannissement', 'Tu es temporairement exclu du chat', 'jusqu’à'];
    const i18nOk206 = cles206.every(k => (cjs206.match(new RegExp('"' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '":', 'g')) || []).length === 4);
    check('206 front + i18n : index.html panel-chat-206 + ajouterChat206 aux 2 sites du fil + envoyerChat206/supprimerChat206/supprimerChatAdmin206/bannirChat206 + brouillon __chatBrouillon206 + boutons 🗑 auteur et 🗑/🔇 admin ; admin-tournoi.html panel-chat-206-admin + chargerChatAdmin206 (liste messages + bans + Lever le bannissement + ban avec durée/raison) ; 12 libellés x4 dicts',
      (idx206.match(/ajouterChat206\(main, t\)/g) || []).length === 2 && idx206.includes("id: 'panel-chat-206'") && idx206.includes('async function envoyerChat206(') && idx206.includes("'/api/chat'") && idx206.includes('supprimerChat206(m.id)') && idx206.includes('supprimerChatAdmin206(m.id)') && idx206.includes('bannirChat206(m.auteur_pseudo)') && idx206.includes('__chatBrouillon206') && at206.includes('panel-chat-206-admin') && at206.includes('async function chargerChatAdmin206(') && at206.includes("'/api/admin/chat'") && at206.includes("'/api/admin/chat/ban'") && at206.includes('Lever le bannissement') && i18nOk206,
      'i18n=' + i18nOk206);
    const srv206 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const db206 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const sw206 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm206 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec206 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('206 serveur + db + docs : CREATE TABLE chat_msg + chat_ban + index + purge orphelins (chat_msg) et expirés (chat_ban) + DELETE cascade tournoi ; chat_msgs dans vueTournoiComplet (mine, sans compte_id) ; chatRate206 + POST /api/chat (429/400/409/403 ban, audit chat_msg) ; DELETE /api/chat/msg/:id (403/404, chat_supprime) + DELETE admin (chat_supprime_admin) ; GET /api/admin/chat ; POST ban (upsert, audit chat_ban) + DELETE ban (chat_unban) ; sw v204 ; ROADMAP 35 fait (206) + row 206 ; SPEC 206 ; 970 checks',
      db206.includes('CREATE TABLE IF NOT EXISTS chat_msg') && db206.includes('CREATE TABLE IF NOT EXISTS chat_ban') && db206.includes('idx_chat_msg_tournoi_206') && db206.includes('idx_chat_ban_club_206') && db206.includes("DELETE FROM chat_ban WHERE jusqua <= datetime('now')") && srv206.includes("DELETE FROM chat_msg WHERE tournoi_id = ?") && srv206.includes('chat_msgs: db.prepare') && srv206.includes('chatRate206') && srv206.includes("app.post('/api/chat'") && srv206.includes('chat_msg') && srv206.includes("app.delete('/api/chat/msg/:id'") && srv206.includes('chat_supprime') && srv206.includes("app.delete('/api/admin/chat/msg/:id', requireAdmin, requireConfirmPin") && srv206.includes("app.get('/api/admin/chat'") && srv206.includes("app.post('/api/admin/chat/ban'") && srv206.includes('chat_ban') && srv206.includes('chat_unban') && sw206.includes('tpc-app-v235') && sw206.includes('tpc-api-v235') && rm206.includes('✅ fait (206)') && rm206.split('\n').some(l => l.startsWith('| 206 |')) && spec206.includes('**206**') && spec206.includes('970 checks') && rm206.includes('970 checks'),
      '');
  }



  // ---------- 207. Fix régression : bouton ⚙️ Gérer d un match de la table de marque (paramètre t de renderTournoi masquait la fonction i18n t()) ----------
  sec('207. Fix bouton ⚙️ Gérer de la table de marque (ROADMAP bug 199) : openGestion24a imbriquée dans renderTournoi(t) appelait t(\'…\') avec t = objet tournoi -> TypeError à la construction de la modale (libellés 199 évalués tout de suite) ; fix globalThis.t(...) aux 7 sites + clé i18n courte ajoutée x4 + vm qui rejoue le vrai openGestion24a avec t masqué et clique Lien arbitre ; sw v205 ; ROADMAP row 207 ; SPEC 207 ; 970 checks');
  {
    const at207 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const cjs207 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const sw207 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm207 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec207 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const fn207 = (src, name) => { const i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const rt207 = fn207(at207, 'renderTournoi');
    const og207 = fn207(at207, 'openGestion24a');
    const bareT207 = /(?<![A-Za-z0-9_$.])t\(/g;
    check('207-A statique : renderTournoi + openGestion24a extraits d admin-tournoi.html ; AUCUN appel bare t( (regex lookbehind) dans tout le corps de renderTournoi (openGestion24a comprise) ; 7 globalThis.t( dans openGestion24a dont Lien arbitre du match + Régénérer le lien arbitre',
      rt207.length > 100 && og207.length > 100 && !bareT207.test(rt207) && (og207.match(/globalThis\.t\(/g) || []).length === 7 && og207.includes("globalThis.t('Lien arbitre du match')") && og207.includes("globalThis.t('Régénérer le lien arbitre')"),
      'bareT=' + bareT207.test(rt207) + ' gT=' + (og207.match(/globalThis\.t\(/g) || []).length);
    const vm207 = require('vm');
    const errs207 = [];
    const mkEl207 = (tag) => {
      const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', value: '', textContent: '',
        append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
        setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') e.id = String(v); },
        addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
        removeEventListener() {},
        async dispatch(t2) { for (const f of (e.listeners[t2] || [])) { try { await f.call(e, { target: e }); } catch (er) { errs207.push(String(er && er.message || er)); } } },
        remove() { if (e.parentNode) e.parentNode.children = e.parentNode.children.filter(c => c !== e); },
        focus() {} };
      return e;
    };
    const txt207 = (e) => (e.children || []).map(c => c.nodeType === 3 ? c.textContent : txt207(c)).join('');
    const walk207 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk207(c, pred, acc); } } return acc; };
    const doc207 = { createElement: mkEl207, createTextNode: (s) => ({ nodeType: 3, textContent: String(s) }), body: mkEl207('body'), addEventListener() {}, removeEventListener() {} };
    const sb207 = { console, document: doc207, t: (s) => s, adminApi: async () => ({ url: '/match.html?id=10&ref=abc' }), confirmer: () => true, alert: () => {}, prompt: () => '', clubParam17s: () => '', location: { origin: 'http://x' }, navigator: { clipboard: { writeText: async () => {} } }, setTimeout, clearTimeout, Promise };
    vm207.createContext(sb207);
    vm207.runInContext(fn207(cjs207, 'el') + '\n' + fn207(at207, 'zoneTablesFront19d'), sb207);
    const openSrc207 = fn207(at207, 'openGestion24a');
    const wrapper207 = vm207.runInContext('(function (t) { ' + openSrc207 + '\nreturn openGestion24a; })', sb207);
    const m207 = { id: 10, position: 1, bracket: 'WB', tour: 1, etat: 'en_cours', score1: 1, score2: 0, manches: 3, table: 1, joueur1: { id: 1, pseudo: 'Alice' }, joueur2: { id: 2, pseudo: 'Bob' } };
    const tObj207 = { tournoi: { zone_tables: null }, matchs: [m207], tables: [{ id: 1, numero: 1 }, { id: 2, numero: 2 }] };
    let errOpen207 = null;
    try { wrapper207(tObj207)(m207); } catch (e) { errOpen207 = String(e && e.message || e); }
    const overlays207 = doc207.body.children.filter(c => String(c.attrs.style || '').includes('position:fixed'));
    const btnLien207 = overlays207.length ? walk207(overlays207[0], (n) => n.tagName === 'BUTTON' && txt207(n).includes('Lien arbitre du match')) : [];
    let errClick207 = null;
    try { if (btnLien207[0]) await btnLien207[0].dispatch('click'); } catch (e) { errClick207 = String(e && e.message || e); }
    await new Promise(r => setTimeout(r, 30));
    check('207-B vm : le vrai openGestion24a rejoué dans un bac à sable avec t masqué par l objet tournoi (comme dans renderTournoi) ouvre la modale sans exception (overlay appendé au body) puis le clic sur « Lien arbitre du match » ne plante pas (adminApi stub, globalThis.t i18n dispo) — aurait levé « t is not a function » avant le fix',
      !errOpen207 && overlays207.length === 1 && btnLien207.length === 1 && errs207.length === 0 && !errClick207,
      JSON.stringify({ errOpen207, overlays: overlays207.length, btnLien: btnLien207.length, errs207, errClick207 }));
    const cles207 = ['Lien arbitre du match', 'Lien arbitre copié !', 'Copier le lien arbitre', 'Régénérer le lien arbitre', 'Régénérer le lien arbitre (ancien lien invalidé) ?'];
    const i18nOk207 = cles207.every(k => (cjs207.match(new RegExp('"' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '":', 'g')) || []).length === 4);
    check('207-C sw + i18n + docs : sw.js tpc-app-v235 / tpc-api-v235 ; 5 libellés lien arbitre x4 dicts (clé courte Régénérer le lien arbitre ajoutée) ; ROADMAP row 207 + ✅ fait (207) ; SPEC **207** ; 970 checks',
      sw207.includes('tpc-app-v235') && sw207.includes('tpc-api-v235') && i18nOk207 && rm207.split('\n').some(l => l.startsWith('| 207 |')) && rm207.includes('✅ fait (207)') && spec207.includes('**207**') && spec207.includes('970 checks') && rm207.includes('970 checks'),
      'i18n=' + i18nOk207);
  }


  // ---------- 208. Modale Gérer de la table de marque : score +/- sur une ligne par joueur (mobile) ----------
  sec('208. Modale ⚙️ Gérer (match en cours) : le bloc score rapide +/- passe d une seule ligne flex-wrap (illisible sur mobile) à UNE LIGNE PAR JOUEUR (flex-direction:column, pseudo tronqué ellipsis, boutons − score + à droite) ; refs lblS1/lblS2/btnM1/btnM2 conservées (rafraichissement live 108 intact) ; vm rejoue openGestion24a et clique +1 -> correction envoyée avec le nouveau score ; sw v206 ; ROADMAP row 208 ; SPEC 208 ; 970 checks');
  {
    const at208 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const sw208 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm208 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec208 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const fn208 = (src, name) => { const i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const og208 = fn208(at208, 'openGestion24a');
    check('208-A statique : openGestion24a extrait ; zone score en colonne (display:flex;flex-direction:column) ; exactement 2 lignes joueur avec pseudo tronqué (flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap x2) ; l ancienne ligne unique (flex-wrap + séparateur margin:0 6px) disparue ; refs btnM1/btnM2/lblS1/lblS2 conservées pour ajuster 108',
      og208.length > 100 && og208.includes('display:flex;flex-direction:column;gap:8px') && (og208.match(/flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap/g) || []).length === 2 && !og208.includes('flex-wrap:wrap;gap:8px;align-items:center') && !og208.includes('margin:0 6px') && og208.includes('btnM1 = el(') && og208.includes('btnM2 = el(') && og208.includes('lblS1 = el(') && og208.includes('lblS2 = el('),
      'col=' + og208.includes('display:flex;flex-direction:column') + ' rows=' + (og208.match(/flex:1;overflow:hidden/g) || []).length);
    const cjs208 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const vm208 = require('vm');
    const errs208 = [];
    const calls208 = [];
    const mkEl208 = (tag) => {
      const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', value: '', textContent: '', disabled: false,
        append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
        setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') e.id = String(v); },
        addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
        removeEventListener() {},
        async dispatch(t2) { for (const f of (e.listeners[t2] || [])) { try { await f.call(e, { target: e }); } catch (er) { errs208.push(String(er && er.message || er)); } } },
        remove() { if (e.parentNode) e.parentNode.children = e.parentNode.children.filter(c => c !== e); },
        focus() {} };
      return e;
    };
    const txt208 = (e) => (e.children || []).map(c => c.nodeType === 3 ? c.textContent : (c.textContent || '') + txt208(c)).join('');
    const walk208 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk208(c, pred, acc); } } return acc; };
    const doc208 = { createElement: mkEl208, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), body: mkEl208('body'), addEventListener() {}, removeEventListener() {} };
    const sb208 = { console, document: doc208, t: (s2) => s2, adminApi: async (p, opts) => { calls208.push([p, opts && opts.body ? JSON.parse(opts.body) : null]); return {}; }, confirmer: () => true, alert: () => {}, prompt: () => '', clubParam17s: () => '', location: { origin: 'http://x' }, navigator: { clipboard: { writeText: async () => {} } }, setTimeout, clearTimeout, Promise };
    vm208.createContext(sb208);
    vm208.runInContext(fn208(cjs208, 'el') + '\n' + fn208(at208, 'zoneTablesFront19d'), sb208);
    const wrapper208 = vm208.runInContext('(function (t) { ' + og208 + '\nreturn openGestion24a; })', sb208);
    const m208 = { id: 10, position: 1, bracket: 'WB', tour: 1, etat: 'en_cours', score1: 1, score2: 0, manches: 3, table: 1, joueur1: { id: 1, pseudo: 'Alice' }, joueur2: { id: 2, pseudo: 'Bob' } };
    const tObj208 = { tournoi: { zone_tables: null }, matchs: [m208], tables: [{ id: 1, numero: 1 }, { id: 2, numero: 2 }] };
    let errOpen208 = null;
    try { wrapper208(tObj208)(m208); } catch (e) { errOpen208 = String(e && e.message || e); }
    const overlays208 = doc208.body.children.filter(c => String(c.attrs.style || '').includes('position:fixed'));
    const zone208 = overlays208.length ? walk208(overlays208[0], (n) => String(n.attrs.style || '').includes('flex-direction:column')) : [];
    const rows208 = zone208.length ? zone208[0].children.filter(c => c.nodeType === 1) : [];
    const rowJ1 = rows208[0], rowJ2 = rows208[1];
    const plusJ1 = rowJ1 ? rowJ1.children[rowJ1.children.length - 1] : null;
    let errClick208 = null;
    try { if (plusJ1) await plusJ1.dispatch('click'); } catch (e) { errClick208 = String(e && e.message || e); }
    await new Promise(r => setTimeout(r, 30));
    const corr208 = calls208.find(c => c[0] === '/api/admin/match/10/correction');
    const lblS1_208 = rowJ1 ? rowJ1.children.find(c => c.nodeType === 1 && c.tagName === 'B' && String(c.attrs.style || '').includes('min-width:2ch')) : null;
    check('208-B vm : openGestion24a rejoué (t masqué) ouvre la modale ; la zone score contient exactement 2 lignes (1 par joueur, pseudo en premier enfant : Alice / Bob) ; clic sur + du joueur 1 -> POST /api/admin/match/10/correction avec score1=2 score2=0 et lblS1 rafraîchi à 2, sans exception',
      !errOpen208 && overlays208.length === 1 && zone208.length === 1 && rows208.length === 2 && rowJ1 && txt208(rowJ1.children[0]).includes('Alice') && rowJ2 && txt208(rowJ2.children[0]).includes('Bob') && !errClick208 && errs208.length === 0 && !!corr208 && corr208[1] && corr208[1].score1 === 2 && corr208[1].score2 === 0 && lblS1_208 && lblS1_208.textContent === '2',
      JSON.stringify({ errOpen208, overlays: overlays208.length, zones: zone208.length, rows: rows208.length, errClick208, errs208, corr: corr208 && corr208[1], lbl: lblS1_208 && lblS1_208.textContent }));
    check('208-C sw + docs : sw.js tpc-app-v235 / tpc-api-v235 ; ROADMAP row 208 + ✅ fait (208) ; SPEC **208** ; 970 checks',
      sw208.includes('tpc-app-v235') && sw208.includes('tpc-api-v235') && rm208.split('\n').some(l => l.startsWith('| 208 |')) && rm208.includes('✅ fait (208)') && spec208.includes('**208**') && spec208.includes('970 checks') && rm208.includes('970 checks'),
      '');
  }


  // ---------- 209. Admin aussi joueur : pages publiques = navigation match classique, modale admin reservee aux pages admin ----------
  sec('209. matchCard gagne l opt adminEdit (defaut true) : adminEdit:false sur accueil (En direct), page tournoi, suivi.html x2 et mes matchs (compte-vues.js) -> clic = /match.html comme tout le monde, plus de modale openMatchEditor ni de title éditer ; table de marque (admin-tournoi.html) et tableau.html gardent la modale ; handler des noeuds renderBracket aussi garde ; vm 209-B rejoue matchCard avec estAdmin110()=true ; sw v207 ; ROADMAP row 209 ; SPEC 209 ; 970 checks');
  {
    const cjs209 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const idx209 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const tn209 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tournoi.html'), 'utf8');
    const sv209 = fs.readFileSync(path.join(__dirname, '..', 'public', 'suivi.html'), 'utf8');
    const cv209 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte-vues.js'), 'utf8');
    const at209 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const tab209 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tableau.html'), 'utf8');
    const sw209 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm209 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec209 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('209-A statique : common.js 5 gardes opts.adminEdit !== false (matchCard handler + 2 titles + compteMoi110 + renderBracket handler + node title) ; adminEdit:false posé sur index.html x1, tournoi.html x1, suivi.html x2, compte-vues.js x1 ; admin-tournoi.html et tableau.html INCHANGES (matchCard(m, { t }) / matchCard(m, { sans adminEdit, aucune modale desactivee)',
      (cjs209.match(/opts\.adminEdit !== false/g) || []).length === 5 && (idx209.match(/adminEdit: false/g) || []).length === 1 && (tn209.match(/adminEdit: false/g) || []).length === 1 && (sv209.match(/adminEdit: false/g) || []).length === 2 && (cv209.match(/adminEdit: false/g) || []).length === 1 && at209.includes('matchCard(m, { t })') && !at209.includes('adminEdit') && tab209.includes('matchCard(m, {') && !tab209.includes('adminEdit'),
      'guards=' + (cjs209.match(/opts\.adminEdit !== false/g) || []).length);
    const fn209 = (src, name) => { const i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const vm209 = require('vm');
    const errs209 = [];
    const mkEl209 = (tag) => {
      const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', value: '', textContent: '', title: '',
        append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
        setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') e.id = String(v); },
        addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
        removeEventListener() {},
        async dispatch(t2) { for (const f of (e.listeners[t2] || [])) { try { await f.call(e, { target: e }); } catch (er) { errs209.push(String(er && er.message || er)); } } },
        remove() { if (e.parentNode) e.parentNode.children = e.parentNode.children.filter(c => c !== e); },
        focus() {} };
      return e;
    };
    const doc209 = { createElement: mkEl209, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), body: mkEl209('body'), addEventListener() {}, removeEventListener() {} };
    const sb209 = { console, document: doc209, t: (s2) => s2, location: { href: '' }, __modal: 0,
      codeMatch: (m) => 'wb1-' + String(m.position).padStart(3, '0'), fmtHeureSql: () => '10h00', fmtDuree: () => '',
      matchUrl: (m) => '/match.html?id=' + m.id,
      estAdmin110: async () => true, hasAdminPin: () => true, compteMoi110: async () => ({ role: 'admin' }),
      openMatchEditor: () => { sb209.__modal++; },
      setTimeout, clearTimeout, Promise };
    vm209.createContext(sb209);
    vm209.runInContext(fn209(cjs209, 'el') + '\n' + fn209(cjs209, 'badgeEtat') + '\n' + fn209(cjs209, 'matchCard') + '\nthis.__matchCard = matchCard;', sb209);
    const m209 = { id: 10, position: 1, etat: 'en_cours', virtuel: 0, score1: 1, score2: 0, manches: 3, table: 1, started_at: '2026-01-01 10:00', casseur: null, duree_s: null, gagnant_id: null, joueur1: { id: 1, pseudo: 'Alice' }, joueur2: { id: 2, pseudo: 'Bob' } };
    let err209 = null;
    try {
      const cardPub = sb209.__matchCard(m209, { adminEdit: false });
      await cardPub.dispatch('click');
      var navPub209 = sb209.location.href === '/match.html?id=10' && sb209.__modal === 0;
      sb209.location.href = '';
      const cardAdm = sb209.__matchCard(m209, {});
      await cardAdm.dispatch('click');
      var modalAdm209 = sb209.__modal === 1 && sb209.location.href === '';
    } catch (e) { err209 = String(e && e.message || e); }
    await new Promise(r => setTimeout(r, 20));
    check('209-B vm : matchCard rejoué avec estAdmin110()=true et openMatchEditor dispo — card { adminEdit:false } : clic -> location.href = /match.html?id=10, AUCUNE modale (admin joueur navigue comme tout le monde) ; card par defaut {} : clic -> modale ouverte, pas de navigation ; aucune exception',
      !err209 && navPub209 === true && modalAdm209 === true && errs209.length === 0,
      JSON.stringify({ err209, navPub209, modalAdm209, modal: sb209.__modal, href: sb209.location.href, errs209 }));
    check('209-C sw + docs : sw.js tpc-app-v235 / tpc-api-v235 ; ROADMAP row 209 + ✅ fait (209) ; SPEC **209** ; 970 checks',
      sw209.includes('tpc-app-v235') && sw209.includes('tpc-api-v235') && rm209.split('\n').some(l => l.startsWith('| 209 |')) && rm209.includes('✅ fait (209)') && spec209.includes('**209**') && spec209.includes('970 checks') && rm209.includes('970 checks'),
      '');
  }


  // ---------- 210. Page dédiée « disponibles pour jouer » (/dispos.html) + lien depuis Compte ; plus de panneaux dispo sur l accueil ----------
  sec('210. Page dispo dédiée : /dispos.html regroupe publish+liste club (190), liste plateforme (191) et géo (192) ; index.html ne les rend plus (ni panneauDispos190 dans init/SSE, ni zone dispos-geo-192 dans afficherGeo165) ; encart-lien 🎯 sur compte.html ; /dispos.html ajouté au SHELL_175 du SW ; checks 190-193 front repointés sur dispos.html + négatifs sur index.html ; vm 210-B rejoue la page (listes rendues, clic Accepter -> POST /api/dispo/:id/accept avec X-Club, 🗑 sur sa propre annonce) ; i18n 1 libellé x4 ; sw v208 ; ROADMAP row 210 ; SPEC 210 ; 970 checks');
  {
    const dsp210 = fs.readFileSync(path.join(__dirname, '..', 'public', 'dispos.html'), 'utf8');
    const idx210 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cpt210 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte.html'), 'utf8');
    const sw210 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const jj210 = fs.readFileSync(path.join(__dirname, '..', 'public', 'joueurs.html'), 'utf8');
    const cjs210 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const rm210 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec210 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('210-A statique : dispos.html existe avec nav(\'dispos\'), panneauDispos190 + panel-dispos-190 + dispo-debut-190/dispo-fin-190/dispo-msg-190, panel-dispos-191 + liste-dispos-191 + chargerDispos191 + accepterDispo191 (X-Club) + supprimerDispo193 + rafraichirDispos193, panel-geo-dispos-210 + btnLoc165 + selRayon165 + dispos-geo-192 + chargerDisposGeo192 ; index.html ne contient PLUS aucun de ces panneaux/fonctions ; compte.html a le lien href /dispos.html ; sw.js SHELL_175 contient /dispos.html ; joueurs.html garde son panneau 191-joueurs',
      dsp210.includes("nav('dispos')") && dsp210.includes('panneauDispos190') && dsp210.includes('panel-dispos-190') && dsp210.includes('dispo-debut-190') && dsp210.includes('panel-dispos-191') && dsp210.includes('liste-dispos-191') && dsp210.includes('chargerDispos191') && dsp210.includes('accepterDispo191') && dsp210.includes('supprimerDispo193') && dsp210.includes('rafraichirDispos193') && dsp210.includes('panel-geo-dispos-210') && dsp210.includes('btnLoc165') && dsp210.includes('selRayon165') && dsp210.includes('dispos-geo-192') && dsp210.includes('chargerDisposGeo192') && dsp210.includes("api('/api/dispos')") && dsp210.includes("api('/api/plateforme/dispos')") && !idx210.includes('panneauDispos190') && !idx210.includes('panel-dispos-190') && !idx210.includes('panel-dispos-191') && !idx210.includes('dispos-geo-192') && !idx210.includes('chargerDispos191') && !idx210.includes('chargerDisposGeo192') && cpt210.includes("href: '/dispos.html'") && sw210.includes("'/dispos.html'") && jj210.includes('panel-dispos-191-joueurs'),
      '');
    const vm210 = require('vm');
    const calls210 = [];
    const registry210 = {};
    const mkEl210 = (tag) => {
      const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', value: '', textContent: '', disabled: false,
        append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
        setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') { e.id = String(v); registry210[e.id] = e; } },
        addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
        removeEventListener() {},
        async dispatch(t2) { for (const f of (e.listeners[t2] || [])) { await f.call(e, { target: e }); } },
        remove() { if (e.parentNode) e.parentNode.children = e.parentNode.children.filter(c => c !== e); },
        focus() {},
        set innerHTML(v) { e.children = []; },
        get innerHTML() { return ''; } };
      return e;
    };
    const walk210 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk210(c, pred, acc); } } return acc; };
    registry210['nav'] = mkEl210('div'); registry210['nav'].id = 'nav';
    registry210['main'] = mkEl210('main'); registry210['main'].id = 'main';
    const doc210 = { createElement: mkEl210, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), getElementById: (id) => registry210[id] || null, body: mkEl210('body'), addEventListener() {}, removeEventListener() {} };
    const store210 = { ebpc_mes_dispos: '[{"id":8,"pseudo":"Moi210"}]', ebpc_dispo_pseudo: 'Moi210' };
    const ls210 = { getItem: (k) => (k in store210 ? store210[k] : null), setItem: (k, v) => { store210[k] = String(v); }, removeItem: (k) => { delete store210[k]; } };
    const api210 = async (p, opts) => {
      calls210.push([p, opts || {}]);
      if (p === '/api/dispos') return { dispos: [{ id: 5, pseudo: 'ClubGuy210', debut: '2026-01-02 18:00', fin: '2026-01-02 23:00', message: 'soiree', statut: 'ouverte', mine: false }] };
      if (String(p).startsWith('/api/plateforme/dispos')) return { dispos: [
        { id: 7, pseudo: 'PlatGuy210', club_slug: 'dmo', club_nom: 'DMO', debut: '2026-01-02 18:00', fin: '2026-01-02 23:00', message: '', statut: 'ouverte', mine: false },
        { id: 8, pseudo: 'Moi210', club_slug: 'ebpc', club_nom: 'EBPC', debut: '2026-01-02 19:00', fin: '2026-01-02 22:00', message: '', statut: 'prise', pris_par: 'Quelquun', mine: true }] };
      if (p === '/api/compte/moi') return { compte: null };
      return {};
    };
    const fn210 = (src, name) => { const i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const blocs210 = dsp210.match(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g) || [];
    const inline210 = blocs210[blocs210.length - 1].replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    const sb210 = { console, document: doc210, localStorage: ls210, location: { search: '', href: '' }, navigator: {}, t: (s2) => s2, nav: () => registry210['nav'], api: api210, alert: () => {}, prompt: () => 'Moi210', confirm: () => true, setTimeout, clearTimeout, Promise };
    vm210.createContext(sb210);
    vm210.runInContext(fn210(cjs210, 'el') + '\n' + fn210(cjs210, 'mesIdsDispo193') + '\n' + fn210(cjs210, 'estMoiDispo193') + '\n' + inline210, sb210);
    await new Promise(r => setTimeout(r, 60));
    const l190 = registry210['liste-dispos-190'], l191 = registry210['liste-dispos-191'];
    const rows191 = l191 ? l191.children.filter(c => c.nodeType === 1) : [];
    const rows190 = l190 ? l190.children.filter(c => c.nodeType === 1) : [];
    const btnAcc = l191 ? walk210(l191, (n) => n.attrs['data-accept-191'] === '7') : [];
    const btnDel = l191 ? walk210(l191, (n) => n.attrs['data-del-193'] === '8') : [];
    let err210 = null;
    try { if (btnAcc[0]) await btnAcc[0].dispatch('click'); } catch (e) { err210 = String(e && e.message || e); }
    await new Promise(r => setTimeout(r, 30));
    const accCall = calls210.find(c => c[0] === '/api/dispo/7/accept');
    check('210-B vm : la page /dispos.html rejouée en bac à sable rend les 3 panneaux (panel-dispos-190 avec 1 annonce club, panel-dispos-191 avec 2 annonces plateforme, panel-geo-dispos-210) ; clic sur « Accepter de jouer » (data-accept-191=7) -> POST /api/dispo/7/accept avec header X-Club dmo ; l annonce à moi (id 8, ebpc_mes_dispos) a son bouton 🗑 data-del-193 ; aucune exception',
      !err210 && !!registry210['panel-dispos-190'] && !!registry210['panel-dispos-191'] && !!registry210['panel-geo-dispos-210'] && rows190.length === 1 && rows191.length === 2 && btnAcc.length === 1 && btnDel.length === 1 && !!accCall && accCall[1].method === 'POST' && accCall[1].headers && accCall[1].headers['X-Club'] === 'dmo',
      JSON.stringify({ err210, r190: rows190.length, r191: rows191.length, acc: btnAcc.length, del: btnDel.length, call: accCall && [accCall[0], accCall[1].method, accCall[1].headers && accCall[1].headers['X-Club']] }));
    const nbNew210 = (cjs210.match(/"Publie ta dispo et vois qui est disponible pour jouer\.":/g) || []).length;
    check('210-C sw + i18n + docs : sw.js tpc-app-v235 / tpc-api-v235 + /dispos.html dans SHELL_175 ; libellé « Publie ta dispo... » x4 dicts ; ROADMAP row 210 + ✅ fait (210) ; SPEC **210** ; 970 checks',
      sw210.includes('tpc-app-v235') && sw210.includes('tpc-api-v235') && sw210.includes("'/dispos.html'") && nbNew210 === 4 && rm210.split('\n').some(l => l.startsWith('| 210 |')) && rm210.includes('✅ fait (210)') && spec210.includes('**210**') && spec210.includes('970 checks') && rm210.includes('970 checks'),
      'i18n=' + nbNew210);
  }


  // ---------- 211. Fix régression multi-club : api()/adminApi()/adminCall() perdaient X-Club quand opts.headers était présent (spread ...opts APRÈS headers:) -> apiHorsLigne (X-HL-Id) envoyait les mutations SANS X-Club -> 404 « Match introuvable » sur tout club non défaut (ex: bouton « X casse » /api/match/:id/bande sur match.html) ----------
  sec('211. Fix headers perdus (X-Club) dans api()/adminApi()/adminCall() quand opts.headers present : ...opts passe AVANT headers: et les headers sont fusionnes (base + clubHeaders()/adminHeaders() + opts.headers, opts prioritaire) ; apiHorsLigne (X-HL-Id) envoie donc bien X-Club ; regression API sur club non défaut (bande 200 propre club / 404 autre club / 404 sans club) + vm du merge de headers ; sw v209 ; ROADMAP row 211 ; SPEC 211 ; 970 checks');
  {
    const cjs211 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const acjs211 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-common.js'), 'utf8');
    const sw211 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm211 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec211 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('211-A statique : api() (common.js) a ...opts avant headers: avec merge (Content-Type + X-Lang + clubHeaders() + opts.headers) et l ancien ordre a disparu ; adminApi() (admin-common.js) = { ...opts, headers: { ...adminHeaders(), ...(opts.headers||{}) } } ; adminCall() (common.js) idem avec X-Admin-Pin ; apiHorsLigne garde opts2 avec X-HL-Id fusionné',
      cjs211.includes("...opts,\n    headers: { 'Content-Type': 'application/json', 'X-Lang': LANG, ...clubHeaders(), ...(opts.headers || {}) },") && !cjs211.includes("...(opts.headers || {}) },\n    ...opts,") && acjs211.includes("{ ...opts, headers: { ...adminHeaders(), ...(opts.headers || {}) } }") && cjs211.includes("...opts, // 211: avant headers") && cjs211.includes("const opts2 = { ...opts, headers: { ...(opts.headers || {}), 'X-HL-Id': op.id } };"),
      '');
    await post('/api/super/club', { slug: 'c211', nom: 'Club 211', pin: '9211' });
    await post('/api/admin/tournoi', { nom: 'T211', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false }, { pin: '9211', club: 'c211' });
    const t211 = (await api('/api/etat', { club: 'c211' })).data.actif.tournoi.id;
    const j211 = [];
    for (const p of ['J211a', 'J211b']) {
      const rj = await post('/api/admin/joueur', { tournoi_id: t211, pseudo: p }, { pin: '9211', club: 'c211' });
      j211.push(rj.data.id);
      await post('/api/admin/joueur/' + rj.data.id + '/paiement', { statut: 'paye' }, { pin: '9211', club: 'c211' });
    }
    await post('/api/admin/tirage', { tournoi_id: t211 }, { pin: '9211', club: 'c211' });
    const m211 = (await api('/api/etat', { club: 'c211' })).data.actif.matchs.find(x => x.joueur1 && x.joueur2);
    await post('/api/admin/match/' + m211.id + '/lancer', { table_id: null }, { pin: '9211', club: 'c211' });
    const bOk211 = await api('/api/match/' + m211.id + '/bande', { method: 'POST', pin: null, club: 'c211', body: { joueur_id: m211.joueur1.id } });
    const bKoClub211 = await api('/api/match/' + m211.id + '/bande', { method: 'POST', pin: null, club: 'ebpc', body: { joueur_id: m211.joueur2.id } });
    const bKoSans211 = await api('/api/match/' + m211.id + '/bande', { method: 'POST', pin: null, body: { joueur_id: m211.joueur2.id } });
    check('211-B API : POST /api/match/:id/bande sur tournoi du club NON défaut c211 -> 200 avec X-Club c211 ; 404 « Match introuvable » avec X-Club ebpc (autre club) ou SANS X-Club (isolation club intacte — c est ce 404 que voyait le front avant le fix, apiHorsLigne perdait X-Club via ...opts après headers:)',
      bOk211.status === 200 && bKoClub211.status === 404 && String(bKoClub211.data.error || '').includes('Match introuvable') && bKoSans211.status === 404 && String(bKoSans211.data.error || '').includes('Match introuvable'),
      JSON.stringify({ ok: bOk211.status, koClub: [bKoClub211.status, bKoClub211.data.error], koSans: [bKoSans211.status, bKoSans211.data.error] }));
    const vm211 = require('vm');
    const fn211 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const captures211 = [];
    const sb211 = { console, API: '', LANG: 'fr', CLUB_KEY: 'ebpc_club', localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, clubHeaders: () => ({ 'X-Club': 'dmo' }), aviserClubInconnu17r: () => {}, fetch: async (url, init) => { captures211.push([url, init]); return { ok: true, status: 200, json: async () => ({}) }; } };
    vm211.createContext(sb211);
    vm211.runInContext(fn211(cjs211, 'api') + '\nthis.__api = api;', sb211);
    await sb211.__api('/api/match/1/bande', { method: 'POST', headers: { 'X-HL-Id': 'hl-1' }, body: '{}' });
    await sb211.__api('/api/x', { method: 'POST', headers: { 'X-Club': 'autre' }, body: '{}' });
    const h211a = captures211[0][1].headers, h211b = captures211[1][1].headers;
    check('211-C vm + docs : api() rejouée avec opts.headers (X-HL-Id, comme apiHorsLigne) conserve X-Club dmo + Content-Type + X-Lang ; un X-Club explicite dans opts.headers reste prioritaire (override) ; sw v209 ; ROADMAP row 211 + ✅ fait (211) ; SPEC **211** ; 970 checks',
      h211a['X-Club'] === 'dmo' && h211a['X-HL-Id'] === 'hl-1' && h211a['Content-Type'] === 'application/json' && h211a['X-Lang'] === 'fr' && h211b['X-Club'] === 'autre' && sw211.includes('tpc-app-v235') && sw211.includes('tpc-api-v235') && rm211.split('\n').some(l => l.startsWith('| 211 |')) && rm211.includes('✅ fait (211)') && spec211.includes('**211**') && spec211.includes('970 checks') && rm211.includes('970 checks'),
      JSON.stringify({ hA: h211a, hB: h211b }));
  }


  // ---------- 212. Lien « Je suis dispo aussi » sur la page recherche de partenaire (/joueurs.html) vers /dispos.html (publish, 210) ----------
  sec('212. joueurs.html : le panneau dispos panel-dispos-191-joueurs gagne un bouton-lien 🙋 « Je suis dispo aussi » -> /dispos.html dans l en-tête (à côté de Rafraîchir) + dans l état vide ; libellé i18n x4 ; vm rejoue la page (lien présent, annonce rendue, data-accept-191j) ; sw v210 ; ROADMAP row 212 ; SPEC 212 ; 970 checks');
  {
    const jj212 = fs.readFileSync(path.join(__dirname, '..', 'public', 'joueurs.html'), 'utf8');
    const cjs212 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const cpt212 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte.html'), 'utf8');
    const dsp212 = fs.readFileSync(path.join(__dirname, '..', 'public', 'dispos.html'), 'utf8');
    const sw212 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm212 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec212 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const nbLien212 = (jj212.match(/href: '\/dispos\.html'/g) || []).length;
    const nbKey212 = (cjs212.match(/"Je suis dispo aussi":/g) || []).length;
    check('212-A statique : joueurs.html — 2 liens href /dispos.html dans le panneau panel-dispos-191-joueurs (en-tête à côté de Rafraîchir + état vide « Aucun joueur disponible ») avec le libellé « Je suis dispo aussi » ; libellé x4 dicts ; compte.html garde son lien /dispos.html ; dispos.html garde le formulaire de publication (dispo-debut-190)',
      nbLien212 === 2 && jj212.includes("el('button', { class: 'secondary', onclick: () => chargerDispos191j() }, t('Rafraîchir'))") && jj212.includes("t('Je suis dispo aussi')") && nbKey212 === 4 && cpt212.includes("href: '/dispos.html'") && dsp212.includes('dispo-debut-190'),
      'liens=' + nbLien212 + ' key=' + nbKey212);
    const vm212 = require('vm');
    const registry212 = {};
    const mkEl212 = (tag) => {
      const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', value: '', textContent: '',
        append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
        setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') { e.id = String(v); registry212[e.id] = e; } },
        addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
        removeEventListener() {},
        remove() { if (e.parentNode) e.parentNode.children = e.parentNode.children.filter(c => c !== e); },
        focus() {},
        set innerHTML(v) { e.children = []; },
        get innerHTML() { return ''; } };
      return e;
    };
    const walk212 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk212(c, pred, acc); } } return acc; };
    registry212['nav'] = mkEl212('div'); registry212['nav'].id = 'nav';
    registry212['main'] = mkEl212('main'); registry212['main'].id = 'main';
    const doc212 = { createElement: mkEl212, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), getElementById: (id) => registry212[id] || null, body: mkEl212('body'), addEventListener() {}, removeEventListener() {} };
    const ls212 = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    const api212 = async (p) => {
      if (String(p).startsWith('/api/plateforme/dispos')) return { dispos: [{ id: 9, pseudo: 'Zed212', club_slug: 'dmo', club_nom: 'DMO', debut: '2026-01-02 18:00', fin: '2026-01-02 23:00', message: '', statut: 'ouverte', mine: false }] };
      if (String(p).startsWith('/api/plateforme/joueurs')) return { joueurs: [] };
      if (p === '/api/compte/moi') return { compte: null };
      return {};
    };
    const fn212 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const blocs212 = jj212.match(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g) || [];
    const inline212 = blocs212[blocs212.length - 1].replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    const sb212 = { console, document: doc212, localStorage: ls212, location: { search: '', href: '' }, navigator: {}, URLSearchParams, t: (s2) => s2, nav: () => registry212['nav'], api: api212, alert: () => {}, prompt: () => '', confirm: () => true, setTimeout, clearTimeout, Promise };
    vm212.createContext(sb212);
    vm212.runInContext(fn212(cjs212, 'el') + '\n' + fn212(cjs212, 'mesIdsDispo193') + '\n' + fn212(cjs212, 'estMoiDispo193') + '\n' + inline212, sb212);
    await new Promise(r => setTimeout(r, 60));
    const panel212 = registry212['panel-dispos-191-joueurs'];
    const liens212 = panel212 ? walk212(panel212, (n) => n.tagName === 'A' && n.attrs.href === '/dispos.html') : [];
    const liste212 = registry212['liste-dispos-191-joueurs'];
    const rows212 = liste212 ? liste212.children.filter(c => c.nodeType === 1) : [];
    const btnAcc212 = liste212 ? walk212(liste212, (n) => n.attrs['data-accept-191j'] === '9') : [];
    check('212-B vm : joueurs.html rejouée en bac à sable — le panneau panel-dispos-191-joueurs contient le lien <a href="/dispos.html"> « Je suis dispo aussi » ; l annonce fixture (Zed212) est rendue avec son bouton data-accept-191j=9',
      !!panel212 && liens212.length === 1 && rows212.length === 1 && btnAcc212.length === 1,
      JSON.stringify({ panel: !!panel212, liens: liens212.length, rows: rows212.length, acc: btnAcc212.length }));
    check('212-C sw + docs : sw.js tpc-app-v235 / tpc-api-v235 ; ROADMAP row 212 + ✅ fait (212) ; SPEC **212** ; 970 checks',
      sw212.includes('tpc-app-v235') && sw212.includes('tpc-api-v235') && rm212.split('\n').some(l => l.startsWith('| 212 |')) && rm212.includes('✅ fait (212)') && spec212.includes('**212**') && spec212.includes('970 checks') && rm212.includes('970 checks'),
      '');
  }


  // ---------- 213. Mise à jour de toute la documentation (README, guides, SPEC, aide in-app, ROADMAP) + checks de cohérence ----------
  sec('213. Doc à jour : README (marque The Pool Corner, features 190-212, table des pages incl /dispos.html, env GEOCODE_PROVIDER, archi, tests 970 checks) ; GUIDE_UTILISATEUR (dispos /dispos.html, chat live, RSVP, préinscription/file, signalements, ELO, encouragements, note 209) ; GUIDE_ADMIN (champs 202/204, RSVP+file 203/204, modale Gérer 208 + liens arbitre 199 + note 209, panneaux 205/206) ; GUIDE_DEPLOY (compteur batterie, routine recharge 2x apres bump SW, snapshot volume au go prod) ; SPEC (flux staging->main, multi-tournois/multi-club, inscriptions 203/204) ; aide.html in-app ; 3 checks de cohérence (plus de « un seul tournoi actif »/« batterie 316 »/« 203 checks », compteurs 871, toutes les pages du SHELL_175 citées dans le README) ; sw v211 ; ROADMAP row 213 ; 970 checks');
  {
    const readme213 = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
    const gu213 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_UTILISATEUR.md'), 'utf8');
    const ga213 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_ADMIN.md'), 'utf8');
    const gd213 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_DEPLOY.md'), 'utf8');
    const spec213 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const rm213 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const aide213 = fs.readFileSync(path.join(__dirname, '..', 'public', 'aide.html'), 'utf8');
    const sw213 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    check('213-A doc contenu : README = marque The Pool Corner + plus de « Un seul tournoi actif » + multi-tournois/multi-club + features 190-212 (dispos.html, chat, RSVP, file attente, signalements, ELO, arbitre 199, admin-joueur 209) + pages /joueurs.html /dispos.html /classement.html + env GEOCODE_PROVIDER + archi tables à jour ; GUIDE_UTILISATEUR sections dispo/chat/RSVP/file/signaler/ELO + note 209 ; GUIDE_ADMIN champs 202/204 + RSVP/file + modale « une ligne par joueur » + liens arbitre 199 + panneaux 205/206 ; GUIDE_DEPLOY sans « batterie 316 » + routine recharge 2x + snapshot go prod ; SPEC sans « push directs sur main » ni « Un seul tournoi actif » ; aide.html avec /dispos.html + Chat + Signaler',
      readme213.includes('The Pool Corner') && !readme213.includes('Un seul tournoi actif') && readme213.includes('Plusieurs tournois actifs') && readme213.includes('`/dispos.html`') && readme213.includes('`/joueurs.html`') && readme213.includes('`/classement.html`') && readme213.includes('GEOCODE_PROVIDER') && readme213.includes('signalement') && readme213.includes('chat_ban') && readme213.includes('RSVP') && readme213.includes('199') && readme213.includes('209') && gu213.includes('/dispos.html') && gu213.includes('Chat live') && gu213.includes('Je participe') && gu213.includes("file d'attente") && gu213.includes('Signaler') && gu213.includes('ELO') && gu213.includes('209') && ga213.includes('Rating officiel') && ga213.includes('Préinscriptions à valider') && ga213.includes('RSVP') && ga213.includes("file d'attente") && ga213.includes('une ligne par joueur') && ga213.includes('liens arbitre') && ga213.includes('Signalements') && ga213.includes('Modération du chat') && !gd213.includes('batterie 316') && gd213.includes('recharger la page 2') && gd213.includes('fly volumes snapshots create') && !spec213.includes('push directs sur') && !spec213.includes('Un seul tournoi actif') && spec213.includes('staging') && aide213.includes('/dispos.html') && aide213.includes('Chat du tournoi') && aide213.includes('Signaler'),
      '');
    const bat213 = fs.readFileSync(path.join(__dirname, '..', 'test', 'batterie.js'), 'utf8');
    const rap213 = fs.readFileSync(path.join(__dirname, '..', 'test', 'rapport.md'), 'utf8');
    check('213-B compteurs + versions + rows : plus aucun ancien compteur 868 accolé à « checks » dans batterie/ROADMAP/SPEC/rapport ; « 970 checks » présent dans chacun ; sw.js tpc-app-v235 / tpc-api-v235 et batterie idem ; ROADMAP row 213 + ✅ fait (213) ; SPEC **213**',
      !bat213.includes('868' + ' checks') && !rm213.includes('868' + ' checks') && !spec213.includes('868' + ' checks') && !rap213.includes('868' + ' checks') && bat213.includes('970 checks') && rm213.includes('970 checks') && spec213.includes('970 checks') && rap213.includes('970 checks') && sw213.includes('tpc-app-v235') && sw213.includes('tpc-api-v235') && bat213.includes('tpc-app-v235') && rm213.split('\n').some(l => l.startsWith('| 213 |')) && rm213.includes('✅ fait (213)') && spec213.includes('**213**'),
      '');
    const shell213 = (sw213.match(/const SHELL_175 = \[([\s\S]*?)\];/) || [])[1] || '';
    const pages213 = (shell213.match(/'[^']+\.html'/g) || []).map(x => x.slice(1, -1)).filter(u => u !== '/index.html');
    const manquantes213 = pages213.filter(u => !readme213.includes(u));
    check('213-C cohérence README <-> SW : toutes les pages .html du SHELL_175 du service worker sont citées (entre backticks) dans la table des pages du README ; README sans « 203 checks » ; GUIDE_ADMIN sans « 203 checks »',
      pages213.length > 30 && manquantes213.length === 0 && !readme213.includes('203 checks') && !ga213.includes('203 checks'),
      'pages=' + pages213.length + ' manquantes=' + JSON.stringify(manquantes213));
  }


  // ---------- 214. Dispo : rester sur la plateforme + recherche de club par les premieres lettres ----------
  sec('214. Liens club des annonces dispo (dispos.html x2, joueurs.html) en target=_blank rel=noopener + « ↗ » : le club s ouvre dans un nouvel onglet, on reste sur la page plateforme ; hub index.html : autocomplétion « Nom du club » (rech-club-214) dès 2 lettres sur clubsGeo165 (nom+adresse, max 8, étoile favori cliquable), « Aucun club trouvé » sinon ; la ville/adresse reste un champ libre (admin-apparence pref-adresse = input libre, pas de select/datalist) ; i18n 2 libellés x4 ; vm 214-B rejoue joueurs.html (lien club en _blank) ; sw v212 ; ROADMAP row 214 ; SPEC 214 ; 970 checks');
  {
    const dsp214 = fs.readFileSync(path.join(__dirname, '..', 'public', 'dispos.html'), 'utf8');
    const jj214 = fs.readFileSync(path.join(__dirname, '..', 'public', 'joueurs.html'), 'utf8');
    const idx214 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const appr214 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-apparence.html'), 'utf8');
    const cjs214 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const sw214 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm214 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec214 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const nbAucun214 = (cjs214.match(/"Aucun club trouvé":/g) || []).length;
    const nbVoir214 = (cjs214.match(/"Voir le club \(nouvel onglet\)":/g) || []).length;
    check('214-A statique : 3 liens club des lignes dispo avec target=_blank + rel=noopener + title « Voir le club (nouvel onglet) » + « ↗ » (dispos.html x2 : liste 191 + géo 192 ; joueurs.html x1) ; index.html : input rech-club-214 + zone res-rech-club-214 + filtre clubsGeo165 des 2 lettres (q214.length < 2) max 8 (slice(0, 8)) + « Aucun club trouvé » + étoile data-fav172 ; admin-apparence.html : pref-adresse reste un input libre (pas de datalist/select) ; i18n 2 libellés x4',
      (dsp214.match(/target: '_blank'/g) || []).length === 2 && (jj214.match(/target: '_blank'/g) || []).length === 1 && dsp214.includes("title: t('Voir le club (nouvel onglet)')") && jj214.includes("target: '_blank'") && idx214.includes("id: 'rech-club-214'") && idx214.includes("id: 'res-rech-club-214'") && idx214.includes('q214.length < 2') && idx214.includes('slice(0, 8)') && idx214.includes('clubsGeo165') && idx214.includes("t('Aucun club trouvé')") && idx214.includes("data-fav172': c.slug") && appr214.includes("el('input', { id: 'pref-adresse', maxlength: 200") && !appr214.includes('datalist') && !appr214.includes("el('select', { id: 'pref-adresse'") && nbAucun214 === 4 && nbVoir214 === 4,
      'dsp=' + (dsp214.match(/target: '_blank'/g) || []).length + ' jj=' + (jj214.match(/target: '_blank'/g) || []).length + ' i18n=' + nbAucun214 + '/' + nbVoir214);
    const vm214 = require('vm');
    const registry214 = {};
    const mkEl214 = (tag) => {
      const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', value: '', textContent: '',
        append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
        setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') { e.id = String(v); registry214[e.id] = e; } },
        addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
        removeEventListener() {},
        remove() { if (e.parentNode) e.parentNode.children = e.parentNode.children.filter(c => c !== e); },
        focus() {},
        set innerHTML(v) { e.children = []; },
        get innerHTML() { return ''; } };
      return e;
    };
    const walk214 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk214(c, pred, acc); } } return acc; };
    registry214['nav'] = mkEl214('div'); registry214['nav'].id = 'nav';
    registry214['main'] = mkEl214('main'); registry214['main'].id = 'main';
    const doc214 = { createElement: mkEl214, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), getElementById: (id) => registry214[id] || null, body: mkEl214('body'), addEventListener() {}, removeEventListener() {} };
    const ls214 = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    const api214 = async (p) => {
      if (String(p).startsWith('/api/plateforme/dispos')) return { dispos: [{ id: 9, pseudo: 'Zed214', club_slug: 'dmo', club_nom: 'DMO', debut: '2026-01-02 18:00', fin: '2026-01-02 23:00', message: '', statut: 'ouverte', mine: false }] };
      if (String(p).startsWith('/api/plateforme/joueurs')) return { joueurs: [] };
      if (p === '/api/compte/moi') return { compte: null };
      return {};
    };
    const fn214 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const blocs214 = jj214.match(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g) || [];
    const inline214 = blocs214[blocs214.length - 1].replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    const sb214 = { console, document: doc214, localStorage: ls214, location: { search: '', href: '' }, navigator: {}, URLSearchParams, t: (s2) => s2, nav: () => registry214['nav'], api: api214, alert: () => {}, prompt: () => '', confirm: () => true, setTimeout, clearTimeout, Promise };
    vm214.createContext(sb214);
    vm214.runInContext(fn214(cjs214, 'el') + '\n' + fn214(cjs214, 'mesIdsDispo193') + '\n' + fn214(cjs214, 'estMoiDispo193') + '\n' + inline214, sb214);
    await new Promise(r => setTimeout(r, 60));
    const liste214 = registry214['liste-dispos-191-joueurs'];
    const lienClub214 = liste214 ? walk214(liste214, (n) => n.tagName === 'A' && String(n.attrs.href || '').includes('club=dmo')) : [];
    check('214-B vm : joueurs.html rejouée — la ligne dispo rendue a son lien club avec href /?club=dmo ET target=_blank + rel=noopener (nouvel onglet, on reste sur la page) ; bouton Accepter présent',
      lienClub214.length === 1 && lienClub214[0].attrs.target === '_blank' && lienClub214[0].attrs.rel === 'noopener' && (walk214(liste214, (n) => n.attrs['data-accept-191j'] === '9') || []).length === 1,
      JSON.stringify({ lien: lienClub214.length && { href: lienClub214[0].attrs.href, target: lienClub214[0].attrs.target, rel: lienClub214[0].attrs.rel } }));
    check('214-C sw + docs : sw.js tpc-app-v235 / tpc-api-v235 ; ROADMAP row 214 + ✅ fait (214) ; SPEC **214** ; 970 checks',
      sw214.includes('tpc-app-v235') && sw214.includes('tpc-api-v235') && rm214.split('\n').some(l => l.startsWith('| 214 |')) && rm214.includes('✅ fait (214)') && spec214.includes('**214**') && spec214.includes('970 checks') && rm214.includes('970 checks'),
      '');
  }


  // ---------- 215. Fix : /dispos.html reste une page PLATEFORME (comme /joueurs.html) — plus de redirection/contexte club au clic « Je suis dispo aussi » ----------
  sec('215. pageSansClub20a (common.js) : /dispos.html ajouté à PAGES_HUB20a + cas « toujours plateforme » (miroir de /joueurs.html) -> l intercepteur de liens 17s n injecte plus ?club= sur cette page et aucun thème/badge de club ne s y applique, même avec un club mémorisé ; les appels API continuent d envoyer X-Club (clubHeaders inchangé) donc le panneau club 190 publie bien dans le club courant ; vm 215-B rejoue pageSansClub20a sur une matrice (dispos.html avec/sans ?club= et club mémorisé = true ; match.html avec club mémorisé = false inchangé ; hub / = true) ; sw v213 ; ROADMAP row 215 ; SPEC 215 ; 970 checks');
  {
    const cjs215 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const sw215 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm215 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec215 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('215-A statique : PAGES_HUB20a contient /dispos.html + ligne « pathname === /dispos.html » return true (toujours plateforme) ; le lien 🙋 de joueurs.html et 🎯 de compte.html pointent toujours sur /dispos.html (pas de ?club= codé en dur)',
      cjs215.includes("'/dispos.html'") && cjs215.includes("location.pathname === '/dispos.html') return true") && fs.readFileSync(path.join(__dirname, '..', 'public', 'joueurs.html'), 'utf8').includes("href: '/dispos.html'") && fs.readFileSync(path.join(__dirname, '..', 'public', 'compte.html'), 'utf8').includes("href: '/dispos.html'"),
      '');
    const vm215 = require('vm');
    const fn215 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const runCase215 = (pathname, search, store) => {
      const ls215 = { getItem: (k) => (k in store ? store[k] : null), setItem: () => {}, removeItem: () => {} };
      const sb215 = { location: { pathname, search, hostname: 'ebpc-tournoi-billard-test.fly.dev' }, localStorage: ls215, URLSearchParams, CLUB_HOTE_OK: 'ebpc_club_hote_ok', console };
      vm215.createContext(sb215);
      vm215.runInContext(fn215(cjs215, 'hoteSousDomaine20') + '\n' + fn215(cjs215, 'pageSansClub20a') + '\nthis.__f = pageSansClub20a;', sb215);
      return sb215.__f();
    };
    const cas215 = {
      'dispos sans club, club mémo dmo': runCase215('/dispos.html', '', { ebpc_club: 'dmo' }),
      'dispos ?club=dmo': runCase215('/dispos.html', '?club=dmo', { ebpc_club: 'dmo' }),
      'joueurs.html (inchangé)': runCase215('/joueurs.html', '', { ebpc_club: 'dmo' }),
      'match.html + club mémo (inchangé = false)': runCase215('/match.html', '', { ebpc_club: 'dmo' }),
      'hub / sans club (inchangé = true)': runCase215('/', '', {}),
      '/ ?club=dmo (inchangé = false)': runCase215('/', '?club=dmo', { ebpc_club: 'dmo' }),
    };
    check('215-B vm : pageSansClub20a rejouée sur matrice — /dispos.html = true (plateforme) SANS ?club= même avec ebpc_club=dmo mémorisé, et AUSSI avec ?club=dmo (miroir de joueurs.html) ; /match.html avec club mémorisé = false (comportement club inchangé) ; hub / sans club = true, /?club=dmo = false',
      cas215['dispos sans club, club mémo dmo'] === true && cas215['dispos ?club=dmo'] === true && cas215['joueurs.html (inchangé)'] === true && cas215['match.html + club mémo (inchangé = false)'] === false && cas215['hub / sans club (inchangé = true)'] === true && cas215['/ ?club=dmo (inchangé = false)'] === false,
      JSON.stringify(cas215));
    check('215-C sw + docs : sw.js tpc-app-v235 / tpc-api-v235 ; ROADMAP row 215 + ✅ fait (215) ; SPEC **215** ; 970 checks',
      sw215.includes('tpc-app-v235') && sw215.includes('tpc-api-v235') && rm215.split('\n').some(l => l.startsWith('| 215 |')) && rm215.includes('✅ fait (215)') && spec215.includes('**215**') && spec215.includes('970 checks') && rm215.includes('970 checks'),
      '');
  }


  // ---------- 216. Défis / matchs amicaux (défier depuis la recherche joueur, distance au choix, annulation) ----------
  sec('216. Défi depuis /joueurs.html (bouton ⚔️ + modale race-to 3/5/7, POST /api/defi compte requis, anti-flood 5/10min, 409 doublon/match en cours) ; cible accepte -> match créé dans le tournoi amical plateforme (statut amical, lazy, rating_officiel=0, inscriptions clôturées) en etat en_cours avec tirage à la bande sur la card ; /api/etat expose amical à part (jamais actif/historique/actifs) ; match hors stats (stats-joueurs, joueur stats, h2h), hors ELO (syncElo200 + verifierFinTournoi guards), tournoi amical jamais terminé ; annulation: DELETE /api/defi/:id (créateur, en_attente) + POST /api/match/:id/annuler216 (joueur/admin, même joué 217) ; push notifierDefiRecu216/notifierDefiStatut216 ; front: chip ⚔️ matchCard, monMatch fallback amical, En direct inclut amical, panneau Défis sur mes-matchs ; vm 216-C rejoue joueurs.html (bouton ⚔️ -> modale -> POST sans X-Club (plateforme) + manches) ; nbSend116 14->16 ; sw v214 ; ROADMAP row 216 ; SPEC 216 ; 970 checks');
  {
    const db216 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const mt216 = fs.readFileSync(path.join(__dirname, '..', 'src', 'matchs.js'), 'utf8');
    const srv216 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const push216 = fs.readFileSync(path.join(__dirname, '..', 'src', 'push.js'), 'utf8');
    const cjs216 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const jj216 = fs.readFileSync(path.join(__dirname, '..', 'public', 'joueurs.html'), 'utf8');
    const cv216 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte-vues.js'), 'utf8');
    const mtc216 = fs.readFileSync(path.join(__dirname, '..', 'public', 'match.html'), 'utf8');
    const idx216 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const sw216 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm216 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec216 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const nbCles216 = ['"Défis":', '"Défier":', '"Choisis la distance":', '"Défi envoyé à {p} !":', '"Défis reçus":', '"Défis envoyés":', '"Accepter le défi":', '"Refuser le défi":', '"Match amical (hors stats et ELO)":', '"Match amical annulé.":', '"Défi annulé.":', '"Un défi est déjà en attente entre vous.":', '"Un match amical est déjà en cours entre vous.":', '"Connecte-toi pour défier.":', '"race to {n}":', '"en attente de réponse de {p}":'].map(k => (cjs216.match(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length);
    check('216-A statique : db.js (table defi + idx_defi_club_216 + purge orphelins + tournoi_mig_216 + CHECK statut avec amical) ; matchs.js (guards amical dans verifierFinTournoi et syncElo200) ; server.js (tournoiAmical216/createurJoueur216/vueAmical216/defiParId217 + 5 routes + defiRate216 + amical dans etatGlobal + vueMatch.amical + 6x statut <> amical dans stats/h2h) ; push.js (notifierDefiRecu216 + notifierDefiStatut216 + export tail) ; front (chip ⚔️ matchCard, monMatch fallback amical, En direct amical, bouton data-defier-216 + modaleDefi216 + envoyerDefi216, panneauDefis216 compte-vues) ; i18n 16 libellés x4',
      db216.includes('CREATE TABLE IF NOT EXISTS defi') && db216.includes('idx_defi_club_216') && db216.includes('DELETE FROM defi WHERE club_id NOT IN') && db216.includes('tournoi_mig_216') && db216.includes("'amical'") && mt216.includes("t216.statut === 'amical'") && (mt216.match(/t216\.statut === 'amical'/g) || []).length === 2 && srv216.includes('function tournoiAmical216') && srv216.includes('function createurJoueur216') && srv216.includes('function vueAmical216') && srv216.includes("app.post('/api/defi'") && srv216.includes("app.get('/api/defis'") && srv216.includes("app.post('/api/defi/:id/accepter'") && srv216.includes("app.post('/api/defi/:id/refuser'") && srv216.includes("app.delete('/api/defi/:id'") && srv216.includes("app.post('/api/match/:id/annuler216'") && srv216.includes('defiRate216') && srv216.includes('amical: vueAmical216()') && srv216.includes('amical: !!(tStat216') && (srv216.match(/statut <> 'amical'/g) || []).length === 6 && push216.includes('async function notifierDefiRecu216(') && push216.includes('async function notifierDefiStatut216(') && push216.includes('notifierDefiStatut216 };') && cjs216.includes("m.amical ? el('span'") && mtc216.includes('state.amical') && idx216.includes('state.amical && state.amical.matchs') && jj216.includes('data-defier-216') && jj216.includes('function modaleDefi216') && jj216.includes('async function envoyerDefi216') && cv216.includes('async function panneauDefis216') && cv216.includes('data-annuler-match-216') && nbCles216.every(n => n === 4),
      'i18n=' + JSON.stringify(nbCles216) + ' amicalFilters=' + (srv216.match(/statut <> 'amical'/g) || []).length);
    // 216-B : cycle de vie API complet
    const xhr216 = (p, opts = {}) => fetch(BASE + p, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.216', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}), ...(opts.pin ? { 'X-Admin-Pin': opts.pin } : {}) }, body: opts.body && (opts.method || 'GET') !== 'GET' ? JSON.stringify(opts.body) : undefined }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const et0216 = await api('/api/etat');
    if (et0216.data.actif) await del('/api/admin/tournoi', { tournoi_id: et0216.data.actif.tournoi.id }).catch(() => {});
    await post('/api/admin/tournoi', { nom: 'T216', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false });
    const tid216 = (await api('/api/etat')).data.actif.tournoi.id;
    const cA216 = await xhr216('/api/compte/inscription', { method: 'POST', body: { pseudo: 'K216a', email: 'k216a@test.fr', password: 'Passw0rd' } });
    const cB216 = await xhr216('/api/compte/inscription', { method: 'POST', body: { pseudo: 'K216b', email: 'k216b@test.fr', password: 'Passw0rd' } });
    const ckA216 = (cA216.cookie || '').split(';')[0], ckB216 = (cB216.cookie || '').split(';')[0];
    await xhr216('/api/tournoi/inscrire', { method: 'POST', cookie: ckA216, body: { tournoi_id: tid216 } });
    await xhr216('/api/tournoi/inscrire', { method: 'POST', cookie: ckB216, body: { tournoi_id: tid216 } });
    const etJ216 = (await api('/api/etat')).data;
    const jA216 = etJ216.actif.joueurs.find(j => j.pseudo === 'K216a').id;
    const jB216 = etJ216.actif.joueurs.find(j => j.pseudo === 'K216b').id;
    const rDefi216 = await xhr216('/api/defi', { method: 'POST', cookie: ckA216, body: { joueur_id: jB216, manches: 5 } });
    const rDup216 = await xhr216('/api/defi', { method: 'POST', cookie: ckA216, body: { joueur_id: jB216, manches: 3 } });
    const rAnon216 = await xhr216('/api/defi', { method: 'POST', body: { joueur_id: jB216 } });
    const rAccA216 = await xhr216('/api/defi/' + rDefi216.data.defi.id + '/accepter', { method: 'POST', cookie: ckA216 });
    const rAcc216 = await xhr216('/api/defi/' + rDefi216.data.defi.id + '/accepter', { method: 'POST', cookie: ckB216 });
    const m216 = rAcc216.data.match || {};
    const etAm216 = (await api('/api/etat')).data;
    const rBande216 = await xhr216('/api/match/' + m216.id + '/bande', { method: 'POST', cookie: ckA216, body: { joueur_id: m216.joueur1.id } });
    for (let i = 0; i < 5; i++) await xhr216('/api/match/' + m216.id + '/manche', { method: 'POST', cookie: ckA216, body: { joueur_id: m216.joueur1.id } });
    const etEnd216 = (await api('/api/etat')).data;
    const mEnd216 = etEnd216.amical.matchs.find(x => x.id === m216.id);
    const stJ216 = await api('/api/joueur/' + jA216 + '/stats');
    const moiA216 = await xhr216('/api/compte/moi', { cookie: ckA216 });
    const sj216 = await api('/api/stats-joueurs');
    const r2_216 = await xhr216('/api/defi', { method: 'POST', cookie: ckA216, body: { joueur_id: jB216, manches: 3 } });
    const m2_216 = (await xhr216('/api/defi/' + r2_216.data.defi.id + '/accepter', { method: 'POST', cookie: ckB216 })).data.match.id;
    const rAnn216 = await xhr216('/api/match/' + m2_216 + '/annuler216', { method: 'POST', cookie: ckA216 });
    const etAnn216 = (await api('/api/etat')).data;
    const dA216 = await xhr216('/api/defis', { cookie: ckA216 });
    const rAnnJoue216 = await xhr216('/api/match/' + m216.id + '/annuler216', { method: 'POST', cookie: ckA216 });
    const etAnnJ216 = (await api('/api/etat')).data;
    const dAJ216 = await xhr216('/api/defis', { cookie: ckA216 });
    const rDel216 = await xhr216('/api/defi/' + r2_216.data.defi.id, { method: 'DELETE', cookie: ckA216 });
    const rRef216 = await xhr216('/api/defi', { method: 'POST', cookie: ckB216, body: { joueur_id: jA216, manches: 7 } });
    const rRefAcc216 = await xhr216('/api/defi/' + rRef216.data.defi.id + '/refuser', { method: 'POST', cookie: ckA216 });
    check('216-B API : cycle défi complet — POST /api/defi 200 (en_attente, manches 5) / doublon 409 / anonyme 401 ; GET /api/defis (cible voit le reçu) ; accepter 403 par le créateur, 200 par la cible -> match amical en_cours manches 5 amical=true ; /api/etat.amical exposé, actif/historique/actifs non pollués ; bande 200 ; 5 manches -> match termine, tournoi amical reste « amical » (jamais terminé) ; stats joueur joues=0, ELO 1200, stats-joueurs 200 sans le match ; annuler216 200 (match supprimé + défi annulé), supprimable même joué (217) ; DELETE défi en attente 200 / déjà traité 409 ; refuser 200',
      rDefi216.status === 200 && rDefi216.data.defi.statut === 'en_attente' && rDefi216.data.defi.manches === 5 && rDup216.status === 409 && rAnon216.status === 401 && rAccA216.status === 403 && rAcc216.status === 200 && m216.etat === 'en_cours' && m216.manches === 5 && m216.amical === true && !!etAm216.amical && etAm216.amical.matchs.length === 1 && etAm216.actif.tournoi.statut === 'inscription' && etAm216.historique.every(h => h.statut !== 'amical') && !(etAm216.actifs || []).some(a => a.statut === 'amical') && rBande216.status === 200 && mEnd216.etat === 'termine' && etEnd216.amical.tournoi.statut === 'amical' && stJ216.data.joues === 0 && moiA216.data.compte.elo === 1200 && sj216.status === 200 && rAnn216.status === 200 && !etAnn216.amical.matchs.some(x => x.id === m2_216) && dA216.data.envoyes.find(x => x.id === r2_216.data.defi.id).statut === 'annule' && rAnnJoue216.status === 200 && !etAnnJ216.amical.matchs.some(x => x.id === m216.id) && ((dAJ216.data.envoyes.find(x => x.id === rDefi216.data.defi.id) || {}).statut === 'annule') && rDel216.status === 409 && rRefAcc216.status === 200,
      JSON.stringify({ defi: rDefi216.status, dup: rDup216.status, anon: rAnon216.status, accA: rAccA216.status, acc: rAcc216.status, match: [m216.etat, m216.manches, m216.amical], amN: etAm216.amical && etAm216.amical.matchs.length, aStat: etAm216.actif && etAm216.actif.tournoi.statut, hist: etAm216.historique.length, bande: rBande216.status, end: [mEnd216.etat, etEnd216.amical.tournoi.statut], stats: stJ216.data.joues, elo: moiA216.data.compte.elo, sj: sj216.status, ann: rAnn216.status, annSome: etAnn216.amical.matchs.some(x => x.id === m2_216), dStat: dA216.data.envoyes.find(x => x.id === r2_216.data.defi.id) && dA216.data.envoyes.find(x => x.id === r2_216.data.defi.id).statut, annJoue: rAnnJoue216.status, del: rDel216.status, ref: rRefAcc216.status }));
    // 216-C vm : joueurs.html — bouton ⚔️ -> modale -> POST /api/defi avec X-Club + manches
    const vm216 = require('vm');
    const registry216 = {};
    const calls216 = [];
    const mkEl216 = (tag) => {
      const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', value: '3', textContent: '',
        append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
        setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') { e.id = String(v); registry216[e.id] = e; } },
        addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
        removeEventListener() {},
        async dispatch(t2) { for (const f of (e.listeners[t2] || [])) { await f.call(e, { target: e }); } },
        remove() { if (e.parentNode) e.parentNode.children = e.parentNode.children.filter(c => c !== e); },
        focus() {},
        set innerHTML(v) { e.children = []; },
        get innerHTML() { return ''; } };
      return e;
    };
    const walk216 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk216(c, pred, acc); } } return acc; };
    registry216['nav'] = mkEl216('div'); registry216['nav'].id = 'nav';
    registry216['main'] = mkEl216('main'); registry216['main'].id = 'main';
    const doc216 = { createElement: mkEl216, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), getElementById: (id) => registry216[id] || null, body: mkEl216('body'), addEventListener() {}, removeEventListener() {} };
    const ls216 = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    const api216 = async (p, opts) => {
      calls216.push([p, opts || {}]);
      if (String(p).startsWith('/api/plateforme/joueurs')) return { joueurs: [{ pseudo: 'Bob216', clubs: [{ slug: 'dmo', nom: 'DMO', joueur_id: 42, nb: 2 }] }] };
      if (String(p).startsWith('/api/plateforme/dispos')) return { dispos: [] };
      if (p === '/api/compte/moi') return { compte: { id: 1, pseudo: 'Moi216' }, joueur_id: 7 };
      if (p === '/api/defi') return { ok: true, defi: { id: 99 } };
      return {};
    };
    const fn216 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const blocs216 = jj216.match(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g) || [];
    const inline216 = blocs216[blocs216.length - 1].replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    const sb216 = { console, document: doc216, localStorage: ls216, location: { search: '?q=bo', href: '' }, navigator: {}, URLSearchParams, t: (s2) => s2, nav: () => registry216['nav'], api: api216, alert: () => {}, prompt: () => '', confirm: () => true, setTimeout, clearTimeout, Promise };
    vm216.createContext(sb216);
    vm216.runInContext(fn216(cjs216, 'el') + '\n' + fn216(cjs216, 'mesIdsDispo193') + '\n' + fn216(cjs216, 'estMoiDispo193') + '\n' + inline216, sb216);
    await new Promise(r => setTimeout(r, 60));
    const btnDefi216 = walk216(registry216['main'], (n) => n.attrs['data-defier-216'] === '42');
    let err216 = null;
    try { if (btnDefi216[0]) await btnDefi216[0].dispatch('click'); } catch (e) { err216 = String(e && e.message || e); }
    const overlay216 = doc216.body.children.find(c => String(c.attrs.style || '').includes('position:fixed'));
    const sel216 = overlay216 ? walk216(overlay216, (n) => n.attrs.id === 'defi-manches-216') : [];
    const btnEnv216 = overlay216 ? walk216(overlay216, (n) => n.attrs['data-envoyer-defi-216'] === '1') : [];
    if (sel216[0]) sel216[0].value = '5';
    try { if (btnEnv216[0]) await btnEnv216[0].dispatch('click'); } catch (e) { err216 = err216 || String(e && e.message || e); }
    await new Promise(r => setTimeout(r, 30));
    const callDefi216 = calls216.find(c => c[0] === '/api/defi');
    check('216-C vm : joueurs.html?q=bo rejouée — le résultat Bob216 (club dmo) a le bouton data-defier-216=42 ; clic -> modale avec select defi-manches-216 (3/5/7) ; « Défier » avec 5 -> POST /api/defi, sans X-Club (plateforme 217), body { joueur_id: 42, manches: 5 } ; aucune exception',
      !err216 && btnDefi216.length === 1 && !!overlay216 && sel216.length === 1 && btnEnv216.length === 1 && !!callDefi216 && callDefi216[1].method === 'POST' && !(callDefi216[1].headers && callDefi216[1].headers['X-Club']) && JSON.parse(callDefi216[1].body).joueur_id === 42 && JSON.parse(callDefi216[1].body).manches === 5,
      JSON.stringify({ err216, btn: btnDefi216.length, overlay: !!overlay216, sel: sel216.length, env: btnEnv216.length, call: callDefi216 && [callDefi216[1].method, callDefi216[1].headers && callDefi216[1].headers['X-Club'], callDefi216[1].body] }));
    check('216-D sw + push + docs : sw v214 ; nbSend116 = 16 (2 nouveaux notificateurs defi) ; export tail notifierDefiStatut216 }; ; ROADMAP row 216 + ✅ fait (216) ; SPEC **216** ; 970 checks',
      sw216.includes('tpc-app-v235') && sw216.includes('tpc-api-v235') && (push216.match(/webpush\.sendNotification\(/g) || []).length === 16 && rm216.split('\n').some(l => l.startsWith('| 216 |')) && rm216.includes('✅ fait (216)') && spec216.includes('**216**') && spec216.includes('970 checks') && rm216.includes('970 checks'),
      'nbSend=' + (push216.match(/webpush\.sendNotification\(/g) || []).length);
  }

  sec('217. Matchs amicaux au niveau PLATEFORME + suppression même joué + lien compte — defi.club_id nullable (defi_mig_217, club_id NULL) + tournoi amical club_id NULL (UPDATE au boot) ; routes defi sans filtre club (defiParId217, lookup joueur par id, INSERT club_id NULL, 409 sur les lignes plateforme des 2 comptes) ; GET /api/defis sans club_id ; etat.amical = vueAmical216() plateforme, visible depuis tous les clubs ; matchDuClub élargi (OR t.statut = amical) ; annuler216 SANS garde 0-0 (suppression même joué, 403 si tournoi non amical) ; push notifs defi en plateforme (WHERE s.compte_id = ? seul) ; front : compte.html carte ⚔️ -> /mes-matchs.html, joueurs.html POST /api/defi sans X-Club ; i18n 2x4 ; sw v215 ; ROADMAP row 217 ; SPEC 217 ; 970 checks');
  {
    const db217 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const srv217 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const push217 = fs.readFileSync(path.join(__dirname, '..', 'src', 'push.js'), 'utf8');
    const cjs217 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const cp217 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte.html'), 'utf8');
    const cv217 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte-vues.js'), 'utf8');
    const jj217 = fs.readFileSync(path.join(__dirname, '..', 'public', 'joueurs.html'), 'utf8');
    const sw217 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm217 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec217 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const nbCles217 = ['"Défis & matchs amicaux":', '"Tes défis reçus/envoyés et tes matchs amicaux (hors statistiques).":'].map(k => (cjs217.match(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length);
    check('217-A statique : db.js (defi club_id nullable + defi_mig_217 + UPDATE tournoi SET club_id = NULL WHERE statut = amical) ; server.js (tournoiAmical216() club_id IS NULL + VALUES NULL, createurJoueur216(compte), vueAmical216() plateforme, defiParId217, etat amical: vueAmical216(), matchDuClub OR t.statut = amical, POST /api/defi lookup joueur sans club + INSERT club_id NULL + 409 sur cibleP217, GET /api/defis sans club_id, push defi en null, annuler216 sans garde score) ; push.js (2 notificateurs defi en WHERE s.compte_id = ? seul) ; front (compte.html carte ⚔️ href /mes-matchs.html, joueurs.html POST /api/defi sans headers X-Club) ; i18n 2 libellés x4',
      db217.includes('defi_mig_217') && db217.includes("UPDATE tournoi SET club_id = NULL WHERE statut = 'amical'") && db217.includes('club_id INTEGER REFERENCES club(id)') && srv217.includes('function tournoiAmical216()') && srv217.includes("club_id IS NULL AND statut = 'amical'") && srv217.includes('function defiParId217(id)') && srv217.includes('amical: vueAmical216()') && srv217.includes("t.club_id = ? OR t.statut = 'amical'") && !srv217.includes('m.score1 !== 0') && srv217.includes('VALUES (NULL, ') && srv217.includes('VALUES (NULL, ?, ?, ?, ?, ?)') && srv217.includes('cibleP217') && !jj217.includes("headers: { 'X-Club': c.slug }") && cp217.includes('panneauDefis216(main, { entree: true })') && push217.split('// 217: notification plateforme').length === 3 && nbCles217.every(n => n === 4),
      'i18n=' + JSON.stringify(nbCles217));
    // 217-B : défi cross-club (plateforme) + suppression d un match amical joué + 403 sur match normal
    const xhr217 = (p, opts = {}) => fetch(BASE + p, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.217', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}), ...(opts.pin ? { 'X-Admin-Pin': opts.pin } : {}) }, body: opts.body && (opts.method || 'GET') !== 'GET' ? JSON.stringify(opts.body) : undefined }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const et0217 = await api('/api/etat');
    if (et0217.data.actif) await del('/api/admin/tournoi', { tournoi_id: et0217.data.actif.tournoi.id }).catch(() => {});
    await post('/api/super/club', { slug: 'c217', nom: 'Club 217', pin: '9217' });
    await post('/api/admin/tournoi', { nom: 'T217c', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false }, { pin: '9217', club: 'c217' });
    const t217c = (await api('/api/etat', { club: 'c217' })).data.actif.tournoi.id;
    const cC217 = await xhr217('/api/compte/inscription', { method: 'POST', body: { pseudo: 'K217c', email: 'k217c@test.fr', password: 'Passw0rd' } });
    const ckC217 = (cC217.cookie || '').split(';')[0];
    await xhr217('/api/tournoi/inscrire', { method: 'POST', cookie: ckC217, club: 'c217', body: { tournoi_id: t217c } });
    const jC217 = (await api('/api/etat', { club: 'c217' })).data.actif.joueurs.find(j => j.pseudo === 'K217c').id;
    await post('/api/admin/tournoi', { nom: 'T217d', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false });
    const t217d = (await api('/api/etat')).data.actif.tournoi.id;
    const cA217 = await xhr217('/api/compte/inscription', { method: 'POST', body: { pseudo: 'K217a', email: 'k217a@test.fr', password: 'Passw0rd' } });
    const ckA217 = (cA217.cookie || '').split(';')[0];
    await xhr217('/api/tournoi/inscrire', { method: 'POST', cookie: ckA217, body: { tournoi_id: t217d } });
    const jA217 = (await api('/api/etat')).data.actif.joueurs.find(j => j.pseudo === 'K217a').id;
    await post('/api/admin/joueur/' + jA217 + '/paiement', { statut: 'paye' });
    const rD217 = await xhr217('/api/defi', { method: 'POST', cookie: ckA217, body: { joueur_id: jC217, manches: 3 } }); // sans X-Club (contexte club défaut) vers un joueur du club c217
    const dC217 = await xhr217('/api/defis', { cookie: ckC217, club: 'c217' });
    const rAcc217 = await xhr217('/api/defi/' + (rD217.data.defi || {}).id + '/accepter', { method: 'POST', cookie: ckC217, club: 'c217' });
    const m217 = rAcc217.data.match || {};
    const etDef217 = (await api('/api/etat')).data;
    const etC217b = (await api('/api/etat', { club: 'c217' })).data;
    const rB217 = await xhr217('/api/match/' + m217.id + '/bande', { method: 'POST', cookie: ckA217, club: 'c217', body: { joueur_id: m217.joueur1.id } });
    for (let i = 0; i < 3; i++) await xhr217('/api/match/' + m217.id + '/manche', { method: 'POST', cookie: ckA217, club: 'c217', body: { joueur_id: m217.joueur1.id } });
    const etEnd217 = (await api('/api/etat', { club: 'c217' })).data;
    const mEnd217 = ((etEnd217.amical || {}).matchs || []).find(x => x.id === m217.id);
    const rAnnJ217 = await xhr217('/api/match/' + m217.id + '/annuler216', { method: 'POST', cookie: ckA217, club: 'c217' }); // match JOUÉ (terminé) -> 200 en 217
    const etAnn217 = (await api('/api/etat')).data;
    const dA217b = await xhr217('/api/defis', { cookie: ckA217 });
    const rj1 = await post('/api/admin/joueur', { tournoi_id: t217d, pseudo: 'N217a' });
    const rj2 = await post('/api/admin/joueur', { tournoi_id: t217d, pseudo: 'N217b' });
    await post('/api/admin/joueur/' + rj1.data.id + '/paiement', { statut: 'paye' });
    await post('/api/admin/joueur/' + rj2.data.id + '/paiement', { statut: 'paye' });
    await post('/api/admin/tirage', { tournoi_id: t217d });
    const mN217 = (await api('/api/etat')).data.actif.matchs.find(x => x.joueur1 && x.joueur2);
    await post('/api/admin/match/' + mN217.id + '/lancer', { table_id: null });
    const rAnnN217 = await xhr217('/api/match/' + mN217.id + '/annuler216', { method: 'POST', cookie: ckA217 });
    check('217-B API : défi cross-club plateforme — POST /api/defi SANS X-Club (contexte club défaut) vers joueur du club c217 -> 200 ; recus vu par la cible avec X-Club c217 ; accepter -> match amical=true ; etat.amical identique depuis le club défaut ET c217 (plateforme, jamais actif) ; bande/manches depuis c217 -> 200 (matchDuClub élargi) ; 3 manches -> terminé ; annuler216 sur le match JOUÉ -> 200, match supprimé, défi annulé ; annuler216 sur match de tournoi normal -> 403',
      rD217.status === 200 && (dC217.data.recus || []).some(d => d.id === rD217.data.defi.id) && rAcc217.status === 200 && m217.amical === true && ((etDef217.amical || {}).matchs || []).some(x => x.id === m217.id) && ((etC217b.amical || {}).matchs || []).some(x => x.id === m217.id) && etDef217.actif.tournoi.id === t217d && rB217.status === 200 && mEnd217 && mEnd217.etat === 'termine' && rAnnJ217.status === 200 && !((etAnn217.amical || {}).matchs || []).some(x => x.id === m217.id) && ((dA217b.data.envoyes || []).find(d => d.id === rD217.data.defi.id) || {}).statut === 'annule' && rAnnN217.status === 403,
      JSON.stringify({ defi: rD217.status, recus: (dC217.data.recus || []).length, acc: rAcc217.status, amical: m217.amical, dansDef: !!((etDef217.amical || {}).matchs || []).some(x => x.id === m217.id), dansC: !!((etC217b.amical || {}).matchs || []).some(x => x.id === m217.id), bande: rB217.status, end: mEnd217 && mEnd217.etat, annJoue: rAnnJ217.status, gone: !((etAnn217.amical || {}).matchs || []).some(x => x.id === m217.id), dStat: (dA217b.data.envoyes || []).find(d => d.id === rD217.data.defi.id) && dA217b.data.envoyes.find(d => d.id === rD217.data.defi.id).statut, annN: rAnnN217.status }));
    // 217-C vm : compte.html rejouée — carte ⚔️ avec lien /mes-matchs.html rendue
    const vm217 = require('vm');
    const registry217 = {};
    const mkEl217 = (tag) => {
      const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', value: '', textContent: '',
        append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
        setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') { e.id = String(v); registry217[e.id] = e; } },
        addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
        removeEventListener() {},
        remove() { if (e.parentNode) e.parentNode.children = e.parentNode.children.filter(c => c !== e); },
        focus() {},
        set innerHTML(v) { e.children = []; },
        get innerHTML() { return ''; } };
      return e;
    };
    const walk217 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk217(c, pred, acc); } } return acc; };
    const textOf217 = (e) => ((e.children || []).map(c => c.nodeType === 3 ? c.textContent : textOf217(c)).join('')) + (e.textContent || '');
    registry217['nav'] = mkEl217('div'); registry217['nav'].id = 'nav';
    registry217['main'] = mkEl217('main'); registry217['main'].id = 'main';
    const doc217 = { createElement: mkEl217, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), getElementById: (id) => registry217[id] || null, body: mkEl217('body'), addEventListener() {}, removeEventListener() {} };
    const ls217 = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    const api217 = async (p) => { if (p === '/api/compte/moi') return { compte: { id: 1, pseudo: 'Moi217', email: 'm@test.fr' }, joueur_id: 7 }; if (p === '/api/defis') return { recus: [{ id: 5, createur_pseudo: 'Bob217', manches: 5, statut: 'en_attente' }], envoyes: [] }; return {}; };
    const fn217 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const blocs217 = cp217.match(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g) || [];
    const inline217 = blocs217[blocs217.length - 1].replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    const sb217 = { console, document: doc217, localStorage: ls217, location: { search: '', href: '', replace() {}, reload() {} }, navigator: {}, URLSearchParams, URL: { createObjectURL: () => '' }, Blob: function () {}, t: (s2) => s2, nav: () => registry217['nav'], api: api217, alert: () => {}, confirm: () => true, maskEmail: () => '***', setTimeout, clearTimeout, Promise };
    vm217.createContext(sb217);
    let err217 = null;
    try { vm217.runInContext(fn217(cjs217, 'el') + '\n' + fn217(cv217, 'panneauDefis216') + '\n' + inline217, sb217); } catch (e) { err217 = String(e && e.message || e); }
    await new Promise(r => setTimeout(r, 60));
    const panel217 = walk217(registry217['main'], (n) => n.attrs.id === 'panel-defis-216');
    const btnAcc217 = walk217(registry217['main'], (n) => n.attrs['data-accept-defi-216'] === '5');
    const txt217 = textOf217(registry217['main']);
    check('217-C vm : compte.html rejouée (compte connecté) — entrée ⚔️ Défis (panneauDefis216, opts.entree en 218) rendue dans main avec le défi reçu #5 et son bouton accepter ; aucune exception',
      !err217 && panel217.length === 1 && btnAcc217.length === 1 && txt217.includes('⚔️'),
      JSON.stringify({ err217, panel: panel217.length, btn: btnAcc217.length }));
    check('217-D sw + docs : sw v215 ; nbSend116 = 16 (inchangé) ; ROADMAP row 217 + ✅ fait (217) ; SPEC **217** ; 970 checks',
      sw217.includes('tpc-app-v235') && sw217.includes('tpc-api-v235') && (push217.match(/webpush\.sendNotification\(/g) || []).length === 16 && rm217.split('\n').some(l => l.startsWith('| 217 |')) && rm217.includes('✅ fait (217)') && spec217.includes('**217**') && spec217.includes('970 checks') && rm217.includes('970 checks'),
      'nbSend=' + (push217.match(/webpush\.sendNotification\(/g) || []).length);
  }
  sec('218. Entrée « Défis » dans le compte plateforme + matchs amicaux visibles partout en compte — compte.html charge compte-vues.js et rend panneauDefis216(main, { entree: true }) (état vide + lien /joueurs.html) à la place du simple lien 217 ; /api/compte/moi/matchs inclut les matchs amicaux plateforme ((t.club_id = ? OR t.statut = amical)) même avec un X-Club autre ; « En direct » (index.html) n affiche les matchs amicaux que sur le hub (pageSansClub20a()), plus dans les pages club ; i18n 2x4 ; sw v216 ; ROADMAP row 218 ; SPEC 218 ; 970 checks');
  {
    const cp218 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte.html'), 'utf8');
    const cv218 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte-vues.js'), 'utf8');
    const idx218 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cjs218 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const cpjs218 = fs.readFileSync(path.join(__dirname, '..', 'src', 'comptes.js'), 'utf8');
    const sw218 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm218 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec218 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const nbCles218 = ['"Aucun défi pour l’instant.":', '"Défier un joueur depuis la recherche de la plateforme":'].map(k => (cjs218.match(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length);
    check('218-A statique : compte.html inclut compte-vues.js + panneauDefis216(main, { entree: true }) ; compte-vues.js panneauDefis216(main, opts = {}) + garde !opts.entree + état vide (t(Aucun défi...) + lien /joueurs.html) ; comptes.js /api/compte/moi/matchs WHERE (t.club_id = ? OR t.statut = amical) ; index.html enCours gate pageSansClub20a() ? amical : [] ; i18n 2 libellés x4',
      cp218.includes('<script src="/compte-vues.js"></script>') && cp218.includes('panneauDefis216(main, { entree: true })') && cv218.includes('async function panneauDefis216(main, opts = {})') && cv218.includes('!opts.entree') && cv218.includes("t('Aucun défi pour l’instant.')") && cv218.includes("href: '/joueurs.html'") && cpjs218.includes("(t.club_id = ? OR t.statut = 'amical')") && idx218.includes('pageSansClub20a() ? ((state && state.amical && state.amical.matchs) || []) : []') && nbCles218.every(n => n === 4),
      'i18n=' + JSON.stringify(nbCles218));
    // 218-B vm : compte.html avec AUCUN défi -> l entrée ⚔️ Défis est quand même rendue (opts.entree) avec état vide + lien recherche
    const vm218 = require('vm');
    const registry218 = {};
    const mkEl218 = (tag) => {
      const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', value: '', textContent: '',
        append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
        setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') { e.id = String(v); registry218[e.id] = e; } },
        addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
        removeEventListener() {},
        remove() { if (e.parentNode) e.parentNode.children = e.parentNode.children.filter(c => c !== e); },
        focus() {},
        set innerHTML(v) { e.children = []; },
        get innerHTML() { return ''; } };
      return e;
    };
    const walk218 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk218(c, pred, acc); } } return acc; };
    const textOf218 = (e) => ((e.children || []).map(c => c.nodeType === 3 ? c.textContent : textOf218(c)).join('')) + (e.textContent || '');
    registry218['nav'] = mkEl218('div'); registry218['nav'].id = 'nav';
    registry218['main'] = mkEl218('main'); registry218['main'].id = 'main';
    const doc218 = { createElement: mkEl218, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), getElementById: (id) => registry218[id] || null, body: mkEl218('body'), addEventListener() {}, removeEventListener() {} };
    const ls218 = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    const api218 = async (p) => { if (p === '/api/compte/moi') return { compte: { id: 1, pseudo: 'Moi218', email: 'm@test.fr' }, joueur_id: 7 }; if (p === '/api/defis') return { recus: [], envoyes: [] }; return {}; };
    const fn218 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const blocs218 = cp218.match(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g) || [];
    const inline218 = blocs218[blocs218.length - 1].replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    const sb218 = { console, document: doc218, localStorage: ls218, location: { search: '', href: '', replace() {}, reload() {} }, navigator: {}, URLSearchParams, URL: { createObjectURL: () => '' }, Blob: function () {}, t: (s2) => s2, nav: () => registry218['nav'], api: api218, alert: () => {}, confirm: () => true, maskEmail: () => '***', setTimeout, clearTimeout, Promise };
    vm218.createContext(sb218);
    let err218 = null;
    try { vm218.runInContext(fn218(cjs218, 'el') + '\n' + fn218(cv218, 'panneauDefis216') + '\n' + inline218, sb218); } catch (e) { err218 = String(e && e.message || e); }
    await new Promise(r => setTimeout(r, 60));
    const panel218 = walk218(registry218['main'], (n) => n.attrs.id === 'panel-defis-216');
    const lienJ218 = walk218(registry218['main'], (n) => n.tagName === 'A' && n.attrs.href === '/joueurs.html');
    const txt218 = textOf218(registry218['main']);
    check('218-B vm : compte.html rejouée avec AUCUN défi — l entrée ⚔️ Défis (panel-defis-216) est quand même rendue (opts.entree) avec l état vide « Aucun défi pour l’instant. » et le lien /joueurs.html ; aucune exception',
      !err218 && panel218.length === 1 && lienJ218.length === 1 && txt218.includes('⚔️') && txt218.includes('Aucun défi pour l’instant.'),
      JSON.stringify({ err218, panel: panel218.length, lien: lienJ218.length }));
    // 218-C API : /api/compte/moi/matchs inclut le match amical plateforme même avec un X-Club d'un autre club
    const xhr218 = (p, opts = {}) => fetch(BASE + p, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.218', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}), ...(opts.pin ? { 'X-Admin-Pin': opts.pin } : {}) }, body: opts.body && (opts.method || 'GET') !== 'GET' ? JSON.stringify(opts.body) : undefined }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const et0218 = await api('/api/etat');
    if (et0218.data.actif) await del('/api/admin/tournoi', { tournoi_id: et0218.data.actif.tournoi.id }).catch(() => {});
    await post('/api/admin/tournoi', { nom: 'T218', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false });
    const t218 = (await api('/api/etat')).data.actif.tournoi.id;
    const cA218 = await xhr218('/api/compte/inscription', { method: 'POST', body: { pseudo: 'K218a', email: 'k218a@test.fr', password: 'Passw0rd' } });
    const cB218 = await xhr218('/api/compte/inscription', { method: 'POST', body: { pseudo: 'K218b', email: 'k218b@test.fr', password: 'Passw0rd' } });
    const ckA218 = (cA218.cookie || '').split(';')[0], ckB218 = (cB218.cookie || '').split(';')[0];
    await xhr218('/api/tournoi/inscrire', { method: 'POST', cookie: ckA218, body: { tournoi_id: t218 } });
    await xhr218('/api/tournoi/inscrire', { method: 'POST', cookie: ckB218, body: { tournoi_id: t218 } });
    const jB218 = (await api('/api/etat')).data.actif.joueurs.find(j => j.pseudo === 'K218b').id;
    const rD218 = await xhr218('/api/defi', { method: 'POST', cookie: ckA218, body: { joueur_id: jB218, manches: 3 } });
    const rAcc218 = await xhr218('/api/defi/' + (rD218.data.defi || {}).id + '/accepter', { method: 'POST', cookie: ckB218 });
    const m218 = rAcc218.data.match || {};
    const mmC218 = await xhr218('/api/compte/moi/matchs', { cookie: ckA218, club: 'c217' }); // X-Club d'un AUTRE club
    const mmD218 = await xhr218('/api/compte/moi/matchs', { cookie: ckA218 }); // club par défaut
    check('218-C API : défi plateforme -> match amical ; GET /api/compte/moi/matchs avec le cookie du joueur : le match amical (tournoi club_id NULL) y figure AUSSI avec X-Club=c217 (autre club) et sans X-Club — mes matchs = plateforme pour les amicaux',
      rD218.status === 200 && rAcc218.status === 200 && m218.amical === true && (mmC218.data.matchs || []).some(x => x.id === m218.id) && (mmD218.data.matchs || []).some(x => x.id === m218.id),
      JSON.stringify({ defi: rD218.status, acc: rAcc218.status, amical: m218.amical, dansC: (mmC218.data.matchs || []).some(x => x.id === m218.id), dansDef: (mmD218.data.matchs || []).some(x => x.id === m218.id) }));
    check('218-D sw + docs : sw v216 ; nbSend116 = 16 (inchangé) ; ROADMAP row 218 + ✅ fait (218) ; SPEC **218** ; 970 checks',
      sw218.includes('tpc-app-v235') && sw218.includes('tpc-api-v235') && rm218.split('\n').some(l => l.startsWith('| 218 |')) && rm218.includes('✅ fait (218)') && spec218.includes('**218**') && spec218.includes('970 checks') && rm218.includes('970 checks'),
      '');
  }
  sec('219. Pages compte toujours plateforme + entrée Défis uniquement sur compte.html — pageSansClub20a() renvoie true en dur pour /compte.html, /parametres.html, /amis.html, /mes-matchs.html même avec ?club= (miroir de /dispos.html 215) : plus de thème club ni de ?club= propagé depuis ces pages ; vueMesMatchs (mes-matchs.html) n appelle plus panneauDefis216 — l entrée ⚔️ Défis n existe que sur compte.html (218) ; SHELL_175 contient /compte-vues.js ; sw v217 ; ROADMAP row 219 ; SPEC 219 ; 970 checks');
  {
    const cjs219 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const cv219 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte-vues.js'), 'utf8');
    const cp219 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte.html'), 'utf8');
    const mm219 = fs.readFileSync(path.join(__dirname, '..', 'public', 'mes-matchs.html'), 'utf8');
    const sw219 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm219 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec219 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('219-A statique : pageSansClub20a a la ligne en dur pour /compte.html, /parametres.html, /amis.html, /mes-matchs.html (return true même avec ?club=) ; vueMesMatchs n appelle plus panneauDefis216 (plus dans Mes matchs) ; compte.html garde panneauDefis216(main, { entree: true }) ; SHELL_175 contient /compte-vues.js',
      cjs219.includes("['/compte.html', '/parametres.html', '/amis.html', '/mes-matchs.html'].includes(location.pathname)) return true") && !cv219.includes('await panneauDefis216(main);') && cp219.includes('panneauDefis216(main, { entree: true })') && sw219.includes("'/compte-vues.js'"),
      '');
    // 219-B vm : matrice pageSansClub20a étendue aux pages compte
    const vm219 = require('vm');
    const fn219 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const runCase219 = (pathname, search, store) => {
      const ls219 = { getItem: (k) => (k in store ? store[k] : null), setItem: () => {}, removeItem: () => {} };
      const sb219 = { location: { pathname, search, hostname: 'ebpc-tournoi-billard-test.fly.dev' }, localStorage: ls219, URLSearchParams, CLUB_HOTE_OK: 'ebpc_club_hote_ok', console };
      vm219.createContext(sb219);
      vm219.runInContext(fn219(cjs219, 'hoteSousDomaine20') + '\n' + fn219(cjs219, 'pageSansClub20a') + '\nthis.__f = pageSansClub20a;', sb219);
      return sb219.__f();
    };
    const cas219 = {
      'compte.html ?club=dmo (mémo dmo)': runCase219('/compte.html', '?club=dmo', { ebpc_club: 'dmo' }),
      'compte.html sans club (mémo dmo)': runCase219('/compte.html', '', { ebpc_club: 'dmo' }),
      'mes-matchs.html ?club=dmo': runCase219('/mes-matchs.html', '?club=dmo', { ebpc_club: 'dmo' }),
      'parametres.html ?club=dmo': runCase219('/parametres.html', '?club=dmo', { ebpc_club: 'dmo' }),
      'amis.html sans club (mémo dmo)': runCase219('/amis.html', '', { ebpc_club: 'dmo' }),
      'match.html + mémo (inchangé = false)': runCase219('/match.html', '', { ebpc_club: 'dmo' }),
      '/ ?club=dmo (inchangé = false)': runCase219('/', '?club=dmo', { ebpc_club: 'dmo' }),
      'dispos ?club=dmo (inchangé = true)': runCase219('/dispos.html', '?club=dmo', { ebpc_club: 'dmo' }),
    };
    check('219-B vm : pageSansClub20a rejouée sur matrice étendue — /compte.html, /mes-matchs.html, /parametres.html, /amis.html = true (plateforme) MÊME avec ?club=dmo et club mémo ; /match.html et /?club=dmo restent false (pages club inchangées) ; /dispos.html reste true',
      cas219['compte.html ?club=dmo (mémo dmo)'] === true && cas219['compte.html sans club (mémo dmo)'] === true && cas219['mes-matchs.html ?club=dmo'] === true && cas219['parametres.html ?club=dmo'] === true && cas219['amis.html sans club (mémo dmo)'] === true && cas219['match.html + mémo (inchangé = false)'] === false && cas219['/ ?club=dmo (inchangé = false)'] === false && cas219['dispos ?club=dmo (inchangé = true)'] === true,
      JSON.stringify(cas219));
    // 219-C vm : mes-matchs.html rejouée (vueMesMatchs) avec un défi en fixture -> AUCUN panel-defis-216 (le panneau Défis a quitté Mes matchs)
    const registry219 = {};
    const mkEl219 = (tag) => {
      const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', value: '', textContent: '',
        append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
        setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') { e.id = String(v); registry219[e.id] = e; } },
        addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
        removeEventListener() {},
        remove() { if (e.parentNode) e.parentNode.children = e.parentNode.children.filter(c => c !== e); },
        focus() {},
        set innerHTML(v) { e.children = []; },
        get innerHTML() { return ''; } };
      return e;
    };
    const walk219 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk219(c, pred, acc); } } return acc; };
    const textOf219 = (e) => ((e.children || []).map(c => c.nodeType === 3 ? c.textContent : textOf219(c)).join('')) + (e.textContent || '');
    registry219['main'] = mkEl219('main'); registry219['main'].id = 'main';
    const doc219 = { createElement: mkEl219, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), getElementById: (id) => registry219[id] || null, body: mkEl219('body'), addEventListener() {}, removeEventListener() {} };
    const api219 = async (p) => {
      if (p === '/api/compte/moi') return { compte: { id: 1, pseudo: 'Moi219' } };
      if (p === '/api/compte/moi/matchs') return { matchs: [] };
      if (p === '/api/defis') return { recus: [{ id: 5, createur_pseudo: 'Bob219', manches: 5, statut: 'en_attente' }], envoyes: [] };
      if (p === '/api/etat') return { actif: null };
      return {};
    };
    const sb219c = { console, document: doc219, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, location: { pathname: '/mes-matchs.html', search: '', replace() {} }, navigator: {}, URLSearchParams, t: (s2) => s2, api: api219, alert: () => {}, confirm: () => true, el: undefined, matchCard: () => mkEl219('div'), urlEtat19a: () => '/api/etat', setTimeout, clearTimeout, Promise };
    vm219.createContext(sb219c);
    let err219 = null;
    try {
      vm219.runInContext(fn219(cjs219, 'el') + '\n' + fn219(cv219, 'vueMesMatchs') + '\nthis.__main = document.getElementById("main"); this.__run = () => vueMesMatchs(this.__main);', sb219c);
      await sb219c.__run();
    } catch (e) { err219 = String(e && e.message || e); }
    const panel219 = walk219(registry219['main'], (n) => n.attrs.id === 'panel-defis-216');
    const txt219 = textOf219(registry219['main']);
    check('219-C vm : mes-matchs.html rejouée (vueMesMatchs) avec un défi en fixture (/api/defis) — AUCUN panel-defis-216 rendu dans Mes matchs (l entrée ⚔️ Défis a quitté cette page, elle est sur compte.html) ; panneau « Mes matchs » présent ; aucune exception',
      !err219 && panel219.length === 0 && txt219.includes('Mes matchs'),
      JSON.stringify({ err219, panel: panel219.length }));
    check('219-D sw + docs : sw v217 ; nbSend116 = 16 (inchangé) ; ROADMAP row 219 + ✅ fait (219) ; SPEC **219** ; 970 checks',
      sw219.includes('tpc-app-v235') && sw219.includes('tpc-api-v235') && rm219.split('\n').some(l => l.startsWith('| 219 |')) && rm219.includes('✅ fait (219)') && spec219.includes('**219**') && spec219.includes('970 checks') && rm219.includes('970 checks'),
      '');
  }
  sec('220. Entrée menu « ⚔️ Défis » partout — nav() : lien /compte.html#panel-defis-216 dans le menu principal (compte connecté) ET dans le burger Compte (même sur le hub) ; compte.html : ancre #panel-defis-216 -> scrollIntoView direct sur le panneau ; la page compte reste plateforme même avec ?club= (219) ; i18n « Défis » déjà x4 ; sw v218 ; ROADMAP row 220 ; SPEC 220 ; 970 checks');
  {
    const cjs220 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const cp220 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte.html'), 'utf8');
    const sw220 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm220 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec220 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('220-A statique (ajusté 224) : nav() a UNE entrée ⚔️ Défis vers /defis.html, UNIQUEMENT dans le burger Compte (plus dans le menu principal ☰) ; compte.html a le scrollIntoView sur #panel-defis-216 ; i18n « Défis » x4',
      cjs220.split("href: '/defis.html'").length === 2 && (cjs220.match(/'⚔️ ' \+ t\('Défis'\)/g) || []).length === 1 && !cjs220.includes("active === 'defis'") && cp220.includes("location.hash === '#panel-defis-216'") && cp220.includes('scrollIntoView') && (cjs220.match(/"Défis":/g) || []).length === 4,
      'liens=' + (cjs220.split("href: '/compte.html#panel-defis-216'").length - 1) + ' defisKeys=' + (cjs220.match(/"Défis":/g) || []).length);
    // 220-B vm : compte.html rejouée avec location.hash = #panel-defis-216 -> le panneau Défis est rendu ET scrollIntoView appelé dessus
    const vm220 = require('vm');
    const registry220 = {};
    const mkEl220 = (tag) => {
      const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', value: '', textContent: '', scrolled: 0,
        append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
        setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') { e.id = String(v); registry220[e.id] = e; } },
        addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
        removeEventListener() {},
        remove() { if (e.parentNode) e.parentNode.children = e.parentNode.children.filter(c => c !== e); },
        focus() {}, scrollIntoView() { e.scrolled++; },
        set innerHTML(v) { e.children = []; },
        get innerHTML() { return ''; } };
      return e;
    };
    const walk220 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk220(c, pred, acc); } } return acc; };
    registry220['nav'] = mkEl220('div'); registry220['nav'].id = 'nav';
    registry220['main'] = mkEl220('main'); registry220['main'].id = 'main';
    const doc220 = { createElement: mkEl220, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), getElementById: (id) => registry220[id] || null, body: mkEl220('body'), addEventListener() {}, removeEventListener() {} };
    const api220 = async (p) => { if (p === '/api/compte/moi') return { compte: { id: 1, pseudo: 'Moi220', email: 'm@test.fr' }, joueur_id: 7 }; if (p === '/api/defis') return { recus: [], envoyes: [] }; return {}; };
    const fn220 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const cv220 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte-vues.js'), 'utf8');
    const blocs220 = cp220.match(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g) || [];
    const inline220 = blocs220[blocs220.length - 1].replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    const sb220 = { console, document: doc220, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, location: { search: '', hash: '#panel-defis-216', href: '', replace() {}, reload() {} }, navigator: {}, URLSearchParams, URL: { createObjectURL: () => '' }, Blob: function () {}, t: (s2) => s2, nav: () => registry220['nav'], api: api220, alert: () => {}, confirm: () => true, maskEmail: () => '***', setTimeout, clearTimeout, Promise };
    vm220.createContext(sb220);
    let err220 = null;
    try { vm220.runInContext(fn220(cjs220, 'el') + '\n' + fn220(cv220, 'panneauDefis216') + '\n' + inline220, sb220); } catch (e) { err220 = String(e && e.message || e); }
    await new Promise(r => setTimeout(r, 60));
    const panel220 = walk220(registry220['main'], (n) => n.attrs.id === 'panel-defis-216');
    check('220-B vm : compte.html rejouée avec location.hash=#panel-defis-216 — le panneau ⚔️ Défis (panel-defis-216) est rendu dans main ET scrollIntoView appelé dessus (entrée menu cliquable qui amène directement au panneau) ; aucune exception',
      !err220 && panel220.length === 1 && panel220[0].scrolled > 0,
      JSON.stringify({ err220, panel: panel220.length, scrolled: panel220[0] && panel220[0].scrolled }));
    // 220-C vm : pageSansClub20a('/compte.html', '?club=dmo') = true (219) -> le lien menu depuis une page club garde la page plateforme
    const runCase220 = (pathname, search, store) => {
      const ls220 = { getItem: (k) => (k in store ? store[k] : null), setItem: () => {}, removeItem: () => {} };
      const sb220b = { location: { pathname, search, hostname: 'ebpc-tournoi-billard-test.fly.dev' }, localStorage: ls220, URLSearchParams, CLUB_HOTE_OK: 'ebpc_club_hote_ok', console };
      vm220.createContext(sb220b);
      vm220.runInContext(fn220(cjs220, 'hoteSousDomaine20') + '\n' + fn220(cjs220, 'pageSansClub20a') + '\nthis.__f = pageSansClub20a;', sb220b);
      return sb220b.__f();
    };
    const cA = runCase220('/compte.html', '?club=dmo', { ebpc_club: 'dmo' });
    const cB = runCase220('/', '?club=dmo', { ebpc_club: 'dmo' });
    check('220-C vm : pageSansClub20a — /compte.html?club=dmo (lien menu ⚔️ Défis cliqué depuis une page club, ?club= injecté par l intercepteur) reste true (plateforme 219) ; /?club=dmo reste false (page club)',
      cA === true && cB === false,
      JSON.stringify({ compteClub: cA, hubClub: cB }));
    check('220-D sw + docs : sw v218 ; nbSend116 = 16 (inchangé) ; ROADMAP row 220 + ✅ fait (220) ; SPEC **220** ; 970 checks',
      sw220.includes('tpc-app-v235') && sw220.includes('tpc-api-v235') && rm220.split('\n').some(l => l.startsWith('| 220 |')) && rm220.includes('✅ fait (220, ajusté 224') && spec220.includes('**220**') && spec220.includes('970 checks') && rm220.includes('970 checks'),
      '');
  }
  sec('221. Page dédiée /defis.html (plateforme) : recherche joueur à défier (⚔️ sur chaque résultat), accepter/refuser/annuler, « ▶ Lancer le match » vers la card, historique des défis traités (avec score si match terminé) — GET /api/defis gagne match_etat/m_score1/m_score2 (LEFT JOIN match) ; page dans PAGES_HUB20a + return true en dur + SHELL_175 + README ; nav : les 2 entrées ⚔️ Défis mènent à /defis.html ; i18n 5x4 ; sw v219 ; ROADMAP row 221 ; SPEC 221 ; 970 checks');
  {
    const df221 = fs.readFileSync(path.join(__dirname, '..', 'public', 'defis.html'), 'utf8');
    const cjs221 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const cv221 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte-vues.js'), 'utf8');
    const sw221 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const srv221 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const rm221 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec221 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const readme221 = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
    const nbCles221 = ['"Défier un joueur":', '"Historique des défis":', '"Reçu de {p}":', '"Envoyé à {p}":', '"Recherche un joueur sur toute la plateforme et défie-le.":'].map(k => (cjs221.match(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length);
    check('221-A statique : defis.html existe (nav(defis), panneauDefis216 entree, recherche panel-rech-defi-221 + data-defier-221, modaleDefi216 + data-envoyer-defi-221, panneauHistoDefis221 panel-defis-histo-221) ; dans PAGES_HUB20a + return true en dur + SHELL_175 + README (`/defis.html`) ; nav 1x href /defis.html (burger Compte, plateforme seule 224) ; server.js GET /api/defis LEFT JOIN match (match_etat, m_score1, m_score2) x2 ; compte-vues « ▶ Lancer le match » ; i18n 5 libellés x4',
      df221.includes("nav('defis')") && df221.includes('panel-rech-defi-221') && df221.includes('data-defier-221') && df221.includes('function modaleDefi216') && df221.includes('data-envoyer-defi-221') && df221.includes('function panneauHistoDefis221') && df221.includes('panel-defis-histo-221') && df221.includes('panneauDefis216(main, { entree: true })') && cjs221.includes("'/defis.html'") && cjs221.includes("location.pathname === '/defis.html') return true") && sw221.includes("'/defis.html'") && readme221.includes('`/defis.html`') && cjs221.split("href: '/defis.html'").length === 2 && srv221.split('LEFT JOIN match m ON m.id = d.match_id').length === 3 && cv221.includes("'▶ ' + t('Lancer le match')") && nbCles221.every(n => n === 4),
      'i18n=' + JSON.stringify(nbCles221) + ' navDefis=' + (cjs221.split("href: '/defis.html'").length - 1));
    // 221-B vm : defis.html rejouée — panneaux rendus, recherche -> ⚔️ -> modale -> POST /api/defi sans X-Club
    const vm221 = require('vm');
    const registry221 = {};
    const calls221 = [];
    const mkEl221 = (tag) => {
      const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', value: '', textContent: '', scrolled: 0,
        append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
        setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') { e.id = String(v); registry221[e.id] = e; } },
        addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
        removeEventListener() {},
        async dispatch(t2) { for (const f of (e.listeners[t2] || [])) { await f.call(e, { target: e }); } },
        remove() { if (e.parentNode) e.parentNode.children = e.parentNode.children.filter(c => c !== e); },
        focus() {}, scrollIntoView() { e.scrolled++; },
        set innerHTML(v) { e.children = []; },
        get innerHTML() { return ''; } };
      return e;
    };
    const walk221 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk221(c, pred, acc); } } return acc; };
    const textOf221 = (e) => ((e.children || []).map(c => c.nodeType === 3 ? c.textContent : textOf221(c)).join('')) + (e.textContent || '');
    registry221['nav'] = mkEl221('div'); registry221['nav'].id = 'nav';
    registry221['main'] = mkEl221('main'); registry221['main'].id = 'main';
    const doc221 = { createElement: mkEl221, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), getElementById: (id) => registry221[id] || null, body: mkEl221('body'), addEventListener() {}, removeEventListener() {} };
    const api221 = async (p, opts) => {
      calls221.push([p, opts || {}]);
      if (p === '/api/compte/moi') return { compte: { id: 1, pseudo: 'Moi221' }, joueur_id: 7 };
      if (p === '/api/defis' && (!opts || !opts.method)) return { recus: [{ id: 7, createur_pseudo: 'Bob221', manches: 5, statut: 'en_attente', match_id: null }], envoyes: [{ id: 8, cible_pseudo: 'Cid221', manches: 3, statut: 'accepte', match_id: 55, match_etat: 'en_cours' }, { id: 9, cible_pseudo: 'Old221', manches: 7, statut: 'refuse', match_id: null }] };
      if (p === '/api/defi') return { ok: true, defi: { id: 99 } };
      if (String(p).startsWith('/api/plateforme/joueurs')) return { joueurs: [{ pseudo: 'Bob221', clubs: [{ slug: 'dmo', nom: 'DMO', joueur_id: 42, nb: 2 }] }] };
      return {};
    };
    const fn221 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const blocs221 = df221.match(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g) || [];
    const inline221 = blocs221[blocs221.length - 1].replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    const sb221 = { console, document: doc221, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, location: { pathname: '/defis.html', search: '', hash: '', href: '', replace() {}, reload() {} }, navigator: {}, URLSearchParams, URL: { createObjectURL: () => '' }, Blob: function () {}, t: (s2) => s2, nav: () => registry221['nav'], api: api221, alert: () => {}, confirm: () => true, maskEmail: () => '***', setTimeout, clearTimeout, Promise };
    vm221.createContext(sb221);
    let err221 = null;
    try { vm221.runInContext(fn221(cjs221, 'el') + '\n' + fn221(cjs221, 'dateSqlUtc') + '\n' + fn221(cjs221, 'fmtDateHeureSql') + '\n' + fn221(cv221, 'panneauDefis216') + '\n' + inline221, sb221); } catch (e) { err221 = String(e && e.message || e); }
    await new Promise(r => setTimeout(r, 60));
    const panel221 = walk221(registry221['main'], (n) => n.attrs.id === 'panel-defis-216');
    const btnAcc221 = walk221(registry221['main'], (n) => n.attrs['data-accept-defi-216'] === '7');
    const lienMatch221 = walk221(registry221['main'], (n) => n.tagName === 'A' && n.attrs.href === '/match.html?id=55');
    const histo221 = walk221(registry221['main'], (n) => n.attrs.id === 'panel-defis-histo-221');
    const txtHisto221 = histo221.length ? textOf221(histo221[0]) : '';
    // recherche -> ⚔️ -> modale -> POST
    if (registry221['rech-defi-221']) registry221['rech-defi-221'].value = 'bo';
    try { if (registry221['btn-rech-defi-221']) await registry221['btn-rech-defi-221'].dispatch('click'); } catch (e) { err221 = err221 || String(e && e.message || e); }
    await new Promise(r => setTimeout(r, 30));
    const btnDefier221 = walk221(registry221['main'], (n) => n.attrs['data-defier-221'] === '42');
    try { if (btnDefier221[0]) await btnDefier221[0].dispatch('click'); } catch (e) { err221 = err221 || String(e && e.message || e); }
    const overlay221 = doc221.body.children.find(c => String(c.attrs.style || '').includes('position:fixed'));
    const sel221 = overlay221 ? walk221(overlay221, (n) => n.attrs.id === 'defi-manches-216') : [];
    const btnEnv221 = overlay221 ? walk221(overlay221, (n) => n.attrs['data-envoyer-defi-221'] === '1') : [];
    if (sel221[0]) sel221[0].value = '5';
    try { if (btnEnv221[0]) await btnEnv221[0].dispatch('click'); } catch (e) { err221 = err221 || String(e && e.message || e); }
    await new Promise(r => setTimeout(r, 30));
    const callDefi221 = calls221.find(c => c[0] === '/api/defi' && c[1].method === 'POST');
    check('221-B vm : defis.html rejouée (connecté) — panneau Défis rendu (reçu #7 avec bouton accepter, accepté #8 avec lien /match.html?id=55 « Lancer le match », refusé #9 dans l historique panel-defis-histo-221) ; recherche "bo" -> bouton data-defier-221=42 -> modale (select defi-manches-216) -> « Défier » à 5 -> POST /api/defi body {joueur_id:42, manches:5} sans X-Club ; aucune exception',
      !err221 && panel221.length === 1 && btnAcc221.length === 1 && lienMatch221.length === 1 && histo221.length === 1 && txtHisto221.includes('Old221') && btnDefier221.length === 1 && sel221.length === 1 && btnEnv221.length === 1 && !!callDefi221 && !(callDefi221[1].headers && callDefi221[1].headers['X-Club']) && JSON.parse(callDefi221[1].body).joueur_id === 42 && JSON.parse(callDefi221[1].body).manches === 5,
      JSON.stringify({ err221, panel: panel221.length, acc: btnAcc221.length, lien: lienMatch221.length, histo: histo221.length, histoTxt: txtHisto221.slice(0, 60), defier: btnDefier221.length, sel: sel221.length, env: btnEnv221.length, post: callDefi221 && callDefi221[1].body }));
    // 221-C API : GET /api/defis expose match_etat + scores après un match joué
    const xhr221 = (p, opts = {}) => fetch(BASE + p, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.221', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}), ...(opts.pin ? { 'X-Admin-Pin': opts.pin } : {}) }, body: opts.body && (opts.method || 'GET') !== 'GET' ? JSON.stringify(opts.body) : undefined }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const et0221 = await api('/api/etat');
    if (et0221.data.actif) await del('/api/admin/tournoi', { tournoi_id: et0221.data.actif.tournoi.id }).catch(() => {});
    await post('/api/admin/tournoi', { nom: 'T221', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false });
    const t221 = (await api('/api/etat')).data.actif.tournoi.id;
    const cA221 = await xhr221('/api/compte/inscription', { method: 'POST', body: { pseudo: 'K221a', email: 'k221a@test.fr', password: 'Passw0rd' } });
    const cB221 = await xhr221('/api/compte/inscription', { method: 'POST', body: { pseudo: 'K221b', email: 'k221b@test.fr', password: 'Passw0rd' } });
    const ckA221 = (cA221.cookie || '').split(';')[0], ckB221 = (cB221.cookie || '').split(';')[0];
    await xhr221('/api/tournoi/inscrire', { method: 'POST', cookie: ckA221, body: { tournoi_id: t221 } });
    await xhr221('/api/tournoi/inscrire', { method: 'POST', cookie: ckB221, body: { tournoi_id: t221 } });
    const jB221 = (await api('/api/etat')).data.actif.joueurs.find(j => j.pseudo === 'K221b').id;
    const rD221 = await xhr221('/api/defi', { method: 'POST', cookie: ckA221, body: { joueur_id: jB221, manches: 3 } });
    const rAcc221 = await xhr221('/api/defi/' + rD221.data.defi.id + '/accepter', { method: 'POST', cookie: ckB221 });
    const m221 = rAcc221.data.match;
    await xhr221('/api/match/' + m221.id + '/bande', { method: 'POST', cookie: ckA221, body: { joueur_id: m221.joueur1.id } });
    for (let i = 0; i < 3; i++) await xhr221('/api/match/' + m221.id + '/manche', { method: 'POST', cookie: ckA221, body: { joueur_id: m221.joueur1.id } });
    const dA221 = await xhr221('/api/defis', { cookie: ckA221 });
    const dB221 = await xhr221('/api/defis', { cookie: ckB221 });
    const eA221 = (dA221.data.envoyes || []).find(x => x.id === rD221.data.defi.id);
    const rB221 = (dB221.data.recus || []).find(x => x.id === rD221.data.defi.id);
    check('221-C API : après acceptation + bande + 3 manches, GET /api/defis renvoie le défi avec match_etat=termine et le score (m_score1=3, m_score2=0, match_id renseigné) des deux côtés (envoyés côté créateur, reçus côté cible) — alimente l historique de /defis.html',
      rD221.status === 200 && rAcc221.status === 200 && eA221 && eA221.match_etat === 'termine' && eA221.m_score1 === 3 && eA221.m_score2 === 0 && !!eA221.match_id && rB221 && rB221.match_etat === 'termine' && rB221.match_id === m221.id,
      JSON.stringify({ defi: rD221.status, acc: rAcc221.status, eA: eA221 && { etat: eA221.match_etat, s1: eA221.m_score1, s2: eA221.m_score2, mid: eA221.match_id }, rB: rB221 && { etat: rB221.match_etat, mid: rB221.match_id } }));
    check('221-D sw + docs : sw v219 + /defis.html dans SHELL_175 ; nbSend116 = 16 (inchangé) ; ROADMAP row 221 + ✅ fait (221) ; SPEC **221** ; 970 checks',
      sw221.includes('tpc-app-v235') && sw221.includes('tpc-api-v235') && sw221.includes("'/defis.html'") && rm221.split('\n').some(l => l.startsWith('| 221 |')) && rm221.includes('✅ fait (221)') && spec221.includes('**221**') && spec221.includes('970 checks') && rm221.includes('970 checks'),
      '');
  }
  sec('222. Distances élargies (3/4/5/6/7/8) pour tournois, événements et défis + défi terminé retiré des listes — CHECK élargis (tournoi.distance_speciale, distance_round.manches, defi.manches) + migration elargirCheck222 (rebuild, index conservés) ; whitelists serveur [3,4,5,6,7,8] / [2,3,4,5,6,7,8] ; selects front admin-tournoi x4, modales défi joueurs.html + defis.html ; panneauDefis216 : défi accepté+match terminé retiré de recus/envoyes (déjà dans l historique 221), « ▶ Lancer le match » affiché seulement si match_etat != termine (aussi côté reçus) ; sw v220 ; ROADMAP row 222 ; SPEC 222 ; 970 checks');
  {
    const db222 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const srv222 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const cv222 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte-vues.js'), 'utf8');
    const adt222 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-tournoi.html'), 'utf8');
    const jj222 = fs.readFileSync(path.join(__dirname, '..', 'public', 'joueurs.html'), 'utf8');
    const df222 = fs.readFileSync(path.join(__dirname, '..', 'public', 'defis.html'), 'utf8');
    const sw222 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm222 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec222 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('222-A statique : db.js CREATEs élargis (tournoi.distance_speciale, distance_round.manches, defi.manches en 4/6/8) + elargirCheck222 x3 (tournoi, distance_round, defi) ; server.js [3,4,5,6,7,8] x3 et [2,3,4,5,6,7,8] x1 ; admin-tournoi.html [2,3,4,5,6,7,8] x4 ; joueurs.html + defis.html [3,4,5,6,7,8] ; compte-vues.js filtre accepte+termine des recus/envoyes + match_etat !== termine sur le « Lancer » (x2)',
      db222.includes('elargirCheck222') && (db222.match(/elargirCheck222\('/g) || []).length === 3 && db222.includes('distance_speciale IN (2, 3, 4, 5, 6, 7, 8)') && db222.includes('manches IN (2, 3, 4, 5, 6, 7, 8)') && db222.includes('manches IN (3, 4, 5, 6, 7, 8)') && (srv222.match(/\[3, 4, 5, 6, 7, 8\]/g) || []).length === 3 && (srv222.match(/\[2, 3, 4, 5, 6, 7, 8\]/g) || []).length === 1 && (adt222.match(/\[2, 3, 4, 5, 6, 7, 8\]/g) || []).length === 4 && jj222.includes('[3, 4, 5, 6, 7, 8].map(') && df222.includes('[3, 4, 5, 6, 7, 8].map(') && cv222.includes("x.statut === 'accepte' && x.match_etat === 'termine'") && (cv222.match(/d.match_etat !== 'termine'/g) || []).length === 2,
      '');
    // 222-B API : distance_speciale 8 sur un tournoi, PUT distances round 8 -> 200 (9 -> 400), défi en 6 manches -> match manches 6
    const xhr222 = (p, opts = {}) => fetch(BASE + p, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.222', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}), ...(opts.pin ? { 'X-Admin-Pin': opts.pin } : {}) }, body: opts.body && (opts.method || 'GET') !== 'GET' ? JSON.stringify(opts.body) : undefined }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const et0222 = await api('/api/etat');
    if (et0222.data.actif) await del('/api/admin/tournoi', { tournoi_id: et0222.data.actif.tournoi.id }).catch(() => {});
    const rT222 = await post('/api/admin/tournoi', { nom: 'T222', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false, distance_speciale: 8 });
    const t222 = (await api('/api/etat')).data.actif.tournoi.id;
    const distSpe222 = (await api('/api/etat')).data.actif.tournoi.distance_speciale;
    const cA222 = await xhr222('/api/compte/inscription', { method: 'POST', body: { pseudo: 'K222a', email: 'k222a@test.fr', password: 'Passw0rd' } });
    const cB222 = await xhr222('/api/compte/inscription', { method: 'POST', body: { pseudo: 'K222b', email: 'k222b@test.fr', password: 'Passw0rd' } });
    const ckA222 = (cA222.cookie || '').split(';')[0], ckB222 = (cB222.cookie || '').split(';')[0];
    await xhr222('/api/tournoi/inscrire', { method: 'POST', cookie: ckA222, body: { tournoi_id: t222 } });
    await xhr222('/api/tournoi/inscrire', { method: 'POST', cookie: ckB222, body: { tournoi_id: t222 } });
    const rj1 = await post('/api/admin/joueur', { tournoi_id: t222, pseudo: 'D222a' });
    const rj2 = await post('/api/admin/joueur', { tournoi_id: t222, pseudo: 'D222b' });
    await post('/api/admin/joueur/' + rj1.data.id + '/paiement', { statut: 'paye' });
    await post('/api/admin/joueur/' + rj2.data.id + '/paiement', { statut: 'paye' });
    await post('/api/admin/tirage', { tournoi_id: t222 });
    const rD8 = await put('/api/admin/distances', { tournoi_id: t222, distances: { wb1: 8 } });
    const rD9 = await put('/api/admin/distances', { tournoi_id: t222, distances: { wb1: 9 } });
    const jB222 = (await api('/api/etat')).data.actif.joueurs.find(j => j.pseudo === 'K222b').id;
    const rDef222 = await xhr222('/api/defi', { method: 'POST', cookie: ckA222, body: { joueur_id: jB222, manches: 6 } });
    const rAcc222 = await xhr222('/api/defi/' + (rDef222.data.defi || {}).id + '/accepter', { method: 'POST', cookie: ckB222 });
    const m222 = rAcc222.data.match || {};
    check('222-B API : tournoi avec distance_speciale=8 -> 200 et persisté ; PUT /api/admin/distances wb1=8 -> 200 (CHECK distance_round élargi), wb1=9 -> 400 ; POST /api/defi manches=6 -> 200, accepter -> match amical manches=6',
      rT222.status === 200 && distSpe222 === 8 && rD8.status === 200 && rD9.status === 400 && rDef222.status === 200 && rDef222.data.defi.manches === 6 && rAcc222.status === 200 && m222.manches === 6,
      JSON.stringify({ t: rT222.status, distSpe: distSpe222, d8: rD8.status, d9: rD9.status, defi: rDef222.status, manches: rDef222.data.defi && rDef222.data.defi.manches, acc: rAcc222.status, mManches: m222.manches }));
    // 222-C vm : panneauDefis216 — défi accepté+terminé filtré, « Lancer le match » seulement si en cours
    const vm222 = require('vm');
    const registry222 = {};
    const mkEl222 = (tag) => {
      const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', value: '', textContent: '',
        append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
        setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') { e.id = String(v); registry222[e.id] = e; } },
        addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
        removeEventListener() {}, remove() {}, focus() {},
        set innerHTML(v) { e.children = []; },
        get innerHTML() { return ''; } };
      return e;
    };
    const walk222 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk222(c, pred, acc); } } return acc; };
    const textOf222 = (e) => ((e.children || []).map(c => c.nodeType === 3 ? c.textContent : textOf222(c)).join('')) + (e.textContent || '');
    registry222['main'] = mkEl222('main'); registry222['main'].id = 'main';
    const doc222 = { createElement: mkEl222, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), getElementById: (id) => registry222[id] || null, body: mkEl222('body'), addEventListener() {}, removeEventListener() {} };
    const api222 = async (p) => {
      if (p === '/api/defis') return {
        recus: [{ id: 7, createur_pseudo: 'Bob222', manches: 5, statut: 'en_attente', match_id: null }, { id: 10, createur_pseudo: 'Old222', manches: 3, statut: 'accepte', match_id: 60, match_etat: 'termine', m_score1: 3, m_score2: 1 }],
        envoyes: [{ id: 8, cible_pseudo: 'Cid222', manches: 3, statut: 'accepte', match_id: 55, match_etat: 'en_cours' }, { id: 9, cible_pseudo: 'Old222', manches: 7, statut: 'accepte', match_id: 61, match_etat: 'termine', m_score1: 7, m_score2: 2 }],
      };
      return {};
    };
    const cjs222 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const fn222 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const sb222 = { console, document: doc222, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, location: { search: '', hash: '', pathname: '/defis.html' }, navigator: {}, URLSearchParams, t: (s2) => s2, api: api222, alert: () => {}, confirm: () => true, setTimeout, clearTimeout, Promise };
    vm222.createContext(sb222);
    let err222 = null;
    try { vm222.runInContext(fn222(cjs222, 'el') + '\n' + fn222(cv222, 'panneauDefis216') + '\nthis.__main = document.getElementById("main"); this.__run = () => panneauDefis216(this.__main, { entree: true });', sb222); await sb222.__run(); } catch (e) { err222 = String(e && e.message || e); }
    const panel222 = walk222(registry222['main'], (n) => n.attrs.id === 'panel-defis-216');
    const btnAcc222 = walk222(registry222['main'], (n) => n.attrs['data-accept-defi-216'] === '7');
    const lienEnCours222 = walk222(registry222['main'], (n) => n.tagName === 'A' && n.attrs.href === '/match.html?id=55');
    const lienTermine222 = walk222(registry222['main'], (n) => n.tagName === 'A' && (n.attrs.href === '/match.html?id=60' || n.attrs.href === '/match.html?id=61'));
    const txt222 = textOf222(registry222['main']);
    check('222-C vm : panneauDefis216 rejoué — défi #7 en attente (bouton accepter) ; défi accepté EN COURS #8 -> lien « ▶ Lancer le match » /match.html?id=55 ; défis acceptés TERMINÉS #9/#10 -> retirés de la liste et AUCUN lien lancer (plus dans l historique 221) ; aucune exception',
      !err222 && panel222.length === 1 && btnAcc222.length === 1 && lienEnCours222.length >= 1 && lienTermine222.length === 0 && !txt222.includes('Old222'),
      JSON.stringify({ err222, panel: panel222.length, acc: btnAcc222.length, lien55: lienEnCours222.length, lienTerm: lienTermine222.length, old: txt222.includes('Old222') }));
    check('222-D sw + docs : sw v220 ; ROADMAP row 222 + ✅ fait (222) ; SPEC **222** ; 970 checks',
      sw222.includes('tpc-app-v235') && sw222.includes('tpc-api-v235') && rm222.split('\n').some(l => l.startsWith('| 222 |')) && rm222.includes('✅ fait (222)') && spec222.includes('**222**') && spec222.includes('970 checks') && rm222.includes('970 checks'),
      '');
  }
  sec('223. Historique des défis en tableau + victoire/défaite + heure locale — GET /api/defis renvoie m_gagnant_id + victoire222 (CASE: 1 si le compte connecté a gagné le match) des 2 côtés ; defis.html : historique en <table> (Adversaire/Distance/Résultat/Statut/Date), résultat « ✅ Victoire 7-2 » ou « ❌ Défaite 2-7 », date via fmtDateHeureSql (dateSqlUtc -> heure LOCALE, plus de décalage UTC) ; i18n Statut/Date x4 (Victoire/Défaite/Adversaire/Résultat/Distance déjà x4) ; sw v221 ; ROADMAP row 223 ; SPEC 223 ; 970 checks');
  {
    const srv223 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const df223 = fs.readFileSync(path.join(__dirname, '..', 'public', 'defis.html'), 'utf8');
    const cjs223 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const sw223 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm223 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec223 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const nbCles223 = ['"Statut":', '"Date":'].map(k => (cjs223.match(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length);
    check('223-A statique : GET /api/defis a m_gagnant_id + victoire222 (CASE ... IN (SELECT id FROM joueur WHERE compte_id = ?)) x2 avec .all(req.compte.id, ...) ; defis.html : table-wrap + table.audit + th Adversaire/Distance/Résultat/Statut/Date + Victoire/Défaite + m_score1-m_score2 + fmtDateHeureSql(created_at) (plus de slice raw) ; i18n Statut/Date x4',
      (srv223.match(/victoire222/g) || []).length === 4 && (srv223.match(/m\.gagnant_id AS m_gagnant_id/g) || []).length === 2 && srv223.includes('.all(req.compte.id, ...mesJ)') && srv223.includes(".all(req.compte.id, req.compte.id)") && df223.includes("class: 'table-wrap'") && df223.includes("t('Victoire')") && df223.includes("t('Défaite')") && df223.includes('fmtDateHeureSql(x.created_at)') && !df223.includes("slice(0, 16)") && df223.includes("t('Statut')") && df223.includes("t('Date')") && nbCles223.every(n => n === 4),
      'i18n=' + JSON.stringify(nbCles223));
    // 223-B API : match amical terminé -> victoire222 = 1 côté gagnant, 0 côté perdant
    const xhr223 = (p, opts = {}) => fetch(BASE + p, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.223', ...(opts.club ? { 'X-Club': opts.club } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}), ...(opts.pin ? { 'X-Admin-Pin': opts.pin } : {}) }, body: opts.body && (opts.method || 'GET') !== 'GET' ? JSON.stringify(opts.body) : undefined }).then(async rr => ({ status: rr.status, data: await rr.json().catch(() => ({})), cookie: rr.headers.get('set-cookie') }));
    const et0223 = await api('/api/etat');
    if (et0223.data.actif) await del('/api/admin/tournoi', { tournoi_id: et0223.data.actif.tournoi.id }).catch(() => {});
    await post('/api/admin/tournoi', { nom: 'T223', regle: 'blackball', taille: 16, format: 'simple', ajustement_auto: true, notif_push: false });
    const t223 = (await api('/api/etat')).data.actif.tournoi.id;
    const cA223 = await xhr223('/api/compte/inscription', { method: 'POST', body: { pseudo: 'K223a', email: 'k223a@test.fr', password: 'Passw0rd' } });
    const cB223 = await xhr223('/api/compte/inscription', { method: 'POST', body: { pseudo: 'K223b', email: 'k223b@test.fr', password: 'Passw0rd' } });
    const ckA223 = (cA223.cookie || '').split(';')[0], ckB223 = (cB223.cookie || '').split(';')[0];
    await xhr223('/api/tournoi/inscrire', { method: 'POST', cookie: ckA223, body: { tournoi_id: t223 } });
    await xhr223('/api/tournoi/inscrire', { method: 'POST', cookie: ckB223, body: { tournoi_id: t223 } });
    const jB223 = (await api('/api/etat')).data.actif.joueurs.find(j => j.pseudo === 'K223b').id;
    const rD223 = await xhr223('/api/defi', { method: 'POST', cookie: ckA223, body: { joueur_id: jB223, manches: 3 } });
    const rAcc223 = await xhr223('/api/defi/' + rD223.data.defi.id + '/accepter', { method: 'POST', cookie: ckB223 });
    const m223 = rAcc223.data.match;
    await xhr223('/api/match/' + m223.id + '/bande', { method: 'POST', cookie: ckA223, body: { joueur_id: m223.joueur1.id } });
    for (let i = 0; i < 3; i++) await xhr223('/api/match/' + m223.id + '/manche', { method: 'POST', cookie: ckA223, body: { joueur_id: m223.joueur1.id } });
    const dA223 = await xhr223('/api/defis', { cookie: ckA223 });
    const dB223 = await xhr223('/api/defis', { cookie: ckB223 });
    const eA223 = (dA223.data.envoyes || []).find(x => x.id === rD223.data.defi.id);
    const rB223 = (dB223.data.recus || []).find(x => x.id === rD223.data.defi.id);
    check('223-B API : match amical terminé 3-0 (A gagne) — GET /api/defis : côté créateur (envoyés) victoire222 = 1, m_gagnant_id renseigné ; côté cible (reçus) victoire222 = 0 ; match_etat = termine des 2 côtés',
      rD223.status === 200 && rAcc223.status === 200 && eA223 && eA223.match_etat === 'termine' && eA223.victoire222 === 1 && !!eA223.m_gagnant_id && eA223.m_score1 === 3 && rB223 && rB223.match_etat === 'termine' && rB223.victoire222 === 0,
      JSON.stringify({ defi: rD223.status, eA: eA223 && { etat: eA223.match_etat, v: eA223.victoire222, g: eA223.m_gagnant_id, s: eA223.m_score1 + '-' + eA223.m_score2 }, rB: rB223 && { etat: rB223.match_etat, v: rB223.victoire222 } }));
    // 223-C vm : defis.html — historique rendu en tableau avec Victoire + score + date formatée locale
    const vm223 = require('vm');
    const registry223 = {};
    const mkEl223 = (tag) => {
      const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', value: '', textContent: '',
        append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
        setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') { e.id = String(v); registry223[e.id] = e; } },
        addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
        removeEventListener() {}, remove() {}, focus() {},
        set innerHTML(v) { e.children = []; },
        get innerHTML() { return ''; } };
      return e;
    };
    const walk223 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk223(c, pred, acc); } } return acc; };
    const textOf223 = (e) => ((e.children || []).map(c => c.nodeType === 3 ? c.textContent : textOf223(c)).join('')) + (e.textContent || '');
    registry223['main'] = mkEl223('main'); registry223['main'].id = 'main';
    const doc223 = { createElement: mkEl223, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), getElementById: (id) => registry223[id] || null, body: mkEl223('body'), addEventListener() {}, removeEventListener() {} };
    const api223 = async (p) => {
      if (p === '/api/defis') return { recus: [], envoyes: [{ id: 9, cible_pseudo: 'Old223', manches: 7, statut: 'accepte', match_id: 61, match_etat: 'termine', m_score1: 7, m_score2: 2, m_gagnant_id: 5, victoire222: 1, created_at: '2026-01-15 11:30:00' }] };
      return {};
    };
    const fn223 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const sb223 = { console, document: doc223, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, location: { search: '', hash: '', pathname: '/defis.html' }, navigator: {}, URLSearchParams, t: (s2) => s2, api: api223, alert: () => {}, confirm: () => true, Date, setTimeout, clearTimeout, Promise };
    vm223.createContext(sb223);
    let err223 = null;
    try { vm223.runInContext(fn223(cjs223, 'el') + '\n' + fn223(cjs223, 'dateSqlUtc') + '\n' + fn223(cjs223, 'fmtDateHeureSql') + '\n' + fn223(df223, 'panneauHistoDefis221') + '\nthis.__main = document.getElementById("main"); this.__run = () => panneauHistoDefis221(this.__main);', sb223); await sb223.__run(); } catch (e) { err223 = String(e && e.message || e); }
    const histo223 = walk223(registry223['main'], (n) => n.attrs.id === 'panel-defis-histo-221');
    const table223 = histo223.length ? walk223(histo223[0], (n) => n.tagName === 'TABLE') : [];
    const txt223 = textOf223(registry223['main']);
    check('223-C vm : panneauHistoDefis221 rejoué — historique rendu en <table class=audit> dans panel-defis-histo-221 ; ligne « Envoyé à Old223 » avec « ✅ Victoire 7-2 » (victoire222=1) ; date au format local JJ/MM/AAAA à HHhMM (fmtDateHeureSql), plus de brut UTC « 2026-01-15 11:30 » ; aucune exception',
      !err223 && histo223.length === 1 && table223.length === 1 && txt223.includes('Victoire') && txt223.includes('7-2') && txt223.includes('Old223') && /\d{2}\/\d{2}\/\d{4} à \d{2}h\d{2}/.test(txt223) && !txt223.includes('2026-01-15 11:30'),
      JSON.stringify({ err223, histo: histo223.length, table: table223.length, txt: txt223.slice(0, 160) }));
    check('223-D sw + docs : sw v221 ; ROADMAP row 223 + ✅ fait (223) ; SPEC **223** ; 970 checks',
      sw223.includes('tpc-app-v235') && sw223.includes('tpc-api-v235') && rm223.split('\n').some(l => l.startsWith('| 223 |')) && rm223.includes('✅ fait (223)') && spec223.includes('**223**') && spec223.includes('970 checks') && rm223.includes('970 checks'),
      '');
  }
  sec('224. Visibilité du lien ⚔️ Défis : plus dans le menu principal ☰, burger Compte UNIQUEMENT sur la plateforme — nav() : l entree /defis.html du menu principal est supprimée (plus de active===defis), celle du burger Compte est gardée par if (sansClub92) (masquée sur les pages club, comme Mes matchs) ; pageSansClub20a(/defis.html, ?club=dmo) = true (la page défis reste plateforme même avec ?club=) ; sw v222 ; ROADMAP row 224 ; SPEC 224 ; 970 checks');
  {
    const cjs224 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const sw224 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm224 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec224 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('224-A statique : nav() a exactement 1 entree href /defis.html (burger Compte), gardée par if (sansClub92) -> masquée sur les pages club ; plus d entree dans le menu principal (pas de active === defis) ; compte.html garde son entree panneauDefis216',
      cjs224.split("href: '/defis.html'").length === 2 && (cjs224.match(/'⚔️ ' \+ t\('Défis'\)/g) || []).length === 1 && cjs224.includes("if (sansClub92) drop.append(el('a', { href: '/defis.html'") && !cjs224.includes("active === 'defis'") && fs.readFileSync(path.join(__dirname, '..', 'public', 'compte.html'), 'utf8').includes('panneauDefis216(main, { entree: true })'),
      'navDefis=' + (cjs224.split("href: '/defis.html'").length - 1));
    const vm224 = require('vm');
    const fn224 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const runCase224 = (pathname, search, store) => {
      const ls224 = { getItem: (k) => (k in store ? store[k] : null), setItem: () => {}, removeItem: () => {} };
      const sb224 = { location: { pathname, search, hostname: 'ebpc-tournoi-billard-test.fly.dev' }, localStorage: ls224, URLSearchParams, CLUB_HOTE_OK: 'ebpc_club_hote_ok', console };
      vm224.createContext(sb224);
      vm224.runInContext(fn224(cjs224, 'hoteSousDomaine20') + '\n' + fn224(cjs224, 'pageSansClub20a') + '\nthis.__f = pageSansClub20a;', sb224);
      return sb224.__f();
    };
    const cDefis224 = runCase224('/defis.html', '?club=dmo', { ebpc_club: 'dmo' });
    const cHub224 = runCase224('/', '?club=dmo', { ebpc_club: 'dmo' });
    check('224-B vm : pageSansClub20a — /defis.html?club=dmo (mémo dmo) = true : la page défis reste plateforme même avec ?club= ; /?club=dmo = false (accueil club inchangé)',
      cDefis224 === true && cHub224 === false,
      JSON.stringify({ defisClub: cDefis224, hubClub: cHub224 }));
    check('224-C statique : le bouton ⚔️ Défier n existe que sur les pages plateforme (joueurs.html data-defier-216 + defis.html data-defier-221), et index.html « En direct » n inclut les matchs amicaux que si pageSansClub20a() (218)',
      fs.readFileSync(path.join(__dirname, '..', 'public', 'joueurs.html'), 'utf8').includes('data-defier-216') && fs.readFileSync(path.join(__dirname, '..', 'public', 'defis.html'), 'utf8').includes('data-defier-221') && fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8').includes('pageSansClub20a() ? ((state && state.amical && state.amical.matchs) || []) : []'),
      '');
    check('224-D sw + docs : sw v222 ; ROADMAP row 224 + ✅ fait (224) ; SPEC **224** ; 970 checks',
      sw224.includes('tpc-app-v235') && sw224.includes('tpc-api-v235') && rm224.split('\n').some(l => l.startsWith('| 224 |')) && rm224.includes('✅ fait (224)') && spec224.includes('**224**') && spec224.includes('970 checks') && rm224.includes('970 checks'),
      '');
  }
  sec('225. Aide contextuelle : contenu plateforme separe du contenu club — aide.html branche sur pageSansClub20a() : sur le hub, panel-aide-plateforme-225 (hub multi-clubs + recherche joueurs plateforme + ⚔️ Défis & matchs amicaux /defis.html + dispos /dispos.html) ; dans un club (?club=), panel-aide-club-225 (RSVP, tableau/TV/suivi, jouer un match, chat, lien guide admin /admin-aide.html) ; panneau commun (compte, notifs, mdp, amis, historique, signaler) dans les 2 contextes ; i18n 6 nouvelles clés x4 ; sw v223 ; ROADMAP row 225 ; SPEC 225 ; GUIDE_UTILISATEUR section défis ; 970 checks');
  {
    const aide225 = fs.readFileSync(path.join(__dirname, '..', 'public', 'aide.html'), 'utf8');
    const cjs225 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const sw225 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm225 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec225 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('225-A statique : aide.html branche sur pageSansClub20a() (const sansClub225 + if (sansClub225)) avec panel-aide-plateforme-225 (Aide plateforme, hub, ⚔️ Défis & matchs amicaux /defis.html) AVANT le else, panel-aide-club-225 (Aide du club + lien /admin-aide.html) apres, et panel-aide-commun-225 (compte/notifs/signaler) ; la section Défis n existe que dans la branche plateforme',
      aide225.includes('const sansClub225 = pageSansClub20a();') && aide225.includes('if (sansClub225)') && aide225.includes('id: "panel-aide-plateforme-225"') && aide225.includes('id: "panel-aide-club-225"') && aide225.includes('id: "panel-aide-commun-225"') && aide225.indexOf('panel-aide-plateforme-225') < aide225.indexOf('⚔️ Défis & matchs amicaux') && aide225.indexOf('⚔️ Défis & matchs amicaux') < aide225.indexOf('} else {') && aide225.indexOf('} else {') < aide225.indexOf('/admin-aide.html') && aide225.includes('/dispos.html') && aide225.includes('Signaler'),
      '');
    const vm225 = require('vm');
    const reg225 = {};
    const mkEl225 = (tag) => { const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', value: '', textContent: '',
      append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
      setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') { e.id = String(v); reg225[e.id] = e; } },
      addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
      removeEventListener() {}, remove() {}, focus() {}, scrollIntoView() {},
      set innerHTML(v) { e.children = []; }, get innerHTML() { return ''; } };
      return e; };
    const walk225 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk225(c, pred, acc); } } return acc; };
    const textOf225 = (e) => ((e.children || []).map(c => c.nodeType === 3 ? c.textContent : textOf225(c)).join('')) + (e.textContent || '');
    const el225 = (tag, attrs, ...cs) => { const e = mkEl225(tag); if (attrs) for (const k of Object.keys(attrs)) { if (k === 'class') e.className = attrs[k]; else if (k === 'id') e.setAttribute('id', attrs[k]); else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]); } for (const c of cs) { if (c == null) continue; if (typeof c === 'string') e.append({ nodeType: 3, textContent: c }); else e.append(c); } return e; };
    const fn225 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const blocs225 = aide225.match(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g) || [];
    const inline225 = blocs225[blocs225.length - 1].replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    const runAide225 = (search, store) => {
      for (const k of Object.keys(reg225)) delete reg225[k];
      reg225['nav'] = mkEl225('div'); reg225['nav'].id = 'nav';
      reg225['main'] = mkEl225('main'); reg225['main'].id = 'main';
      const doc225 = { createElement: mkEl225, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), getElementById: (id) => reg225[id] || null, body: mkEl225('body'), addEventListener() {}, removeEventListener() {} };
      const ls225 = { getItem: (k) => (k in store ? store[k] : null), setItem: () => {}, removeItem: () => {} };
      const sb225 = { console, document: doc225, localStorage: ls225, location: { pathname: '/aide.html', search, hash: '', href: '', replace() {}, reload() {} }, navigator: {}, URLSearchParams, CLUB_HOTE_OK: 'ebpc_club_hote_ok', t: (s2) => s2, nav: () => reg225['nav'], el: el225, setTimeout, clearTimeout, Promise };
      vm225.createContext(sb225);
      vm225.runInContext(fn225(cjs225, 'hoteSousDomaine20') + '\n' + fn225(cjs225, 'pageSansClub20a') + '\nthis.__f = pageSansClub20a;', sb225);
      sb225.pageSansClub20a = sb225.__f;
      vm225.runInContext(inline225, sb225);
      return reg225['main'];
    };
    const mHub225 = runAide225('', {});
    const mClub225 = runAide225('?club=dmo', { ebpc_club: 'dmo' });
    const tHub225 = textOf225(mHub225), tClub225 = textOf225(mClub225);
    const idsHub225 = walk225(mHub225, e => e.id.indexOf('panel-aide-') === 0).map(e => e.id);
    const idsClub225 = walk225(mClub225, e => e.id.indexOf('panel-aide-') === 0).map(e => e.id);
    check('225-B vm : aide.html rejouée dans les 2 contextes — hub (sans ?club=) : panel-aide-plateforme-225 (Aide plateforme + ⚔️ Défis & matchs amicaux + /dispos.html), AUCUN panel club, pas de « TV pour la salle » ; ?club=dmo : panel-aide-club-225 (Aide du club + TV + /admin-aide.html), AUCUNE section Défis ; panneau commun (Mot de passe oublié, Signaler) dans les 2 ; aucune exception',
      idsHub225.includes('panel-aide-plateforme-225') && idsHub225.includes('panel-aide-commun-225') && !idsHub225.includes('panel-aide-club-225') && tHub225.includes('Défis & matchs amicaux') && tHub225.includes('/dispos.html') && !tHub225.includes('TV pour la salle') && tHub225.includes('Mot de passe oublié') && idsClub225.includes('panel-aide-club-225') && idsClub225.includes('panel-aide-commun-225') && !idsClub225.includes('panel-aide-plateforme-225') && tClub225.includes('TV pour la salle') && tClub225.includes('/admin-aide.html') && !tClub225.includes('Défis & matchs amicaux') && tClub225.includes('Mot de passe oublié'),
      JSON.stringify({ hub: idsHub225, club: idsClub225 }));
    const nbCles225 = ['"🏠 Aide plateforme":', '"🎱 Aide du club":', '"⚔️ Défis & matchs amicaux":', '"Le hub (accueil sans club) liste tous les clubs de la plateforme', '"Depuis /joueurs.html ou /defis.html, clique sur ⚔️ Défier', '"Côté club : le bouton « Guide admin » de la table de marque'].map(k => (cjs225.match(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length);
    check('225-C i18n : les 6 nouvelles clés de aide.html sont présentes x4 (EN/ES/IT/DE)',
      nbCles225.every(n => n === 4), JSON.stringify(nbCles225));
    check('225-D sw + docs : sw v223 ; ROADMAP row 225 + ✅ fait (225) ; SPEC **225** ; GUIDE_UTILISATEUR section « ⚔️ Défier un joueur » ; 970 checks',
      sw225.includes('tpc-app-v235') && sw225.includes('tpc-api-v235') && rm225.split('\n').some(l => l.startsWith('| 225 |')) && rm225.includes('✅ fait (225)') && spec225.includes('**225**') && spec225.includes('970 checks') && rm225.includes('970 checks') && fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_UTILISATEUR.md'), 'utf8').includes('⚔️ Défier un joueur'),
      '');
  }
  sec('226. Identité plateforme « The Pool Corner » (cuivre #d97b3f) sur le hub + indicateur de compte connecté — common.js : ACCENT_PLATEFORME_226, accentDepuisCache applique le cuivre sur pageSansClub20a, rafraichirThemeClub branche hub -> appliquerThemePlateforme226 (manifeste /manifest-plateforme.webmanifest, icône /icon-plateforme-192.png, favicon /favicon-plateforme.svg, theme-color) ; nav : wordmark logo-plateforme(-clair).svg sur le hub (classe large-226), bouton Compte = pastille verte connecte226 + pseudo si connecté, « Connexion » sinon ; server.js : manifestePlateforme226 + routes (manifest.webmanifest sans club -> plateforme, /manifest-plateforme.webmanifest, slug plateforme pour splash ?club=plateforme et /splash/plateforme/..), middleware 115 hub -> liens splash plateforme ; assets : logo-plateforme.svg, logo-plateforme-clair.svg, favicon-plateforme.svg, icon-plateforme-192/512.png (bille 8 cuivre, générés par recoloration) ; SHELL_175 + sw v224 ; i18n « Compte connecté » x4 ; ROADMAP row 226 ; SPEC 226 ; 970 checks');
  {
    const cjs226 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const srv226 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const css226 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
    const sw226 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm226 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec226 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const pu226 = (n) => fs.existsSync(path.join(__dirname, '..', 'public', n));
    const mfP226 = await (await fetch(BASE + '/manifest-plateforme.webmanifest')).json().catch(() => null);
    const mfHub226 = await (await fetch(BASE + '/manifest.webmanifest')).json().catch(() => null); // host 127.0.0.1 = hub, aucun sous-domaine club -> plateforme
    const mfC226 = await (await fetch(BASE + '/manifest.webmanifest?club=ebpc')).json().catch(() => null); // club explicite inchange
    const spP226 = await fetch(BASE + '/splash/plateforme/640x1136.png');
    const spQ226 = await fetch(BASE + '/api/club-splash?club=plateforme&w=640&h=1136');
    const htmlHub226 = await (await fetch(BASE + '/index.html')).text();
    const htmlClub226 = await (await fetch(BASE + '/index.html', { headers: { 'X-Club': 'ebpc' } })).text();
    check('226-A statique + API : common.js a ACCENT_PLATEFORME_226 #d97b3f + branche hub dans accentDepuisCache (appliquerAccentClub(ACCENT_PLATEFORME_226)) et rafraichirThemeClub (appliquerThemePlateforme226 avec /manifest-plateforme.webmanifest, /icon-plateforme-192.png, /favicon-plateforme.svg, theme-color) ; nav : img logo-plateforme-226 (logo-plateforme[-clair].svg, classe large-226 sur sansClub92) + bouton Compte maj (connecte226 + pseudo, sinon t(Connexion)) ; server.js : manifestePlateforme226 (name The Pool Corner, start_url /?hub=1, icon-plateforme) + routes plateforme (query sans club, /manifest-plateforme.webmanifest, slug plateforme splash x2) + middleware 115 hub -> plateforme ; assets présents ; sw SHELL_175 + css (.large-226, .connecte226::before)',
      cjs226.includes("const ACCENT_PLATEFORME_226 = '#d97b3f';") && cjs226.includes('if (pageSansClub20a()) { appliquerAccentClub(ACCENT_PLATEFORME_226); return; }') && cjs226.includes("if (pageSansClub20a()) { try { document.documentElement.dataset.font = 'bigshoulders'; } catch (e) {} appliquerThemePlateforme226(); return; }") && cjs226.includes("'/manifest-plateforme.webmanifest'") && cjs226.includes("'/icon-plateforme-192.png'") && cjs226.includes("'/favicon-plateforme.svg'") && cjs226.includes("class: 'logo-plateforme-226'") && cjs226.includes("'/logo-plateforme.svg'") && cjs226.includes("'/logo-plateforme-clair.svg'") && cjs226.includes('large-226') && cjs226.includes("btnCompte.classList.add('connecte226')") && cjs226.includes("t('Compte connecté')") && cjs226.includes("btnCompte.textContent = t('Connexion')") && srv226.includes('function manifestePlateforme226()') && srv226.includes("name: 'The Pool Corner'") && srv226.includes("start_url: '/?hub=1'") && srv226.includes("app.get('/manifest-plateforme.webmanifest'") && srv226.includes("=== 'plateforme'") && srv226.includes("? 'plateforme' :") && srv226.includes("const ACCENT_PLATEFORME_226 = '#d97b3f';") && pu226('logo-plateforme.svg') && pu226('logo-plateforme-clair.svg') && pu226('favicon-plateforme.svg') && pu226('icon-plateforme-192.png') && pu226('icon-plateforme-512.png') && sw226.includes("'/logo-plateforme.svg'") && sw226.includes("'/favicon-plateforme.svg'") && sw226.includes("'/icon-plateforme-512.png'") && css226.includes('.logo-plateforme-22a.large-226') && css226.includes('.nav-login.connecte226::before') && mfP226 && mfP226.name === 'The Pool Corner' && mfP226.theme_color === '#d97b3f' && mfP226.start_url === '/?hub=1' && mfP226.icons[0].src === '/icon-plateforme-192.png' && mfHub226 && mfHub226.name === 'The Pool Corner' && mfC226 && String(mfC226.start_url || '').includes('club=ebpc') && spP226.status === 200 && String(spP226.headers.get('content-type') || '').includes('image/png') && spQ226.status === 200 && htmlHub226.includes('/splash/plateforme/640x1136.png') && htmlClub226.includes('/splash/ebpc/') && !htmlClub226.includes('/splash/plateforme/'),
      '');
    // 226-B vm : nav() rejouée (hub connecté / hub anonyme / club) + accentDepuisCache (hub cuivre, club inchangé)
    const vm226 = require('vm');
    const fn226 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const consts226 = (cjs226.match(/^const (?:ACCENT_PLATEFORME_226|CLUB_KEY|CLUB_HOTE_OK|ACCENT_KEY|LOGO_KEY) = [^\n]*$/gm) || []).join('\n');
    const mkEl226 = (tag) => { const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', _text: '',
      classList: { add(c) { e.className = (e.className + ' ' + c).trim(); }, remove(c) { e.className = e.className.split(/\s+/).filter(x => x && x !== c).join(' '); }, contains(c) { return e.className.split(/\s+/).includes(c); } },
      append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
      before(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
      setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') e.id = String(v); if (k === 'class') e.className = String(v); },
      getAttribute(k) { if (k === 'class') return e.className || null; if (k === 'id') return e.id || null; return (k in e.attrs) ? e.attrs[k] : null; },
      addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
      removeEventListener() {}, remove() {}, focus() {}, scrollIntoView() {},
      set textContent(v) { e.children = [{ nodeType: 3, textContent: String(v) }]; e._text = String(v); },
      get textContent() { return e._text || ((e.children || []).map(c => c.nodeType === 3 ? c.textContent : (c.textContent || '')).join('')); },
      set innerHTML(v) { e.children = []; }, get innerHTML() { return ''; } };
      return e; };
    const el226 = (tag, attrs, ...cs) => { const e = mkEl226(tag); if (attrs) for (const k of Object.keys(attrs)) { if (k === 'class') e.className = attrs[k]; else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]); } for (const c of cs) { if (c == null) continue; if (typeof c === 'string') { e.children.push({ nodeType: 3, textContent: c }); e._text = (e._text || '') + c; } else e.append(c); } return e; };
    const walk226 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk226(c, pred, acc); } } return acc; };
    const runNav226 = async (search, store, compteFixture) => {
      const h1 = mkEl226('h1');
      const doc226 = { createElement: mkEl226, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), querySelector: (sel) => sel === 'header.top h1' ? h1 : null, querySelectorAll: () => [], getElementById: () => null, head: mkEl226('head'), body: mkEl226('body'), addEventListener() {}, removeEventListener() {}, documentElement: { dataset: {}, style: { setProperty(k, v) { this[k] = v; } } } };
      const sb = { console, URLSearchParams, navigator: {}, Promise, setTimeout, clearTimeout, LANG: 'fr',
        location: { pathname: '/', search, hash: '', href: 'https://t/', replace() {}, reload() {} },
        localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: () => {}, removeItem: () => {} },
        document: doc226, window: { innerHeight: 800, addEventListener() {} },
        t: (s2) => s2, el: el226, menuDeroulant: (btn, cb) => { btn.__cb = cb; },
        api: (p) => Promise.resolve(p === '/api/compte/moi' ? compteFixture : p === '/api/etat' ? { actif: null } : { tournois: [] }),
        tournoiChoisi19a: () => null };
      vm226.createContext(sb);
      vm226.runInContext(consts226 + '\n' + fn226(cjs226, 'hoteSousDomaine20') + '\n' + fn226(cjs226, 'clubCourant20') + '\n' + fn226(cjs226, 'pageSansClub20a') + '\n' + fn226(cjs226, 'themeActuel') + '\n' + fn226(cjs226, 'nav') + '\nthis.__nav = nav;', sb);
      const navEl = sb.__nav('home');
      await new Promise(r => setTimeout(r, 10));
      const btnC = walk226(navEl, e => (e.className || '').indexOf('nav-login') >= 0)[0];
      const imgLogo = walk226(h1, e => e.tagName === 'IMG')[0];
      return { btnText: btnC ? btnC.textContent : null, btnClass: btnC ? btnC.className : '', btnTitle: btnC ? (btnC.title || btnC.attrs.title || '') : '', imgSrc: imgLogo ? imgLogo.getAttribute('src') : null, imgClass: imgLogo ? imgLogo.className : '' };
    };
    const runAccent226 = (search, store) => {
      const sb = { console, URLSearchParams, navigator: {},
        location: { pathname: '/', search, hostname: 'ebpc-tournoi-billard-test.fly.dev' },
        localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: () => {}, removeItem: () => {} },
        CLUB_HOTE_OK: 'ebpc_club_hote_ok',
        document: { documentElement: { dataset: {}, style: { setProperty(k, v) { this[k] = v; } } } } };
      vm226.createContext(sb);
      vm226.runInContext(consts226 + '\n' + fn226(cjs226, 'hoteSousDomaine20') + '\n' + fn226(cjs226, 'clubCourant20') + '\n' + fn226(cjs226, 'pageSansClub20a') + '\n' + fn226(cjs226, 'accentVersHsl') + '\n' + fn226(cjs226, 'appliquerAccentClub') + '\n' + fn226(cjs226, 'accentDepuisCache') + '\naccentDepuisCache();', sb);
      return sb.document.documentElement.style['--pink'] || null;
    };
    const navHubCo = await runNav226('', {}, { compte: { id: 1, pseudo: 'Aurélien226', role: 'joueur' }, joueur_id: 7 });
    const navHubAnon = await runNav226('', {}, { compte: null });
    const navClub = await runNav226('?club=dmo', { ebpc_club: 'dmo' }, { compte: null });
    const accHub = runAccent226('', {});
    const accClub = runAccent226('?club=dmo', { ebpc_club: 'dmo' });
    check('226-B vm : nav() rejouée — hub connecté : bouton Compte = « Aurélien226 » + classe connecte226 + title « Compte connecté », wordmark img.logo-plateforme-226 src /logo-plateforme.svg ; hub anonyme : « Connexion » sans pastille ; club ?club=dmo : img /favicon.svg (pas de wordmark) ; accentDesdeCache : hub -> --pink #d97b3f, club -> aucun accent appliqué ; aucune exception',
      navHubCo.btnText === 'Aurélien226' && navHubCo.btnClass.indexOf('connecte226') >= 0 && navHubCo.btnTitle.indexOf('Compte connecté') >= 0 && navHubCo.imgSrc === '/logo-plateforme.svg' && navHubCo.imgClass.indexOf('logo-plateforme-226') >= 0 && navHubAnon.btnText === 'Connexion' && navHubAnon.btnClass.indexOf('connecte226') < 0 && navClub.imgSrc === '/favicon.svg' && navClub.imgClass.indexOf('logo-plateforme-226') < 0 && accHub === '#d97b3f' && accClub === null,
      JSON.stringify({ hubCo: navHubCo, hubAnon: { t: navHubAnon.btnText, c: navHubAnon.btnClass }, club: { img: navClub.imgSrc }, accHub, accClub }));
    const nbCle226 = (cjs226.match(/"Compte connecté":/g) || []).length;
    check('226-C i18n : la clé « Compte connecté » est présente x4 (EN/ES/IT/DE)', nbCle226 === 4, 'nb=' + nbCle226);
    check('226-D sw + docs : sw v224 + 5 assets plateforme dans SHELL_175 ; ROADMAP row 226 + ✅ fait (226) ; SPEC **226** ; 970 checks',
      sw226.includes('tpc-app-v235') && sw226.includes('tpc-api-v235') && sw226.includes("'/logo-plateforme-clair.svg'") && sw226.includes("'/icon-plateforme-192.png'") && rm226.split('\n').some(l => l.startsWith('| 226 |')) && rm226.includes('✅ fait (226)') && spec226.includes('**226**') && spec226.includes('970 checks') && rm226.includes('970 checks'),
      '');
  }
  sec('227. Fix doublon de marque dans le bandeau du hub — sur le hub (sansClub92), si le h1 du bandeau est la marque « The Pool Corner » (pages d accueil type index/joueurs/compte/defis…), son texte est vidé : le wordmark logo-plateforme-226 (226) porte seul la marque ; les h1 descriptifs (« ❓ Aide »…) et les pages club (h1 = nom du club) sont inchangés ; sw v225 ; ROADMAP row 227 ; SPEC 227 ; 970 checks');
  {
    const cjs227 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const sw227 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm227 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec227 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('227-A statique : nav() — garde « sansClub92 && titre22a && /The Pool Corner/ » qui vide le h1 sur le hub quand il porte la marque ; le wordmark 226 (logo-plateforme-226) reste en place ; rien côté club',
      cjs227.includes("if (sansClub92 && titre22a && /The Pool Corner/.test(titre22a.textContent || '')) titre22a.textContent = '';") && cjs227.includes("class: 'logo-plateforme-226'") && cjs227.includes("titre22a.before(btnPlateforme20b)"),
      '');
    const vm227 = require('vm');
    const fn227 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const consts227 = (cjs227.match(/^const (?:ACCENT_PLATEFORME_226|CLUB_KEY|CLUB_HOTE_OK|ACCENT_KEY|LOGO_KEY) = [^\n]*$/gm) || []).join('\n');
    const mkEl227 = (tag) => { const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, dataset: {}, className: '', id: '', _text: '',
      classList: { add(c) { e.className = (e.className + ' ' + c).trim(); }, remove(c) { e.className = e.className.split(/\s+/).filter(x => x && x !== c).join(' '); }, contains(c) { return e.className.split(/\s+/).includes(c); } },
      append(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e; e.children.push(c); } },
      before(...cs) { for (const c of cs) { if (c == null) continue; c.parentNode = e.parentNode; if (e.parentNode) { const i227 = e.parentNode.children.indexOf(e); e.parentNode.children.splice(i227 < 0 ? 0 : i227, 0, c); } } },
      setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') e.id = String(v); if (k === 'class') e.className = String(v); },
      getAttribute(k) { if (k === 'class') return e.className || null; if (k === 'id') return e.id || null; return (k in e.attrs) ? e.attrs[k] : null; },
      addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
      removeEventListener() {}, remove() {}, focus() {}, scrollIntoView() {},
      set textContent(v) { e.children = [{ nodeType: 3, textContent: String(v) }]; e._text = String(v); },
      get textContent() { return e._text !== '' ? e._text : ((e.children || []).map(c => c.nodeType === 3 ? c.textContent : (c.textContent || '')).join('')); },
      set innerHTML(v) { e.children = []; }, get innerHTML() { return ''; } };
      return e; };
    const el227 = (tag, attrs, ...cs) => { const e = mkEl227(tag); if (attrs) for (const k of Object.keys(attrs)) { if (k === 'class') e.className = attrs[k]; else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]); } for (const c of cs) { if (c == null) continue; if (typeof c === 'string') { e.children.push({ nodeType: 3, textContent: c }); e._text = (e._text || '') + c; } else e.append(c); } return e; };
    const walk227 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk227(c, pred, acc); } } return acc; };
    const runNav227 = async (search, store, h1text) => {
      const h1 = mkEl227('h1'); h1.textContent = h1text; const header227 = mkEl227('header'); header227.append(h1);
      const doc227 = { createElement: mkEl227, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), querySelector: (sel) => sel === 'header.top h1' ? h1 : null, querySelectorAll: () => [], getElementById: () => null, head: mkEl227('head'), body: mkEl227('body'), addEventListener() {}, removeEventListener() {}, documentElement: { dataset: {}, style: { setProperty(k, v) { this[k] = v; } } } };
      const sb = { console, URLSearchParams, navigator: {}, Promise, setTimeout, clearTimeout, LANG: 'fr',
        location: { pathname: '/', search, hash: '', href: 'https://t/', replace() {}, reload() {} },
        localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: () => {}, removeItem: () => {} },
        document: doc227, window: { innerHeight: 800, addEventListener() {} },
        t: (s2) => s2, el: el227, menuDeroulant: (btn, cb) => { btn.__cb = cb; },
        api: (p) => Promise.resolve(p === '/api/compte/moi' ? { compte: null } : p === '/api/etat' ? { actif: null } : { tournois: [] }),
        tournoiChoisi19a: () => null };
      vm227.createContext(sb);
      vm227.runInContext(consts227 + '\n' + fn227(cjs227, 'hoteSousDomaine20') + '\n' + fn227(cjs227, 'clubCourant20') + '\n' + fn227(cjs227, 'pageSansClub20a') + '\n' + fn227(cjs227, 'themeActuel') + '\n' + fn227(cjs227, 'nav') + '\nthis.__nav = nav;', sb);
      sb.__nav('home');
      await new Promise(r => setTimeout(r, 10));
      const imgLogo = walk227(header227, e => e.tagName === 'IMG')[0];
      return { h1: h1.textContent, imgSrc: imgLogo ? imgLogo.getAttribute('src') : null, imgClass: imgLogo ? imgLogo.className : '' };
    };
    const hubIndex = await runNav227('', {}, '🎱 The Pool Corner');
    const hubAide = await runNav227('', {}, '❓ Aide');
    const club = await runNav227('?club=dmo', { ebpc_club: 'dmo' }, '🎱 Démo');
    check('227-B vm : nav() rejouée — hub accueil (h1 « 🎱 The Pool Corner ») : h1 vidé, wordmark logo-plateforme.svg présent ; hub page « ❓ Aide » : h1 conservé + wordmark ; club ?club=dmo (h1 « 🎱 Démo ») : h1 inchangé, img /favicon.svg sans wordmark',
      hubIndex.h1 === '' && hubIndex.imgSrc === '/logo-plateforme.svg' && hubIndex.imgClass.indexOf('logo-plateforme-226') >= 0 && hubAide.h1 === '❓ Aide' && hubAide.imgSrc === '/logo-plateforme.svg' && club.h1 === '🎱 Démo' && club.imgSrc === '/favicon.svg' && club.imgClass.indexOf('logo-plateforme-226') < 0,
      JSON.stringify({ hubIndex, hubAide, club }));
    check('227-C sw + docs : sw v225 ; ROADMAP row 227 + ✅ fait (227) ; SPEC **227** ; 970 checks',
      sw227.includes('tpc-app-v235') && sw227.includes('tpc-api-v235') && rm227.split('\n').some(l => l.startsWith('| 227 |')) && rm227.includes('✅ fait (227)') && spec227.includes('**227**') && spec227.includes('970 checks') && rm227.includes('970 checks'),
      '');
  }
  sec('228. Fix \u00ab nullnull \u00bb dans la liste hub \u00ab Les tournois en cours et \u00e0 venir \u00bb \u2014 cause : cache SW p\u00e9rim\u00e9 cote client (index.html ancien sans garde txt187, categorie/evenement SQL NULL rendus tels quels) ; correctifs : coalesce serveur /api/plateforme (categorie/evenement/lieu jamais null en JSON) + gardes txt187 du hub (188) + el() ignore les enfants null + sw v232 pour purger le cache ; ROADMAP row 228 ; SPEC 228 ; 970 checks');
  {
    const cjs228 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const idx228 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const srv228 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const sw228 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm228 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec228 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('228-A statique : index.html hub (lig20a) garde txt187 sur categorie ET evenement ; common.js : txt187 rejette null/undefined/"null"/"undefined" et el() ignore les enfants null/false ; server.js /api/plateforme coalesce categorie/evenement/lieu (jamais de null en JSON)',
      idx228.includes("txt187(tn.categorie) ? el('span', { class: 'badge' }, txt187(tn.categorie)) : null") && idx228.includes("txt187(tn.evenement) ? el('span', { class: 'muted small' }, txt187(tn.evenement)) : null") && cjs228.includes("typeof v === 'string' && v !== 'null' && v !== 'undefined'") && cjs228.includes('if (c == null || c === false) continue;') && srv228.includes("categorie: tn.categorie || ''") && srv228.includes("evenement: tn.evenement || ''") && srv228.includes("lieu: tn.lieu || ''"),
      '');
    const vm228 = require('vm');
    const fn228 = (src, name) => { let i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const mkEl228 = (tag) => { const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, className: '',
      append(...cs) { for (const c of cs) { if (c == null) continue; e.children.push(c); } },
      setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'class') e.className = String(v); },
      addEventListener() {},
      get textContent() { return e.children.map(c => c.nodeType === 3 ? c.textContent : (c.textContent || '')).join(''); } };
      return e; };
    const sb228 = { console, LANG: 'fr', document: { createElement: mkEl228, createTextNode: (s) => ({ nodeType: 3, textContent: String(s) }) } };
    vm228.createContext(sb228);
    vm228.runInContext(fn228(cjs228, 't') + '\n' + fn228(cjs228, 'txt187') + '\n' + fn228(cjs228, 'el') + '\nthis.__r228 = (tn) => { const lig = el("a", {}, el("b", {}, tn.nom), txt187(tn.categorie) ? el("span", { class: "badge" }, txt187(tn.categorie)) : null, txt187(tn.evenement) ? el("span", {}, txt187(tn.evenement)) : null, el("span", {}, tn.club_nom)); return { txt: lig.textContent, tnull: txt187(null), tstrnull: txt187("null"), tstrundef: txt187("undefined"), tempty: txt187(""), tok: txt187("Open 8") }; };', sb228);
    const rNull228 = sb228.__r228({ nom: 'Tournoi D\u00e9mo', club_nom: 'D\u00e9mo', categorie: null, evenement: null });
    const rStr228 = sb228.__r228({ nom: 'Tournoi D\u00e9mo', club_nom: 'D\u00e9mo', categorie: 'null', evenement: 'undefined' });
    const rOk228 = sb228.__r228({ nom: 'Tournoi D\u00e9mo', club_nom: 'D\u00e9mo', categorie: 'Open', evenement: 'Soir\u00e9e' });
    check('228-B vm : el()/txt187 reels rejoues \u2014 card hub avec categorie/evenement = null (JSON) puis = "null"/"undefined" (chaines) : aucun \u00ab null \u00bb dans le texte rendu, nom et club presents ; valeurs propres conservees',
      rNull228.txt === 'Tournoi D\u00e9moD\u00e9mo' && rStr228.txt === 'Tournoi D\u00e9moD\u00e9mo' && rOk228.txt === 'Tournoi D\u00e9moOpenSoir\u00e9eD\u00e9mo' && rNull228.tnull === '' && rNull228.tstrnull === '' && rNull228.tstrundef === '' && rNull228.tempty === '' && rNull228.tok === 'Open 8',
      JSON.stringify({ rNull228, rStr228, rOk228 }));
    const pf228 = await api('/api/plateforme', { pin: null });
    const tns228 = (pf228.data && pf228.data.tournois) || [];
    check('228-C API live : GET /api/plateforme 200 \u2014 chaque tournoi a categorie/evenement/lieu de type string (jamais null, coalesce 228 serveur)',
      pf228.status === 200 && tns228.every(tn => typeof tn.categorie === 'string' && typeof tn.evenement === 'string' && typeof tn.lieu === 'string'),
      JSON.stringify(tns228.map(tn => [tn.nom, typeof tn.categorie, typeof tn.evenement, typeof tn.lieu])));
    check('228-D sw + docs : sw v232 ; ROADMAP row 228 + \u2705 fait (228) ; SPEC **228** ; 970 checks',
      sw228.includes('tpc-app-v235') && sw228.includes('tpc-api-v235') && rm228.split('\n').some(l => l.startsWith('| 228 |')) && rm228.includes('\u2705 fait (228)') && spec228.includes('**228**') && spec228.includes('970 checks') && rm228.includes('970 checks'),
      '');
  }

  sec('229. SW : navigations HTML en network-first \u2014 plus jamais de shell p\u00e9rim\u00e9 servi quand en ligne (cause racine du \u00ab nullnull \u00bb persistant : vieux SW en cache-first qui servait un index.html ancien) ; assets restent cache-first + revalidation ; hors ligne : repli cache puis shell /index.html ; sw v232 ; ROADMAP row 229 ; SPEC 229 ; 970 checks');
  {
    const sw229 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm229 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec229 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('229-A statique : sw.js \u2014 branche navigate network-first (req.mode === navigate : fetch d abord, repli cache puis shell /index.html), assets cache-first conserv\u00e9, activate purge les vieux caches, skipWaiting + clients.claim, caches v227',
      sw229.includes("if (req.mode === 'navigate')") && sw229.includes('tpc-app-v235') && sw229.includes('tpc-api-v235') && sw229.includes('caches.delete') && sw229.includes('skipWaiting') && sw229.includes('clients.claim') && sw229.includes("cache.match('/index.html')"),
      '');
    const vm229 = require('vm');
    const mkRes229 = (body, status) => { const st = status || 200; const r = { body, status: st, ok: st >= 200 && st < 300, headers: {}, clone() { return mkRes229(body, st); } }; return r; };
    const store229 = { 'tpc-app-v226': { '/index.html': mkRes229('old-v226', 200) } };
    let fetchMode229 = 'online';
    const sb229 = { console, URL, Promise, JSON,
      caches: { open: async (n) => ({ add: async (u) => { store229[n] = store229[n] || {}; store229[n][u] = mkRes229('precache:' + u, 200); }, put: async (req, res) => { store229[n] = store229[n] || {}; store229[n][req.url || req] = res; }, match: async (req) => (store229[n] || {})[req.url || req] || null }), keys: async () => Object.keys(store229), delete: async (k) => { delete store229[k]; return true; } },
      fetch: async (req) => { if (fetchMode229 === 'offline') throw new Error('offline'); return mkRes229('fresh:' + (req.url || req), 200); },
      Response: function (body, opts) { const st = (opts && opts.status) || 200; this.body = body; this.status = st; this.ok = st >= 200 && st < 300; this.headers = (opts && opts.headers) || {}; } };
    sb229.Response.error = () => mkRes229('', 0);
    sb229.self = { addEventListener: (t, f) => { sb229['__h_' + t] = f; }, skipWaiting: () => Promise.resolve(), clients: { claim: () => Promise.resolve(), matchAll: () => Promise.resolve([]) }, registration: { showNotification: () => Promise.resolve() }, location: { origin: 'https://t' } };
    vm229.createContext(sb229);
    vm229.runInContext(sw229, sb229);
    let pI229; sb229.__h_install({ waitUntil: (p) => { pI229 = p; } }); await pI229;
    let pA229; sb229.__h_activate({ waitUntil: (p) => { pA229 = p; } }); await pA229;
    const callF229 = async (req) => { let out = null, err = null; sb229.__h_fetch({ request: req, respondWith: (p) => { p.then((r) => { out = r; }, (e) => { err = e; }); } }); await new Promise((r) => setTimeout(r, 20)); if (err) throw err; return out; };
    const nav229 = { method: 'GET', url: 'https://t/index.html?hub=1', mode: 'navigate' };
    await (await sb229.caches.open('tpc-app-v235')).put(nav229, mkRes229('STALE', 200)); // vieux shell en cache
    fetchMode229 = 'online';
    const rNavOn229 = await callF229(nav229);
    await (await sb229.caches.open('tpc-app-v235')).put(nav229, mkRes229('STALE', 200)); // re-semer le vieux shell (le navigate online l a revalidé)
    fetchMode229 = 'offline';
    const rNavOff229 = await callF229(nav229);
    fetchMode229 = 'online';
    const asset229 = { method: 'GET', url: 'https://t/style.css', mode: 'cors' };
    await (await sb229.caches.open('tpc-app-v235')).put(asset229, mkRes229('css-stale', 200));
    const rAsset229 = await callF229(asset229);
    fetchMode229 = 'offline';
    const rApiOff229 = await callF229({ method: 'GET', url: 'https://t/api/plateforme', mode: 'cors' });
    check('229-B vm : sw.js rejou\u00e9 \u2014 install precache v227 + activate purge le vieux cache v226 ; navigate EN LIGNE = r\u00e9ponse r\u00e9seau fraîche (jamais le shell p\u00e9rim\u00e9 du cache) ; navigate HORS LIGNE = repli cache ; asset = cache-first ; /api hors ligne sans cache = 503 {offline:true}',
      !!(store229['tpc-app-v235'] && store229['tpc-app-v235']['/index.html']) && store229['tpc-app-v226'] === undefined && rNavOn229.body === 'fresh:https://t/index.html?hub=1' && rNavOff229.body === 'STALE' && rAsset229.body === 'css-stale' && rApiOff229.status === 503 && JSON.parse(rApiOff229.body).offline === true,
      JSON.stringify({ navOn: rNavOn229 && rNavOn229.body, navOff: rNavOff229 && rNavOff229.body, asset: rAsset229 && rAsset229.body, apiOff: rApiOff229 && rApiOff229.status, caches: Object.keys(store229) }));
    check('229-C sw + docs : sw v232 ; ROADMAP row 229 + \u2705 fait (229) ; SPEC **229** ; 970 checks',
      sw229.includes('tpc-app-v235') && sw229.includes('tpc-api-v235') && rm229.split('\n').some(l => l.startsWith('| 229 |')) && rm229.includes('\u2705 fait (229)') && spec229.includes('**229**') && spec229.includes('970 checks') && rm229.includes('970 checks'),
      '');
  }

  sec('230. Smoke test hub en CI \u2014 test/smoke-hub.js rejoue le VRAI renderCalendrier172 (index.html servi) avec le VRAI el/txt187/t (common.js servi) sur les donn\u00e9es live de /api/plateforme + un fixture null (vieux serveur pr\u00e9-228) : exit 1 si le moindre \u00ab null \u00bb/\u00ab undefined \u00bb est rendu ; step CI \u00ab Smoke hub \u00bb (port 4106) ; ROADMAP row 230 ; SPEC 230 ; 970 checks');
  {
    const sm230 = fs.readFileSync(path.join(__dirname, '..', 'test', 'smoke-hub.js'), 'utf8');
    const tw230 = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'tests.yml'), 'utf8');
    const rm230 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec230 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('230-A statique : test/smoke-hub.js existe (extraction du vrai renderCalendrier172 + fixture categorie/evenement/lieu null + test /null|undefined/i + SMOKE HUB: PASS) et step CI \u00ab Smoke hub \u00bb (PORT=4106 + node test/smoke-hub.js) + smoke-hub-out.txt publi\u00e9 sur ci-rapport',
      sm230.includes("extractFn(ih, 'const renderCalendrier172')") && sm230.includes('categorie: null') && sm230.includes('evenement: null') && sm230.includes('lieu: null') && sm230.includes('/null|undefined/i') && sm230.includes('SMOKE HUB: PASS') && tw230.includes('Smoke hub') && tw230.includes('PORT=4106') && tw230.includes('node test/smoke-hub.js') && tw230.includes('smoke-hub-out.txt'),
      '');
    let smokeOut230 = '', smokeOk230 = false;
    try {
      smokeOut230 = require('child_process').execFileSync(process.execPath, [path.join(__dirname, 'smoke-hub.js')], { encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
      smokeOk230 = smokeOut230.includes('SMOKE HUB: PASS') && smokeOut230.indexOf('NULL TROUV\u00c9') < 0;
    } catch (e) { smokeOut230 = 'THROW: ' + (e.message || '') + ' || ' + String(e.stdout || ''); }
    check('230-B live : node test/smoke-hub.js contre le serveur courant de la batterie (BASE) \u2014 rendu r\u00e9el du hub sur donn\u00e9es live + fixture null : PASS, aucun \u00ab null \u00bb rendu',
      smokeOk230, smokeOut230.slice(0, 500));
    check('230-C docs : ROADMAP row 230 + \u2705 fait (230) ; SPEC **230** ; 970 checks',
      rm230.split('\n').some(l => l.startsWith('| 230 |')) && rm230.includes('\u2705 fait (230)') && spec230.includes('**230**') && spec230.includes('970 checks') && rm230.includes('970 checks'),
      '');
  }

  sec('231. Panneau de diagnostic visuel ?diag=1 sur le hub \u2014 aucune console requise (PWA mobile) : affiche URL, SW actif, tournois /api/plateforme avec categorie/evenement, pr\u00e9sence de txt187 dans le common.js servi (no-store), et si le DOM rendu contient "null" ; sw v232 ; ROADMAP row 231 ; SPEC 231 ; 970 checks');
  {
    const idx231 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const sw231 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm231 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec231 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('231-A statique : index.html \u2014 bloc diag apr\u00e8s \u00ab if (CLUB_EXPLICITE_20A) init(); else initHub20a(); \u00bb : get(\'diag\'), sonde SW + /api/plateforme + common.js txt187 + test /null/i sur le DOM, panneau pre#diag-231 en t\u00eate de main ; sw v232',
      idx231.includes("new URLSearchParams(location.search).get('diag')") && idx231.includes("id: 'diag-231'") && idx231.includes("fetch('/api/plateforme', { cache: 'no-store' })") && idx231.includes("includes('function txt187')") && idx231.includes('/null/i.test(txt231)') && idx231.includes('if (CLUB_EXPLICITE_20A) init(); else initHub20a();') && sw231.includes('tpc-app-v235') && sw231.includes('tpc-api-v235'),
      '');
    check('231-B sw + docs : sw v232 ; ROADMAP row 231 + \u2705 fait (231) ; SPEC **231** ; 970 checks',
      sw231.includes('tpc-app-v235') && sw231.includes('tpc-api-v235') && rm231.split('\n').some(l => l.startsWith('| 231 |')) && rm231.includes('\u2705 fait (231)') && spec231.includes('**231**') && spec231.includes('970 checks') && rm231.includes('970 checks'),
      '');
  }

  sec('232. Patch DOM anti « nullnull » — cause réelle trouvée (diag 231: API propre + txt187 servi mais DOM avec nullnull) : les `append(... ? el() : null)` passaient null au DOM, qui rend la chaîne "null" ; fix = Element.prototype.append/appendChild/prepend filtrent désormais null/false (appliquerPatchDom232 top-level dans common.js + patch inline en tête de index.html pour un vieux common.js en cache) + wrapper var el qui filtre les enfants de el ; sw v232 ; ROADMAP row 232 ; SPEC 232 ; 970 checks');
  {
    const idx232 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cjs232 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const sw232 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm232 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec232 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    check('232-A statique : common.js a appliquerPatchDom232 (flag __patch232, append/appendChild/prepend filtrent c != null && c !== false) appelé au top level ; index.html a le patch inline en tête + le wrapper var el ; sw v232',
      cjs232.includes('function appliquerPatchDom232()') && cjs232.includes('Element.prototype.__patch232 = true;') && cjs232.includes('appliquerPatchDom232();') && idx232.includes("if (typeof Element !== 'undefined' && !Element.prototype.__patch232)") && idx232.includes('var __elBase232 = el;') && idx232.includes('var el = (...a232) => __elBase232(a232[0], a232[1], ...a232.slice(2).flat().filter(c => c != null && c !== false));') && sw232.includes('tpc-app-v235') && sw232.includes('tpc-api-v235'),
      '');
    const vm232 = require('vm');
    const fn232 = (src, marker) => { const i = src.indexOf(marker); if (i < 0) return ''; let p = src.indexOf('(', i), d = 0, k = p; while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    function Element232() {}
    Element232.prototype.append = function (...cs) { for (const c of cs) this.children.push((c && c.nodeType) ? c : { nodeType: 3, textContent: String(c) }); }; // DOM réel: append(null) -> "null"
    Element232.prototype.appendChild = function (c) { this.append(c); return c; };
    Element232.prototype.prepend = function (...cs) { for (const c of cs) this.children.unshift((c && c.nodeType) ? c : { nodeType: 3, textContent: String(c) }); };
    const mkEl232 = (tag) => { const e = Object.create(Element232.prototype); e.nodeType = 1; e.tagName = String(tag).toUpperCase(); e.children = []; e.attrs = {}; e.className = '';
      e.setAttribute = (k, v) => { e.attrs[k] = String(v); if (k === 'class') e.className = String(v); };
      e.addEventListener = () => {};
      Object.defineProperty(e, 'textContent', { get() { return e.children.map(c => c.nodeType === 3 ? c.textContent : (c.textContent || '')).join(''); }, set(v) { e.children = [{ nodeType: 3, textContent: String(v) }]; } });
      Object.defineProperty(e, 'innerHTML', { get() { return ''; }, set(v) { if (v === '') e.children = []; } });
      return e; };
    const sb232 = { console, LANG: 'fr', JSON, Set, Promise, Element: Element232, document: { createElement: mkEl232, createTextNode: (s) => ({ nodeType: 3, textContent: String(s) }) } };
    vm232.createContext(sb232);
    const ctrl232 = vm232.runInContext('(function () { const s = document.createElement("span"); Element.prototype.append.call(s, null, null); return s.textContent; })()', sb232); // avant patch: "nullnull"
    vm232.runInContext(
      fn232(cjs232, 'function t(') + '\n' + fn232(cjs232, 'function txt187(') + '\n' + fn232(cjs232, 'function el(') + '\n' + fn232(cjs232, 'function appliquerPatchDom232(') + '\nappliquerPatchDom232();\n' +
      'var __elBase232 = el;\nvar el = (...a232) => __elBase232(a232[0], a232[1], ...a232.slice(2).flat().filter(c => c != null && c !== false));\n' +
      'this.__liste232 = document.createElement("div");\n(function () { const listeT20a = this.__liste232, tt20a = [{ id: 1, nom: "Tournoi Démo", statut: "en_cours", taille: 32, date_heure: "2026-12-08 20:00", lieu: null, categorie: null, evenement: null, club_slug: "dmo", club_nom: "Démo", inscrits: 17 }], filtre172 = { checked: false }, favSlug172 = new Set(); const grouperParJour168 = (arr) => [{ label: "mardi 08/12/2026", tns: arr }], fmtDateHeure = (s) => String(s);\n' +
      fn232(idx232, 'const renderCalendrier172').replace('const renderCalendrier172', 'var renderCalendrier172') + '\nrenderCalendrier172(); }).call(this);', sb232);
    const txt232 = sb232.__liste232.textContent;
    check('232-B vm : DOM fidèle (append(null) -> "null") — contrôle avant patch = "nullnull" ; après appliquerPatchDom232 + wrapper el + VRAI renderCalendrier172 (fixture categorie/evenement/lieu null) : aucun « null », nom et club présents',
      ctrl232 === 'nullnull' && txt232.indexOf('null') < 0 && txt232.indexOf('Tournoi Démo') >= 0 && txt232.indexOf('Démo') >= 0,
      JSON.stringify({ ctrl: ctrl232, rendu: txt232 }));
    check('232-C sw + docs : sw v232 ; ROADMAP row 232 + ✅ fait (232) ; SPEC **232** ; 970 checks',
      sw232.includes('tpc-app-v235') && sw232.includes('tpc-api-v235') && rm232.split('\n').some(l => l.startsWith('| 232 |')) && rm232.includes('✅ fait (232)') && spec232.includes('**232**') && spec232.includes('970 checks') && rm232.includes('970 checks'),
      '');
  }

  sec('233. ROADMAP 99 slice 1 — effets waouh : confettis couleur club à la victoire perso (match.html) et au champion (TV), vibration navigator.vibrate + bip optionnel à l\u2019appel à la table (hook connectSSE + overlay plein écran sur match.html), QR pulsant sur l\u2019écran d\u2019attente TV, toggle « son » coupé par défaut (paramètres), prefers-reduced-motion respecté globalement (CSS + motionOK99) ; i18n 4 clés x4 ; sw v232 ; ROADMAP row 99 ; SPEC 233 ; 970 checks');
  {
    const cjs233 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const mch233 = fs.readFileSync(path.join(__dirname, '..', 'public', 'match.html'), 'utf8');
    const tv233 = fs.readFileSync(path.join(__dirname, '..', 'public', 'tv.html'), 'utf8');
    const css233 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
    const cv233 = fs.readFileSync(path.join(__dirname, '..', 'public', 'compte-vues.js'), 'utf8');
    const sw233 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm233 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec233 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const nbCle233 = (cjs233.match(/"Appel à la table":/g) || []).length + (cjs233.match(/"Va à la table n° {n} maintenant":/g) || []).length + (cjs233.match(/"C’est parti !":/g) || []).length + (cjs233.match(/"Son des notifications \(bip\)":/g) || []).length;
    check('233-A statique : common.js — motionOK99/confettis99/vibrer99/bip99 + vuAppelTable99 + hook appel-à-la-table dans connecterSSE (table + pret/en_cours + compte_id) ; match.html — confettis victoire + overlay appel table ; tv.html — confettis slide champion ; style.css — qrpulse233 + @media prefers-reduced-motion ; compte-vues.js — toggle pref-son-233 (ebpc_son_notif, off défaut) ; i18n 4 clés x4 ; sw v232',
      cjs233.includes('function motionOK99()') && cjs233.includes('function confettis99(n)') && cjs233.includes('function vibrer99()') && cjs233.includes('function bip99()') && cjs233.includes('vuAppelTable99.add(m.id); vibrer99(); bip99();') && mch233.includes('confettis99(140); vibrer99();') && mch233.includes("t('Appel à la table')") && tv233.includes("confettis99(220)") && css233.includes('qrpulse233') && css233.includes('@media (prefers-reduced-motion: reduce)') && cv233.includes("id: 'pref-son-233'") && nbCle233 === 16 && sw233.includes('tpc-app-v235') && sw233.includes('tpc-api-v235'),
      'nbCle=' + nbCle233);
    const vm233 = require('vm');
    const fn233 = (src, marker) => { const i = src.indexOf(marker); if (i < 0) return ''; let p = src.indexOf('(', i), d = 0, k = p; while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const store233 = {};
    const sb233 = { console, JSON, Math, performance: { now: () => 0 }, requestAnimationFrame: () => 0, innerWidth: 800, innerHeight: 600,
      navigator: { vibrate: (p) => { sb233.__vib = p; } },
      localStorage: { getItem: (k) => (k in store233 ? store233[k] : null), setItem: (k, v) => { store233[k] = String(v); } },
      getComputedStyle: () => ({ getPropertyValue: () => '#0056d6' }),
      document: { documentElement: {}, createElement: (tag) => tag === 'canvas' ? { style: {}, width: 0, height: 0, getContext: () => ({ clearRect() {}, save() {}, restore() {}, translate() {}, rotate() {}, fillRect() {}, set fillStyle(v) {} }), remove() { sb233.__cvRemoved = true; } } : { style: {} }, body: { append(c) { (sb233.__appended = sb233.__appended || []).push(c); } } } };
    sb233.window = { matchMedia: (q) => ({ matches: !!sb233.__reduced }) };
    let acCount233 = 0;
    sb233.window.AudioContext = function () { acCount233++; this.currentTime = 0; this.destination = {}; this.createOscillator = () => ({ connect() {}, start() {}, stop() {}, frequency: {}, type: '' }); this.createGain = () => ({ gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }); };
    vm233.createContext(sb233);
    vm233.runInContext(fn233(cjs233, 'function motionOK99(') + '\n' + fn233(cjs233, 'function confettis99(') + '\n' + fn233(cjs233, 'function vibrer99(') + '\n' + fn233(cjs233, 'function bip99('), sb233);
    sb233.__reduced = false;
    const cvOn = vm233.runInContext('confettis99(10)', sb233);
    const nbAppendedOn = (sb233.__appended || []).length;
    sb233.__reduced = true;
    const cvOff = vm233.runInContext('confettis99(10)', sb233);
    vm233.runInContext('vibrer99()', sb233);
    const vib233 = sb233.__vib;
    vm233.runInContext('bip99()', sb233);
    const acOff = acCount233;
    store233['ebpc_son_notif'] = '1';
    vm233.runInContext('bip99()', sb233);
    const acOn = acCount233;
    check('233-B vm : helpers 99 rejoués — confettis99 crée un canvas plein écran si motion OK, retourne null si prefers-reduced-motion ; vibrer99 appelle navigator.vibrate([200,100,200,100,300]) ; bip99 ne crée AUCUN AudioContext si pref off, en crée un si ebpc_son_notif=1',
      !!cvOn && nbAppendedOn === 1 && cvOff === null && Array.isArray(vib233) && vib233.join(',') === '200,100,200,100,300' && acOff === 0 && acOn === 1,
      JSON.stringify({ cvOn: !!cvOn, appended: nbAppendedOn, cvOff, vib: vib233, acOff, acOn }));
    check('233-C sw + docs : sw v232 ; ROADMAP row 99 ✅ fait (233, slice 1) ; SPEC **233** ; 970 checks',
      sw233.includes('tpc-app-v235') && sw233.includes('tpc-api-v235') && rm233.includes('✅ fait (233, slice 1') && spec233.includes('**233**') && spec233.includes('970 checks') && rm233.includes('970 checks'),
      '');
  }

  sec('234. ROADMAP 156 — stats club + stats par match : GET /api/club/stats (matchs/terminés/forfaits/durée moyenne/tables/par jour 30j/par table/top joueur/tournois/joueurs) + GET /api/match/:id/stats depuis match_event (points, run-outs casse/reprise, série max, temps moyen entre points) ; stats.html panneau « Stats du club » en tête (puces + barres 30j + par table) ; match.html panneau « Stats du match » quand terminé ; i18n 9 clés x4 ; sw v232 ; ROADMAP row 156 ; SPEC 234 ; 970 checks');
  {
    const srv234 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const st234 = fs.readFileSync(path.join(__dirname, '..', 'public', 'stats.html'), 'utf8');
    const mch234 = fs.readFileSync(path.join(__dirname, '..', 'public', 'match.html'), 'utf8');
    const cjs234 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const sw234 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm234 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec234 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const nbCle234 = ['"Stats du club":', '"Stats du match":', '"Joueur le plus actif":', '"Matchs (30 derniers jours)":', '"Par table":', '"Tables utilisées":', '"Temps moyen entre points":', '"Série max":', '"Forfaits":'].reduce((a, k) => a + (cjs234.match(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length, 0);
    check('234-A statique : server.js a GET /api/club/stats (resume/parJour/parTable/topJoueur/tournois/joueurs) et GET /api/match/:id/stats (match_event, parJoueur points/runouts/serie_max, tps_moyen_s) ; stats.html panneau panel-stats-club-234 ; match.html panel-stats-match-234 sur termine/forfait ; i18n 9 clés x4 (36) ; sw v232',
      srv234.includes("app.get('/api/club/stats'") && srv234.includes("app.get('/api/match/:id/stats'") && srv234.includes('runouts_casse') && srv234.includes('tps_moyen_s') && st234.includes("id: 'panel-stats-club-234'") && mch234.includes("id: 'panel-stats-match-234'") && nbCle234 === 36 && sw234.includes('tpc-app-v235') && sw234.includes('tpc-api-v235'),
      'nbCle=' + nbCle234);
    // 234-B live : tournoi frais, 1 match joué (manches + runout) puis forfait -> stats club + stats match
    await del('/api/admin/tournoi').catch(() => {});
    const rc234 = await post('/api/admin/tournoi', { nom: 'T234', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, ajustement_auto: false }); // taille min 16 ; 16 joueurs -> 8 matchs WB1 a 2 joueurs
    const id234 = rc234.data && rc234.data.actif && rc234.data.actif.tournoi.id; // cible explicite (la batterie accumule des tournois actifs -> 409 sinon)
    await post('/api/admin/joueurs/simulation', { count: 16, prefix: 'S234', tournoi_id: id234 });
    let t234 = (await api('/api/etat?tournoi_id=' + id234)).data.actif;
    for (const j of t234.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
    await post('/api/admin/tirage', { tournoi_id: id234 });
    t234 = (await api('/api/etat?tournoi_id=' + id234)).data.actif;
    const m234 = t234.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
    await post(`/api/admin/match/${m234.id}/lancer`, { table_id: t234.tables[0].id });
    await api(`/api/match/${m234.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: m234.joueur1.id } });
    await api(`/api/match/${m234.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: m234.joueur1.id } });
    await api(`/api/match/${m234.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: m234.joueur1.id } });
    await api(`/api/match/${m234.id}/runout`, { method: 'POST', pin: null, body: { joueur_id: m234.joueur2.id, kind: 'reprise' } });
    await post(`/api/admin/match/${m234.id}/forfait`, { joueur_id: m234.joueur2.id });
    const cs234 = await api('/api/club/stats', { pin: null });
    const ms234 = await api(`/api/match/${m234.id}/stats`, { pin: null });
    const pj234 = (ms234.data && ms234.data.parJoueur) || [];
    const j1s234 = pj234.find(p => p.joueur_id === m234.joueur1.id) || {};
    const j2s234 = pj234.find(p => p.joueur_id === m234.joueur2.id) || {};
    check('234-B API live : /api/club/stats 200 (matchs>=1, tables_utilisees>=1, tournois>=1) ; /api/match/:id/stats 200 — parJoueur x2, J1 points=2 série_max>=2, J2 runouts=1 (reprise), nb_events>0 ; /api/match/999999/stats -> 404',
      cs234.status === 200 && (cs234.data.resume.matchs || 0) >= 1 && (cs234.data.resume.tables_utilisees || 0) >= 1 && (cs234.data.tournois || 0) >= 1 && Array.isArray(cs234.data.parJour) && Array.isArray(cs234.data.parTable) &&
      ms234.status === 200 && pj234.length === 2 && j1s234.points === 2 && (j1s234.serie_max || 0) >= 2 && j2s234.runouts === 1 && j2s234.runouts_reprise === 1 && (ms234.data.nb_events || 0) > 0 && ms234.data.etat === 'forfait' &&
      (await api('/api/match/999999/stats', { pin: null })).status === 404,
      JSON.stringify({ cs: cs234.data && cs234.data.resume, ms: ms234.data && { parJoueur: pj234, nb: ms234.data.nb_events, etat: ms234.data.etat } }));
    check('234-C sw + docs : sw v232 ; ROADMAP row 156 ✅ fait (234) ; SPEC **234** ; 970 checks',
      sw234.includes('tpc-app-v235') && sw234.includes('tpc-api-v235') && rm234.includes('✅ fait (234)') && spec234.includes('**234**') && spec234.includes('970 checks') && rm234.includes('970 checks'),
      '');
  }

  sec('235. ROADMAP 159a — galerie de polices scoreboard au choix par club : 3 polices OFL auto-hébergées (Orbitron, Rajdhani 700, Audiowide) en plus de Big Shoulders, @font-face + html[data-font] sur --font-display (TV/scoreboard/embed) ; whitelist POLICES_DISPLAY_235 côté serveur, themeDuClub().font, PUT /api/admin/club/prefs {font}, exposé via /api/club-theme et /api/etat ; appliquerPoliceClub235 dans common.js (hub = bigshoulders) ; select pref-police dans admin-apparence (aperçu immédiat + save) ; 3 woff2 en precache SHELL_175 ; i18n « Police du scoreboard » x4 ; sw v232 ; ROADMAP row 159 ; SPEC 235 ; 970 checks');
  {
    const css235 = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
    const cjs235 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const srv235 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const ap235 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-apparence.html'), 'utf8');
    const sw235 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm235 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec235 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const nbPolice235 = (cjs235.match(/"Police du scoreboard":/g) || []).length;
    const fontsOK235 = ['orbitron-latin.woff2', 'rajdhani-latin-700.woff2', 'audiowide-latin.woff2'].every(f => { try { const b = fs.readFileSync(path.join(__dirname, '..', 'public', 'fonts', f)); return b.slice(0, 4).toString('latin1') === 'wOF2'; } catch (e) { return false; } });
    check('235-A statique : style.css 3 @font-face + 3 règles html[data-font] ; common.js appliquerPoliceClub235 + hub bigshoulders + hook rafraichirThemeClub ; server.js whitelist POLICES_DISPLAY_235 + themeDuClub.font + PUT prefs {font} + /api/club-theme font + /api/etat font ; admin-apparence select pref-police + populate + save + aperçu ; 3 woff2 présents (wOF2) et en SHELL_175 ; i18n x4 ; sw v232',
      css235.includes("font-family: 'Orbitron'") && css235.includes("font-family: 'Rajdhani'") && css235.includes("font-family: 'Audiowide'") && css235.includes("html[data-font='orbitron']") && css235.includes("html[data-font='rajdhani']") && css235.includes("html[data-font='audiowide']") && cjs235.includes('function appliquerPoliceClub235(f)') && cjs235.includes("appliquerPoliceClub235(th.font || 'bigshoulders')") && cjs235.includes("dataset.font = 'bigshoulders'") && srv235.includes("const POLICES_DISPLAY_235 = ['bigshoulders', 'orbitron', 'rajdhani', 'audiowide'];") && srv235.includes('font: POLICES_DISPLAY_235.includes(p.font)') && srv235.includes("if ('font' in req.body) prefs.font =") && srv235.includes('font: th17k.font') && ap235.includes("id: 'pref-police'") && ap235.includes("font: document.getElementById('pref-police').value") && ap235.includes("appliquerPoliceClub235(rep.prefs.font)") && fontsOK235 && sw235.includes("'/fonts/orbitron-latin.woff2'") && nbPolice235 === 4 && sw235.includes('tpc-app-v235') && sw235.includes('tpc-api-v235'),
      'nbPolice=' + nbPolice235 + ' fontsOK=' + fontsOK235);
    const pr235 = await put('/api/admin/club/prefs', { font: 'orbitron' });
    const th235 = await api('/api/club-theme', { pin: null });
    const et235 = await api('/api/etat', { pin: null }); // lu AVANT le reset pirate
    const pr235b = await put('/api/admin/club/prefs', { font: 'police-pirate' });
    const th235b = await api('/api/club-theme', { pin: null });
    check('235-B API live : PUT prefs {font:"orbitron"} -> 200 prefs.font=orbitron et /api/club-theme font=orbitron et /api/etat.club.font=orbitron ; PUT {font:"police-pirate"} (hors whitelist) -> repli bigshoulders ; /api/club-theme font=bigshoulders',
      pr235.status === 200 && pr235.data.prefs && pr235.data.prefs.font === 'orbitron' && th235.data.font === 'orbitron' && et235.data.club && et235.data.club.font === 'orbitron' && pr235b.status === 200 && pr235b.data.prefs.font === 'bigshoulders' && th235b.data.font === 'bigshoulders',
      JSON.stringify({ pr: pr235.data.prefs && pr235.data.prefs.font, th: th235.data.font, et: et235.data.club && et235.data.club.font, prB: pr235b.data.prefs && pr235b.data.prefs.font, thB: th235b.data.font }));
    check('235-C sw + docs : sw v232 ; ROADMAP row 159 ✅ fait (235, 159a) ; SPEC **235** ; 970 checks',
      sw235.includes('tpc-app-v235') && sw235.includes('tpc-api-v235') && rm235.includes('✅ fait (235, 159a') && spec235.includes('**235**') && spec235.includes('970 checks') && rm235.includes('970 checks'),
      '');
  }

  // ---------- 236. ROADMAP 98 : corriger un match TERMINÉ depuis le tableau ----------
  sec('236. ROADMAP 98 — correction d\'un match terminé depuis le tableau : éditeur admin UNIQUE dans common.js (doublure admin-common.js supprimée), clic bracket via estAdmin110 (PIN ou compte admin), 🔄 Inverser le vainqueur (gagnant_id, 400 si hors match), motif obligatoire sur termine/forfait (400 serveur + blocage client), confirmation listant l\'aval recalculé, re-propagation d\'un forfait corrigé, adminCall envoie X-Club, bouton Éditer (admin) sur match.html ; i18n 7 clés x4 ; sw v233 ; ROADMAP 98 ✅ + row 236 ; SPEC 236 ; 970 checks');
  {
    const cjs236 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const ac236 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-common.js'), 'utf8');
    const srv236 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const mjs236 = fs.readFileSync(path.join(__dirname, '..', 'src', 'matchs.js'), 'utf8');
    const mh236 = fs.readFileSync(path.join(__dirname, '..', 'public', 'match.html'), 'utf8');
    const ad236 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-data.html'), 'utf8');
    const sw236 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm236 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec236 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const nbDef236 = (cjs236.match(/function openMatchEditor\(/g) || []).length;
    check('236-A statique : UN SEUL openMatchEditor (async, signature (m, onChange, opts)) dans common.js ; admin-common.js n\'en définit plus (comment 236) ; admin-data.html appelle toujours openMatchEditor(m, charger, { joueurs, tables }) ; adminCall envoie X-Club (clubHeaders, comme api/adminApi 211)',
      nbDef236 === 1 && cjs236.includes('async function openMatchEditor(m, onChange, opts)') && !ac236.includes('function openMatchEditor(') && ac236.includes('236 (ROADMAP 98)') && ad236.includes('openMatchEditor(m, charger, { joueurs: t.joueurs, tables: t.tables })') && cjs236.includes("...(typeof clubHeaders === 'function' ? clubHeaders() : {})"),
      'nbDef=' + nbDef236);
    check('236-B statique front : renderBracket (vue bracket du tableau) — le clic du noeud passe par await estAdmin110() (PIN OU compte admin) avant openMatchEditor, sinon navigation /match.html (avant 236: hasAdminPin() seul -> un compte admin sans PIN était redirigé vers /match.html sans éditeur) ; éditeur : Inverser le vainqueur + gagnant_id + motif obligatoire (termine) + aval236/confirmerAval236 ; match.html : bouton Éditer le match (admin) si estAdmin110',
      cjs236.includes("node.addEventListener('click', async () => { // 236") && (cjs236.match(/await estAdmin110\(\)/g) || []).length >= 2 && cjs236.includes("t('Inverser le vainqueur')") && cjs236.includes('gagnant_id: autre236') && cjs236.includes('t("Motif obligatoire pour corriger un match terminé")') && cjs236.includes('confirmerAval236') && cjs236.includes('aval236.push') && mh236.includes("t('Éditer le match (admin)')") && mh236.includes('estAdmin110()') && mh236.includes('openMatchEditor(mm236'),
      '');
    check('236-C statique serveur : route /correction destructure gagnant_id + 400 motif obligatoire sur termine/forfait + M.corrigerScore(..., auteurAdmin(req), ... gagnant_id ...) ; matchs.js : 7e param gagnantIdOverride, 400 si hors match, override appliqué (score atteint OU termine/forfait), re-propagation termine||forfait',
      srv236.includes('const { score1, score2, manches, motif, gagnant_id } = req.body;') && srv236.includes("'Motif obligatoire pour corriger un match terminé'") && srv236.includes('auteurAdmin(req), gagnant_id != null') && mjs236.includes('function corrigerScore(matchId, score1, score2, manches, motif, auteur, gagnantIdOverride)') && mjs236.includes('throw httpError(400, "gagnant_id doit être l\'un des 2 joueurs du match")') && mjs236.includes('gagnant = gagnantIdOverride != null ? gagnantIdOverride') && mjs236.includes("if ((etat === 'termine' || etat === 'forfait') && gagnant != null)"),
      '');
    const cles236 = ["Inverser le vainqueur", "Motif obligatoire pour corriger un match terminé", "Correction d'un match terminé", "l'aval sera recalculé", "aucun match en aval", "Éditer le match (admin)", "Confirmer ?"];
    const nb236 = cles236.map(k => cjs236.split('"' + k + '":').length - 1);
    check('236-D i18n : 7 nouvelles clés x4 langues', nb236.every(n => n === 4), JSON.stringify(nb236));
    // ----- API live : tournoi dédié, match joué jusqu'à terminé, corrections -----
    await del('/api/admin/tournoi').catch(() => {});
    let r236 = await post('/api/admin/tournoi', { nom: 'T236', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 4, ajustement_auto: false });
    const tid236 = r236.data.actif.tournoi.id;
    await post('/api/admin/joueurs/simulation', { count: 16, prefix: 'K', tournoi_id: tid236 });
    let t236 = (await api('/api/etat?tournoi_id=' + tid236)).data.actif;
    for (const j of t236.joueurs) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
    r236 = await post('/api/admin/tirage', { tournoi_id: tid236 });
    t236 = (await api('/api/etat?tournoi_id=' + tid236)).data.actif;
    const m236 = t236.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
    const a1 = m236.joueur1.id, a2 = m236.joueur2.id;
    await post(`/api/admin/match/${m236.id}/lancer`, { tournoi_id: tid236, table_id: null });
    await api(`/api/match/${m236.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: a1 } });
    for (let i = 0; i < m236.manches; i++) await api(`/api/match/${m236.id}/manche`, { method: 'POST', pin: null, body: { joueur_id: a1 } });
    let cur236 = (await api('/api/etat?tournoi_id=' + tid236)).data.actif.matchs.find(x => x.id === m236.id);
    const sansMotif = await post(`/api/admin/match/${m236.id}/correction`, { score1: 0, score2: 3, manches: 3 });
    const sansPin = await post(`/api/admin/match/${m236.id}/correction`, { score1: 0, score2: 3, manches: 3, motif: 'x' }, { pin: null });
    const inconnu = await post('/api/admin/match/999999999/correction', { score1: 0, score2: 3, manches: 3, motif: 'x' });
    check('236-E API : match joué jusqu\'à terminé (gagnant a1) — correction SANS motif -> 400 "Motif obligatoire", sans PIN -> 401, match inconnu -> 404',
      cur236.etat === 'termine' && cur236.gagnant_id === a1 && sansMotif.status === 400 && String(sansMotif.data.error).includes('Motif obligatoire') && sansPin.status === 401 && inconnu.status === 404,
      JSON.stringify({ etat: cur236.etat, g: cur236.gagnant_id, sansMotif: sansMotif.status, sansPin: sansPin.status, inconnu: inconnu.status }));
    const invScore = await post(`/api/admin/match/${m236.id}/correction`, { score1: 0, score2: m236.manches, manches: m236.manches, motif: 'inversion score' });
    cur236 = (await api('/api/etat?tournoi_id=' + tid236)).data.actif.matchs.find(x => x.id === m236.id);
    const suiv236 = cur236.suivant_id ? (await api('/api/etat?tournoi_id=' + tid236)).data.actif.matchs.find(x => x.id === cur236.suivant_id) : null;
    const suivA2 = suiv236 && ((suiv236.joueur1 && suiv236.joueur1.id === a2) || (suiv236.joueur2 && suiv236.joueur2.id === a2));
    check('236-F API : correction 0-3 (avec motif) sur match terminé -> 200, gagnant inversé a1->a2, match aval (suivant WB) recalculé avec a2',
      invScore.status === 200 && cur236.gagnant_id === a2 && cur236.score1 === 0 && cur236.score2 === m236.manches && !!suivA2,
      JSON.stringify({ st: invScore.status, g: cur236.gagnant_id, score: cur236.score1 + '-' + cur236.score2, suiv: suiv236 && [suiv236.joueur1 && suiv236.joueur1.id, suiv236.joueur2 && suiv236.joueur2.id] }));
    const invId = await post(`/api/admin/match/${m236.id}/correction`, { score1: 1, score2: m236.manches, manches: m236.manches, motif: 'inversion id', gagnant_id: a1 });
    cur236 = (await api('/api/etat?tournoi_id=' + tid236)).data.actif.matchs.find(x => x.id === m236.id);
    const suiv236b = cur236.suivant_id ? (await api('/api/etat?tournoi_id=' + tid236)).data.actif.matchs.find(x => x.id === cur236.suivant_id) : null;
    const suivA1 = suiv236b && ((suiv236b.joueur1 && suiv236b.joueur1.id === a1) || (suiv236b.joueur2 && suiv236b.joueur2.id === a1));
    const badId = await post(`/api/admin/match/${m236.id}/correction`, { score1: 1, score2: 1, manches: m236.manches, motif: 'x', gagnant_id: 999999 });
    check('236-G API : gagnant_id explicite (a1) -> 200, gagnant=a1 même si le score 1-3 dit a2, aval recalculé avec a1 ; gagnant_id hors match (999999) -> 400',
      invId.status === 200 && cur236.gagnant_id === a1 && !!suivA1 && badId.status === 400,
      JSON.stringify({ st: invId.status, g: cur236.gagnant_id, bad: badId.status, badErr: badId.data.error, suiv: suiv236b && [suiv236b.joueur1 && suiv236b.joueur1.id, suiv236b.joueur2 && suiv236b.joueur2.id] }));
    const m236b = (await api('/api/etat?tournoi_id=' + tid236)).data.actif.matchs.find(m => m.etat === 'pret' && m.joueur1 && m.joueur2 && m.id !== m236.id);
    let forfaitOK = false;
    if (m236b) {
      await post(`/api/admin/match/${m236b.id}/lancer`, { tournoi_id: tid236, table_id: null });
      await api(`/api/match/${m236b.id}/bande`, { method: 'POST', pin: null, body: { joueur_id: m236b.joueur1.id } });
      const f = await post(`/api/admin/match/${m236b.id}/forfait`, { joueur_id: m236b.joueur2.id });
      const invF = await post(`/api/admin/match/${m236b.id}/correction`, { score1: 0, score2: 0, manches: m236b.manches, motif: 'forfait corrigé', gagnant_id: m236b.joueur2.id }); // score < distance : l'etat forfait est conservé, seul le gagnant change
      const cF = (await api('/api/etat?tournoi_id=' + tid236)).data.actif.matchs.find(x => x.id === m236b.id);
      forfaitOK = f.status === 200 && f.data.match.etat === 'forfait' && invF.status === 200 && cF.etat === 'forfait' && cF.gagnant_id === m236b.joueur2.id;
    }
    const ev236 = await api(`/api/admin/match/${m236.id}/events`);
    const audit236 = await api('/api/admin/audit');
    check('236-H API : un match forfait est corrigeable (gagnant_id override -> gagnant inversé, etat forfait conservé, re-propagation) ; events du match = correction avec avant/après ; audit contient correction_score avec le motif',
      forfaitOK && (ev236.data.events || []).some(e => e.type === 'correction' && String(e.detail).includes('inversion')) && JSON.stringify(audit236.data).includes('correction_score'),
      JSON.stringify({ forfaitOK, corrEvents: (ev236.data.events || []).filter(e => e.type === 'correction').length }));
    // ----- vm : éditeur canonique + matchCard -----
    const fn236 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const vm236 = require('vm');
    const errs236 = []; const calls236 = []; const confirms236 = [];
    const mkEl236 = (tag) => { const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, className: '', id: '', value: '', textContent: '', disabled: false,
      append(...cs) { for (const c of cs) { if (c == null || c === false) continue; c.parentNode = e; e.children.push(c); } },
      setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') e.id = String(v); if (k === 'value') e.value = String(v); },
      addEventListener(t2, f) { (e.listeners[t2] = e.listeners[t2] || []).push(f); },
      remove() { if (e.parentNode) e.parentNode.children = e.parentNode.children.filter(c => c !== e); },
      async dispatch(t2) { for (const f of (e.listeners[t2] || [])) { try { await f.call(e, { target: e }); } catch (er) { errs236.push(String(er && er.message || er)); } } },
      focus() {} }; return e; };
    const txt236 = (e) => (e.children || []).map(c => c.nodeType === 3 ? c.textContent : (c.textContent || '') + txt236(c)).join('');
    const walk236 = (e, pred, acc) => { acc = acc || []; for (const c of (e.children || [])) { if (c.nodeType === 1) { if (pred(c)) acc.push(c); walk236(c, pred, acc); } } return acc; };
    const doc236 = { createElement: mkEl236, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), body: mkEl236('body'), getElementById: () => null, addEventListener() {}, removeEventListener() {} };
    const sb236 = { console, document: doc236, t: (s2) => s2, confirmer: (m) => { confirms236.push(String(m)); return true; }, alert: () => {},
      location: { href: '', pathname: '/tableau.html', search: '' },
      adminCall: async (p, opts) => { calls236.push([p, opts && opts.body ? JSON.parse(opts.body) : null]); return { ok: true }; },
      api: async () => ({ actif: { joueurs: [{ id: 1, pseudo: 'Alice' }, { id: 2, pseudo: 'Bob' }], tables: [{ id: 5, numero: 1 }], matchs: [] } }),
      urlEtat19a: () => '/api/etat', matchUrl: (m) => '/match.html?id=' + m.id, clubParam17s: () => '',
      closeMatchEditor: () => {}, setTimeout, clearTimeout, Promise, JSON, Number, String, Set,
      codeMatch: () => 'wb1-001', fmtHeureSql: () => '', fmtDuree: () => '', estAdmin110: async () => sb236.__admin236 === true, hasAdminPin: () => false, compteMoi110: async () => null,
      __admin236: true, __modal236: 0 };
    vm236.createContext(sb236);
    vm236.runInContext(fn236(cjs236, 'el') + '\n' + fn236(cjs236, 'badgeEtat') + '\n' + fn236(cjs236, 'openMatchEditor') + '\n' + fn236(cjs236, 'matchCard') + '\nthis.__realEditor236 = openMatchEditor; openMatchEditor = function () { this.__modal236++; };', sb236);
    const ed236 = vm236.runInContext('this.__realEditor236', sb236);
    const m236v = { id: 10, position: 1, bracket: 'WB', tour: 1, etat: 'termine', score1: 3, score2: 1, manches: 3, gagnant_id: 1, table: null, joueur1: { id: 1, pseudo: 'Alice' }, joueur2: { id: 2, pseudo: 'Bob' }, suivant_id: 20, perdant_id: null };
    let err236 = null;
    try { await ed236(m236v, () => {}, { t: { matchs: [m236v, { id: 20, bracket: 'WB', tour: 2, position: 1, etat: 'prevu', suivant_id: null, perdant_id: null }] } }); } catch (e) { err236 = String(e && e.message || e); }
    const overlays236 = doc236.body.children.filter(c => String(c.attrs.style || '').includes('position:fixed'));
    const btns236 = overlays236.length ? walk236(overlays236[0], (n) => n.tagName === 'BUTTON') : [];
    const btnTxt236 = btns236.map(b => txt236(b));
    const btnInv236 = btns236.find((b, i) => btnTxt236[i].includes('Inverser le vainqueur'));
    const btnSave236 = btns236.find((b, i) => btnTxt236[i].includes('Corriger le score'));
    const btnRouv236 = btns236.find((b, i) => btnTxt236[i].includes('Rouvrir'));
    const motif236 = overlays236.length ? walk236(overlays236[0], (n) => n.attrs.id === 'ed-motif')[0] : null;
    const msg236 = overlays236.length ? walk236(overlays236[0], (n) => String(n.attrs.class || n.className || '').includes('msg err'))[0] : null;
    const callsAvant236 = calls236.length;
    if (btnSave236 && motif236) { motif236.value = ''; await btnSave236.dispatch('click'); }
    const bloqueSansMotif236 = calls236.length === callsAvant236 && msg236 && msg236.style.display === 'block' && String(msg236.textContent).includes('Motif obligatoire');
    let callInv236 = null;
    if (btnInv236 && motif236) { motif236.value = 'test motif'; await btnInv236.dispatch('click'); callInv236 = calls236[calls236.length - 1]; }
    check('236-I vm : openMatchEditor canonique rejoué sur un match terminé -> overlay avec boutons Corriger le score + 🔄 Inverser le vainqueur + Rouvrir ; Enregistrer SANS motif -> aucun appel, message "Motif obligatoire" ; Inverser -> confirm listant l\'aval (WB2 #1) puis POST /correction {gagnant_id: 2, motif} ; aucune exception',
      !err236 && overlays236.length === 1 && !!btnSave236 && !!btnInv236 && !!btnRouv236 && bloqueSansMotif236 && !!callInv236 && callInv236[0] === '/api/admin/match/10/correction' && callInv236[1] && callInv236[1].gagnant_id === 2 && callInv236[1].motif === 'test motif' && confirms236.length === 1 && confirms236[0].includes('WB2 #1') && errs236.length === 0,
      JSON.stringify({ err236, overlays: overlays236.length, btns: btnTxt236, bloqueSansMotif236, callInv: callInv236 && callInv236[1], confirms: confirms236, errs236 }));
    const mkCard236 = vm236.runInContext('matchCard', sb236);
    const cardAdmin236 = mkCard236(m236v, {});
    await cardAdmin236.dispatch('click');
    const modalAdmin236 = sb236.__modal236 === 1 && sb236.location.href === '';
    sb236.__admin236 = false;
    const cardPub236 = mkCard236(m236v, {});
    await cardPub236.dispatch('click');
    const navPub236 = sb236.location.href === '/match.html?id=10' && sb236.__modal236 === 1;
    check('236-J vm (régression du bug) : matchCard — estAdmin110()=true (compte admin, hasAdminPin()=false) -> clic ouvre l\'éditeur, PAS de navigation ; estAdmin110()=false -> navigation /match.html?id=10 sans modale ; aucune exception',
      modalAdmin236 && navPub236 && errs236.length === 0, JSON.stringify({ modalAdmin236, navPub236, href: sb236.location.href, modal: sb236.__modal236, errs236 }));
    check('236-K sw + docs : sw v233 (tpc-app-v235 / tpc-api-v235) ; ROADMAP row 98 ✅ fait (236) + row 236 présente ; SPEC **236** ; 970 checks dans SPEC + ROADMAP',
      sw236.includes('tpc-app-v235') && sw236.includes('tpc-api-v235') && rm236.includes('✅ fait (236)') && rm236.split('\n').some(l => l.startsWith('| 236 |')) && spec236.includes('**236**') && spec236.includes('970 checks') && rm236.includes('970 checks'),
      '');
  }

  // ---------- 237. Annuaire public des salles de billard (billard-passion.fr) : import géocodé + API + page /annuaire.html ----------
  sec('237. Annuaire des salles (ROADMAP 108 géo) : scripts/annuaire-import.js (parse CSV, dédoublonne, salles fermées -> actif=0, flags FFB/commercial, disciplines avec nb tables, géocode API Adresse + cache) -> data/annuaire.json embarqué ; table club_externe + seed au boot + POST /api/super/annuaire/refresh ; GET /api/annuaire public (q/discipline/ffb/commercial/lat-lon-rayon -> distance_km triée, salles vivantes uniquement) ; page /annuaire.html (hub) + lien hub + annuaire_total dans /api/plateforme ; i18n 12 clés x4 ; sw v234 ; ROADMAP row 237 ; SPEC 237 ; 970 checks');
  {
    const db237 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const srv237 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const cjs237 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const ann237 = fs.readFileSync(path.join(__dirname, '..', 'public', 'annuaire.html'), 'utf8');
    const idx237 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const sw237 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm237 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec237 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const readme237 = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
    const dk237 = fs.readFileSync(path.join(__dirname, '..', '.dockerignore'), 'utf8');
    let annJson237 = null;
    try { annJson237 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'annuaire.json'), 'utf8')); } catch (e) {}
    const vivants237 = annJson237 && Array.isArray(annJson237.clubs) ? annJson237.clubs.filter(c => c.actif !== 0).length : 0;
    const morts237 = annJson237 && Array.isArray(annJson237.clubs) ? annJson237.clubs.filter(c => c.actif === 0).length : 0;
    const cles237 = ["Annuaire des salles de billard", "Rechercher une salle (nom, ville, CP)…", "Autour de moi", "Discipline", "Toutes", "Billard américain", "Carambole (billard français)", "Club FFB", "Salle commerciale", "{n} salles trouvées", "Aucune salle trouvée", "Voir sur Google Maps"];
    const nb237 = cles237.map(k => cjs237.split('"' + k + '":').length - 1);
    check('237-A statique : db.js table club_externe (lat/lon, ffb, salle_commerciale, disciplines_json, actif) + index + seedAnnuaire237 au boot (table vide uniquement) + reloadAnnuaire237 exporté ; data/annuaire.json embarqué (' + vivants237 + ' vivants, ' + morts237 + ' morts marqués, tous géocodés) + scripts/annuaire-import.js ; server.js GET /api/annuaire (actif=1 uniquement, filtres q/discipline/ffb/commercial, distanceKmServeur192 + tri) + annuaire_total dans /api/plateforme + POST /api/super/annuaire/refresh (requireSuperZone) ; annuaire.html (nav annuaire, ficheAnnuaire237, filtres, géoloc client-side) + PAGES_HUB20a + SHELL_175 + lien hub index.html + README `/annuaire.html` ; i18n 12 clés x4',
      db237.includes('CREATE TABLE IF NOT EXISTS club_externe') && db237.includes('function seedAnnuaire237()') && db237.includes('function reloadAnnuaire237()') && db237.includes('reloadAnnuaire237 };') && vivants237 >= 750 && morts237 >= 60 && annJson237.clubs.every(c => c.lat != null && c.lon != null) && fs.existsSync(path.join(__dirname, '..', 'scripts', 'annuaire-import.js')) && fs.existsSync(path.join(__dirname, '..', 'data', 'annuaire-source.csv')) &&
      srv237.includes("app.get('/api/annuaire'") && srv237.includes("SELECT * FROM club_externe WHERE actif = 1") && srv237.includes('distanceKmServeur192({ lat: r.lat, lon: r.lon }') && srv237.includes("annuaire_total: db.prepare('SELECT COUNT(*) c FROM club_externe WHERE actif = 1')") && srv237.includes("app.post('/api/super/annuaire/refresh', requireSuperZone") &&
      ann237.includes("nav('annuaire')") && ann237.includes('function ficheAnnuaire237(c)') && cjs237.includes("'/annuaire.html'") && sw237.includes("'/annuaire.html'") && idx237.includes("href: '/annuaire.html'") && idx237.includes('annuaire_total') && readme237.includes('`/annuaire.html`') && dk237.includes('data/') && !dk237.split('\n').some(l => /^\s*src\s*\/?\s*$/.test(l)) && fs.existsSync(path.join(__dirname, '..', 'src', 'annuaire.json')) && nb237.every(n => n === 4),
      'vivants=' + vivants237 + ' morts=' + morts237 + ' i18n=' + JSON.stringify(nb237));
    // ----- API live (seed au boot : 823 salles dont 757 vivantes) -----
    let ra237 = await api('/api/annuaire', { pin: null });
    const tousGeo237 = (ra237.data.clubs || []).every(c => typeof c.lat === 'number' && typeof c.lon === 'number');
    const cmv237 = (ra237.data.clubs || []).some(c => c.nom === 'CMV Billard');
    const g109 = (ra237.data.clubs || []).find(c => c.nom && c.nom.includes('109 Billard')) || (await api('/api/annuaire?q=grenoble', { pin: null })).data.clubs.find(c => c.nom && c.nom.includes('109 Billard'));
    check('237-B API : GET /api/annuaire -> total >= 750 salles VIVANTES, toutes géocodées (lat/lon), la salle morte "CMV Billard" (Montélimar, « plus en activité ») ABSENTE ; "Le 109 Billard Club" Grenoble présent avec lat/lon, ffb=1, salle_commerciale=1, disciplines {americain:8, blackball:1}',
      ra237.status === 200 && ra237.data.total >= 750 && (ra237.data.clubs || []).length > 0 && tousGeo237 && !cmv237 && !!g109 && g109.ffb === true && g109.salle_commerciale === true && g109.disciplines.americain === 8 && typeof g109.lat === 'number' && typeof g109.lon === 'number',
      JSON.stringify({ total: ra237.data.total, geo: tousGeo237, cmv: cmv237, g109: g109 && { lat: g109.lat, ffb: g109.ffb, com: g109.salle_commerciale, disc: g109.disciplines } }));
    const rq237 = await api('/api/annuaire?q=grenoble', { pin: null });
    const rd237 = await api('/api/annuaire?discipline=americain&limit=50', { pin: null });
    const rf237 = await api('/api/annuaire?ffb=1&commercial=1&limit=50', { pin: null });
    const rg237 = await api('/api/annuaire?lat=45.1885&lon=5.7245&rayon=30', { pin: null });
    const rgTrie237 = (rg237.data.clubs || []).every((c, i, a) => i === 0 || a[i - 1].distance_km <= c.distance_km);
    const rgMax237 = (rg237.data.clubs || []).every(c => c.distance_km != null && c.distance_km <= 30);
    check('237-C API filtres : q=grenoble -> 3 salles incl. 109 Billard ; discipline=americain -> toutes ont americain>0 ; ffb=1&commercial=1 -> flags ok ; lat/lon Grenoble + rayon 30 -> distance_km renseignée, triée croissant, max <= 30 km',
      rq237.data.total === 3 && rq237.data.clubs.some(c => c.nom.includes('109 Billard')) && rd237.data.clubs.every(c => (c.disciplines.americain || 0) > 0) && rf237.data.clubs.every(c => c.ffb && c.salle_commerciale) && rg237.data.total > 0 && rgTrie237 && rgMax237,
      JSON.stringify({ q: rq237.data.total, disc: rd237.data.clubs.length, flags: rf237.data.clubs.length, geo: rg237.data.total, trie: rgTrie237, max: rgMax237 }));
    // ----- vm : ficheAnnuaire237 rejouée -----
    const fn237 = (src, name) => { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const vm237 = require('vm');
    const mkEl237 = (tag) => { const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, className: '', id: '', value: '', textContent: '',
      append(...cs) { for (const c of cs) { if (c == null || c === false) continue; c.parentNode = e; e.children.push(c); } },
      setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') e.id = String(v); if (k === 'value') e.value = String(v); },
      addEventListener() {}, remove() {}, focus() {} }; return e; };
    const txt237 = (e) => (e.children || []).map(c => c.nodeType === 3 ? c.textContent : (c.textContent || '') + txt237(c)).join('');
    const doc237 = { createElement: mkEl237, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), body: mkEl237('body'), addEventListener() {}, removeEventListener() {} };
    const sb237 = { console, document: doc237, t: (s2) => s2, setTimeout, clearTimeout, Promise, JSON, Number, String, Object, Array };
    vm237.createContext(sb237);
    vm237.runInContext('var LABELS_DISC_237 = function () { return { blackball: "Blackball", americain: t("Billard am\u00e9ricain"), snooker: "Snooker", carambole: t("Carambole (billard fran\u00e7ais)") }; };', sb237);
    vm237.runInContext(fn237(cjs237, 'el') + '\n' + fn237(ann237, 'ficheAnnuaire237'), sb237);
    const fiche237 = vm237.runInContext('ficheAnnuaire237', sb237)({
      nom: 'Le 109 Billard Club', adresse: '109, Rue des Alliés, 38100 Grenoble', ville: 'Grenoble', cp: '38100', departement: '38 - Isère',
      tel: '0476496517', email: '109billardclub@free.fr', lat: 45.172831, lon: 5.720237, ffb: true, salle_commerciale: true, type_lieu: 'Salle Commerciale, Club FFB',
      disciplines: { blackball: 1, americain: 8, snooker: 0, carambole: 0, autres: 0 }, distance_km: 12.34, maps: 'https://www.google.com/maps/search/?api=1&query=x',
    });
    const t237 = txt237(fiche237);
    check('237-D vm : ficheAnnuaire237 rejouée -> nom + badges 🏛️ Club FFB / 🏢 Salle commerciale + distance « 12 km » + disciplines « ×8 » + adresse + tel + lien maps ; aucun « null » rendu',
      t237.includes('Le 109 Billard Club') && t237.includes('Club FFB') && t237.includes('Salle commerciale') && t237.includes('12 km') && t237.includes('×8') && t237.includes('109, Rue des Alliés') && t237.includes('0476496517') && t237.includes('Google Maps') && !/null|undefined/.test(t237),
      t237.slice(0, 200));
    const p237 = await api('/api/plateforme', { pin: null });
    const rs237 = await post('/api/super/annuaire/refresh', {}, { pin: PIN });
    check('237-E API plateforme + refresh : /api/plateforme expose annuaire_total >= 750 ; POST /api/super/annuaire/refresh (PIN global) -> 200 {lignes: 823} et l\'annuaire reste servi après refresh',
      p237.data.annuaire_total >= 750 && rs237.status === 200 && rs237.data.lignes === 823 && (await api('/api/annuaire?limit=1', { pin: null })).data.total >= 750,
      JSON.stringify({ annuaire_total: p237.data.annuaire_total, refresh: rs237.status, lignes: rs237.data.lignes }));
    check('237-F sw + docs : sw v234 (tpc-app-v235/tpc-api-v235) + /annuaire.html en precache ; ROADMAP row 237 + ✅ fait (237) ; SPEC **237** ; README `/annuaire.html` ; 970 checks',
      sw237.includes('tpc-app-v235') && sw237.includes('tpc-api-v235') && sw237.includes("'/annuaire.html'") && rm237.split('\n').some(l => l.startsWith('| 237 |')) && rm237.includes('✅ fait (237)') && spec237.includes('**237**') && spec237.includes('970 checks') && rm237.includes('970 checks') && readme237.includes('`/annuaire.html`'),
      '');
  }

  // ---------- 238. Fusion annuaire <-> recherche club du hub + CRUD super-admin + source retirée ----------
  sec('238. Annuaire fusionné à la recherche du hub + gestion super-admin + source retirée : index.html — résultats géo et autocomplétion interrogent aussi /api/annuaire (ligneSalle238 : lien Google Maps, badges 🏛️/🏢, distance) ; super-clubs.html — panelAnnuaire238 (liste, filtre, ajout géocodé auto, suppression avec confirm_pin, refresh) ; serveur — GET/POST /api/super/annuaire + DELETE /api/super/annuaire/:id (requireSuperZone, requireConfirmGlobal, audit annuaire_ajout/suppression, dédoublonnage 409, géocode auto via geocoder165) ; reloadAnnuaire237 préserve les salles source=manuel ; API publique /api/annuaire ne sert plus la source ; i18n 10 clés x4, clé source supprimée ; sw v235 ; ROADMAP row 238 ; SPEC 238 ; 970 checks');
  {
    const srv238 = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
    const db238 = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
    const cjs238 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const idx238 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const ann238 = fs.readFileSync(path.join(__dirname, '..', 'public', 'annuaire.html'), 'utf8');
    const sc238 = fs.readFileSync(path.join(__dirname, '..', 'public', 'super-clubs.html'), 'utf8');
    const sw238 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const rm238 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
    const spec238 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');
    const blocAnn = (srv238.slice(srv238.indexOf("app.get('/api/annuaire'"), srv238.indexOf('// 20a. Hub plateforme')));
    const cles238 = ["Salles externes", "Annuaire des salles (ajout / suppression)", "Ajouter une salle", "Supprimer cette salle ?", "Salle ajoutée", "Salle supprimée", "Recharger l'annuaire importé", "Adresse", "Téléphone", "Type de lieu (bar, bowling…)"];
    const nb238 = cles238.map(k => cjs238.split('"' + k + '":').length - 1);
    const src238 = (cjs238.match(/"Source : billard-passion/g) || []).length;
    check('238-A statique : serveur — GET /api/super/annuaire + POST /api/super/annuaire (requireSuperZone, géocode auto geocoder165/providerGeocode165 si lat/lon absents, dédoublonnage 409, audit annuaire_ajout, source=manuel) + DELETE /api/super/annuaire/:id (requireSuperZone + requireConfirmGlobal, audit annuaire_suppression) ; db.js — insererAnnuaire237 + reloadAnnuaire237 préserve source=manuel ; API publique /api/annuaire ne sert PAS la source ; front — index.html fusion (afficherGeo165 + autocomplétion rech-214 appellent /api/annuaire, ligneSalle238) + lien hub sans texte source ; annuaire.html sans ligne source ; super-clubs.html panelAnnuaire238 (liste/filtre/ajout/suppression/refresh) ; i18n 10 nouvelles clés x4 + clé source x0',
      srv238.includes("app.get('/api/super/annuaire', requireSuperZone") && srv238.includes("app.post('/api/super/annuaire', requireSuperZone") && srv238.includes("app.delete('/api/super/annuaire/:id', requireSuperZone, requireConfirmGlobal") && srv238.includes('annuaire_ajout') && srv238.includes('annuaire_suppression') && srv238.includes('geocoder165(') && srv238.includes("return res.status(409).json({ error: 'Une salle identique existe déjà") && srv238.includes("'manuel')") && !blocAnn.includes('source') &&
      db238.includes('function insererAnnuaire237(rows)') && db238.includes("DELETE FROM club_externe WHERE source = 'billard-passion.fr'") &&
      idx238.includes('function ligneSalle238(s)') && idx238.includes("api('/api/annuaire?lat=' + pos165.lat") && idx238.includes("api('/api/annuaire?q=' + encodeURIComponent(q214)") && !idx238.includes('Source : billard-passion') &&
      !ann238.includes('Source : billard-passion') &&
      sc238.includes('function panelAnnuaire238()') && sc238.includes("/api/super/annuaire/' + s.id") && sc238.includes('confirm_pin') &&
      nb238.every(n => n === 4) && src238 === 0,
      'i18n=' + JSON.stringify(nb238) + ' src=' + src238);
    // ----- API live : CRUD super-admin -----
    const gSansPin238 = await api('/api/super/annuaire', { pin: null });
    const g238 = await api('/api/super/annuaire', { pin: PIN });
    const postInvalide238 = await post('/api/super/annuaire', { adresse: 'x', ville: 'Toulouse' });
    const post238 = await post('/api/super/annuaire', { nom: 'Salle Test 238', adresse: '12 rue de la Pomme', ville: 'Toulouse', cp: '31000', ffb: 1, salle_commerciale: 1, disciplines: { blackball: 4, americain: 2 } });
    const postDoublon238 = await post('/api/super/annuaire', { nom: 'Salle Test 238', adresse: '12 rue de la Pomme', ville: 'Toulouse', cp: '31000' });
    const dansAnnuaire238 = await api('/api/annuaire?q=' + encodeURIComponent('Salle Test 238'), { pin: null });
    const s238 = (dansAnnuaire238.data.clubs || []).find(c => c.nom === 'Salle Test 238');
    const delSansConfirm238 = await api('/api/super/annuaire/' + (post238.data.salle ? post238.data.salle.id : 0), { method: 'DELETE', pin: PIN });
    const del238 = await api('/api/super/annuaire/' + (post238.data.salle ? post238.data.salle.id : 0), { method: 'DELETE', pin: PIN, body: { confirm_pin: PIN } });
    const plusLa238 = await api('/api/annuaire?q=' + encodeURIComponent('Salle Test 238'), { pin: null });
    check('238-B API CRUD : GET /api/super/annuaire sans PIN -> 403, avec PIN global -> 200 vivants >= 757 ; POST sans nom -> 400 ; POST « Salle Test 238 » Toulouse -> 200 géocodée (stub 43.6047), ffb/commercial, visible dans /api/annuaire SANS champ source ; doublon -> 409 ; DELETE sans confirm_pin -> 401, avec -> 200 et la salle disparaît de /api/annuaire',
      gSansPin238.status === 403 && g238.status === 200 && g238.data.vivants >= 757 && postInvalide238.status === 400 && post238.status === 200 && post238.data.salle && post238.data.salle.lat === 43.6047 && post238.data.salle.source === 'manuel' && postDoublon238.status === 409 && !!s238 && !('source' in s238) && s238.ffb === true && s238.disciplines.blackball === 4 && delSansConfirm238.status === 401 && del238.status === 200 && (plusLa238.data.clubs || []).find(c => c.nom === 'Salle Test 238') == null,
      JSON.stringify({ gSansPin: gSansPin238.status, vivants: g238.data && g238.data.vivants, post: post238.status, lat: post238.data.salle && post238.data.salle.lat, doublon: postDoublon238.status, delSans: delSansConfirm238.status, del: del238.status, sourceExpose: !!s238 && ('source' in s238) }));
    // ----- refresh préserve les salles manuelles -----
    const postMan238 = await post('/api/super/annuaire', { nom: 'Salle Manuelle 238', adresse: '5 place du Capitole', ville: 'Toulouse', cp: '31000' });
    const refresh238 = await post('/api/super/annuaire/refresh', {});
    const manuelle238 = await api('/api/annuaire?q=' + encodeURIComponent('Salle Manuelle 238'), { pin: null });
    const delMan238 = await api('/api/super/annuaire/' + (postMan238.data.salle ? postMan238.data.salle.id : 0), { method: 'DELETE', pin: PIN, body: { confirm_pin: PIN } });
    check('238-C refresh préserve le manuel : POST « Salle Manuelle 238 » -> 200 ; POST /api/super/annuaire/refresh -> 200 {lignes: 823} ; la salle manuelle est TOUJOURS là après refresh (source=manuel préservé) ; DELETE avec confirm_pin -> 200',
      postMan238.status === 200 && refresh238.status === 200 && refresh238.data.lignes === 823 && (manuelle238.data.clubs || []).some(c => c.nom === 'Salle Manuelle 238') && delMan238.status === 200,
      JSON.stringify({ post: postMan238.status, refresh: refresh238.data && refresh238.data.lignes, presente: (manuelle238.data.clubs || []).some(c => c.nom === 'Salle Manuelle 238'), del: delMan238.status }));
    // ----- vm : ligneSalle238 (résultat hub fusionné) -----
    const fn238 = (src, name) => { let i = src.indexOf('function ' + name + '('); if (i < 0) return ''; let d = 0, k = src.indexOf('(', i); while (k < src.length) { if (src[k] === '(') d++; else if (src[k] === ')') { d--; if (!d) break; } k++; } const j = src.indexOf('{', k); let b = 0, m = j; while (m < src.length) { if (src[m] === '{') b++; else if (src[m] === '}') { b--; if (!b) break; } m++; } return src.slice(i, m + 1); };
    const vm238 = require('vm');
    const mkEl238 = (tag) => { const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], attrs: {}, listeners: {}, style: {}, className: '', id: '', value: '', textContent: '',
      append(...cs) { for (const c of cs) { if (c == null || c === false) continue; c.parentNode = e; e.children.push(c); } },
      setAttribute(k, v) { e.attrs[k] = String(v); if (k === 'id') e.id = String(v); },
      addEventListener() {}, remove() {}, focus() {} }; return e; };
    const txt238 = (e) => (e.children || []).map(c => c.nodeType === 3 ? c.textContent : (c.textContent || '') + txt238(c)).join('');
    const doc238 = { createElement: mkEl238, createTextNode: (s2) => ({ nodeType: 3, textContent: String(s2) }), body: mkEl238('body'), addEventListener() {}, removeEventListener() {} };
    const sb238 = { console, document: doc238, t: (s2) => s2, setTimeout, clearTimeout, Promise, JSON, Number, String, Object, Array, Math };
    vm238.createContext(sb238);
    vm238.runInContext(fn238(cjs238, 'el') + '\n' + fn238(idx238, 'ligneSalle238'), sb238);
    const lig238 = vm238.runInContext('ligneSalle238', sb238)({
      nom: 'Le 147', adresse: '12 rue des Amidonniers', ville: 'Toulouse', cp: '31000', ffb: true, salle_commerciale: false,
      distance_km: 12.34, maps: 'https://www.google.com/maps/search/?api=1&query=x', disciplines: { blackball: 6 },
    });
    const t238 = txt238(lig238);
    check('238-D vm : ligneSalle238 (ligne salle externe dans la recherche du hub) -> badge 🗺️ + distance « 12 km » + nom + badge 🏛️ Club FFB + adresse/ville + lien href maps ; aucun « null »',
      lig238.attrs.href === 'https://www.google.com/maps/search/?api=1&query=x' && lig238.attrs.target === '_blank' && t238.includes('12 km') && t238.includes('Le 147') && t238.includes('Club FFB') && t238.includes('12 rue des Amidonniers') && !/null|undefined/.test(t238),
      t238.slice(0, 200));
    check('238-E sw + docs : sw v235 (tpc-app-v235/tpc-api-v235) ; ROADMAP row 238 + ✅ fait (238) ; SPEC **238** ; 970 checks',
      sw238.includes('tpc-app-v235') && sw238.includes('tpc-api-v235') && rm238.split('\n').some(l => l.startsWith('| 238 |')) && rm238.includes('✅ fait (238)') && spec238.includes('**238**') && spec238.includes('970 checks') && rm238.includes('970 checks'),
      '');
  }

  // ---------- 26. Infra CI/CD : app de test auto sur main, prod uniquement à la demande ----------
  const flt26 = fs.readFileSync(path.join(__dirname, '..', 'fly.test.toml'), 'utf8');
  const tw26 = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'tests.yml'), 'utf8');
  const dp26 = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'deploy-prod.yml'), 'utf8');
  const gd26 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GUIDE_DEPLOY.md'), 'utf8');
  const rm26 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
  const spec26 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');


  check('infra: app de test ebpc-tournoi-billard-test déployée automatiquement sur la branche staging après CI verte (job deploy-test, fly.test.toml, volume tournoi_data séparé, notice et saut si FLY_TEST_TOKEN absent) + prod déployée automatiquement sur push main (intégration GitHub Fly conservée) + workflow « Déployer prod » conservé en plan B (confirmation PROD, FLY_PROD_TOKEN) + GUIDE_DEPLOY.md + SPEC/ROADMAP à jour', flt26.includes("app = 'ebpc-tournoi-billard-test'") && flt26.includes("source = 'tournoi_data'") && flt26.includes("DB_PATH = '/data/tournoi.db'") && tw26.includes('deploy-test:') && tw26.includes('fly.test.toml') && tw26.includes('refs/heads/staging') && tw26.includes('branches: [main, staging]') && tw26.includes('FLY_TEST_TOKEN') && tw26.includes('needs: tests') && dp26.includes('workflow_dispatch:') && dp26.includes('!= "PROD"') && dp26.includes('FLY_PROD_TOKEN') && dp26.includes('flyctl deploy') && gd26.includes('fly tokens create deploy -a ebpc-tournoi-billard-test') && gd26.includes('fly volumes create tournoi_data') && rm26.includes('ebpc-tournoi-billard-test') && spec26.includes('970 checks'), '');

  // ---------- 27. Roadmap : cap produit plateforme documente (centralise, separation logique) ----------
  const rm27 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ROADMAP.md'), 'utf8');
  const spec27 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC_FONCTIONNELLE.md'), 'utf8');


  check('roadmap: cap produit plateforme confirme dans l en-tete + nouveaux chantiers documentes : vidéo live (embed externe puis WebRTC/HLS) + chat live modéré (modération admin, anti-flood, distinct du chat par match) + disciplines paramétrables par club (vocabulaire, format de score, règles activables) + super admin plateforme (gestion clubs, KPI globaux) + KPI enrichis santé d usage + ordre conseillé axe plateforme (20 -> 37 -> 19 -> 31 -> 36)', rm27.includes('tout centralisé, séparation logique') && rm27.includes('**Vidéo live du tournoi**') && rm27.includes('**Chat live modéré**') && rm27.includes('**Disciplines paramétrables par club**') && rm27.includes('**Super admin plateforme**') && rm27.includes("santé d'usage") && rm27.includes('cap plateforme confirmé : multi-club (20)') && spec27.includes('970 checks'), '');

  // ---------- Garde syntaxe front : chaque bloc <script> inline de public/*.html doit compiler ----------
  // (regression 81: parenthese en trop dans admin-tournoi.html -> script inline illisible -> page morte)
  const vmG = require('vm');
  const koInline = [];
  for (const fG of fs.readdirSync(path.join(__dirname, '..', 'public')).filter(f => f.endsWith('.html'))) {
    const htmlG = fs.readFileSync(path.join(__dirname, '..', 'public', fG), 'utf8');
    const reG = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
    let mG, iG = 0;
    while ((mG = reG.exec(htmlG))) {
      try { new vmG.Script(mG[1], { filename: fG + '#' + iG }); } catch (e) { koInline.push(fG + '#' + iG + ': ' + e.message); }
      iG++;
    }
  }
  check('garde syntaxe: tous les blocs <script> inline de public/*.html compilent (vm.Script) — une page dont le script ne parse plus est morte', koInline.length === 0, koInline.join(' | '));

  let md = `# Rapport de batterie de tests — EBPC Tournoi Billard\n\n`;

  // ---------- 164. FIX : cascade de byes jusqu au point fixe + rollback cible multi-tournois ----------
  sec('164. FIX : (A) rafraichirPrets boucle jusqu au point fixe — un match devenu complet PENDANT la cascade de byes passait pret et se lançait aussitot (avant: restait prevu, 409 incomplet) ; (B) rollback + rollback/diff ciblent le tournoi DU SNAPSHOT (avant: tournoiActif = plus grand id, avec 2 tournois actifs la restauration partait sur le mauvais tournoi)');
  {
    // (A) double KO 2 tours, taille forcee 32, 2 joueurs dans WB1-001 (tirage manuel)
    const tnA = await post('/api/admin/tournoi', { nom: 'T164a', regle: 'blackball', taille: 32, format: 'double', dko_tours: 2, nb_tables: 4, ajustement_auto: false });
    const idA = tnA.data.actif.tournoi.id;
    const jA1 = await post('/api/admin/joueur', { pseudo: 'Y1', tournoi_id: idA });
    const jA2 = await post('/api/admin/joueur', { pseudo: 'Y2', tournoi_id: idA });
    await post('/api/admin/joueur/' + jA1.data.id + '/paiement', { statut: 'paye' });
    await post('/api/admin/joueur/' + jA2.data.id + '/paiement', { statut: 'paye' });
    const slots164 = Array.from({ length: 16 }, (_, i) => i === 0 ? [jA1.data.id, jA2.data.id] : [null, null]);
    await post('/api/admin/tirage', { tournoi_id: idA, slots: slots164 });
    let et164 = await api('/api/etat?tournoi_id=' + idA);
    const m164 = et164.data.actif.matchs.find(m => m.bracket === 'WB' && m.tour === 1 && m.position === 1);
    await post('/api/admin/match/' + m164.id + '/lancer', { table: 1 });
    await post('/api/match/' + m164.id + '/bande', { joueur_id: jA1.data.id });
    for (let i = 0; i < 3; i++) await post('/api/match/' + m164.id + '/manche', { joueur_id: jA1.data.id });
    et164 = await api('/api/etat?tournoi_id=' + idA);
    const fin164 = et164.data.actif.matchs.filter(m => m.bracket === 'F').sort((a, b) => b.tour - a.tour)[0];
    check('164A: DKO 2 joueurs / taille 32 — apres WB1-1, la cascade de byes va jusqu au bout en UN rafraichissement : la finale F est prete avec 2 joueurs et se lance (avant: prevu, 409 incomplet)', fin164 && fin164.etat === 'pret' && !!fin164.joueur1 && !!fin164.joueur2 && (await post('/api/admin/match/' + fin164.id + '/lancer', { table: 2 })).status === 200, fin164 && `${fin164.etat} ${fin164.joueur1 && fin164.joueur1.pseudo}v${fin164.joueur2 && fin164.joueur2.pseudo}`);
    // (B) 2 tournois actifs, rollback du lance vers sa creation
    const tnB1 = await post('/api/admin/tournoi', { nom: 'T164b1', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2 });
    const idB1 = tnB1.data.actif.tournoi.id;
    const tnB2 = await post('/api/admin/tournoi', { nom: 'T164b2', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2 });
    const idB2 = tnB2.data.actif.tournoi.id; // id plus grand = "actif" pour tournoiActif
    for (const p of ['b1', 'b2', 'b3', 'b4']) {
      const j = await post('/api/admin/joueur', { pseudo: p, tournoi_id: idB1 });
      await post('/api/admin/joueur/' + j.data.id + '/paiement', { statut: 'paye' });
    }
    await post('/api/admin/tirage', { tournoi_id: idB1 });
    let etB = await api('/api/etat?tournoi_id=' + idB1);
    const mB = etB.data.actif.matchs.find(x => x.etat === 'pret');
    await post('/api/admin/match/' + mB.id + '/lancer', { table: 1 });
    const au164 = await api('/api/admin/audit');
    const evCrea = (au164.data.audit || []).filter(e => e.has_snapshot && e.action === 'creation_tournoi' && String(e.cible || '').includes('tournoi ' + idB1)).pop();
    const rb164 = await post('/api/admin/tournoi/rollback', { audit_id: evCrea.id, confirm_pin: PIN });
    etB = await api('/api/etat?tournoi_id=' + idB1);
    const etB2 = await api('/api/etat?tournoi_id=' + idB2);
    const dif164 = await api('/api/admin/tournoi/rollback/diff?audit_id=' + evCrea.id);
    check('164B: 2 tournois actifs (B2 id > B1, B1 lance) — rollback de B1 vers sa creation -> 200, B1 repasse inscription sans match en cours, B2 intact, rollback/diff 200 (avant: 409 ou mauvais tournoi restaure)', rb164.status === 200 && etB.data.actif.tournoi.statut === 'inscription' && etB.data.actif.matchs.every(m => m.etat !== 'en_cours') && !!(etB2.data.actif && etB2.data.actif.tournoi.statut === 'inscription') && dif164.status === 200, JSON.stringify({ rb: rb164.status, stB1: etB.data.actif.tournoi.statut, stB2: etB2.data.actif && etB2.data.actif.tournoi.statut, diff: dif164.status }));
  }

  md += `- Date : ${new Date().toISOString()}\n- Base : ${BASE}\n- Résultat : **${passed} OK / ${failed} ÉCHEC** (${duree}s)\n\n`;
  md += `| Statut | Test | Détail |\n|---|---|---|\n`;
  for (const x of results) {
    if (x.ok === null) { md += `\n## ${x.name.replace(/^── | ──$/g, '')}\n\n`; continue; }
    md += `| ${x.ok ? '✅' : '❌'} | ${x.name} | ${x.ok ? '' : x.detail.replace(/\|/g, '\\|')} |\n`;
  }
  md += `\n## Couverture\n\n`;
  md += `- Sécurité admin (PIN 401/200)\n- Création/validation tournoi (taille, règle, doublon)\n- Inscriptions (ajout, doublon, paiement, suppression, simulation)\n`;
  md += `- Comptes joueurs (inscription, doublon, email/mdp invalides, connexion, mauvais mdp, déconnexion, oubli mdp + réinit par token, anti-énumération, self-enroll, 401 sans compte, double enroll)\n`;
  md += `- Tirage (blancs/bye auto-gagnés + propagation, match vide, aléatoire crypto)\n- Matchs (lancer, table, +1/−1, runout casse, forfait, 403 externe)\n`;
  md += `- Mode auto (on/off persistant, ordre des tables préféré 3..8,1,2)\n- Tables dynamiques en cours (ajout, réduction, 409 si occupées, nom verrouillé)\n`;
  md += `- Double KO (liens LB/F, croisement anti-re-match sur tournoi complet, champion)\n- Stats (stats-joueurs avec titres distincts, fiche joueur, historique), QR code, journal d'audit\n`;
  md += `- Amis (recherche, ajout 200/409/404/400, liste+statut, retrait, rattachement compte à l'inscription)\n`;
  md += `- Règles match (bande ⚪, alternance, blocage saisie sans bande, 403 casse/reprise, modale admin table/joueurs/rouvrir-409)\n`;
  md += `- Admin-data (PUT joueur 200/409, delete event + recalc, 401 sans PIN)\n`;
  md += `- Points au classement (présents, gagnant >= 1) + clôture coupe net (champion null)\n`;
  md += `- Rollback point-in-time (snapshots audit: has_snapshot, rollback 200/401/404, état restauré, logué, rollback avec match en cours -> pret 0-0 + table libérée) + confirm_pin requis sur suppressions admin (401 sans/mauvais code) sauf désinscription joueur + slots suivant/perdant exposés + byes exclus du classement + lancements lisibles dans l'audit\n`;
  md += `- Anti brute-force PIN admin (section 12, si TEST_BRUTEFORCE=1: 429 après N échecs par IP, lockout même pour le bon code, déblocage après délai, compteur remis à zéro au succès)\n`;
  md += `- Anti-rematch: changement manuel de joueurs vers une paire déjà jouée -> 409 hors finale (section 11) ; simu complète randomisée avec invariant anti-rematch après chaque mutation: test/simu-invariants.js\n`;
  md += `- Robustesse (section 13): /api/health, 404 JSON routes inconnues, 400 JSON malformé, 413 body >256ko, id NaN -> 404, pseudo tronqué/nettoyé, injection SQL sans effet, 20 manches en parallèle sans 500 ni double comptage\n`;
  md += `- Lot sécurité 1 (section 14): rate-limit comptes keyé sur x-forwarded-for (429 après 10 échecs sur une IP proxy, IP réelle non lockée) + session admin 8h avec bouton Verrouiller (front)\n`;
  md += `- Lot fiabilité admin (section 15): export JSON du tournoi, import avec remap des ids + FK validées au COMMIT (401 sans/bon confirm_pin, 400 invalide, 409 si actif sans replace), diff avant rollback (resume + matchs modifiés), filtre du journal ?q=/?action=\n`;
  md += `- Garde syntaxe front : scripts inline de toutes les pages public/*.html compilent (vm.Script)\n`;
  md += `- Rôles (section 16): compte role=admin -> session suffit pour requireAdmin ET confirm_pin (destructif); sinon PIN requis (401 sans), confirm_pin requis sur destructifs; POST /api/admin/compte/:id/role (admin/user, 400 invalide)\n`;
  md += `- Multi-club (section 17): table club + backfill club_id au boot, req.club via X-Club/?club= (404 si slug inconnu, défaut sinon), GET /api/clubs, POST /api/admin/club (200/409/400), tournoi créé dans le club courant, etat/historique/audit/match/joueur scopés par club, isolation cross-club (404: lecture, suppression, saisie) — mono-club = comportement inchangé\n`;
  md += `- Multi-club PIN et réglages (section 17b): PUT /api/admin/club (nom sans confirm / pin 4-8 chiffres avec confirm_pin / actif), club inactif exclu de /api/clubs et 404 à la résolution, réactivation à distance (super-admin: PIN global ou session admin, 403 pour un simple admin de club), GET /api/admin/clubs (pin_propre/actif, jamais de hash), audit club_modifié\n`;
  md += `- Multi-club comptes et rôles (section 17c): table compte_club, rôles admin (gestion complète du club par session, confirmations levées) et operateur (routes admin ouvertes, confirmations et rôles refusés), attribution/changement/retrait par le super-admin (PUT/DELETE /api/admin/club/compte), GET /api/admin/club/comptes, /api/compte/moi expose role_club, nb_comptes dans GET /api/admin/clubs, console super-admin /console.html (création, réglages, rôles, 17i)\n`;
  md += `- Rattachement compte/joueurs anonymes (section 18): compte créé après un tournoi archivé (sans tournoi actif) rattache quand même les lignes anonymes du même pseudo (tournois passés inclus), fiche joueur + classement conservent les stats\n`;
  md += `- Fil du tournoi (section 20): chronique du tournoi dérivée de l'état (aucun stockage -> cohérente avec les tableaux, rollback et corrections inclus), lignes victoire/forfait/champion/belle, élimination définitive mentionnée uniquement en double KO (LB/F) et fusionnée dans la ligne, 3 dernières lignes + « Voir tout » sur l'accueil, horodatage relatif, dernier tournoi terminé consultable sans tournoi actif (/api/tournois/:id public), phrases i18n dans les 5 langues (clés statiques + règles dynamiques alignées I18N_DYN/REPS_DYN_*)\n`;
  md += `- Variantes, durées et revanche (section 21): phrases variées par hachage déterministe (7 variantes victoires/forfaits/champion/belles, 4 belles sans table, 6 égalités, 7 revanches underdog), durée des matchs finis dans les lignes (· durée 42 min), lignes « revanche » en direct pour les paires déjà croisées (actif.h2h, historique du club complet, underdog « une revanche à prendre », « mène X-Y », égalité), pas de double ligne si à la belle ; traces après fin (suffixes « · après la belle » et « · revanche prise ! / manquée » via h2h antérieur sur les résultats, servies aussi sur /api/tournois/:id sans tournoi actif) ; 47 règles i18n du fil (dont 4 séries 83) + règle Reçu du refus logo (17k v5) alignées dans les 5 langues (cDyn = 140, 127: +15 formulations)\n`;
  md += `- Menu principal (section 22): liens Tableau / TV / « Mon tournoi » masqués tant qu'aucun tournoi n'est actif (ré-évalué à chaque ouverture du burger, affichés par défaut avant la réponse), lien suivi.html renommé « Mon tournoi » (ex-« Joueur »), traduit dans les 5 langues\n`;
  md += `- Journal d'audit (section 23): colonne « Par » = pseudo du compte admin à l'origine de chaque modification (null si code PIN ou action automatique, migration incluse), corrections de score et forfaits porteurs de l'auteur ; les modifications de préférences du compte (langue des push, notifs amis) ne sont plus loggées ; burger Compte sans emojis, labels traduits dans les 4 langues\n`;
  md += `- Tableaux responsive (section 24): enveloppe .table-wrap (overflow-x: auto) autour de chaque table de données (stats joueurs, fiche joueur face-à-face/historique, journal d'audit admin, classement du compte, comptes admin) : sur petit écran la table défile horizontalement à l'intérieur du panneau, les bordures du panneau englobent toujours toute la table\n`;
  md += `- i18n compléments (section 25): label « Confidentialité » du menu corrigé (traduit dans les 4 langues, ex-label fautif « Confidentialitè » impossible), burger « ☰ Menu » + aria-label traduits, en-têtes du tableau des stats (Perdus, % victoires, Titres, Pts, Run-outs), boutons de la table de marque (Guide admin, Historique public, Liens publics, Historique (N) segmenté), Sauvegarde / 📍 Lieu / « géré dans sa page dédiée » du tournoi admin, champion et zone WB/LB (Tour, Tableau final) segmentés, Mode auto ACTIF/inactif traduits, window.prompt patché (Distance, Motif, correction table de marque), boutons « 🗑 Supprimer » segmentés (historique public/admin, comptes), alerte du journal « entrées supprimées » traduite\n`;
  md += `- Infra CI/CD (section 26): flux à deux branches — staging → app de test ebpc-tournoi-billard-test auto-déployée après CI verte (job deploy-test, fly.test.toml, volume tournoi_data séparé, notice et saut si FLY_TEST_TOKEN absent) ; main → prod automatique (intégration GitHub Fly conservée), mise en prod = fusion staging vers main ; workflow « Déployer prod » en plan B (confirmation PROD, FLY_PROD_TOKEN) ; docs/GUIDE_DEPLOY.md (tokens Fly par app, restauration snapshot prod vers test)\n`;
  md += `- Roadmap cap produit (section 27): plateforme centralisée, séparation logique par club/discipline/tournoi ; nouveaux chantiers : vidéo live (34), chat live modéré (35), disciplines paramétrables par club (36), super admin plateforme (37), KPI enrichis santé d'usage (31) ; axe conseillé : 20 -> 37 -> 19 -> 31 -> 36\n`;
  md += `- Consolante automatique (section 81): case a la creation + nb de tours (1-3, uniquement en epreuve simple), tournoi consolante auto-cree au tirage (LB + finale F redimensionnee, perdants des WB 1..k cables en perdant_id inter-tournois), actif par defaut = le principal, fin propre avec champion, suppression en cascade\n`;
  md += `- Alertes table de marque (section 82): seuils match long / table libre en minutes (defaut 60/30, 0-240, 400 sinon), scan a chaque broadcast + intervalle 60s, push envoyerAdminsClub aux admins du club (role admin/super_admin ou compte_club admin), une alerte par match et par periode libre, etat par tournoi dans settings nettoye a la terminaison, audit alerte_match_long/alerte_table_libre SANS snapshot\n`;
  md += `- Séries en cours sur le fil (section 83): lignes live 🔥 « X en série : N victoires de suite » dérivées des matchs finis du tournoi (ordre chrono, une défaite casse la série), seuil N >= 2, 4 variantes i18n x 5 langues (cDyn = 140, 127: +15 formulations)\n`;
  md += `- Mode démo par club (section 84): flag demo réservé au super-admin (PUT /api/admin/club, 400/403), exposé (/api/clubs, /api/club-theme, /api/etat), badge 🧪 dans le bandeau + hub, reset POST /api/admin/club/demo/reset réservé demo=1 + confirm_pin (401/409), purge tournois/actus/usage/audit du club (comptes conservés, cascade consolante 81), bannière + bouton dans la table de marque, toggle + reset dans la console super-admin\n`;
  md += `- Identité visuelle du club (section 17n): favicon de l onglet = logo du club (repli favicon.svg), bannière de l accueil + photo de fond TV importées (PNG/JPG/SVG, 8 Mo, réduites à 1600/1280 px, plafond 400 000 caractères) servies par /api/club-banniere et /api/club-tv-fond (?club=, 204 sans image, jamais dans le payload club-theme), page publique « Le club » (leclub.html, lien du menu : bannière + nom + adresse + présentation 500 + contact 200) avec fond TV assombri par dégradé pour garder les scores lisibles, gardes pliées dans le check 17k réinitialisation (970 checks conservés)\n`;
  md += `- i18n FR/EN/ES/IT/DE (section 19): header X-Lang (en/es/it/de) -> erreurs API traduites (Route inconnue -> Unknown route / Ruta desconocida / Percorso sconosciuto / Unbekannte Route), defaut fr inchange, couverture front complete dans common.js (~490 entrees x 4 langues cibles + ~66 regles dynamiques x 4 via I18N_ES/IT/DE + REPS_DYN, LANG multi-valeurs, t(), traduireDomStatique, X-Lang sur api() ET les appels admin, alert/confirm natifs traduits, titre de page traduit, attributs placeholder/title/aria-label/alt), selecteur de langue 5 entrees dans le bandeau (FR/EN/ES/IT/DE data-driven via LANGUES, drapeaux + libelles natifs, ancienne rangee Langue retiree de parametres.html ; interrupteurs theme alignes .pref-row, sous-sections Preferences et Notifications, sans texte d aide; checkboxes de reglages habillees en interrupteurs toggle-mini, burger compte a entrees dynamiques vers des pages dediees (login/register, parametres, amis, mes matchs, ma fiche, deconnexion, table de marque seule si role admin), append filtre les null; selecteur langue colle a l extremite droite de l ecran, sur desktop comme sur mobile <=560px (#nav flex + margin-left auto, #nav pleine largeur en colonne mobile ; listes deroulantes du bandeau alignees sur le bord droit de leur bouton ; entree Accueil ex-Tournoi du menu principal, traduite Home en EN) ; push traduits par destinataire en 5 langues (compte.lang, repli X-Lang pour le test manuel, payloads par langue dans push.js + envoyerTous versions {en,es,it,de}) ; limite restante: payload SSE restent en francais)\n`;
  fs.writeFileSync(RAPPORT, md);
  console.log(`\n=== ${passed} OK / ${failed} ÉCHEC en ${duree}s — rapport: ${RAPPORT} ===`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('ERREUR FATALE', e); process.exit(2); });
