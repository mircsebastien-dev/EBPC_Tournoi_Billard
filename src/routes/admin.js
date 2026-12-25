// 313. Routeur admin (46 routes /api/admin/* : pronostics, alertes, auto, evenement, distances, terminer,
// push-test-ami, signalements, chat/ban, simuler, comptes, audit, super, club*, dispo, fil, actu, base/*)
// extrait de server.js — AUCUN changement fonctionnel. Chemins complets conservés.
// Montage à la racine, APRÈS le dernier span admin (TABLES_CLUB/geocodeRate165 sont des const
// déclarés plus bas dans server.js : le montage reste après leur déclaration, ordre effectif OK,
// aucun chevauchement de chemins avec les autres routeurs).
// db via le singleton ../db (db + setSetting/clubParDefaut/quotasClub/validerQuotas37) ; M/push/comptes
// en require directs ; le reste en deps explicites :
//   app.use(require('./routes/admin')({ ICONE_TAILLE_MAX, LOGO_TAILLE_MAX, PHOTO_TAILLE_MAX, POLICES_DISPLAY_235, TABLES_CLUB, auteurAdmin, cleanPseudo, codesLances, comptePresentClub, compterClub, couperTournoiNet, estAdminSession, etatGlobal, geocodeRate165, handlerCreateClub, handlerExportBase, handlerImportBase, handlerListeClubs, handlerRoleGlobal, handlerSuppressionClub, hashPin, iconeClubValide17o, insererTournoi176, logAuditReq, logoClubValide, logoModeValide, majEtBroadcast, normTxt187, notifierAutoLances, photoClubValide, providerGeocode165, reglesProno284, requireAdmin, requireConfirmPin, requireGestionCompte, requireRoleClub, requireSuperAdmin, roleClubSession, saisonDebutValide26b, superAdminSoumis, supprimerTournoiComplet, themeDuClub, tournoiCibleOuErreur19c, tournoisActifs19c, verifierPinAdmin }));
const express = require('express');
const { db, setSetting, clubParDefaut, quotasClub, validerQuotas37 } = require('../db');
const M = require('../matchs');
const push = require('../push');
const comptes = require('../comptes');

module.exports = function adminRoutes313({ ICONE_TAILLE_MAX, LOGO_TAILLE_MAX, PHOTO_TAILLE_MAX, POLICES_DISPLAY_235, TABLES_CLUB, auteurAdmin, cleanPseudo, codesLances, comptePresentClub, compterClub, couperTournoiNet, estAdminSession, etatGlobal, geocodeRate165, geocoder165, handlerCreateClub, handlerExportBase, handlerImportBase, handlerListeClubs, handlerRoleGlobal, handlerSuppressionClub, hashPin, iconeClubValide17o, insererTournoi176, logAuditReq, logoClubValide, logoModeValide, majEtBroadcast, normTxt187, notifierAutoLances, photoClubValide, providerGeocode165, reglesProno284, requireAdmin, requireConfirmPin, requireGestionCompte, requireRoleClub, requireSuperAdmin, roleClubSession, saisonDebutValide26b, superAdminSoumis, supprimerTournoiComplet, themeDuClub, tournoiCibleOuErreur19c, tournoisActifs19c, verifierPinAdmin }) {
  const router = express.Router();

  router.put('/api/admin/pronostics/regles', requireAdmin, (req, res) => {
    const champion = Number(req.body && req.body.champion), match = Number(req.body && req.body.match);
    if (!Number.isInteger(champion) || !Number.isInteger(match) || champion < 0 || champion > 1000 || match < 0 || match > 1000)
      return res.status(400).json({ error: 'champion et match requis (entiers 0..1000)' });
    db.prepare('UPDATE club SET prono_pts_champion = ?, prono_pts_match = ? WHERE id = ?').run(champion, match, req.club.id);
    logAuditReq(req, 'prono_regles_284', `club ${req.club.id} barème pronos`, null, { champion, match });
    const clubApres284 = db.prepare('SELECT * FROM club WHERE id = ?').get(req.club.id); // req.club date d'avant l'UPDATE : on relit
    res.json({ ok: true, regles: reglesProno284(clubApres284) });
  });

  router.post('/api/admin/pronostics/ajustement', requireAdmin, (req, res) => {
    const delta = Number(req.body && req.body.delta);
    if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 10000) return res.status(400).json({ error: 'delta requis (entier non nul, -10000..10000)' });
    let compte = null;
    const cid = Number(req.body && req.body.compte_id);
    if (cid) compte = db.prepare('SELECT * FROM compte WHERE id = ?').get(cid);
    const pseudo = String((req.body && req.body.pseudo) || '').trim();
    if (!compte && pseudo) {
      compte = db.prepare(`SELECT c.* FROM compte c WHERE c.pseudo = ? COLLATE NOCASE
        ORDER BY (SELECT COUNT(*) FROM pronostic p WHERE p.compte_id = c.id AND p.club_id = ?) DESC, c.id LIMIT 1`).get(pseudo, req.club.id);
    }
    if (!compte) return res.status(404).json({ error: 'Compte introuvable (compte_id ou pseudo)' });
    const motif = String((req.body && req.body.motif) || '').slice(0, 200);
    const r = db.prepare('INSERT INTO prono_ajustement (club_id, compte_id, delta, motif, par_compte_id) VALUES (?, ?, ?, ?, ?)')
      .run(req.club.id, compte.id, delta, motif, req.compte ? req.compte.id : null);
    logAuditReq(req, 'prono_ajustement_284', `compte ${compte.id} (${compte.pseudo}) delta ${delta}`, null, { motif });
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  });

  router.get('/api/admin/pronostics/ajustements', requireAdmin, (req, res) => {
    const rows = db.prepare(`SELECT a.id, a.compte_id, c.pseudo, a.delta, a.motif, a.created_at, pc.pseudo AS par
      FROM prono_ajustement a JOIN compte c ON c.id = a.compte_id LEFT JOIN compte pc ON pc.id = a.par_compte_id
      WHERE a.club_id = ? ORDER BY a.id DESC LIMIT 50`).all(req.club.id);
    res.json({ ajustements: rows });
  });

  router.delete('/api/admin/pronostics/ajustement/:id', requireAdmin, requireConfirmPin, (req, res) => {
    const r = db.prepare('DELETE FROM prono_ajustement WHERE id = ? AND club_id = ?').run(Number(req.params.id), req.club.id);
    if (!r.changes) return res.status(404).json({ error: 'Ajustement introuvable' });
    logAuditReq(req, 'prono_ajustement_suppr_284', `ajustement ${req.params.id}`, null, null);
    res.json({ ok: true });
  });

  router.post('/api/admin/alertes', requireAdmin, (req, res) => {
    const on = req.body.on === true || req.body.on === '1' || req.body.on === 1;
    if (![true, false, 1, 0, '1', '0'].includes(req.body.on)) return res.status(400).json({ error: 'on invalide (0/1)' });
    const mm = Number(req.body.match_min), tm = Number(req.body.table_min);
    if (!Number.isInteger(mm) || mm < 0 || mm > 240) return res.status(400).json({ error: 'match_min invalide (0-240 min)' });
    if (!Number.isInteger(tm) || tm < 0 || tm > 240) return res.status(400).json({ error: 'table_min invalide (0-240 min)' });
    setSetting('alertes_on', on ? '1' : '0');
    setSetting('alerte_match_min', String(mm));
    setSetting('alerte_table_min', String(tm));
    logAuditReq(req, 'alertes_modifiees', 'alertes table de marque', null, { on, match_min: mm, table_min: tm });
    majEtBroadcast();
    res.json({ ok: true, ...etatGlobal(req) });
  });

  router.post('/api/admin/auto', requireAdmin, (req, res) => {
    const on = req.body.on === true || req.body.on === '1' || req.body.on === 1;
    setSetting('auto_on', on ? '1' : '0');
    if (typeof req.body.table_pref === 'string') {
      // ex: "3,4,5,6,7,8,1,2" -> on ne garde que les numéros valides, séparés par des virgules
      const nums = req.body.table_pref.split(',').map(s => parseInt(s.trim(), 10)).filter(n => Number.isInteger(n) && n > 0);
      setSetting('table_pref', [...new Set(nums)].join(','));
    }
    if (typeof req.body.tables_reservees === 'string') {
      const nums = req.body.tables_reservees.split(',').map(s => parseInt(s.trim(), 10)).filter(n => Number.isInteger(n) && n > 0);
      setSetting('tables_reservees', [...new Set(nums)].join(','));
    }
    if (req.body.reservees_tour !== undefined) {
      const n = parseInt(req.body.reservees_tour, 10);
      setSetting('reservees_tour', Number.isInteger(n) && n > 0 ? String(n) : '');
    }
    logAuditReq(req, 'auto_toggle', 'tournoi', null, { on });
    if (on) {
      for (const t of tournoisActifs19c(req.club.id)) { // 19c: TOUS les tournois actifs du club, pas seulement le plus grand id
        if (t.statut !== 'en_cours') continue;
        const avant = new Set(db.prepare("SELECT id FROM match WHERE tournoi_id = ? AND etat = 'en_cours'").all(t.id).map(r => r.id));
      const lances = M.autoLancer(t.id);
      notifierAutoLances(t.id, avant);
        if (lances > 0) logAuditReq(req, 'auto_lancement', `tournoi ${t.id}`, null, { lances, declencheur: 'activation', matchs: codesLances(t.id, avant) });
      }
    }
    majEtBroadcast();
    res.json({ ok: true, auto: on });
  });

  router.post('/api/admin/evenement', requireAdmin, (req, res) => {
    const evNom = normTxt187(req.body.nom, 80); // 187
    if (!evNom) return res.status(400).json({ error: 'Nom de l’événement requis' });
    const catsBrutes = Array.isArray(req.body.categories) ? req.body.categories : [];
    // 178: une catégorie = string (taille/tables = défauts du body) OU objet { nom, taille, nb_tables } réglables individuellement
    const cats177 = [...new Map(catsBrutes
      .map((c) => {
        const o = (c && typeof c === 'object' && !Array.isArray(c)) ? c : { nom: c };
        const nom = normTxt187(o.nom == null ? '' : String(o.nom), 40); // 187
        return [nom, { nom, taille: o.taille, nb_tables: o.nb_tables }];
      })
      .filter((pair) => pair[0])
    ).values()];
    if (!cats177.length) return res.status(400).json({ error: 'Coche au moins une catégorie' });
    if (cats177.length > 12) return res.status(400).json({ error: '12 catégories max par événement' });
    let crees177;
    try {
      const tx177 = db.transaction((liste) => liste.map((cat) => insererTournoi176(req.club, {
        ...req.body,
        nom: evNom + ' · ' + cat.nom, evenement: evNom, categorie: cat.nom,
        ...(cat.taille !== undefined && cat.taille !== null && cat.taille !== '' ? { taille: cat.taille } : {}),
        ...(cat.nb_tables !== undefined && cat.nb_tables !== null && cat.nb_tables !== '' ? { nb_tables: cat.nb_tables } : {}),
      }).t));
      crees177 = tx177(cats177);
    } catch (e) { if (e && e.status) return res.status(e.status).json({ error: e.message }); throw e; }
    logAuditReq(req, 'evenement_cree', `événement « ${evNom} » — ${crees177.length} catégorie(s) : ${cats177.map((c) => c.nom).join(', ')}`, null, { categories: cats177.map((c) => c.nom) });
    if (req.body.notif_push !== false) {
      try {
        const tag177 = 'evenement-' + crees177[0].id;
        push.envoyerTous({ title: '🎪 Nouvel événement — inscriptions ouvertes', body: `« ${evNom} » · ${cats177.map((c) => c.nom).join(', ')}`, url: '/', tag: tag177 }, req.club.id, {
          en: { title: '🎪 New event — registration open', body: `“${evNom}” · ${cats177.map((c) => c.nom).join(', ')}`, url: '/', tag: tag177 },
          es: { title: '🎪 Nuevo evento — inscripciones abiertas', body: `« ${evNom} » · ${cats177.map((c) => c.nom).join(', ')}`, url: '/', tag: tag177 },
          it: { title: '🎪 Nuovo evento — iscrizioni aperte', body: `« ${evNom} » · ${cats177.map((c) => c.nom).join(', ')}`, url: '/', tag: tag177 },
          de: { title: '🎪 Neue Veranstaltung — Anmeldung offen', body: `„${evNom}“ · ${cats177.map((c) => c.nom).join(', ')}`, url: '/', tag: tag177 },
        }).catch(() => {});
      } catch {}
    }
    majEtBroadcast();
    res.json({ ok: true, ids: crees177.map(t => t.id), ...etatGlobal(req) });
  });

  router.put('/api/admin/distances', requireAdmin, (req, res) => {
    const t = tournoiCibleOuErreur19c(req, res); // 19c: distances ciblées
    if (!t) return;
    const { distances } = req.body;
    if (!distances || typeof distances !== 'object') return res.status(400).json({ error: 'distances requis' });
    const ins = db.prepare(`INSERT INTO distance_round (tournoi_id, round, manches) VALUES (?, ?, ?)
      ON CONFLICT(tournoi_id, round) DO UPDATE SET manches = excluded.manches`);
    for (const [round, manches] of Object.entries(distances)) {
      if (![2, 3, 4, 5, 6, 7, 8].includes(Number(manches))) return res.status(400).json({ error: `Distance invalide pour ${round}` });
      ins.run(t.id, round, Number(manches));
    }
    if (t.statut === 'en_cours') {
      const upd = db.prepare(`UPDATE match SET manches = ? WHERE tournoi_id = ? AND etat NOT IN ('termine', 'forfait') AND LOWER(bracket) || tour = ?`);
      for (const [round, manches] of Object.entries(distances)) upd.run(Number(manches), t.id, round);
    }
    logAuditReq(req, 'maj_distances', `tournoi ${t.id}`, { statut: t.statut }, distances);
    majEtBroadcast();
    res.json({ ok: true });
  });

  router.post('/api/admin/terminer', requireAdmin, (req, res) => {
    const t = tournoiCibleOuErreur19c(req, res); // 19c: terminaison ciblée: SEUL le tournoi choisi est arrêté, le voisin continue
    if (!t) return;
    if (t.statut === 'termine') return res.status(409).json({ error: 'Tournoi déjà terminé' });
    // arrêt manuel = coupe net: champion UNIQUEMENT si explicitement choisi (pas de fallback auto)
    const championId = req.body.champion_id ? Number(req.body.champion_id) : null;
    couperTournoiNet(req, t, championId, 'tournoi_termine_manuellement'); // 91: logique partagée avec la fin forcée de simuler
    majEtBroadcast();
    res.json({ ok: true, ...etatGlobal(req) });
  });

  router.post('/api/admin/push-test-ami', requireAdmin, async (req, res) => {
    const { envoyerTestAmi } = require('../push'); // depuis src/routes/ : ../push (src/push.js)
    const r = await envoyerTestAmi(Number(req.body.joueur_id));
    if (r.error) return res.status(404).json(r);
    res.json({ ok: true, ...r });
  });

  router.get('/api/admin/signalements', requireAdmin, (req, res) => {
    const tid279 = Number(req.query.tournoi_id) || null; // 279
    const rows = db.prepare(`
      SELECT s.*, j.pseudo AS joueur_pseudo, t.nom AS tournoi_nom
      FROM signalement s
      LEFT JOIN joueur j ON j.id = s.joueur_id
      LEFT JOIN tournoi t ON t.id = s.tournoi_id
      WHERE s.club_id = ? ${tid279 ? 'AND s.tournoi_id = ?' : ''} ORDER BY s.id DESC LIMIT 50
    `).all(...(tid279 ? [req.club.id, tid279] : [req.club.id])); // 279: ?tournoi_id= scope la modération au tournoi courant
    const matchs205 = new Map();
    for (const r of rows) {
      if (r.match_id != null && !matchs205.has(r.match_id)) matchs205.set(r.match_id, db.prepare('SELECT * FROM match WHERE id = ?').get(r.match_id));
    }
    res.json({ signalements: rows.map(r => ({
      ...r,
      cible: r.match_id != null
        ? (matchs205.get(r.match_id) ? `match ${matchs205.get(r.match_id).bracket.toLowerCase()}${matchs205.get(r.match_id).tour}-${String(matchs205.get(r.match_id).position).padStart(3, '0')}` : `match #${r.match_id}`)
        : (r.joueur_pseudo ? `joueur ${r.joueur_pseudo}` : ''),
    })) });
  });

  router.delete('/api/admin/signalements/purge-anciens', requireAdmin, requireConfirmPin, (req, res) => {
    const anciens279 = db.prepare(`SELECT id FROM tournoi WHERE club_id = ? AND statut = 'termine'`).all(req.club.id).map(r => r.id);
    let ns279 = 0, nf279 = 0;
    if (anciens279.length) {
      const ph279 = anciens279.map(() => '?').join(',');
      ns279 = db.prepare(`DELETE FROM signalement WHERE club_id = ? AND tournoi_id IN (${ph279})`).run(req.club.id, ...anciens279).changes;
      nf279 = db.prepare(`DELETE FROM fil_msg WHERE club_id = ? AND tournoi_id IN (${ph279})`).run(req.club.id, ...anciens279).changes;
    }
    logAuditReq(req, 'purge_anciens_279', `${ns279} signalements + ${nf279} messages fil`, null, { tournois_termines: anciens279.length });
    majEtBroadcast();
    res.json({ ok: true, signalements: ns279, fil: nf279, tournois: anciens279.length });
  });

  router.post('/api/admin/signalement/:id/traiter', requireAdmin, (req, res) => {
    const s = db.prepare('SELECT * FROM signalement WHERE id = ? AND club_id = ?').get(Number(req.params.id), req.club.id);
    if (!s) return res.status(404).json({ error: 'Signalement introuvable' });
    const statut205 = (req.body.statut === 'resolu' || req.body.statut === 'rejete' || req.body.statut === 'ouvert') ? req.body.statut : undefined;
    if (statut205 === undefined) return res.status(400).json({ error: 'Statut invalide (resolu, rejete ou ouvert)' });
    const comm205 = (typeof req.body.commentaire === 'string' ? req.body.commentaire.trim() : '').slice(0, 300);
    db.prepare(`UPDATE signalement SET statut = ?, commentaire = ?, traite_at = CASE WHEN ? = 'ouvert' THEN NULL ELSE datetime('now') END, traite_par = CASE WHEN ? = 'ouvert' THEN NULL ELSE ? END WHERE id = ?`)
      .run(statut205, comm205, statut205, statut205, auteurAdmin(req) || 'pin', s.id);
    logAuditReq(req, 'signalement_traite', `signalement ${s.id}`, { statut: s.statut }, { statut: statut205, commentaire: comm205, cible: s.match_id != null ? `match #${s.match_id}` : `joueur #${s.joueur_id}` });
    if (s.auteur_compte_id && statut205 !== 'ouvert') { try { push.notifierSignalementTraite205(s.auteur_compte_id, s.tournoi_id, statut205, s.motif, req.club.id).catch(() => {}); } catch {} }
    majEtBroadcast();
    res.json({ ok: true, statut: statut205 });
  });

  router.delete('/api/admin/chat/msg/:id', requireAdmin, requireConfirmPin, (req, res) => { // 206: modération admin (suppression)
    const m = db.prepare('SELECT * FROM chat_msg WHERE id = ? AND club_id = ?').get(req.params.id, req.club.id);
    if (!m) return res.status(404).json({ error: 'Message introuvable' });
    db.prepare('DELETE FROM chat_msg WHERE id = ?').run(m.id);
    logAuditReq(req, 'chat_supprime_admin', 'chat_msg ' + m.id, null, { auteur: m.auteur_pseudo });
    majEtBroadcast();
    res.json({ ok: true });
  });

  router.get('/api/admin/chat', requireAdmin, (req, res) => { // 206: panneau modération — 50 derniers messages + bannissements actifs du club
    const msgs = db.prepare('SELECT id, tournoi_id, auteur_pseudo, compte_id, texte, created_at FROM chat_msg WHERE club_id = ? ORDER BY id DESC LIMIT 50').all(req.club.id)
      .map((r) => { const { compte_id, ...rest } = r; return { ...rest, compte_id: compte_id || undefined }; });
    const bans = db.prepare(`SELECT id, compte_id, pseudo, jusqua, raison, created_at FROM chat_ban WHERE club_id = ? AND jusqua > datetime('now') ORDER BY jusqua DESC`).all(req.club.id);
    res.json({ messages: msgs, bans });
  });

  router.post('/api/admin/chat/ban', requireAdmin, requireConfirmPin, (req, res) => { // 206: bannissement temporaire (1 min .. 7 jours)
    const pseudo206 = cleanPseudo(req.body.pseudo, 40);
    const compteId206 = req.body.compte_id != null ? Number(req.body.compte_id) : null;
    if (!pseudo206 && !compteId206) return res.status(400).json({ error: 'pseudo ou compte_id requis' });
    const duree206 = Math.max(1, Math.min(10080, Math.floor(Number(req.body.duree_min) || 60)));
    const raison206 = (typeof req.body.raison === 'string' ? req.body.raison.trim() : '').slice(0, 200);
    db.prepare('DELETE FROM chat_ban WHERE club_id = ? AND (compte_id = ? OR (? IS NOT NULL AND LOWER(pseudo) = LOWER(?)))').run(req.club.id, compteId206, pseudo206 || null, pseudo206 || '');
    const info = db.prepare(`INSERT INTO chat_ban (club_id, compte_id, pseudo, jusqua, raison) VALUES (?, ?, ?, datetime('now', ?), ?)`)
      .run(req.club.id, compteId206, pseudo206 || null, `+${duree206} minutes`, raison206);
    logAuditReq(req, 'chat_ban', `chat_ban ${info.lastInsertRowid}`, null, { pseudo: pseudo206, compte_id: compteId206, duree_min: duree206, raison: raison206 });
    majEtBroadcast();
    res.json({ ok: true, id: Number(info.lastInsertRowid), jusqua: db.prepare('SELECT jusqua FROM chat_ban WHERE id = ?').get(Number(info.lastInsertRowid)).jusqua });
  });

  router.delete('/api/admin/chat/ban/:id', requireAdmin, requireConfirmPin, (req, res) => { // 206: lever un bannissement
    const b = db.prepare('SELECT * FROM chat_ban WHERE id = ? AND club_id = ?').get(Number(req.params.id), req.club.id);
    if (!b) return res.status(404).json({ error: 'Bannissement introuvable' });
    db.prepare('DELETE FROM chat_ban WHERE id = ?').run(b.id);
    logAuditReq(req, 'chat_unban', `chat_ban ${b.id}`, null, { pseudo: b.pseudo, compte_id: b.compte_id });
    res.json({ ok: true });
  });

  router.post('/api/admin/simuler', requireAdmin, (req, res) => {
    const t = tournoiCibleOuErreur19c(req, res); // 19c: simulation ciblée sur le tournoi CHOISI
    if (!t) return;
    if (t.statut !== 'en_cours') return res.status(409).json({ error: 'Le tournoi doit être en cours (faites le tirage d\'abord)' });
    M.rafraichirPrets();
    let joues = 0;
    let guard = 0;
    while (guard++ < 2000) {
      const cur = db.prepare('SELECT * FROM tournoi WHERE id = ?').get(t.id);
      if (cur.statut === 'termine') break;
      // 91: un match lancé à la main (en_cours) est repris aussi
      const m = db.prepare(`
        SELECT * FROM match WHERE tournoi_id = ? AND etat IN ('prevu', 'pret', 'en_cours')
          AND joueur1_id IS NOT NULL AND joueur2_id IS NOT NULL
        ORDER BY CASE bracket WHEN 'WB' THEN 1 WHEN 'LB' THEN 2 ELSE 3 END, tour, position LIMIT 1
      `).get(t.id);
      if (!m) break;
      if (m.etat !== 'en_cours') M.lancerMatch(m.id, null); // 91: déjà lancé -> pas de relance
      if (m.casseur_id == null) M.setBande(m.id, m.joueur1_id); // tirage à la bande requis avant toute saisie
      const gagnant = Math.random() < 0.5 ? m.joueur1_id : m.joueur2_id;
      const reste91 = Math.max(0, m.manches - Math.max(m.score1 || 0, m.score2 || 0)); // 91: manches restantes (match éventuellement déjà partiellement joué)
      for (let i = 0; i < reste91; i++) { try { M.declarerManche(m.id, gagnant); } catch (e) { break; } } // 91: le match peut se terminer avant la boucle
      joues++;
    }
    let final = db.prepare('SELECT * FROM tournoi WHERE id = ?').get(t.id);
    if (final.statut === 'en_cours') {
      // 91: plus aucun match jouable (ex: match lancé à la main resté bloqué, byes seuls...) -> fin forcée
      // coupe nette comme /api/admin/terminer ; champion = dernier gagnant connu (finale F d'abord)
      const dernier91 = db.prepare(`SELECT gagnant_id FROM match WHERE tournoi_id = ? AND gagnant_id IS NOT NULL
        ORDER BY CASE bracket WHEN 'F' THEN 2 WHEN 'WB' THEN 1 ELSE 0 END DESC, tour DESC, position ASC LIMIT 1`).get(t.id);
      couperTournoiNet(req, final, dernier91 ? dernier91.gagnant_id : null, 'tournoi_termine_simulation');
      final = db.prepare('SELECT * FROM tournoi WHERE id = ?').get(t.id);
    }
    logAuditReq(req, 'simulation_tournoi', `tournoi ${t.id}`, null, { matchs_joues: joues, statut: final.statut, champion_id: final.champion_id });
    majEtBroadcast();
    res.json({ ok: true, matchs_joues: joues, statut: final.statut, champion: final.champion_id ? M.pseudo(final.champion_id) : null });
  });

  router.get('/api/admin/comptes', requireAdmin, (req, res) => {
    const cid = req.club ? req.club.id : clubParDefaut().id;
    const tous = superAdminSoumis(req) && String(req.query.tous || '') === '1'; // 17h: vue plateforme explicite
    const where = tous ? '' : `
        WHERE c.club_id = ? OR EXISTS (SELECT 1 FROM compte_club cc WHERE cc.compte_id = c.id AND cc.club_id = ?)
           OR EXISTS (SELECT 1 FROM joueur j JOIN tournoi t ON t.id = j.tournoi_id WHERE j.compte_id = c.id AND t.club_id = ?)`; // 17f: comptes DU club + roles staff + 19b: comptes ayant un joueur inscrit dans un tournoi du club (club organisateur)
    const colTous = tous
      ? `,
             (SELECT cl.slug FROM club cl WHERE cl.id = c.club_id) club_slug,
             (SELECT group_concat(cl.slug || ':' || cc.role, ', ') FROM compte_club cc JOIN club cl ON cl.id = cc.club_id WHERE cc.compte_id = c.id) roles_clubs`
      : ''; // 17h: club d'origine + rôles club agrégés (« slug:role ») en vue tous-clubs
    const rows = db.prepare(`
      SELECT c.id, c.pseudo, c.email, c.role, c.actif, c.created_at,
             (SELECT COUNT(*) FROM session s WHERE s.compte_id = c.id) sessions,
             c.last_login_at,
             (SELECT COUNT(*) FROM joueur j WHERE j.compte_id = c.id) joueurs,
             (SELECT COUNT(*) FROM match m WHERE m.joueur1_id IN (SELECT id FROM joueur WHERE compte_id = c.id) OR m.joueur2_id IN (SELECT id FROM joueur WHERE compte_id = c.id)) matchs,
             (SELECT COUNT(*) FROM push_subscription ps WHERE ps.compte_id = c.id AND ps.club_id = ?) push_abonnements,
             c.club_id,
             (SELECT cc.role FROM compte_club cc WHERE cc.compte_id = c.id AND cc.club_id = ?) role_club${colTous},
             (SELECT group_concat(c2.pseudo, ', ') FROM ami a JOIN compte c2 ON c2.id = a.ami_compte_id WHERE a.compte_id = c.id) amis_comptes,
             (SELECT group_concat(p.pseudo, ', ') FROM ami_pseudo p WHERE p.compte_id = c.id) amis_pseudos
      FROM compte c${where}
      ORDER BY c.id DESC
    `).all(cid, cid, ...(tous ? [] : [cid, cid, cid])); // 19b: 3 parametres du where club (origine, roles, inscrits)
    // 17g: rôle club du contexte + autorisation de gérer les rôles (table de marque: sélecteur par compte)
    res.json({
      comptes: rows,
      club: req.club ? { id: req.club.id, slug: req.club.slug, nom: req.club.nom } : null,
      peut_gerer_roles: superAdminSoumis(req) || roleClubSession(req) === 'admin' || req.adminViaPin === 'club',
      tous, // 17h: la vue « tous les clubs » est-elle active (super-admin explicite uniquement)
    });
  });

  router.post('/api/admin/compte/:id/pseudo', requireAdmin, requireGestionCompte, (req, res) => {
    try {
      const id = Number(req.params.id);
      const c = db.prepare('SELECT id FROM compte WHERE id = ?').get(id);
      if (!c) return res.status(404).json({ error: 'Compte introuvable' });
      const p = comptes.setPseudoAdmin(id, req.body.pseudo);
      logAuditReq(req, 'compte_pseudo_change', `compte #${id} -> ${p}`, null, {});
      res.json({ ok: true, pseudo: p });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  router.post('/api/admin/compte/:id/role', requireAdmin, requireSuperAdmin, handlerRoleGlobal);

  router.post('/api/admin/compte/:id/password', requireAdmin, requireGestionCompte, (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!db.prepare('SELECT id FROM compte WHERE id = ?').get(id)) return res.status(404).json({ error: 'Compte introuvable' });
      comptes.setPasswordAdmin(id, req.body.password);
      logAuditReq(req, 'compte_mdp_change', `compte #${id}`, null, {});
      res.json({ ok: true });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  router.delete('/api/admin/compte/:id', requireAdmin, requireGestionCompte, requireConfirmPin, (req, res) => {
    const id = Number(req.params.id);
    const c = comptes.supprimerCompte(id);
    if (!c) return res.status(404).json({ error: 'Compte introuvable' });
    logAuditReq(req, 'compte_supprime', `compte ${c.pseudo}`, null, { id });
    res.json({ ok: true });
  });

  router.delete('/api/admin/audit', requireAdmin, requireConfirmPin, (req, res) => {
    const info = db.prepare('DELETE FROM audit_log WHERE club_id = ?').run(req.club.id); // vidage scopé au club
    logAuditReq(req, 'audit_purge', 'journal vidé', null, { supprimes: info.changes });
    res.json({ ok: true, supprimes: info.changes });
  });

  router.get('/api/admin/audit', requireAdmin, (req, res) => {
    // filtres optionnels: ?q= (texte dans action/cible/avant/apres) et ?action= (action exacte) — journal scopé au club courant
    const q = String(req.query.q || '').trim().slice(0, 80);
    const action = String(req.query.action || '').trim().slice(0, 60);
    let sql = `SELECT a.*, EXISTS(SELECT 1 FROM audit_snapshot s WHERE s.audit_id = a.id) AS has_snapshot FROM audit_log a`;
    const where = ['a.club_id = ?'], params = [req.club.id];
    if (q) { where.push('(a.action LIKE ? OR a.cible LIKE ? OR a.avant LIKE ? OR a.apres LIKE ?)'); const like = `%${q}%`; params.push(like, like, like, like); }
    if (action) { where.push('a.action = ?'); params.push(action); }
    sql += ' WHERE ' + where.join(' AND ');
    sql += ' ORDER BY a.id DESC LIMIT 500';
    res.json({ audit: db.prepare(sql).all(...params), q, action });
  });

  router.get('/api/admin/super', requireAdmin, (req, res) => {
    res.json({ super_admin: superAdminSoumis(req), via: req.adminVia });
  });

  router.post('/api/admin/club', requireAdmin, requireSuperAdmin, handlerCreateClub);

  router.get('/api/admin/clubs', requireAdmin, requireSuperAdmin, handlerListeClubs);

  router.put('/api/admin/club', requireAdmin, (req, res) => {
    const slugCible = req.body.slug != null ? String(req.body.slug).trim().toLowerCase() : null;
    let cible;
    if (slugCible) {
      cible = db.prepare('SELECT * FROM club WHERE slug = ? COLLATE NOCASE').get(slugCible);
      if (!cible) return res.status(404).json({ error: `Club inconnu « ${slugCible} »` });
      if (cible.id !== req.club.id && !superAdminSoumis(req)) {
        return res.status(403).json({ error: 'Modifier un autre club nécessite le code global ou un compte admin' });
      }
    } else cible = req.club;

    const maj = {};
    if ('nom' in req.body) {
      const nom = String(req.body.nom || '').trim().slice(0, 80);
      if (!nom) return res.status(400).json({ error: 'nom requis' });
      if (nom !== cible.nom) maj.nom = nom;
    }
    let pinChange = false;
    if ('pin' in req.body) {
      if (!/^\d{4,8}$/.test(String(req.body.pin))) return res.status(400).json({ error: 'PIN invalide (4 à 8 chiffres)' });
      const h = hashPin(req.body.pin);
      if (h !== cible.pin_hash) { maj.pin_hash = h; pinChange = true; }
    }
    if ('actif' in req.body) {
      const actif = !!req.body.actif;
      if (actif !== !!cible.actif) {
        if (!actif && cible.id === clubParDefaut().id) return res.status(400).json({ error: 'Le club par défaut ne peut pas être désactivé' });
        maj.actif = actif ? 1 : 0;
      }
    }
    if ('demo' in req.body) { // 84. mode démo (bac à sable) : réservé au super-admin, jamais un simple admin de club
      if (![true, false, 1, 0, '1', '0'].includes(req.body.demo)) return res.status(400).json({ error: 'demo invalide (0/1)' });
      if (!superAdminSoumis(req)) return res.status(403).json({ error: 'Le mode démo est réservé au super-admin (code global ou compte admin global)' });
      const dv = req.body.demo === true || req.body.demo === 1 || req.body.demo === '1';
      if (dv !== !!cible.demo) maj.demo = dv ? 1 : 0;
    }
    if ('quotas' in req.body) { // 37. quotas du club : réservé au super-admin, jamais un simple admin de club
      if (!superAdminSoumis(req)) return res.status(403).json({ error: 'Les quotas sont réservés au super-admin (code global ou compte admin global)' });
      const errQ37 = validerQuotas37(req.body.quotas);
      if (errQ37) return res.status(400).json({ error: errQ37 });
      maj.quotas_json = JSON.stringify(req.body.quotas);
    }
    // nom : libre pour l'admin du club ; PIN ou actif : geste sensible, code re-saisi exigé (sauf session admin)
    if ((pinChange || maj.actif !== undefined) && !estAdminSession(req) && roleClubSession(req) !== 'admin') {
      const rc = verifierPinAdmin(req, req.body.confirm_pin);
      if (rc.bloque) return res.status(429).json({ error: rc.message });
      if (!rc.ok) return res.status(401).json({ error: 'Code administrateur requis pour confirmer ce changement' });
    }
    if (!Object.keys(maj).length) {
      return res.json({ ok: true, club: { id: cible.id, slug: cible.slug, nom: cible.nom, actif: !!cible.actif, pin_propre: !!cible.pin_hash, demo: !!cible.demo, quotas: quotasClub(cible) } });
    }
    const sets = Object.keys(maj).map(k => `${k} = ?`).join(', ');
    db.prepare(`UPDATE club SET ${sets} WHERE id = ?`).run(...Object.values(maj), cible.id);
    const majRow37 = db.prepare('SELECT * FROM club WHERE id = ?').get(cible.id);
    logAuditReq(req, 'club_modifie', `club ${cible.slug}`, null, { changements: Object.keys(maj) }); // jamais le PIN lui-même
    res.json({ ok: true, club: { id: cible.id, slug: cible.slug, nom: maj.nom != null ? maj.nom : cible.nom, actif: maj.actif != null ? !!maj.actif : !!cible.actif, pin_propre: maj.pin_hash ? true : !!cible.pin_hash, demo: maj.demo != null ? !!maj.demo : !!cible.demo, quotas: quotasClub(majRow37) } });
  });

  router.post('/api/admin/club/demo/reset', requireAdmin, requireConfirmPin, (req, res) => {
    const c = req.club;
    if (!c.demo) return res.status(409).json({ error: 'Réservé aux clubs en mode démo (demo=1)' });
    const ids = db.prepare('SELECT id FROM tournoi WHERE club_id = ?').all(c.id).map(r => r.id);
    for (const id of ids) supprimerTournoiComplet(id);
    db.prepare('DELETE FROM actu WHERE club_id = ?').run(c.id);
    db.prepare('DELETE FROM usage_page WHERE club_id = ?').run(c.id);
    db.prepare('DELETE FROM usage_api WHERE club_id = ?').run(c.id);
    db.prepare('DELETE FROM audit_log WHERE club_id = ?').run(c.id); // purge AVANT de logger le reset
    logAuditReq(req, 'demo_reset', `club ${c.slug}`, { tournois: ids.length }, { demo: 1 });
    majEtBroadcast();
    res.json({ ok: true, supprimes: ids.length, ...etatGlobal(req) });
  });

  router.get('/api/admin/club/prefs', requireAdmin, (req, res) => {
    const slugCible = req.query.slug ? String(req.query.slug).trim().toLowerCase() : null;
    let cible = req.club;
    if (slugCible) {
      cible = db.prepare('SELECT * FROM club WHERE slug = ? COLLATE NOCASE').get(slugCible);
      if (!cible) return res.status(404).json({ error: `Club inconnu « ${slugCible} »` });
      if (cible.id !== req.club.id && !superAdminSoumis(req)) return res.status(403).json({ error: 'Voir la personnalisation d un autre club nécessite le code global ou un compte admin' });
    }
    res.json({ ok: true, slug: cible.slug, prefs: themeDuClub(cible), followers: db.prepare('SELECT COUNT(*) AS n FROM favori WHERE club_id = ?').get(cible.id).n }); // 172: seul le compteur agrégé de favoris est exposé au club (donnée privée des joueurs)
  });

  router.put('/api/admin/club/prefs', requireAdmin, (req, res) => {
    const slugCible = req.body.slug != null ? String(req.body.slug).trim().toLowerCase() : null;
    let cible = req.club;
    if (slugCible) {
      cible = db.prepare('SELECT * FROM club WHERE slug = ? COLLATE NOCASE').get(slugCible);
      if (!cible) return res.status(404).json({ error: `Club inconnu « ${slugCible} »` });
      if (cible.id !== req.club.id && !superAdminSoumis(req)) return res.status(403).json({ error: 'Modifier la personnalisation d un autre club nécessite le code global ou un compte admin' });
    }
    const prefs = themeDuClub(cible);
    if ('accent' in req.body) {
      const accent = String(req.body.accent || '').trim();
      if (!/^#[0-9a-fA-F]{6}$/.test(accent)) return res.status(400).json({ error: 'Couleur invalide (format #rrggbb)' });
      prefs.accent = accent;
    }
    if ('defaut_nom' in req.body) prefs.defaut_nom = String(req.body.defaut_nom || '').trim().slice(0, 80);
    if ('defaut_jour' in req.body) {
      if (req.body.defaut_jour === null || req.body.defaut_jour === '') prefs.defaut_jour = null;
      else {
        const j = Number(req.body.defaut_jour);
        if (!Number.isInteger(j) || j < 0 || j > 6) return res.status(400).json({ error: 'Jour invalide (0 = dimanche à 6 = samedi)' });
        prefs.defaut_jour = j;
      }
    }
    if ('defaut_heure' in req.body) {
      const h = String(req.body.defaut_heure || '').trim();
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(h)) return res.status(400).json({ error: 'Heure invalide (format HH:MM)' });
      prefs.defaut_heure = h;
    }
    if ('adresse' in req.body) prefs.adresse = String(req.body.adresse || '').trim().slice(0, 200); // 17j v2: adresse par défaut du club (0-200 caractères, '' l efface)
    if ('saison_debut' in req.body) { // 26b: début de saison du classement (MM-JJ, '' = retour au défaut 09-01)
      const sd26b = String(req.body.saison_debut || '').trim();
      if (sd26b !== '' && !saisonDebutValide26b(sd26b)) return res.status(400).json({ error: 'Début de saison invalide (format MM-JJ, ex 09-01, date réelle exigée)' });
      prefs.saison_debut = sd26b === '' ? '09-01' : sd26b;
    }
    if ('logo' in req.body) { // 17k: '' = aucun, /logos/<prédéfini>.svg ou data:image (png/jpeg/svg+xml) plafonnée
      const lg = String(req.body.logo || '').trim();
      if (!logoClubValide(lg)) { // 17k v5: la réponse 400 dit la cause réelle (envoyé vs attendu)
        if (lg.length > LOGO_TAILLE_MAX) return res.status(400).json({ error: 'Logo refusé : ' + lg.length + ' caractères reçus, ' + LOGO_TAILLE_MAX + ' maximum attendu.' });
        if (!lg.startsWith('/logos/')) return res.status(400).json({ error: 'Logo refusé : format non supporté, attendu /logos/<prédéfini>.svg ou data:image/png|jpeg|svg+xml en base64.' });
        return res.status(400).json({ error: 'Logo refusé : logo prédéfini inconnu (whitelist /logos/*.svg).' });
      }
      prefs.logo = lg;
    }
    if ('logo_mode' in req.body) { // 17k: switch logo d en-tête / filigrane / les deux
      if (!logoModeValide(String(req.body.logo_mode))) return res.status(400).json({ error: 'Mode d affichage du logo invalide (entete, filigrane ou les-deux)' });
      prefs.logo_mode = String(req.body.logo_mode);
    }
    if ('banniere' in req.body) { // 17n: '' = aucune, sinon data:image (png/jpeg/svg+xml) base64 plafonnée
      const bn = String(req.body.banniere || '').trim();
      if (!photoClubValide(bn)) { // même cause réelle que le logo (17k v5)
        if (bn.length > PHOTO_TAILLE_MAX) return res.status(400).json({ error: 'Banniere refusée : ' + bn.length + ' caractères reçus, ' + PHOTO_TAILLE_MAX + ' maximum attendu.' });
        return res.status(400).json({ error: 'Banniere refusée : format non supporté, attendu data:image/png|jpeg|svg+xml en base64 (ou vide pour retirer).' });
      }
      prefs.banniere = bn;
    }
    if ('tv_fond' in req.body) { // 17n: photo de fond de la TV, mêmes règles que la bannière
      const tf = String(req.body.tv_fond || '').trim();
      if (!photoClubValide(tf)) {
        if (tf.length > PHOTO_TAILLE_MAX) return res.status(400).json({ error: 'Photo de fond TV refusée : ' + tf.length + ' caractères reçus, ' + PHOTO_TAILLE_MAX + ' maximum attendu.' });
        return res.status(400).json({ error: 'Photo de fond TV refusée : format non supporté, attendu data:image/png|jpeg|svg+xml en base64 (ou vide pour retirer).' });
      }
      prefs.tv_fond = tf;
    }
    if ('icone' in req.body) { // 17o: icône 192 px de l écran d accueil du téléphone ('' = repli logo raster puis icône générique)
      const ic = String(req.body.icone || '').trim();
      if (!iconeClubValide17o(ic)) { // 17k v5: la réponse 400 dit la cause réelle (envoyé vs attendu)
        if (ic.length > ICONE_TAILLE_MAX) return res.status(400).json({ error: 'Icône refusée : ' + ic.length + ' caractères reçus, ' + ICONE_TAILLE_MAX + ' maximum attendu.' });
        return res.status(400).json({ error: 'Icône refusée : format non supporté, attendu data:image/png ou data:image/jpeg en base64 (ou vide pour retirer).' });
      }
      prefs.icone = ic;
    }
    if ('description' in req.body) prefs.description = String(req.body.description || '').trim().slice(0, 500); // 17n: présentation de la page Le club (0-500, '' l efface)
    if ('contact' in req.body) prefs.contact = String(req.body.contact || '').trim().slice(0, 200); // 17n: contact de la page Le club
    if ('lat' in req.body) { // 165: latitude du club ('' ou null efface) ; -90..90 sinon 400 (virgule acceptée)
      const sLat165 = String(req.body.lat == null ? '' : req.body.lat).trim();
      prefs.lat = sLat165 === '' ? null : Number(sLat165.replace(',', '.'));
      if (prefs.lat !== null && (!Number.isFinite(prefs.lat) || prefs.lat < -90 || prefs.lat > 90)) return res.status(400).json({ error: 'Latitude invalide (entre -90 et 90, ex 43.6047)' });
    }
    if ('lon' in req.body) { // 165: longitude du club ('' ou null efface) ; -180..180 sinon 400
      const sLon165 = String(req.body.lon == null ? '' : req.body.lon).trim();
      prefs.lon = sLon165 === '' ? null : Number(sLon165.replace(',', '.'));
      if (prefs.lon !== null && (!Number.isFinite(prefs.lon) || prefs.lon < -180 || prefs.lon > 180)) return res.status(400).json({ error: 'Longitude invalide (entre -180 et 180, ex 1.4442)' });
    }
    if ('partager_position' in req.body) prefs.partager_position = req.body.partager_position ? 1 : 0; // 165: opt-in — lat/lon ne sont publiées sur /api/clubs et /api/plateforme que si coché
    if ('font' in req.body) prefs.font = POLICES_DISPLAY_235.includes(String(req.body.font)) ? String(req.body.font) : 'bigshoulders'; // 235: police scoreboard (whitelist, défaut bigshoulders)
    db.prepare('UPDATE club SET theme_json = ? WHERE id = ?').run(JSON.stringify(prefs), cible.id);
    logAuditReq(req, 'club_prefs', `club ${cible.slug}`, null, { changements: Object.keys(req.body).filter(k => k !== 'slug') }); // couleurs et défauts, jamais de secret
    res.json({ ok: true, slug: cible.slug, prefs });
  });

  router.post('/api/admin/club/geocode', requireAdmin, async (req, res) => {
    const adresse = String((req.body && req.body.adresse) || '').trim().slice(0, 200);
    if (!adresse) return res.status(400).json({ error: 'Adresse vide — saisis l’adresse du club d’abord' });
    const provider = providerGeocode165();
    if (provider === 'off') return res.status(503).json({ error: 'Géocodage désactivé sur ce serveur (GEOCODE_PROVIDER=off)', provider });
    const clubId = req.club.id;
    const last165 = geocodeRate165.get(clubId) || 0;
    if (Date.now() - last165 < 1100) return res.status(429).json({ error: '1 géocodage par seconde max par club (politique du service), réessaie dans 1 s', provider });
    geocodeRate165.set(clubId, Date.now());
    if (geocodeRate165.size > 1000) geocodeRate165.clear();
    const out = await geocoder165(adresse, provider);
    if (out.status !== 200) return res.status(out.status).json({ error: out.error, provider });
    logAuditReq(req, 'club_geocode', `club ${req.club.slug}`, null, { adresse: adresse.slice(0, 80), lat: out.lat, lon: out.lon, provider }); // adresse déjà publique ; les coords ne deviennent publiques que via l'opt-in 165
    res.json({ ok: true, provider, lat: out.lat, lon: out.lon, label: out.label });
  });

  router.delete('/api/admin/dispo/:id', requireAdmin, requireConfirmPin, (req, res) => {
    const d = db.prepare('SELECT * FROM disponibilite WHERE id = ? AND club_id = ?').get(req.params.id, req.club.id);
    if (!d) return res.status(404).json({ error: 'Annonce introuvable' });
    db.prepare('DELETE FROM disponibilite WHERE id = ?').run(d.id);
    logAuditReq(req, 'dispo_suppr_admin', 'dispo ' + d.id, null, { pseudo: d.pseudo });
    res.json({ ok: true });
  });

  router.delete('/api/admin/fil/msg/:id', requireAdmin, requireConfirmPin, (req, res) => { // 197: modération admin du club
    const m = db.prepare('SELECT * FROM fil_msg WHERE id = ? AND club_id = ?').get(req.params.id, req.club.id);
    if (!m) return res.status(404).json({ error: 'Message introuvable' });
    db.prepare('DELETE FROM fil_msg WHERE id = ?').run(m.id);
    logAuditReq(req, 'fil_supprime_admin', 'fil_msg ' + m.id, null, { auteur: m.auteur_pseudo });
    majEtBroadcast();
    res.json({ ok: true });
  });

  router.post('/api/admin/club/actu', requireAdmin, (req, res) => {
    const texte = String(req.body.texte || '').trim();
    if (!texte || texte.length > 500) return res.status(400).json({ error: 'Actualité refusée : 1 à 500 caractères attendus.' });
    const epingle = req.body.epingle ? 1 : 0;
    const r27a = db.prepare('INSERT INTO actu (club_id, texte, epingle) VALUES (?, ?, ?)').run(req.club.id, texte, epingle);
    logAuditReq(req, 'club_actu', `actu ${r27a.lastInsertRowid}`, null, { texte: texte.slice(0, 80), epingle }); // 27a: texte tronqué a 80 dans le journal, jamais de secret
    res.json({ ok: true, actu: { id: Number(r27a.lastInsertRowid), texte, epingle } });
  });

  router.put('/api/admin/club/actu/:id', requireAdmin, (req, res) => {
    const actu27a = db.prepare('SELECT id, club_id FROM actu WHERE id = ?').get(Number(req.params.id) || 0);
    if (!actu27a || actu27a.club_id !== req.club.id) return res.status(404).json({ error: 'Actualité inconnue.' }); // 27a: isolation par club
    if ('texte' in req.body) {
      const texte = String(req.body.texte || '').trim();
      if (!texte || texte.length > 500) return res.status(400).json({ error: 'Actualité refusée : 1 à 500 caractères attendus.' });
      db.prepare('UPDATE actu SET texte = ? WHERE club_id = ? AND id = ?').run(texte, req.club.id, actu27a.id);
    }
    if ('epingle' in req.body) db.prepare('UPDATE actu SET epingle = ? WHERE club_id = ? AND id = ?').run(req.body.epingle ? 1 : 0, req.club.id, actu27a.id);
    logAuditReq(req, 'club_actu', `actu ${actu27a.id} (modifiée)`, null, { champs: Object.keys(req.body) }); // 27a
    res.json({ ok: true });
  });

  router.delete('/api/admin/club/actu/:id', requireAdmin, (req, res) => {
    const actu27a = db.prepare('SELECT id, club_id FROM actu WHERE id = ?').get(Number(req.params.id) || 0);
    if (!actu27a || actu27a.club_id !== req.club.id) return res.status(404).json({ error: 'Actualité inconnue.' }); // 27a: isolation par club
    db.prepare('DELETE FROM actu WHERE club_id = ? AND id = ?').run(req.club.id, actu27a.id);
    logAuditReq(req, 'club_actu', `actu ${actu27a.id} (supprimée)`, null, {}); // 27a: le texte lui-même n est JAMAIS journalisé entier, geste réversible (on recrée une actu)
    res.json({ ok: true });
  });

  router.delete('/api/admin/club', requireAdmin, requireSuperAdmin, requireConfirmPin, handlerSuppressionClub);

  router.get('/api/admin/club/comptes', requireAdmin, requireRoleClub, (req, res) => {
    const liens = db.prepare(`
      SELECT cc.compte_id, cc.role, cc.created_at, c.pseudo FROM compte_club cc
      JOIN compte c ON c.id = cc.compte_id
      WHERE cc.club_id = ? ORDER BY cc.id
    `).all(req.club.id);
    res.json({ comptes: liens });
  });

  router.put('/api/admin/club/compte', requireAdmin, requireRoleClub, (req, res) => {
    const pseudo = String(req.body.pseudo || '').trim().slice(0, 24);
    const role = req.body.role === 'operateur' ? 'operateur' : (req.body.role === 'admin' ? 'admin' : null);
    if (!pseudo) return res.status(400).json({ error: 'pseudo requis' });
    if (!role) return res.status(400).json({ error: 'Rôle invalide (admin ou operateur)' });
    // 17g: un acteur du club (code du club ou session admin du club) ne promeut QUE des comptes DU club;
    // le super-admin garde l attachement cross-club (staff multi-club, page clubs.html)
    const superSoumis = superAdminSoumis(req);
    const cible = db.prepare('SELECT id, pseudo FROM compte WHERE pseudo = ? COLLATE NOCASE').get(pseudo);
    // 19b: un acteur du club ne promeut qu'un compte PRÉSENT dans le club (comptePresentClub: club d origine,
    // rôle club, ou joueur inscrit à un tournoi du club, y compris le club organisateur d une inscription) ;
    // le super-admin garde l attachement cross-club (staff multi-club, page clubs.html)
    if (!cible || (!superSoumis && !comptePresentClub(req.club.id, cible.id))) return res.status(404).json({ error: superSoumis ? `Compte « ${pseudo} » introuvable` : `Compte « ${pseudo} » introuvable dans ce club` });
    if (!cible) return res.status(404).json({ error: superSoumis ? `Compte « ${pseudo} » introuvable` : `Compte « ${pseudo} » introuvable dans ce club` });
    const deja = db.prepare('SELECT id FROM compte_club WHERE compte_id = ? AND club_id = ?').get(cible.id, req.club.id);
    if (deja) db.prepare('UPDATE compte_club SET role = ? WHERE id = ?').run(role, deja.id);
    else db.prepare('INSERT INTO compte_club (compte_id, club_id, role) VALUES (?, ?, ?)').run(cible.id, req.club.id, role);
    logAuditReq(req, 'club_role', `club ${req.club.slug} : ${cible.pseudo}`, null, { role });
    res.json({ ok: true, compte_id: cible.id, pseudo: cible.pseudo, role });
  });

  router.delete('/api/admin/club/compte', requireAdmin, requireRoleClub, requireConfirmPin, (req, res) => {
    const compteId = Number(req.body.compte_id);
    if (!compteId) return res.status(400).json({ error: 'compte_id requis' });
    const info = db.prepare('DELETE FROM compte_club WHERE club_id = ? AND compte_id = ?').run(req.club.id, compteId);
    if (!info.changes) return res.status(404).json({ error: 'Ce compte n a pas de rôle sur ce club' });
    logAuditReq(req, 'club_role_retire', `club ${req.club.slug} : compte ${compteId}`, null, null);
    res.json({ ok: true });
  });

  router.get('/api/admin/base/export', requireAdmin, requireSuperAdmin, handlerExportBase);

  router.post('/api/admin/base/import', requireAdmin, requireConfirmPin, requireSuperAdmin, handlerImportBase);

  router.get('/api/admin/base/export-club', requireAdmin, (req, res) => {
    const tables = {}; let lignes = 0;
    for (const [nom, sql] of Object.entries(TABLES_CLUB)) { const rs = db.prepare(sql).all(req.club.id); tables[nom] = rs; lignes += rs.length; }
    const payload = { sauvegarde: 'ebpc-tournoi-billard-club', version: 1, genere_le: new Date().toISOString(),
      club: { id: req.club.id, slug: req.club.slug, nom: req.club.nom }, tables };
    logAuditReq(req, 'export_club', `club ${req.club.slug} : ${Object.keys(tables).length} tables / ${lignes} lignes`, null, { format: 1 });
    res.setHeader('Content-Disposition', `attachment; filename="club-${req.club.slug}-${payload.genere_le.slice(0, 19).replace(/[:T]/g, '-')}.json"`);
    res.json(payload);
  });

  router.post('/api/admin/base/import-club', requireAdmin, requireConfirmPin, (req, res) => {
    const err400 = (m) => res.status(400).json({ error: m });
    const p = req.body && req.body.payload && typeof req.body.payload === 'object' ? req.body.payload : req.body;
    if (!p || typeof p !== 'object' || Array.isArray(p) || p.sauvegarde !== 'ebpc-tournoi-billard-club' ||
        !p.tables || typeof p.tables !== 'object' || Array.isArray(p.tables)) return err400("Sauvegarde invalide (format: attend un export de /api/admin/base/export-club)");
    if (!p.club || typeof p.club !== 'object' || typeof p.club.slug !== 'string' || !p.club.slug) return err400('Sauvegarde invalide (club d origine absent)');
    if (p.club.slug.toLowerCase() !== String(req.club.slug).toLowerCase()) return err400(`Cette sauvegarde provient du club « ${p.club.slug} » : elle ne peut pas restaurer le club « ${req.club.slug} » (chaque club restaure uniquement ses propres données)`);
    const connues = Object.keys(TABLES_CLUB);
    for (const nom of Object.keys(p.tables)) if (!connues.includes(nom)) return err400(`Sauvegarde invalide (table ${nom} hors périmètre club : les comptes et les données de la plateforme ne sont jamais importables par un club)`);
    const cols = {}; for (const t of connues) cols[t] = new Set(db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name));
    const lignes = [];
    for (const nom of connues) {
      if (!Array.isArray(p.tables[nom])) return err400(`Sauvegarde invalide (${nom} doit être un tableau)`);
      for (const row of p.tables[nom]) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) return err400(`Sauvegarde invalide (${nom} : ligne invalide)`);
        for (const c of Object.keys(row)) if (!cols[nom].has(c)) return err400(`Sauvegarde invalide (${nom} : colonne inconnue ${c})`);
        lignes.push([nom, row]);
      }
    }
    // cohérence interne: chaque ligne reste STRICTEMENT dans le périmètre du club (aucune ligne d un autre club, aucune référence externe)
    const idsT = new Set(p.tables.tournoi.map(x => Number(x.id)));
    const idsM = new Set(p.tables.match.map(x => Number(x.id)));
    const idsJ = new Set(p.tables.joueur.map(x => Number(x.id)));
    const idsA = new Set(p.tables.audit_log.map(x => Number(x.id)));
    const dedans = (v, s) => s.has(Number(v));
    const absentOk = (v, s) => v === null || v === undefined || s.has(Number(v));
    for (const [nom, row] of lignes) {
      if (nom === 'tournoi' && (Number(row.club_id) !== req.club.id || !absentOk(row.champion_id, idsJ))) return err400(`Tournoi ${row.id} : n appartient pas au club courant (club_id ${row.club_id})`);
      if (['distance_round', 'joueur', 'table_billard', 'match'].includes(nom) && !dedans(row.tournoi_id, idsT)) return err400(`${nom} : tournoi ${row.tournoi_id} absent de la sauvegarde (référence incohérente)`);
      if (nom === 'match' && (!absentOk(row.joueur1_id, idsJ) || !absentOk(row.joueur2_id, idsJ) || !absentOk(row.gagnant_id, idsJ) || !absentOk(row.suivant_id, idsM) || !absentOk(row.perdant_id, idsM))) return err400(`Match ${row.id} : référence un joueur/match absent de la sauvegarde du club`);
      if (nom === 'match_event' && (!dedans(row.match_id, idsM) || !absentOk(row.joueur_id, idsJ))) return err400(`Event ${row.id} : référence un match/joueur absent de la sauvegarde du club`);
      if (nom === 'audit_log' && Number(row.club_id) !== req.club.id) return err400(`Journal ${row.id} : n appartient pas au club courant`);
      if (nom === 'audit_snapshot' && (Number(row.club_id) !== req.club.id || !dedans(row.audit_id, idsA))) return err400(`Snapshot ${row.id} : n appartient pas au journal du club courant`);
    }
    // ids déjà pris par des lignes N appartenant PAS au club (base divergente): refus AVANT toute écriture
    const CLUB_DE = {
      tournoi: 'SELECT club_id AS c FROM tournoi WHERE id = ?',
      joueur: 'SELECT t.club_id AS c FROM joueur r JOIN tournoi t ON t.id = r.tournoi_id WHERE r.id = ?',
      table_billard: 'SELECT t.club_id AS c FROM table_billard r JOIN tournoi t ON t.id = r.tournoi_id WHERE r.id = ?',
      match: 'SELECT t.club_id AS c FROM "match" r JOIN tournoi t ON t.id = r.tournoi_id WHERE r.id = ?',
      match_event: 'SELECT t.club_id AS c FROM match_event r JOIN "match" m ON m.id = r.match_id JOIN tournoi t ON t.id = m.tournoi_id WHERE r.id = ?',
      audit_log: 'SELECT club_id AS c FROM audit_log WHERE id = ?',
      audit_snapshot: 'SELECT club_id AS c FROM audit_snapshot WHERE id = ?',
    };
    for (const [nom, row] of lignes) {
      const exist = CLUB_DE[nom] ? db.prepare(CLUB_DE[nom]).get(Number(row.id)) : null;
      if (exist && exist.c !== req.club.id) return err400(`Sauvegarde incompatible : ${nom} ${row.id} existe déjà avec une autre origine (base divergente). Demandez une restauration de la base complète au super-admin.`);
    }
    const avant = {}; for (const t of connues) avant[t] = compterClub(t, req.club.id);
    db.pragma('foreign_keys = OFF'); // cf. import base: validation par foreign_key_check intégré (FK réactivées dans le finally)
    let txClub;
    try {
      txClub = db.transaction(() => {
        const SUPPR = {
          match_event: 'DELETE FROM match_event WHERE match_id IN (SELECT m.id FROM "match" m JOIN tournoi t ON t.id = m.tournoi_id WHERE t.club_id = ?)',
          match: 'DELETE FROM "match" WHERE tournoi_id IN (SELECT id FROM tournoi WHERE club_id = ?)',
          table_billard: 'DELETE FROM table_billard WHERE tournoi_id IN (SELECT id FROM tournoi WHERE club_id = ?)',
          distance_round: 'DELETE FROM distance_round WHERE tournoi_id IN (SELECT id FROM tournoi WHERE club_id = ?)',
          joueur: 'DELETE FROM joueur WHERE tournoi_id IN (SELECT id FROM tournoi WHERE club_id = ?)',
          audit_snapshot: 'DELETE FROM audit_snapshot WHERE club_id = ?',
          audit_log: 'DELETE FROM audit_log WHERE club_id = ?',
          tournoi: 'DELETE FROM tournoi WHERE club_id = ?',
        };
        // ordre enfants d'abord, tournoi en DERNIER: les suppressions ciblent les tournois du club par sous-requête,
        // le tournoi doit donc encore exister quand on purge ses lignes filles.
        const ORDRE_SUPPR = ['match_event', 'match', 'table_billard', 'distance_round', 'joueur', 'audit_snapshot', 'audit_log', 'tournoi'];
        for (const nom of ORDRE_SUPPR) db.prepare(SUPPR[nom]).run(req.club.id);
        for (const [nom, row] of lignes) {
          if (nom === 'tournoi') { row.categorie = normTxt187(row.categorie, 40); row.evenement = normTxt187(row.evenement, 80); } // 188: idem à l import club
          const cles = Object.keys(row);
          if (!cles.length) continue;
          db.prepare(`INSERT INTO ${nom} (${cles.map(c => `"${c}"`).join(', ')}) VALUES (${cles.map(() => '?').join(', ')})`).run(...cles.map(c => row[c]));
        }
        const vios = db.prepare('PRAGMA foreign_key_check').all();
        for (const [nom, row] of lignes) {
          if (nom === 'distance_round') continue; // pas de colonne id (PK tournoi_id+round): cohérence déjà validée ci-dessus
          if (vios.some(v => v.table === nom && Number(v.rowid) === Number(row.id))) { const e = new Error(`Sauvegarde invalide : ${nom} ${row.id} laisse une référence cassée`); e.status = 400; throw e; }
        }
      });
      txClub(); // toute erreur -> rollback intégral: le club garde ses données actuelles
    } finally {
      db.pragma('foreign_keys = ON'); // contraintes réactivées même en cas d erreur
    }
    const apres = {}; for (const t of connues) apres[t] = compterClub(t, req.club.id);
    logAuditReq(req, 'import_club', `club ${req.club.slug} : ${lignes.length} lignes restaurées sur ${connues.length} tables`, { tables: avant }, { tables: apres });
    majEtBroadcast();
    res.json({ ok: true, tables: apres, ...etatGlobal(req) });
  });

  return router;
};
