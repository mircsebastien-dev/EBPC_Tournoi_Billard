// Usage: BASE=http://127.0.0.1:PORT ADMIN_PIN=0000 [CHAOS_TOURNOIS=8] [CHAOS_SEED=424242] [CHAOS_MAX_TAILLE=64] [CHAOS_STEPS=300] [CHAOS_AGENT=1] node test/simu-chaos.js
// 258 — GROSSE SÉRIE de simulations « chaos » : N tournois randomisés (taille / format / DKO k / consolante /
// tables / zone / validation / tds…). À chaque étape, UNE action aléatoire parmi TOUTES les actions publiques
// (compte, joueur anonyme, RSVP, match bande/manche/runout/retirer, chat, fil, dispos, défis, signalements, usage,
// agent LLM message/exec/clear) et table de marque (création/édition tournoi, joueurs, cloturer/rouvrir, tirage,
// lancer/table/suspendre/rouvrir/correction/forfait/joueurs/event/referee, export/rollback, alertes/auto, rappels,
// actus, prefs, geocode, ban chat, signalements traités, audit, simuler, terminer, suppression).
// INVARIANTS vérifiés après CHAQUE mutation : aucune 500, tout match terminé/forfait a un gagnant parmi ses
// 2 joueurs (251/253/255), pas 2 matchs en cours sur la même table, anti-rematch (hors interventions manuelles
// marquées). Fin : simuler jusqu’au bout -> champion + stats + audit cohérents.
const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const PIN = process.env.ADMIN_PIN || '0000';
const NB = Number(process.env.CHAOS_TOURNOIS || 8);
const MAX_T = Number(process.env.CHAOS_MAX_TAILLE || 64);
const MAX_STEPS = Number(process.env.CHAOS_STEPS || 300);
const AGENT_ON = process.env.CHAOS_AGENT !== '0';
const SEED = Number(process.env.CHAOS_SEED || 424242);

let passed = 0, failed = 0;
function check(name, cond, detail = '', quiet = false) {
  if (cond) { passed++; if (!quiet) console.log(`  OK  ${name}`); }
  else { failed++; console.log(`  FAIL ${name} — ${String(detail).slice(0, 260)}`); }
}

let seed = SEED;
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
const ri = (n) => Math.floor(rnd() * n);
const pick = (arr) => arr[ri(arr.length)];
const xff = () => `258.${ri(4)}.${ri(256)}.${ri(256)}`; // IP fake rotative (les rate limits 256 sont par IP)

let nb500 = 0; const s500 = [];
let cookie = '';        // session du compte principal (ChaosC1)
let cookieC2 = '';      // session du 2e compte (cible de défis)
let joueurC1 = null, joueurC2 = null; // lignes joueur des 2 comptes
async function api(p, o = {}) {
  const { method = 'GET', body } = o;
  const pin = o.pin === undefined ? PIN : o.pin;
  const headers = { 'Content-Type': 'application/json' };
  if (pin) headers['X-Admin-Pin'] = pin;
  let ck = '';
  if (typeof o.cookie === 'string') ck = o.cookie; else if (o.useCookie) ck = cookie;
  if (ck) headers.Cookie = ck;
  if (o.xff) headers['X-Forwarded-For'] = xff();
  const r = await fetch(BASE + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  if (r.status === 500) { nb500++; s500.push(`${method} ${p} -> 500`); }
  const sc = r.headers.get('set-cookie');
  if (sc && o.useCookie) cookie = sc.split(';')[0];
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
const post = (p, body, o) => api(p, { method: 'POST', body, ...o });
const put = (p, body, o) => api(p, { method: 'PUT', body, ...o });
const del = (p, o = {}) => { const oo = { method: 'DELETE', ...o }; if (p.startsWith('/api/admin') && !oo.body) oo.body = { confirm_pin: PIN }; return api(p, oo); };

const etat = async (tid) => {
  const r = await api('/api/etat' + (tid ? `?tournoi_id=${tid}` : ''));
  if (r.data.actif) return r.data.actif;
  if (tid) return ((await api('/api/tournois/' + tid)).data.tournoi) || null;
  return r.data.tournoi || null;
};
const actifsList = async () => (await api('/api/etat')).data.actifs || [];

const JOUE = ['termine', 'forfait', 'en_cours'];
function invariants(t, altered) {
  const bad = [];
  for (const m of t.matchs || []) {
    if ((m.etat === 'termine' || m.etat === 'forfait') && m.gagnant_id != null && m.joueur1 && m.joueur2 &&
        m.gagnant_id !== m.joueur1.id && m.gagnant_id !== m.joueur2.id) {
      bad.push(`gagnant-hors-match #${m.id} ${m.bracket}${m.tour} g=${m.gagnant_id} j=${m.joueur1.id}/${m.joueur2.id}`);
    }
  }
  const tables = new Map();
  for (const m of t.matchs || []) {
    if (m.etat !== 'en_cours') continue;
    const tnum = m.table_id != null ? 'id' + m.table_id : (m.table != null ? 'n' + m.table : null);
    if (tnum == null) continue;
    if (tables.has(tnum)) bad.push(`table-double ${tables.get(tnum)} et #${m.id} sur ${tnum}`);
    else tables.set(tnum, '#' + m.id);
  }
  const allowed = new Set();
  for (const b of ['F', 'LB']) {
    const ms = (t.matchs || []).filter(m => m.bracket === b);
    if (!ms.length) continue;
    const maxT = Math.max(...ms.map(m => m.tour));
    const last = ms.filter(m => m.tour === maxT);
    if (last.length === 1) allowed.add(last[0].id);
  }
  const pairs = new Map();
  for (const m of t.matchs || []) {
    if (!m.joueur1 || !m.joueur2 || m.joueur1.id === m.joueur2.id) continue;
    if (!JOUE.includes(m.etat)) continue;
    const key = [m.joueur1.id, m.joueur2.id].sort((a, b) => a - b).join('-');
    if (!pairs.has(key)) pairs.set(key, []);
    pairs.get(key).push(m);
  }
  for (const [key, ms] of pairs) {
    if (ms.length > 1 && !ms.some(m => allowed.has(m.id)) && !ms.some(m => altered.has(m.id))) {
      bad.push(`rematch ${key} : ` + ms.map(m => `${m.bracket}${m.tour}#${m.position}(${m.etat})`).join(','));
    }
  }
  return bad;
}

const matchCode = (m) => `${String(m.bracket).toLowerCase()}${m.tour}-${String(m.position).padStart(3, '0')}`;
const fmtDate = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');

// ---------- flux compte (une fois par run) ----------
async function compteFlows() {
  console.log('\n== flux compte (inscription / connexion / profil / prefs / amis / favoris / push / export / oubli / déconnexion) ==');
  let r = await post('/api/compte/inscription', { pseudo: 'ChaosC1', email: 'chaosc1@chaos258.test', password: 'Chaos258!' }, { pin: null, xff: true, useCookie: true });
  check('inscription compte ChaosC1', r.status === 201 || r.status === 200 || r.status === 409, r.status + ' ' + (r.data.error || ''));
  r = await post('/api/compte/connexion', { pseudo: 'ChaosC1', password: 'Chaos258!' }, { pin: null, xff: true, useCookie: true });
  check('connexion ChaosC1 -> 200 + cookie', r.status === 200 && !!cookie, r.status);
  await post('/api/compte/inscription', { pseudo: 'ChaosC2', email: 'chaosc2@chaos258.test', password: 'Chaos258!' }, { pin: null, xff: true });
  r = await post('/api/compte/connexion', { pseudo: 'ChaosC2', password: 'Chaos258!' }, { pin: null, xff: true, useCookie: true });
  cookieC2 = cookie; cookie = '';
  await post('/api/compte/connexion', { pseudo: 'ChaosC1', password: 'Chaos258!' }, { pin: null, xff: true, useCookie: true });
  r = await api('/api/compte/moi', { pin: null, useCookie: true });
  check('GET moi -> compte ChaosC1', r.status === 200 && r.data.compte && r.data.compte.pseudo === 'ChaosC1', r.status);
  r = await put('/api/compte/profil', { pays: 'FR', club: 'Chaos Club' }, { pin: null, useCookie: true, xff: true });
  check('PUT profil non-500', r.status !== 500, r.status + ' ' + (r.data.error || ''));
  r = await post('/api/compte/preferences', { lang: 'en' }, { pin: null, useCookie: true, xff: true });
  check('POST preferences lang=en non-500', r.status !== 500, r.status);
  await post('/api/compte/preferences', { lang: 'fr' }, { pin: null, useCookie: true, xff: true });
  r = await api('/api/comptes/recherche?q=ChaosC2', { pin: null, useCookie: true });
  check('GET comptes/recherche?q= non-500', r.status !== 500, r.status);
  r = await post('/api/compte/amis', { pseudo: 'ChaosC2' }, { pin: null, useCookie: true, xff: true });
  check('POST amis (par pseudo) 200/409', r.status === 200 || r.status === 409, r.status + ' ' + (r.data.error || ''));
  r = await post('/api/compte/amis-pseudo', { pseudo: 'Ghost258' }, { pin: null, useCookie: true, xff: true });
  check('POST amis-pseudo 200', r.status === 200, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/compte/amis', { pin: null, useCookie: true });
  check('GET amis -> liste', r.status === 200 && Array.isArray(r.data.amis), r.status);
  if (r.data.amis && r.data.amis.length) {
    r = await del('/api/compte/amis/' + r.data.amis[0].compte_id, { pin: null, useCookie: true, xff: true });
    check('DELETE ami non-500', r.status !== 500, r.status);
  }
  r = await post('/api/compte/favoris', { club_id: 1 }, { pin: null, useCookie: true, xff: true });
  check('POST favoris non-500', r.status !== 500, r.status + ' ' + (r.data.error || ''));
  r = await api('/api/compte/favoris', { pin: null, useCookie: true });
  check('GET favoris 200', r.status === 200, r.status);
  await del('/api/compte/favoris/1', { pin: null, useCookie: true, xff: true });
  r = await post('/api/push/test', {}, { pin: null, useCookie: true, xff: true });
  check('POST push/test non-500', r.status !== 500, r.status);
  r = await api('/api/compte/export', { pin: null, useCookie: true });
  check('GET export compte (RGPD) non-500', r.status !== 500, r.status);
  r = await post('/api/compte/oubli', { email: 'chaosc1@chaos258.test' }, { pin: null, xff: true });
  check('POST oubli non-500', r.status !== 500, r.status);
  r = await post('/api/compte/deconnexion', {}, { pin: null, useCookie: true, xff: true });
  check('déconnexion non-500', r.status !== 500, r.status);
  await post('/api/compte/connexion', { pseudo: 'ChaosC1', password: 'Chaos258!' }, { pin: null, xff: true, useCookie: true });
  check('reconnexion ChaosC1 pour la série', cookie !== '', '');
}

// ---------- agent LLM (stub en CI) ----------
async function agentSay(txt) {
  const r = await post('/api/agent/message', { contenu: txt }, { pin: null, useCookie: true, xff: true });
  if (r.status !== 202 && r.status !== 200) return { status: r.status };
  const since = r.data.id || 0;
  for (let i = 0; i < 40; i++) {
    await new Promise(res => setTimeout(res, 150));
    const g = await api('/api/agent/messages?since=' + since, { pin: null, useCookie: true });
    if (g.status === 200 && g.data.messages && g.data.messages.length) {
      const last = g.data.messages[g.data.messages.length - 1];
      if (last.role === 'assistant') return { status: 200, msg: last };
    }
  }
  return { status: 0 };
}
async function agentAction(label, t) {
  const codes = (t.matchs || []).map(matchCode);
  const pseudos = (t.joueurs || []).map(j => j.pseudo);
  const phrases = [
    'donne-moi l’état du tournoi', 'liste les joueurs', 'tous les matchs', 'détail des matchs',
    ...(pseudos.length ? ['cherche le joueur ' + String(pick(pseudos)).toLowerCase()] : []),
    ...(codes.length ? ['lance le match ' + pick(codes), 'corrige le match ' + pick(codes) + ' 3-1', 'inverser le vainqueur du match ' + pick(codes), 'déclare forfait sur le match ' + pick(codes), 'rouvre le match ' + pick(codes), 'suspend le match ' + pick(codes)] : []),
    'inscris un joueur AgentTest', 'fais le tirage',
  ];
  const r = await agentSay(pick(phrases));
  check(label + ' agent répond (assistant)', r.status === 200 && !!(r.msg && r.msg.contenu), JSON.stringify(r).slice(0, 160));
  if (!r.msg) return;
  if (r.msg.props && r.msg.props.length) {
    const ex = await post('/api/agent/exec', { msg_id: r.msg.id, index: 0 }, { pin: PIN, useCookie: true, xff: true });
    check(label + ' agent exec prop « ' + (r.msg.props[0].tool || '?') + ' » non-500', ex.status !== 500, ex.status + ' ' + ((ex.data && ex.data.error) || ''));
    if (ri(8) === 0) {
      const d = await api('/api/agent/messages', { method: 'DELETE', pin: PIN, useCookie: true });
      check(label + ' agent DELETE messages non-500', d.status !== 500, d.status);
    }
  }
}

// ---------- actions « communauté » ----------
async function communityAction(label, tid, t) {
  const a = ri(9);
  if (a === 0) { // chat
    const r = await post('/api/chat', { texte: 'msg chaos ' + ri(1000), pseudo: 'ChaosAnon' }, { pin: null, xff: true });
    check(label + ' POST chat non-500', r.status !== 500, r.status + ' ' + (r.data.error || ''));
    const lst = await api('/api/admin/chat');
    const msgs = lst.data.messages || lst.data.chat || [];
    if (msgs.length) {
      const id = msgs[ri(msgs.length)].id;
      const d1 = await del('/api/admin/chat/msg/' + id);
      check(label + ' DELETE chat/msg admin non-500', d1.status !== 500, d1.status);
      const r2 = await post('/api/chat', { texte: 'a supprimer ' + ri(1000), pseudo: 'ChaosAnon' }, { pin: null, xff: true });
      const mid = r2.data.id || (r2.data.msg && r2.data.msg.id);
      if (mid) {
        const d2 = await del('/api/chat/msg/' + mid, { pin: null, xff: true });
        check(label + ' DELETE chat/msg public (auteur) non-500', d2.status !== 500, d2.status);
      }
    }
  } else if (a === 1) { // ban / unban chat
    const rb = await post('/api/admin/chat/ban', { pseudo: 'ChaosAnon', duree_min: 5, raison: 'chaos 258' });
    check(label + ' POST chat/ban non-500', rb.status !== 500, rb.status + ' ' + (rb.data.error || ''));
    const bid = rb.data.id || (rb.data.ban && rb.data.ban.id);
    if (bid) { const d = await del('/api/admin/chat/ban/' + bid); check(label + ' DELETE chat/ban non-500', d.status !== 500, d.status); }
  } else if (a === 2) { // dispo create / list / accept / delete
    const debut = fmtDate(Date.now() + 3600e3), fin = fmtDate(Date.now() + 2 * 3600e3);
    const r = await post('/api/dispo', { pseudo: 'ChaosAnon', message: 'dispo chaos ' + ri(100), debut, fin }, { pin: null, xff: true });
    check(label + ' POST dispo non-500', r.status !== 500, r.status + ' ' + (r.data.error || ''));
    const lst = await api('/api/dispos', { pin: null });
    check(label + ' GET dispos 200', lst.status === 200, lst.status);
    const did = r.data.id || (r.data.dispo && r.data.dispo.id);
    if (did && r.status === 200) {
      const ac = await post('/api/dispo/' + did + '/accept', {}, { pin: null, xff: true });
      check(label + ' POST dispo/accept non-500', ac.status !== 500, ac.status + ' ' + (ac.data.error || ''));
      const d = await del('/api/dispo/' + did, { pin: null, xff: true });
      check(label + ' DELETE dispo non-500', d.status !== 500, d.status);
    }
  } else if (a === 3) { // défi entre les 2 comptes + accept/refus + delete (+ annuler216 sur le match amical)
    if (!joueurC2) return;
    const r = await post('/api/defi', { joueur_id: joueurC2, manches: pick([3, 5, 7]) }, { pin: null, useCookie: true, xff: true });
    check(label + ' POST defi non-500', r.status !== 500, r.status + ' ' + (r.data.error || ''));
    const did = r.data.id || (r.data.defi && r.data.defi.id);
    if (!did) return;
    const l2 = await api('/api/defis', { pin: null, cookie: cookieC2 });
    check(label + ' GET defis (cible) 200', l2.status === 200, l2.status);
    if (ri(2) === 0) {
      const ac = await post('/api/defi/' + did + '/accepter', {}, { pin: null, cookie: cookieC2, xff: true });
      check(label + ' POST defi/accept non-500', ac.status !== 500, ac.status + ' ' + (ac.data.error || ''));
      const mid = ac.data.match_id || (ac.data.defi && ac.data.defi.match_id) || (ac.data.match && ac.data.match.id);
      if (mid) {
        const an = await post('/api/match/' + mid + '/annuler216', {}, { pin: PIN, useCookie: true, xff: true });
        check(label + ' POST match/annuler216 (amical) non-500', an.status !== 500, an.status + ' ' + (an.data.error || ''));
      }
    } else {
      const rf = await post('/api/defi/' + did + '/refuser', {}, { pin: null, cookie: cookieC2, xff: true });
      check(label + ' POST defi/refuser non-500', rf.status !== 500, rf.status);
      const d = await del('/api/defi/' + did, { pin: null, useCookie: true, xff: true });
      check(label + ' DELETE defi non-500', d.status !== 500, d.status);
    }
  } else if (a === 4) { // signalement + traitement admin
    const ms = (t.matchs || []).filter(m => m.joueur1 && m.joueur2);
    const js = t.joueurs || [];
    const body = ms.length && ri(2) === 0 ? { match_id: pick(ms).id, motif: 'chaos 258' } : (js.length ? { joueur_id: pick(js).id, motif: 'chaos 258' } : null);
    if (!body) return;
    const r = await post('/api/signalement', body, { pin: null, xff: true });
    check(label + ' POST signalement non-500', r.status !== 500, r.status + ' ' + (r.data.error || ''));
    const lst = await api('/api/admin/signalements');
    const sigs = lst.data.signalements || [];
    if (sigs.length) {
      const tr = await post('/api/admin/signalement/' + sigs[0].id + '/traiter', { statut: pick(['resolu', 'rejete']), commentaire: 'vu en chaos 258' });
      check(label + ' POST signalement/traiter non-500', tr.status !== 500, tr.status + ' ' + (tr.data.error || ''));
    }
  } else if (a === 5) { // encouragement dans le fil
    const js = t.joueurs || [];
    if (!js.length) return;
    const r = await post('/api/fil/encourager', { auteur: 'ChaosAnon', cible_pseudo: pick(js).pseudo, texte: 'bravo {pseudo} !' }, { pin: null, xff: true });
    check(label + ' POST fil/encourager non-500', r.status !== 500, r.status + ' ' + (r.data.error || ''));
  } else if (a === 6) { // usage beacon + lectures publiques
    await post('/api/usage', { page: 'chaos', tournoi_id: tid }, { pin: null, xff: true });
    const js = t.joueurs || [];
    if (js.length) {
      const j = pick(js);
      const s = await api('/api/joueur/' + j.id + '/stats', { pin: null });
      const m = await api('/api/joueur/' + j.id + '/matchs', { pin: null });
      check(label + ' GET joueur/:id/stats + /matchs 200', s.status === 200 && m.status === 200, s.status + '/' + m.status);
    }
    const tn = await api('/api/tournois', { pin: null });
    check(label + ' GET tournois 200', tn.status === 200, tn.status);
  } else if (a === 7) { // inscription/désinscription compte au tournoi (phase inscription seulement)
    const e = await etat(tid);
    if (e && e.tournoi.statut === 'inscription') {
      const ins = await post('/api/tournoi/inscrire', { tournoi_id: tid }, { pin: null, useCookie: true, xff: true });
      check(label + ' POST tournoi/inscrire (compte) non-500', ins.status !== 500, ins.status + ' ' + (ins.data.error || ''));
      if (ins.status === 200 && ins.data.joueur) joueurC1 = ins.data.joueur.id;
      const des = await del('/api/tournoi/desinscrire', { body: { tournoi_id: tid }, pin: null, useCookie: true, xff: true });
      check(label + ' DELETE tournoi/desinscrire non-500', des.status !== 500, des.status);
      const ins2 = await post('/api/tournoi/inscrire', { tournoi_id: tid }, { pin: null, useCookie: true, xff: true });
      if (ins2.status === 200 && ins2.data.joueur) joueurC1 = ins2.data.joueur.id;
      const insC2 = await post('/api/tournoi/inscrire', { tournoi_id: tid }, { pin: null, cookie: cookieC2, xff: true });
      if (insC2.status === 200 && insC2.data.joueur) joueurC2 = insC2.data.joueur.id;
    }
  } else { // push test + admin divers
    await post('/api/push/test', {}, { pin: null, useCookie: true, xff: true });
    const pa = await post('/api/admin/push-test-ami', {});
    check(label + ' POST admin/push-test-ami non-500', pa.status !== 500, pa.status);
    const au = await api('/api/admin/audit');
    check(label + ' GET admin/audit -> liste', au.status === 200 && Array.isArray(au.data.audit), au.status);
    const us = await api('/api/admin/tournoi/usage?tournoi_id=' + tid);
    check(label + ' GET admin/tournoi/usage non-500', us.status !== 500, us.status);
  }
}

// ---------- actions table de marque ----------
async function adminMatchAction(label, tid, t, altered) {
  const matchs = t.matchs || [];
  const pret = matchs.filter(m => m.etat === 'pret' && m.joueur1 && m.joueur2);
  const enCours = matchs.filter(m => m.etat === 'en_cours' && m.joueur1 && m.joueur2);
  const termine = matchs.filter(m => (m.etat === 'termine' || m.etat === 'forfait') && m.joueur1 && m.joueur2);
  const prevu = matchs.filter(m => m.etat === 'prevu');
  const a = ri(10);
  if (pret.length && a < 4) {
    const m = pick(pret);
    const tableId = rnd() < 0.5 || !t.tables.length ? null : pick(t.tables).id;
    const r = await post(`/api/admin/match/${m.id}/lancer`, { table_id: tableId });
    check(label + ` lancer ${matchCode(m)}${tableId ? ' table#' + tableId : ' auto'} non-500`, r.status !== 500, r.status + ' ' + (r.data.error || ''));
  } else if (enCours.length && a < 8) {
    const m = pick(enCours);
    const k = ri(6);
    if (k === 0) {
      if (!m.casseur) await post(`/api/match/${m.id}/bande`, { joueur_id: pick([m.joueur1.id, m.joueur2.id]) }, { pin: null, xff: true });
      const r = await post(`/api/match/${m.id}/manche`, { joueur_id: pick([m.joueur1.id, m.joueur2.id]) }, { pin: null, xff: true });
      check(label + ` manche ${matchCode(m)} non-500`, r.status !== 500, r.status + ' ' + (r.data.error || ''));
    } else if (k === 1) {
      const r = await post(`/api/match/${m.id}/runout`, { joueur_id: pick([m.joueur1.id, m.joueur2.id]), kind: pick(['casse', 'reprise']) }, { pin: null, xff: true });
      check(label + ` runout ${matchCode(m)} non-500`, r.status !== 500, r.status);
    } else if (k === 2 && m.score1 + m.score2 > 0) {
      const g = m.score1 > 0 ? m.joueur1.id : m.joueur2.id;
      const r = await post(`/api/match/${m.id}/retirer`, { joueur_id: g }, { pin: null, xff: true });
      check(label + ` retirer (score -1) ${matchCode(m)} non-500`, r.status !== 500, r.status);
    } else if (k === 3) {
      const body = { score1: ri(m.manches + 1), score2: ri(m.manches + 1), manches: m.manches, motif: 'correction chaos 258' };
      if (ri(2) === 0) body.gagnant_id = pick([m.joueur1.id, m.joueur2.id]);
      const r = await post(`/api/admin/match/${m.id}/correction`, body);
      check(label + ` correction ${matchCode(m)} ${body.score1}-${body.score2} non-500`, r.status !== 500, r.status + ' ' + (r.data.error || ''));
    } else if (k === 4) {
      const r = await post(`/api/admin/match/${m.id}/forfait`, { joueur_id: pick([m.joueur1.id, m.joueur2.id]) });
      check(label + ` forfait ${matchCode(m)} non-500`, r.status !== 500, r.status + ' ' + (r.data.error || ''));
    } else {
      const tableId = rnd() < 0.4 || !t.tables.length ? null : pick(t.tables).id;
      const r = await post(`/api/admin/match/${m.id}/table`, { table_id: tableId });
      check(label + ` table ${matchCode(m)} non-500`, r.status !== 500, r.status + ' ' + (r.data.error || ''));
    }
  } else if (enCours.length && a === 8) {
    const m = pick(enCours);
    const r = await post(`/api/admin/match/${m.id}/suspendre`, {});
    check(label + ` suspendre ${matchCode(m)} non-500`, r.status !== 500, r.status + ' ' + (r.data.error || ''));
  } else if (termine.length && a === 9) {
    const m = pick(termine);
    const k = ri(3);
    if (k === 0) {
      const r = await post(`/api/admin/match/${m.id}/rouvrir`, {});
      check(label + ` rouvrir ${matchCode(m)} non-500 (200 ou 409 aval)`, r.status !== 500, r.status + ' ' + (r.data.error || ''));
    } else if (k === 1) {
      const ev = await api(`/api/admin/match/${m.id}/events`);
      const evs = ev.data.events || [];
      if (evs.length) {
        const d = await del(`/api/admin/match/${m.id}/event/${evs[ri(evs.length)].id}`);
        check(label + ` delete event ${matchCode(m)} non-500`, d.status !== 500, d.status);
      }
      const rr = await post(`/api/admin/match/${m.id}/referee/regenerer`, {});
      check(label + ` referee/regenerer ${matchCode(m)} non-500`, rr.status !== 500, rr.status);
    } else {
      const m = pick(termine);
      const body = { score1: ri(m.manches + 1), score2: ri(m.manches + 1), manches: m.manches, motif: 'correction match terminé chaos 258' };
      const r = await post(`/api/admin/match/${m.id}/correction`, body);
      check(label + ` correction sur terminé ${matchCode(m)} non-500`, r.status !== 500, r.status + ' ' + (r.data.error || ''));
    }
  } else if (prevu.length) {
    const m = pick(prevu);
    const js = t.joueurs || [];
    if (js.length) {
      const j1 = ri(4) === 0 ? null : pick(js).id;
      let j2 = ri(4) === 0 ? null : pick(js).id;
      if (j1 != null && j1 === j2) j2 = null;
      const r = await post(`/api/admin/match/${m.id}/joueurs`, { joueur1_id: j1, joueur2_id: j2 });
      if (r.status === 200) altered.add(m.id);
      check(label + ` joueurs manuels ${matchCode(m)} non-500 (200 ou 409 rematch)`, r.status !== 500, r.status + ' ' + (r.data.error || ''));
    }
  }
}

async function adminTournoiAction(label, tid, t) {
  const a = ri(12);
  if (a === 0) { // rappels
    for (const p of ['rappel-inscriptions', 'rappel-paiement', 'rappel-veille']) {
      const r = await post('/api/admin/tournoi/' + p, { tournoi_id: tid });
      check(label + ' POST ' + p + ' non-500', r.status !== 500, r.status + ' ' + (r.data.error || ''));
    }
  } else if (a === 1) { // alertes + auto
    const r = await post('/api/admin/alertes', { on: ri(2) === 1, match_min: ri(10), table_min: ri(10) });
    check(label + ' POST alertes non-500', r.status !== 500, r.status + ' ' + (r.data.error || ''));
    const r2 = await post('/api/admin/auto', { on: ri(6) === 0, table_pref: '1,2', tables_reservees: '3' });
    check(label + ' POST auto non-500', r2.status !== 500, r2.status + ' ' + (r2.data.error || ''));
  } else if (a === 2) { // export tournoi
    const r = await api('/api/admin/tournoi/export?tournoi_id=' + tid);
    check(label + ' GET export tournoi 200 + tournoi.nom', r.status === 200 && r.data.tournoi && !!r.data.tournoi.nom, r.status);
  } else if (a === 3) { // édition tournoi : en inscription tout est édité ; après tirage taille/nom verrouillés (200 + inchangés), lieu édité
    const tailleVoulue = t.tournoi.taille === 16 ? 32 : 16;
    const lieuVoulu = 'Salle éditée chaos ' + ri(1000);
    const enCours = t.tournoi.statut === 'en_cours';
    const r = await put('/api/admin/tournoi', { tournoi_id: tid, nom: t.tournoi.nom + '-edit', taille: tailleVoulue, lieu: lieuVoulu });
    const t2 = await etat(tid);
    if (enCours) {
      check(label + ' PUT tournoi post-tirage : 200, taille + nom verrouillés inchangés, lieu édité',
        r.status === 200 && t2 && t2.tournoi.taille === t.tournoi.taille && t2.tournoi.nom === t.tournoi.nom && t2.tournoi.lieu === lieuVoulu,
        r.status + ' taille=' + (t2 && t2.tournoi.taille) + ' nom=' + (t2 && t2.tournoi.nom) + ' lieu=' + (t2 && t2.tournoi.lieu));
    } else {
      check(label + ' PUT tournoi (phase inscription) : 200 + nom/lieu édités',
        r.status === 200 && t2 && String(t2.tournoi.nom || '').endsWith('-edit') && t2.tournoi.lieu === lieuVoulu,
        r.status + ' nom=' + (t2 && t2.tournoi.nom) + ' lieu=' + (t2 && t2.tournoi.lieu));
    }
  } else if (a === 4) { // distances par round
    const r = await put('/api/admin/distances', { tournoi_id: tid, distances: { wb1: pick([3, 5, 7]), f1: pick([5, 7]) } });
    check(label + ' PUT distances non-500', r.status !== 500, r.status + ' ' + (r.data.error || ''));
  } else if (a === 5) { // actus club CRUD
    const r = await post('/api/admin/club/actu', { texte: 'actus chaos ' + ri(1000), epingle: ri(2) === 1 });
    check(label + ' POST club/actu non-500', r.status !== 500, r.status + ' ' + (r.data.error || ''));
    const aid = r.data.id || (r.data.actu && r.data.actu.id);
    if (aid) {
      const p = await put('/api/admin/club/actu/' + aid, { texte: 'actus chaos modifiée' });
      check(label + ' PUT club/actu non-500', p.status !== 500, p.status);
      const d = await del('/api/admin/club/actu/' + aid);
      check(label + ' DELETE club/actu non-500', d.status !== 500, d.status);
    }
  } else if (a === 6) { // prefs club GET + PUT (accent)
    const g = await api('/api/admin/club/prefs');
    const prefs = g.data.prefs || g.data;
    const hex = '#' + ('000000' + ri(0xffffff).toString(16)).slice(-6);
    const r = await put('/api/admin/club/prefs', Object.assign({}, prefs, { accent: hex }));
    check(label + ' PUT club/prefs (accent) non-500', r.status !== 500, r.status + ' ' + (r.data.error || ''));
  } else if (a === 7) {
    const r = await post('/api/admin/club/geocode', {});
    check(label + ' POST club/geocode non-500', r.status !== 500, r.status + ' ' + (r.data.error || ''));
  } else if (a === 8) { // cloturer/rouvrir inscriptions (409 attendu après tirage)
    const r1 = await post('/api/admin/tournoi/cloturer', { tournoi_id: tid });
    const r2 = await post('/api/admin/tournoi/rouvrir', { tournoi_id: tid });
    check(label + ' cloturer/rouvrir post-tirage non-500 (409 attendu)', r1.status !== 500 && r2.status !== 500, r1.status + '/' + r2.status);
  } else if (a === 9) { // joueurs : paiement / PUT / rsvp / valider / delete / remplace
    const js = t.joueurs || [];
    if (!js.length) return;
    const j = pick(js);
    const r1 = await post(`/api/admin/joueur/${j.id}/paiement`, { statut: pick(['paye', 'impaye']) });
    check(label + ' paiement non-500', r1.status !== 500, r1.status);
    const r2 = await put(`/api/admin/joueur/${j.id}`, { pseudo: 'Renamed' + ri(1000) });
    check(label + ' PUT joueur non-500', r2.status !== 500, r2.status + ' ' + (r2.data.error || ''));
    const r3 = await post(`/api/admin/joueur/${j.id}/rsvp`, { rsvp: pick(['participe', 'absent']) });
    check(label + ' POST joueur/rsvp non-500', r3.status !== 500, r3.status);
    const r4 = await post(`/api/admin/joueur/${j.id}/valider`, {});
    check(label + ' POST joueur/valider non-500', r4.status !== 500, r4.status);
    if (ri(4) === 0 && t.tournoi.statut === 'en_cours') {
      const r5 = await post(`/api/admin/joueur/${j.id}/remplace`, { pseudo: 'Remp' + ri(1000) });
      check(label + ' POST joueur/remplace (post-tirage) non-500', r5.status !== 500, r5.status + ' ' + (r5.data.error || ''));
    }
    if (ri(6) === 0 && t.tournoi.statut === 'inscription' && js.length > 2) {
      const d = await del('/api/admin/joueur/' + j.id);
      check(label + ' DELETE joueur (inscription) non-500', d.status !== 500, d.status);
    }
  } else if (a === 10) {
    const r = await post('/api/admin/joueurs/simulation', { count: 1 + ri(4), prefix: 'X', tournoi_id: tid });
    check(label + ' POST joueurs/simulation non-500 (409 hors inscription ok)', r.status !== 500, r.status + ' ' + (r.data.error || ''));
  } else if (t.tournoi.statut === 'en_cours') { // simuler seulement en cours (sinon force-termine un tournoi en inscription)
    const r = await post('/api/admin/simuler', { tournoi_id: tid });
    check(label + ' POST simuler (peut tout jouer) non-500', r.status !== 500, r.status + ' ' + (r.data.error || ''));
  } else {
    await communityAction(label, tid, t);
  }
}

// ---------- un tournoi chaos ----------
async function runTournoi(num) {
  const label = `chaos#${num}`;
  console.log(`\n== ${label} ==`);
  for (const a of await actifsList()) await del('/api/admin/tournoi/' + a.id).catch(() => {});
  const tailles = [16, 32]; if (MAX_T >= 64) tailles.push(64); if (MAX_T >= 128) tailles.push(128);
  const taille = pick(tailles.concat([16, 32, 16, 32])); // 16/32 majoritaires
  const format = pick(['simple', 'double', 'double', 'double']);
  const dko = format === 'double' ? ri(3) + 1 : 0;
  const cons = ri(4) === 0 ? ri(3) + 1 : 0;
  const body = {
    nom: 'Chaos' + num, regle: pick(['blackball', 'ultimate']), taille, format, dko_tours: dko,
    consolante_tours: cons, nb_tables: ri(4) + 1, notif_push: false, lieu: 'Salle chaos',
    date_heure: fmtDate(Date.now() + 86400e3),
  };
  if (ri(3) === 0 && body.nb_tables >= 2) body.zone_tables = '1-' + body.nb_tables;
  if (ri(4) === 0) body.tetes_de_serie = 2 + ri(4);
  if (ri(4) === 0) body.validation_requise = true;
  if (ri(4) === 0) body.ajustement_auto = true;
  let r = await post('/api/admin/tournoi', body);
  check(label + ` création tournoi ${taille}j ${format}${format === 'double' ? ' k=' + dko : ''}${cons ? ' consolante=' + cons : ''}`, r.status === 200, r.status + ' ' + (r.data.error || ''));
  if (r.status !== 200) return;
  const tid = ((r.data.actifs || []).find(a => a.nom === 'Chaos' + num) || {}).id;
  check(label + ' id tournoi retrouvé', !!tid, JSON.stringify(r.data).slice(0, 200));
  if (!tid) return;
  const altered = new Set();

  // -- phase inscription : actions aléatoires + remplissage --
  const target = taille - (ri(5) === 0 ? ri(3) + 1 : 0); // parfois des places vides -> byes
  for (let s = 0; s < target + 8; s++) {
    let t = await etat(tid);
    if (!t || t.tournoi.statut !== 'inscription') break;
    const a = ri(10);
    if (t.joueurs.length < target && a < 5) {
      const rr = await post('/api/admin/joueurs/simulation', { count: 1 + ri(Math.min(8, target - t.joueurs.length)), prefix: 'C' + num, tournoi_id: tid });
      check(label + ' simu batch non-500', rr.status !== 500, rr.status);
    } else if (t.joueurs.length < target && a < 7) {
      const rr = await post('/api/joueur', { pseudo: 'Anon' + num + '_' + ri(100000), tournoi_id: tid }, { pin: null, xff: true });
      check(label + ' POST /api/joueur (anonyme) non-500', rr.status !== 500, rr.status + ' ' + (rr.data.error || ''));
    } else if (t.joueurs.length < target && a < 8) {
      const rr = await post('/api/admin/joueur', { pseudo: 'Adm' + num + '_' + ri(100000), tournoi_id: tid });
      check(label + ' POST admin/joueur non-500', rr.status !== 500, rr.status);
    } else if (a === 8) {
      const rr = await post('/api/tournoi/rsvp', { tournoi_id: tid, rsvp: pick(['participe', 'absent']), pseudo: 'Rsvp' + ri(1000) }, { pin: null, xff: true });
      check(label + ' POST tournoi/rsvp non-500', rr.status !== 500, rr.status + ' ' + (rr.data.error || ''));
    } else {
      await communityAction(label, tid, t);
      if (AGENT_ON && ri(3) === 0) await agentAction(label, t);
      if (ri(4) === 0) await adminTournoiAction(label, tid, t);
    }
    t = await etat(tid);
    if (t) check(label + ' invariants phase inscription step ' + s, invariants(t, altered).length === 0, invariants(t, altered).join(' | '), true);
  }

  // -- paiement de tous + tirage (l’agent a pu lancer le tirage via exec pendant la phase inscription) --
  let t = await etat(tid);
  for (const j of (t.joueurs || [])) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
  const tr = await post('/api/admin/tirage', { tournoi_id: tid });
  t = await etat(tid);
  check(label + ' tirage 200 (ou déjà lancé par l’agent)', tr.status === 200 || (t && t.tournoi.statut === 'en_cours'), tr.status + ' ' + (tr.data.error || '') + ' statut=' + (t && t.tournoi.statut));

  // -- rollback : snapshot POST-tirage du tournoi (diff + rollback, le tournoi reste en_cours) --
  {
    const au = await api('/api/admin/audit');
    const all = (au.data.audit || []).slice().sort((a, b) => b.id - a.id); // plus récents d'abord
    const duTournoi = all.filter(x => String(x.cible || '').includes('tournoi ' + tid));
    const tirageRow = duTournoi.find(x => /tirage/i.test(x.action || ''));
    const snaps = all.filter(x => Number(x.has_snapshot) === 1);
    const postTirage = tirageRow ? snaps.filter(x => x.id > tirageRow.id && String(x.cible || '').includes('tournoi ' + tid)) : [];
    const rows = (postTirage.length ? postTirage : snaps.filter(x => String(x.cible || '').includes('tournoi ' + tid)));
    let fait = false;
    for (const row of rows.slice(0, 30)) {
      const df = await api('/api/admin/tournoi/rollback/diff?audit_id=' + row.id);
      if (df.status !== 200) continue;
      const rb = await post('/api/admin/tournoi/rollback', { audit_id: row.id, tournoi_id: tid, confirm_pin: PIN });
      check(label + ' POST rollback (snapshot post-tirage du tournoi) non-500', rb.status !== 500, rb.status + ' ' + (rb.data.error || ''));
      fait = true;
      break;
    }
    check(label + ' rollback/diff : au moins un snapshot post-tirage dispo', fait, 'aucun diff 200 parmi ' + rows.length + ' candidats');
  }

  // -- boucle chaos --
  let steps = 0;
  while (steps++ < MAX_STEPS) {
    t = await etat(tid);
    if (!t || t.tournoi.statut === 'termine') break;
    const bad = invariants(t, altered);
    check(label + ' invariants step ' + steps + ' (tournoi #' + (t.tournoi && t.tournoi.id) + ')', bad.length === 0, bad.join(' | '), true);
    if (bad.length) console.log('   DETAIL en_cours: ' + JSON.stringify((t.matchs || []).filter(m => m.etat === 'en_cours').map(m => ({ id: m.id, c: matchCode(m), table: m.table, s: m.score1 + '-' + m.score2 }))));
    const a = rnd();
    if (a < 0.40) await adminMatchAction(label, tid, t, altered);
    else if (a < 0.62) await adminTournoiAction(label, tid, t);
    else if (a < 0.78) await communityAction(label, tid, t);
    else if (AGENT_ON) await agentAction(label, t);
    else await adminMatchAction(label, tid, t, altered);
  }

  // -- fin forcée : simuler jusqu’au bout pour TOUS les actifs (principal + consolante) --
  for (const act of await actifsList()) {
    for (let i = 0; i < 10; i++) {
      const tt0 = await etat(act.id);
      if (tt0 && tt0.tournoi && tt0.tournoi.statut === 'inscription') {
        for (const j of (tt0.joueurs || [])) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
        await post('/api/admin/tirage', { tournoi_id: act.id }).catch(() => {});
      }
      await post('/api/admin/simuler', { tournoi_id: act.id }).catch(() => {});
      const tt = await etat(act.id);
      if (tt && tt.tournoi && tt.tournoi.statut === 'termine') break;
    }
    const tt = await etat(act.id);
    check(label + ` tournoi #${act.id} (${act.nom}) terminé`, !!(tt && tt.tournoi && tt.tournoi.statut === 'termine'), tt && tt.tournoi && tt.tournoi.statut);
    if (tt && tt.tournoi && tt.tournoi.statut === 'termine') {
      check(label + ` #${act.id} champion désigné`, !!(tt.champion || tt.tournoi.champion_id), JSON.stringify(tt.champion || tt.tournoi.champion_id));
      const nonDecides = (tt.matchs || []).filter(m => !['termine', 'forfait'].includes(m.etat));
      check(label + ` #${act.id} tous les matchs décidés (${(tt.matchs || []).length})`, nonDecides.length === 0, nonDecides.map(m => `${m.bracket}${m.tour}#${m.position}:${m.etat}`).join(','));
      const joues = (tt.matchs || []).filter(m => m.joueur1 && m.joueur2 && m.gagnant_id != null && ['termine', 'forfait'].includes(m.etat)).length;
      check(label + ` #${act.id} stats cohérentes (joues=${tt.stats && tt.stats.resume ? tt.stats.resume.joues : '?'} vs ${joues})`, !!(tt.stats && tt.stats.resume && tt.stats.resume.joues === joues), '');
      const bad = invariants(tt, altered);
      check(label + ` #${act.id} invariants finaux`, bad.length === 0, bad.join(' | '));
      const au = await api('/api/admin/audit');
      check(label + ` #${act.id} audit non vide`, au.status === 200 && (au.data.audit || []).length > 0, au.status);
    }
  }
  for (const a of await actifsList()) await del('/api/admin/tournoi/' + a.id).catch(() => {});
  console.log(`   -> ${label} terminé en ${steps} steps`);
}

// ---------- scénario « terminer manuel avec champion » ----------
async function scenarioTerminer() {
  const label = 'chaos-terminer';
  console.log(`\n== ${label} ==`);
  for (const a of await actifsList()) await del('/api/admin/tournoi/' + a.id).catch(() => {});
  let r = await post('/api/admin/tournoi', { nom: 'ChaosTerm', regle: 'blackball', taille: 16, format: 'simple', nb_tables: 2, notif_push: false });
  const tid = ((r.data.actifs || []).find(a => a.nom === 'ChaosTerm') || {}).id;
  await post('/api/admin/joueurs/simulation', { count: 16, prefix: 'T', tournoi_id: tid });
  let t = await etat(tid);
  for (const j of t.joueurs || []) await post(`/api/admin/joueur/${j.id}/paiement`, { statut: 'paye' });
  await post('/api/admin/tirage', { tournoi_id: tid });
  t = await etat(tid);
  const champ = pick(t.joueurs).id;
  const rr = await post('/api/admin/terminer', { tournoi_id: tid, champion_id: champ });
  const t2 = await etat(tid);
  check(label + ' terminer manuel -> 200 + statut termine + champion_id = choisi', rr.status === 200 && t2 && t2.tournoi.statut === 'termine' && Number(t2.tournoi.champion_id) === champ, rr.status + ' statut=' + (t2 && t2.tournoi.statut));
  for (const a of await actifsList()) await del('/api/admin/tournoi/' + a.id).catch(() => {});
}

(async () => {
  console.log(`=== SÉRIE CHAOS 258 : ${NB} tournois randomisés — seed=${SEED} — max taille=${MAX_T} — ${MAX_STEPS} steps/tournoi ===`);
  await compteFlows();
  for (let i = 1; i <= NB; i++) await runTournoi(i);
  await scenarioTerminer();
  for (const a of await actifsList()) await del('/api/admin/tournoi/' + a.id).catch(() => {});
  check('aucune erreur 500 sur toute la série chaos', nb500 === 0, s500.slice(0, 10).join(' | '));
  console.log(`\n=== ${passed} OK / ${failed} ÉCHEC — ${nb500} erreur(s) 500 ===`);
  process.exit(failed || nb500 ? 1 : 0);
})().catch(e => { console.error('ERREUR FATALE', e); process.exit(2); });
