// 311. Routeur des matchs (/api/match/* + /api/admin/match/*, 18 routes) extrait de server.js
// — AUCUN changement fonctionnel. Chemins complets conservés (montage à la racine, à la place de la
// 1re route match dans server.js, ordre relatif conservé). db via le singleton ../db, M/bracket/push
// en require directs ; le reste en dépendances explicites :
//   app.use(require('./routes/matchs')({ matchDuClub, accesMatch259, tokenRef199, refTokenMatch199, requireAdminOuRef199, requireAdmin, requireConfirmPin, auteurAdmin, estAdminSession, roleClubSession, ipClient, ratePublic256, codeMatchRow, logAuditReq, majEtBroadcast, vueMatch }));
const express = require('express');
const { db } = require('../db');
const M = require('../matchs');
const bracket = require('../bracket');
const push = require('../push');

module.exports = function matchRoutes311({ matchDuClub, accesMatch259, tokenRef199, refTokenMatch199, requireAdminOuRef199, requireAdmin, requireConfirmPin, auteurAdmin, estAdminSession, roleClubSession, ipClient, ratePublic256, codeMatchRow, logAuditReq, majEtBroadcast, vueMatch }) {
  const router = express.Router();

  router.get('/api/match/:id', (req, res) => { // 322: vue publique d'un match scopée au club (matchDuClub) — fallback de /match.html quand le match n'est PAS dans le tournoi actif sélectionné (multi-tournois 19c, notif push)
    const m = matchDuClub(req, req.params.id);
    if (!m) return res.status(404).json({ error: 'Match introuvable' });
    res.json({ match: vueMatch(m) });
  });

  router.get('/api/match/:id/stats', (req, res) => {
    const m = db.prepare('SELECT id, etat, score1, score2, manches FROM match WHERE id = ?').get(Number(req.params.id));
    if (!m) return res.status(404).json({ error: 'Match introuvable' });
    const evs = db.prepare('SELECT joueur_id, type, detail, created_at FROM match_event WHERE match_id = ? ORDER BY id').all(m.id);
    const parJoueur = {};
    for (const e of evs) {
      if (!e.joueur_id) continue;
      const p = parJoueur[e.joueur_id] || (parJoueur[e.joueur_id] = { joueur_id: e.joueur_id, points: 0, runouts: 0, runouts_casse: 0, runouts_reprise: 0, serie: 0, serie_max: 0 });
      if (e.type === 'manche' || e.type === 'runout') {
        p.points++;
        if (e.type === 'runout') { p.runouts++; let kind = ''; try { kind = JSON.parse(e.detail || '{}').kind || ''; } catch {} if (kind === 'casse') p.runouts_casse++; else p.runouts_reprise++; }
        p.serie++; if (p.serie > p.serie_max) p.serie_max = p.serie;
      } else p.serie = 0; // correction/forfait/bye/tirage/bande -> la série repart à zéro
    }
    const pts = evs.filter(e => (e.type === 'manche' || e.type === 'runout') && e.created_at).map(e => Date.parse(e.created_at.replace(' ', 'T') + 'Z'));
    const deltas = [];
    for (let i = 1; i < pts.length; i++) if (pts[i] > pts[i - 1]) deltas.push((pts[i] - pts[i - 1]) / 1000);
    const tpsMoyen = deltas.length ? Math.round(deltas.reduce((a, b) => a + b, 0) / deltas.length) : null;
    res.json({ match_id: m.id, etat: m.etat, score: [m.score1, m.score2], manches: m.manches, parJoueur: Object.values(parJoueur), nb_events: evs.length, tps_moyen_s: tpsMoyen });
  });

  router.get('/api/match/:id/arbitre', (req, res) => { // 199: vérif publique du lien (le token EST le secret) -> match.html affiche le panneau arbitre
    const m = matchDuClub(req, req.params.id);
    if (!m) return res.status(404).json({ error: 'Match introuvable' });
    const ref = String(req.query.ref || '').trim();
    if (!ref || m.ref_token !== ref) return res.status(403).json({ error: 'Lien arbitre invalide' });
    res.json({ ok: true, match: vueMatch(m) });
  });

  router.get('/api/admin/match/:id/referee', requireAdmin, (req, res) => { // 199: lien arbitre du match, à partager à la personne de table
    const m = matchDuClub(req, req.params.id);
    if (!m) return res.status(404).json({ error: 'Match introuvable' });
    const tk = refTokenMatch199(m);
    res.json({ ok: true, url: `/match.html?id=${m.id}&club=${req.club.slug}&ref=${tk}` });
  });

  router.post('/api/admin/match/:id/referee/regenerer', requireAdmin, (req, res) => { // 199: nouveau lien, l'ancien est invalidé
    const m = matchDuClub(req, req.params.id);
    if (!m) return res.status(404).json({ error: 'Match introuvable' });
    const tk = tokenRef199();
    db.prepare('UPDATE match SET ref_token = ? WHERE id = ?').run(tk, m.id);
    logAuditReq(req, 'ref_match_regenere', 'match ' + m.id, null, {});
    res.json({ ok: true, url: `/match.html?id=${m.id}&club=${req.club.slug}&ref=${tk}` });
  });

  router.post('/api/admin/match/:id/lancer', requireAdminOuRef199, (req, res) => {
    if (!matchDuClub(req, req.params.id)) return res.status(404).json({ error: "Match introuvable" }); // isolation club
    const tableId = req.body.table_id != null ? Number(req.body.table_id) : null;
    const m = M.lancerMatch(Number(req.params.id), tableId);
    const p1 = m.joueur1_id ? M.pseudo(m.joueur1_id) : 'blanc';
    const p2 = m.joueur2_id ? M.pseudo(m.joueur2_id) : 'blanc';
    logAuditReq(req, 'lancement_match', `${codeMatchRow(m)} — ${p1} vs ${p2}`, null, { table: m.table_id ? M.tableNumero(m.table_id) : null });
    majEtBroadcast();
    // notif push "à toi de jouer" (fire and forget)
    try {
      const mm = vueMatch(m);
      if (mm.etat === 'en_cours' && (mm.joueur1 || mm.joueur2)) {
        push.notifierMatchLance(
          { id: mm.id, joueur1_id: mm.joueur1 ? mm.joueur1.id : null, joueur2_id: mm.joueur2 ? mm.joueur2.id : null },
          mm.joueur1 ? mm.joueur1.pseudo : '—', mm.joueur2 ? mm.joueur2.pseudo : '—', mm.table,
          `${mm.bracket ? mm.bracket.toLowerCase() : ''}${mm.tour}-${String(mm.position).padStart(3, '0')}`
        );
      }
    } catch (e) { console.error('[PUSH]', e.message); }
    res.json({ ok: true, match: vueMatch(m) });
  });

  router.post('/api/admin/match/:id/joueurs', requireAdminOuRef199, (req, res) => {
    if (!matchDuClub(req, req.params.id)) return res.status(404).json({ error: "Match introuvable" }); // isolation club
    const j1 = req.body.joueur1_id == null || req.body.joueur1_id === '' ? null : Number(req.body.joueur1_id);
    const j2 = req.body.joueur2_id == null || req.body.joueur2_id === '' ? null : Number(req.body.joueur2_id);
    const m = M.setJoueursAdmin(Number(req.params.id), j1, j2);
    logAuditReq(req, 'match_joueurs_change', `match #${req.params.id} -> j1=${j1} j2=${j2}`, null, {});
    majEtBroadcast();
    res.json({ ok: true, match: vueMatch(m) });
  });

  router.post('/api/admin/match/:id/table', requireAdminOuRef199, (req, res) => {
    if (!matchDuClub(req, req.params.id)) return res.status(404).json({ error: "Match introuvable" }); // isolation club
    const m = M.setTableAdmin(Number(req.params.id), req.body.table_id == null ? null : Number(req.body.table_id));
    logAuditReq(req, 'match_table_change', `match #${req.params.id} -> table ${req.body.table_id}`, null, {});
    majEtBroadcast();
    res.json({ ok: true, match: vueMatch(m) });
  });

  router.post('/api/admin/match/:id/correction', requireAdminOuRef199, (req, res) => {
    const lc236 = matchDuClub(req, req.params.id);
    if (!lc236) return res.status(404).json({ error: "Match introuvable" }); // isolation club
    const { score1, score2, manches, motif, gagnant_id } = req.body;
    // 236 (ROADMAP 98): motif OBLIGATOIRE pour corriger un match terminé/forfait ; gagnant_id optionnel = inverser le vainqueur
    if ((lc236.etat === 'termine' || lc236.etat === 'forfait') && !String(motif || '').trim()) {
      return res.status(400).json({ error: 'Motif obligatoire pour corriger un match terminé' });
    }
    const m = M.corrigerScore(Number(req.params.id), Number(score1) || 0, Number(score2) || 0, Number(manches) || 3, motif || '', auteurAdmin(req), gagnant_id != null && gagnant_id !== '' ? Number(gagnant_id) : null);
    majEtBroadcast();
    res.json({ ok: true, match: vueMatch(m) });
  });

  router.post('/api/admin/match/:id/rouvrir', requireAdminOuRef199, (req, res) => {
    if (!matchDuClub(req, req.params.id)) return res.status(404).json({ error: "Match introuvable" }); // isolation club
    const m = M.rouvrirMatch(Number(req.params.id));
    logAuditReq(req, 'rouvrir_match', `match ${m.id}`, null, { etat: 'en_cours' });
    majEtBroadcast();
    res.json({ ok: true, match: vueMatch(m) });
  });

  router.post('/api/admin/match/:id/suspendre', requireAdminOuRef199, (req, res) => {
    const lc = matchDuClub(req, req.params.id);
    if (!lc) return res.status(404).json({ error: "Match introuvable" }); // isolation club
    const m = M.suspendreMatch(Number(req.params.id));
    logAuditReq(req, 'suspendre_match', `match ${m.id}`, { etat: lc.etat, table: lc.table_id, score: `${lc.score1}-${lc.score2}` }, { etat: 'pret', table: null });
    majEtBroadcast();
    res.json({ ok: true, match: vueMatch(m) });
  });

  router.post('/api/admin/match/:id/forfait', requireAdminOuRef199, (req, res) => {
    const mid = Number(req.params.id);
    const m0 = matchDuClub(req, mid);
    if (!m0) return res.status(404).json({ error: "Match introuvable" }); // isolation club
    const jid = Number(req.body.joueur_id);
    if (!jid || (m0.joueur1_id !== jid && m0.joueur2_id !== jid)) {
      return res.status(400).json({ error: 'joueur_id requis (doit être l\'un des 2 joueurs du match)' });
    }
    const m = M.declarerForfait(mid, jid, auteurAdmin(req));
    majEtBroadcast();
    res.json({ ok: true, match: vueMatch(m) });
  });

  router.get('/api/admin/match/:id/events', requireAdminOuRef199, (req, res) => {
    if (!matchDuClub(req, req.params.id)) return res.status(404).json({ error: "Match introuvable" }); // isolation club
    res.json({ events: M.listerEvents(Number(req.params.id)) });
  });

  router.delete('/api/admin/match/:id/event/:eventId', requireAdmin, requireConfirmPin, (req, res) => {
    if (!matchDuClub(req, req.params.id)) return res.status(404).json({ error: "Match introuvable" }); // isolation club
    const m = M.supprimerEventAdmin(Number(req.params.id), Number(req.params.eventId));
    logAuditReq(req, 'event_supprime', `match #${req.params.id} event #${req.params.eventId}`, null, {});
    majEtBroadcast();
    res.json({ ok: true, match: vueMatch(m) });
  });

  router.post('/api/match/:id/annuler216', (req, res) => { // 217: supprimer un match amical, MEME déjà joué (joueur du match ou admin)
    const m = matchDuClub(req, req.params.id);
    if (!m) return res.status(404).json({ error: 'Match introuvable' });
    const t = db.prepare('SELECT statut FROM tournoi WHERE id = ?').get(m.tournoi_id);
    if (!t || t.statut !== 'amical') return res.status(403).json({ error: 'Seuls les matchs amicaux sont annulables ici' });
    const mesJ = req.compte ? db.prepare('SELECT id FROM joueur WHERE compte_id = ?').all(req.compte.id).map(r => r.id) : [];
    const estJoueur216 = req.compte && (mesJ.includes(m.joueur1_id) || mesJ.includes(m.joueur2_id));
    const estAdmin216 = req.compte && (estAdminSession(req) || roleClubSession(req));
    if (!estJoueur216 && !estAdmin216) return res.status(403).json({ error: 'Réservé aux joueurs du match' });
    db.prepare("UPDATE defi SET statut = \'annule\', repondu_at = datetime('now'), match_id = NULL WHERE match_id = ?").run(m.id); // avant le DELETE match (FK)
    db.prepare('DELETE FROM match_event WHERE match_id = ?').run(m.id);
    db.prepare('DELETE FROM match WHERE id = ?').run(m.id);
    logAuditReq(req, 'match_amical_annule', `match #${m.id} annulé`, null, {});
    majEtBroadcast();
    res.json({ ok: true });
  });

  router.post('/api/match/:id/bande', (req, res, next) => {
    if (!ratePublic256('matchop:' + req.params.id + ':' + ipClient(req), 60, 'MATCHOP')) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' }); // 256
    const mBande259 = matchDuClub(req, req.params.id);
    if (!mBande259) return res.status(404).json({ error: "Match introuvable" }); // isolation club
    if (!accesMatch259(req, mBande259)) return res.status(403).json({ error: 'Code d’accès du match requis (affiché sur la card / TV)' }); // 259
    try {
      const m = M.setBande(Number(req.params.id), Number(req.body.joueur_id));
      majEtBroadcast();
      res.json({ ok: true, match: vueMatch(m) });
    } catch (e) { next(e); }
  });

  router.post('/api/match/:id/manche', (req, res) => {
    if (!ratePublic256('matchop:' + req.params.id + ':' + ipClient(req), 60, 'MATCHOP')) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' }); // 256
    const mManche259 = matchDuClub(req, req.params.id);
    if (!mManche259) return res.status(404).json({ error: "Match introuvable" }); // isolation club
    if (!accesMatch259(req, mManche259)) return res.status(403).json({ error: 'Code d’accès du match requis (affiché sur la card / TV)' }); // 259
    const joueurId = Number(req.body.joueur_id);
    if (!joueurId) return res.status(400).json({ error: 'joueur_id requis (gagnant de la manche)' });
    const m = M.declarerManche(Number(req.params.id), joueurId);
    majEtBroadcast();
    res.json({ ok: true, match: vueMatch(m) });
  });

  router.post('/api/match/:id/runout', (req, res) => {
    if (!ratePublic256('matchop:' + req.params.id + ':' + ipClient(req), 60, 'MATCHOP')) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' }); // 256
    const mRunout259 = matchDuClub(req, req.params.id);
    if (!mRunout259) return res.status(404).json({ error: "Match introuvable" }); // isolation club
    if (!accesMatch259(req, mRunout259)) return res.status(403).json({ error: 'Code d’accès du match requis (affiché sur la card / TV)' }); // 259
    const joueurId = Number(req.body.joueur_id);
    if (!joueurId) return res.status(400).json({ error: 'joueur_id requis' });
    const kind = req.body.kind === 'casse' ? 'casse' : 'reprise';
    const m = M.declarerRunout(Number(req.params.id), joueurId, kind);
    majEtBroadcast();
    res.json({ ok: true, match: vueMatch(m) });
  });

  router.post('/api/match/:id/retirer', (req, res) => {
    if (!ratePublic256('matchop:' + req.params.id + ':' + ipClient(req), 60, 'MATCHOP')) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' }); // 256
    const mRetirer259 = matchDuClub(req, req.params.id);
    if (!mRetirer259) return res.status(404).json({ error: "Match introuvable" }); // isolation club
    if (!accesMatch259(req, mRetirer259)) return res.status(403).json({ error: 'Code d’accès du match requis (affiché sur la card / TV)' }); // 259
    const joueurId = Number(req.body.joueur_id);
    if (!joueurId) return res.status(400).json({ error: 'joueur_id requis (à qui retirer la manche)' });
    const m = M.retirerManche(Number(req.params.id), joueurId);
    majEtBroadcast();
    res.json({ ok: true, match: vueMatch(m) });
  });

  return router;
};
