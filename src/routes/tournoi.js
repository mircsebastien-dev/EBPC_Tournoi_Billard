// 312. Routeur tournoi/joueurs/tirage (31 routes : /api/tournois*, /api/joueur*, /api/tirage,
// /api/admin/tournoi*, /api/admin/joueur*) extrait de server.js — AUCUN changement fonctionnel.
// Chemins complets conservés (montage à la racine, à la place de la 1re route tournoi dans server.js).
// db via le singleton ../db ; M/bracket/push en require directs ; le reste en deps explicites :
//   app.use(require('./routes/tournoi')({ MAX_TABLES, cleanPseudo, clubIdOf, compteAvecPseudo, idsMemeJoueur, joueurDuClub, mediane31, normTxt187, payloadTournoi, supprimerTournoiComplet, themeDuClub, tournoiCibleOuErreur19c, tournoiDuClub, ts31, distancesMap, etatGlobal, h2hPourMatchs, logAuditReq, majEtBroadcast, tournoiActif, vueMatch, vueTournoiComplet, vueTournoiListe, ipClient, ratePublic256, requireAdmin, requireConfirmPin }));
const express = require('express');
const crypto = require('crypto'); // même shadow que server.js (randomInt)
const { db, quotasClub } = require('../db');
const M = require('../matchs');
const bracket = require('../bracket');
const push = require('../push');

module.exports = function tournoiRoutes312({ MAX_TABLES, cleanPseudo, clubIdOf, compteAvecPseudo, idsMemeJoueur, joueurDuClub, mediane31, normTxt187, payloadTournoi, supprimerTournoiComplet, themeDuClub, tournoiCibleOuErreur19c, tournoiDuClub, ts31, distancesMap, etatGlobal, h2hPourMatchs, logAuditReq, majEtBroadcast, tournoiActif, vueMatch, vueTournoiComplet, vueTournoiListe, ipClient, ratePublic256, requireAdmin, requireConfirmPin, verifierRappelsVeille203 }) {
  const router = express.Router();

  router.get('/api/tournois', (req, res) => res.json({ tournois: vueTournoiListe(req.club.id) }));

  router.get('/api/tournois/:id', (req, res) => {
    const t = tournoiDuClub(req, req.params.id);
    if (!t) return res.status(404).json({ error: 'Tournoi introuvable' });
    const v = vueTournoiComplet(t, req.compte ? req.compte.id : null); // 197: mine sur fil_msgs
    v.h2h = h2hPourMatchs(req.club.id, v.matchs);   // fil sans tournoi actif : traces « belle / revanche » aussi sur les matchs terminés
    res.json({ tournoi: v });
  });

  router.post('/api/admin/tournoi', requireAdmin, (req, res) => {
    const { nom, regle, taille, format, dko_tours, tetes_de_serie, nb_tables, ajustement_auto, seuil_distance, distance_speciale, date_heure, lieu, evenement, categorie, rating_officiel, rating_min, validation_requise, score_protege, time_clock, time_clock_minutes } = req.body; // 259: score_protege (défaut API 0 = ouvert ; le formulaire envoie 1 par défaut)
    // 176 (ROADMAP 138): événement multi-catégories — une catégorie appartient à un événement (les deux sont libres, vides = tournoi autonome)
    const ev176 = normTxt187(evenement, 80); // 187
    const cat176 = normTxt187(categorie, 40);
    if (cat176 && !ev176) return res.status(400).json({ error: 'Une catégorie appartient à un événement : renseigne aussi le nom de l’événement (176)' });
    // 19c: PLUS DE VERROU « un tournoi est encore actif »: la création pendant un tournoi actif du
    // même club est permise (le blackball et l ultimate le même soir, chacun son tirage et ses tables)
    if (!['blackball', 'ultimate'].includes(regle)) return res.status(400).json({ error: 'Règle invalide' });
    if (![16, 32, 64, 128].includes(Number(taille))) return res.status(400).json({ error: 'Taille invalide (max)'});
    if (!['simple', 'double'].includes(format)) return res.status(400).json({ error: 'Format invalide' });
    const k = format === 'double' ? Math.min(3, Math.max(1, Number(dko_tours) || 1)) : 0;
    const seuil = ['jamais', 'quarts', 'demis', 'finale'].includes(seuil_distance) ? seuil_distance : 'jamais';
    const distSpe = [3, 4, 5, 6, 7, 8].includes(Number(distance_speciale)) ? Number(distance_speciale) : 3;
    const dateH = (typeof date_heure === 'string' && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(date_heure)) ? date_heure.replace('T', ' ').slice(0, 16) : bracket.prochainMardi20h();
    // 19d: zone de tables du tournoi (« 1-4 » ou « 1,3,5-8 », vide = toutes), stockée normalisée en numéros à virgule
    // 81. Tournoi consolante automatique (case à la création) : uniquement en épreuve simple
    // (le double KO a déjà son loser bracket), 1 à 3 tours du principal alimentent la consolante
    const consOn81 = req.body.consolante === true || req.body.consolante === 'true' || req.body.consolante === 1;
    let consTours81 = 0;
    if (consOn81) {
      if (format !== 'simple') return res.status(400).json({ error: 'Consolante disponible uniquement en épreuve simple (le double KO a déjà son loser bracket)' });
      consTours81 = Number(req.body.consolante_tours);
      if (![1, 2, 3].includes(consTours81)) return res.status(400).json({ error: 'consolante_tours invalide (1, 2 ou 3 tours)' });
      if (consTours81 > bracket.log2int(Number(taille)) - 1) return res.status(400).json({ error: `Trop de tours de consolante pour une taille de ${taille} (max ${bracket.log2int(Number(taille)) - 1})` });
    }
    const nbTables19d = Math.max(1, Number(nb_tables) || 8);
    // 202 (ROADMAP 101): ELO optionnel par tournoi (défaut = officiel) + seuil ELO min (0 = ouvert à tous)
    const rOff202 = rating_officiel === false ? 0 : 1;
    const rMin202 = Math.max(0, Math.min(3000, Math.floor(Number(rating_min) || 0)));
    const valReq204 = validation_requise === true ? 1 : 0; // 204 (#131): préinscriptions à valider par le club
    const tcOn298 = time_clock === true || time_clock === 'true' || time_clock === 1;
    const tcMin298 = tcOn298 ? Math.max(1, Math.min(480, Math.floor(Number(time_clock_minutes) || 60))) : 0; // 298 (#7): OFF par défaut ; si activé, défaut 60 min (1h), 1..480
    if (nbTables19d > MAX_TABLES) return res.status(400).json({ error: `Trop de tables : ${MAX_TABLES} max par tournoi (reçu ${nbTables19d})` }); // 118
    let zoneSave19d = null;
    if (req.body.zone_tables != null && typeof req.body.zone_tables !== 'string') {
      return res.status(400).json({ error: 'Zone de tables invalide (attendu : ex 1-4 ou 1,3)' });
    }
    if (typeof req.body.zone_tables === 'string' && req.body.zone_tables.trim()) {
      const numsZone19d = M.parserZone19d(req.body.zone_tables);
      if (numsZone19d === 'INVALIDE') return res.status(400).json({ error: 'Zone de tables invalide (attendu : ex 1-4 ou 1,3)' });
      if (!numsZone19d || numsZone19d.some(nz19d => nz19d > nbTables19d)) {
        return res.status(400).json({ error: `Zone hors des ${nbTables19d} tables de ce tournoi (ex : 1-${nbTables19d})` });
      }
      zoneSave19d = numsZone19d.join(',');
    }
    const q37 = quotasClub(req.club); // 37. quota de tournois actifs du club (0 = illimité)
    if (q37.tournois_actifs > 0) {
      const nActifs37 = db.prepare("SELECT COUNT(*) c FROM tournoi WHERE club_id = ? AND statut IN ('inscription', 'en_cours')").get(req.club.id).c;
      if (nActifs37 >= q37.tournois_actifs) return res.status(409).json({ error: `Quota de tournois actifs atteint pour ce club (${q37.tournois_actifs} max)`, quota: 'tournois_actifs', actifs: nActifs37, max: q37.tournois_actifs });
    }
    const th17j = themeDuClub(req.club); // 17j v2: repli sur l adresse par défaut du club si définie, sinon Le 147 (comportement d origine)
    const lieuT = (typeof lieu === 'string' && lieu.trim()) ? lieu.trim().slice(0, 200) : (th17j.adresse || 'Le 147, 12 Rue des Amidonniers 31000 Toulouse');
    const info = db.prepare(`
      INSERT INTO tournoi (club_id, nom, regle, taille, format, dko_tours, tetes_de_serie, nb_tables, ajustement_auto, seuil_distance, distance_speciale, date_heure, lieu, zone_tables, consolante_tours, evenement, categorie, rating_officiel, rating_min, validation_requise, score_protege, time_clock_minutes, statut)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'inscription')
    `).run(req.club.id, nom || ('Tournoi ' + req.club.nom), regle, Number(taille), format, k, tetes_de_serie ? 1 : 0, Math.max(1, Number(nb_tables) || 8), ajustement_auto === false ? 0 : 1, seuil, distSpe, dateH, lieuT, zoneSave19d, consTours81, ev176, cat176, rOff202, rMin202, valReq204, score_protege ? 1 : 0, tcMin298); // 259+298
    const t = db.prepare('SELECT * FROM tournoi WHERE id = ?').get(Number(info.lastInsertRowid));
    for (let i = 1; i <= t.nb_tables; i++) {
      db.prepare('INSERT INTO table_billard (tournoi_id, numero) VALUES (?, ?)').run(t.id, i);
    }
    const rounds = bracket.listeRounds(t.taille, t.format, t.dko_tours);
    const def = bracket.manchesDefaut(rounds, t.seuil_distance, t.distance_speciale);
    const ins = db.prepare('INSERT INTO distance_round (tournoi_id, round, manches) VALUES (?, ?, ?)');
    for (const r of rounds) ins.run(t.id, r.key, def[r.key]);
    logAuditReq(req, 'creation_tournoi', `tournoi ${t.id}`, null, req.body);
    // notif push à tous les abonnés : inscriptions ouvertes (switch de la table de marque, actif par défaut)
    if (req.body.notif_push !== false) {
      try {
        push.envoyerTous({
          title: '🎱 Nouveau tournoi — inscriptions ouvertes',
          body: `« ${t.nom} » · ${t.regle === 'blackball' ? 'Blackball' : 'Ultimate'} · ${t.taille} joueurs · ${dateH}`,
          url: '/',
          tag: 'tournoi-' + t.id,
        }, req.club.id, { // versions traduites pour les comptes selon leur langue (compte.lang)
          en: {
            title: '🎱 New tournament — registration open',
            body: `"${t.nom}" · ${t.regle === 'blackball' ? 'Blackball' : 'Ultimate'} · ${t.taille} players · ${dateH}`,
            url: '/',
            tag: 'tournoi-' + t.id,
          },
          es: {
            title: '🎱 Nuevo torneo — inscripciones abiertas',
            body: `« ${t.nom} » · ${t.regle === 'blackball' ? 'Blackball' : 'Ultimate'} · ${t.taille} jugadores · ${dateH}`,
            url: '/',
            tag: 'tournoi-' + t.id,
          },
          it: {
            title: '🎱 Nuovo torneo — iscrizioni aperte',
            body: `« ${t.nom} » · ${t.regle === 'blackball' ? 'Blackball' : 'Ultimate'} · ${t.taille} giocatori · ${dateH}`,
            url: '/',
            tag: 'tournoi-' + t.id,
          },
          de: {
            title: '🎱 Neues Turnier — Anmeldung offen',
            body: `« ${t.nom} » · ${t.regle === 'blackball' ? 'Blackball' : 'Ultimate'} · ${t.taille} Spieler · ${dateH}`,
            url: '/',
            tag: 'tournoi-' + t.id,
          },
        }).catch(() => {}); // push scopé au club courant
      } catch {}
    }
    majEtBroadcast();
    res.json({ ok: true, ...etatGlobal(req) });
  });

  router.delete('/api/admin/tournoi', requireAdmin, requireConfirmPin, (req, res) => {
    const tSup19c = tournoiCibleOuErreur19c(req, res); // 19c: suppression ciblée du tournoi actif CHOISI (pas seulement le plus grand id)
    if (!tSup19c) return;
    const id = tSup19c.id;
    const t = supprimerTournoiComplet(id);
    if (!t) return res.status(404).json({ error: 'Tournoi introuvable' });
    logAuditReq(req, 'suppression_tournoi', `tournoi ${id}`, { nom: t.nom, statut: t.statut, consolante_id: t.consolante_id || null }, null);
    majEtBroadcast();
    res.json({ ok: true });
  });

  router.delete('/api/admin/tournoi/:id', requireAdmin, requireConfirmPin, (req, res) => {
    const id = Number(req.params.id);
    const t = tournoiDuClub(req, id); // isolation multi-club: un autre club -> 404
    if (!t) return res.status(404).json({ error: 'Tournoi introuvable' });
    supprimerTournoiComplet(id);
    logAuditReq(req, 'suppression_tournoi', `tournoi ${id}`, { nom: t.nom, statut: t.statut, consolante_id: t.consolante_id || null }, null);
    majEtBroadcast();
    res.json({ ok: true });
  });

  router.put('/api/admin/tournoi', requireAdmin, (req, res) => {
    const t = tournoiCibleOuErreur19c(req, res); // 19c: édition ciblée (sans cible: un seul actif = origine, plusieurs = 409 explicite)
    if (!t) return;
    const enCours = t.statut === 'en_cours';
    if (t.statut !== 'inscription' && !enCours) return res.status(409).json({ error: 'Tournoi terminé, config verrouillée' });
    const { nom, tetes_de_serie, nb_tables, ajustement_auto, date_heure, lieu, rating_officiel, rating_min, validation_requise, score_protege, time_clock, time_clock_minutes } = req.body; // 259+298: score_protege et time_clock modifiables à tout moment (pas verrouillés)
    const setDate = (typeof date_heure === 'string' && date_heure.trim()) ? date_heure.trim().slice(0, 16) : t.date_heure;
    const setLieu = (typeof lieu === 'string') ? (lieu.trim() ? lieu.trim().slice(0, 200) : t.lieu) : t.lieu;
    // En cours : nom/têtes/ajustement verrouillés, mais nb_tables modifiable (ajout ou retrait de tables LIBRES)
    const nbCible = Math.max(1, Number(nb_tables) || t.nb_tables);
    if (nbCible > MAX_TABLES) return res.status(400).json({ error: `Trop de tables : ${MAX_TABLES} max par tournoi (reçu ${Number(nb_tables)})` }); // 118: plus de clamp silencieux à 20
    if (enCours && nbCible !== t.nb_tables) {
      const rows = db.prepare('SELECT id, numero FROM table_billard WHERE tournoi_id = ? ORDER BY numero').all(t.id);
      const occupees = new Set(db.prepare(`SELECT table_id FROM match WHERE tournoi_id = ? AND etat = 'en_cours' AND table_id IS NOT NULL`).all(t.id).map(r => r.table_id));
      let nbActuel = rows.length;
      if (nbCible < nbActuel) {
        // garder en priorité les tables OCCUPÉES (les matchs en cours y restent), retirer les libres de numéro décroissant
        const aRetirer = rows.filter(tb => !occupees.has(tb.id)).sort((a, b) => b.numero - a.numero).slice(0, nbActuel - nbCible);
        if (aRetirer.length < nbActuel - nbCible) {
          return res.status(409).json({ error: `Impossible de descendre à ${nbCible} table(s) : ${nbActuel - aRetirer.length - nbCible + aRetirer.length} table(s) occupée(s) par un match en cours` });
        }
        for (const tb of aRetirer) {
          // les matchs terminés sur cette table perdent juste l'info de table (FK), le match reste
          db.prepare(`UPDATE match SET table_id = NULL WHERE table_id = ? AND etat != 'en_cours'`).run(tb.id);
          db.prepare('DELETE FROM table_billard WHERE id = ?').run(tb.id);
        }
      } else {
        const existants = new Set(rows.map(r => r.numero));
        for (let i = 1; i <= nbCible; i++) {
          if (!existants.has(i)) db.prepare('INSERT INTO table_billard (tournoi_id, numero) VALUES (?, ?)').run(t.id, i);
        }
      }
    }
    // 19d: édition de la zone de tables (champ absent = inchangée, chaîne vide = zone retirée)
    // 81. consolante_tours modifiable en phase inscription uniquement (comme le reste de la config)
    let consEdit81 = t.consolante_tours;
    if (!enCours && req.body.consolante_tours !== undefined) {
      const n81 = Number(req.body.consolante_tours);
      if (![0, 1, 2, 3].includes(n81)) return res.status(400).json({ error: 'consolante_tours invalide (0, 1, 2 ou 3)' });
      if (n81 > 0 && t.format !== 'simple') return res.status(400).json({ error: 'Consolante uniquement en épreuve simple' });
      if (n81 > 0 && n81 > bracket.log2int(t.taille) - 1) return res.status(400).json({ error: 'Trop de tours de consolante pour cette taille' });
      consEdit81 = n81;
    }
    let zoneEdit19d;
    if (req.body.zone_tables == null) zoneEdit19d = t.zone_tables;
    else if (typeof req.body.zone_tables !== 'string') return res.status(400).json({ error: 'Zone de tables invalide (attendu : ex 1-4 ou 1,3)' });
    else if (!req.body.zone_tables.trim()) zoneEdit19d = null;
    else {
      const numsZone19d = M.parserZone19d(req.body.zone_tables);
      if (numsZone19d === 'INVALIDE') return res.status(400).json({ error: 'Zone de tables invalide (attendu : ex 1-4 ou 1,3)' });
      if (!numsZone19d || numsZone19d.some(nz19d => nz19d > nbCible)) {
        return res.status(400).json({ error: `Zone hors des ${nbCible} tables de ce tournoi (ex : 1-${nbCible})` });
      }
      zoneEdit19d = numsZone19d.join(',');
    }
    // 176 (ROADMAP 138): événement + catégorie modifiables en phase inscription uniquement (comme le nom)
    const evEdit176 = req.body.evenement === undefined ? t.evenement : normTxt187(req.body.evenement, 80); // 187
    const catEdit176 = req.body.categorie === undefined ? t.categorie : normTxt187(req.body.categorie, 40); // 187
    if (catEdit176 && !evEdit176) return res.status(400).json({ error: 'Une catégorie appartient à un événement : renseigne aussi le nom de l’événement (176)' });
    // 202 (ROADMAP 101): rating optionnel par tournoi — verrouillé en cours comme tetes_de_serie, champ absent = inchangé
    const rOffEdit202 = enCours ? t.rating_officiel : ('rating_officiel' in req.body ? (rating_officiel === false ? 0 : 1) : t.rating_officiel);
    const rMinEdit202 = enCours ? t.rating_min : ('rating_min' in req.body ? Math.max(0, Math.min(3000, Math.floor(Number(rating_min) || 0))) : t.rating_min);
    const valEdit204 = enCours ? t.validation_requise : ('validation_requise' in req.body ? (validation_requise === true ? 1 : 0) : t.validation_requise);
    const spEdit259 = 'score_protege' in req.body ? (req.body.score_protege ? 1 : 0) : t.score_protege; // 259: bascule à tout moment
    const tcEdit298 = ('time_clock' in req.body || 'time_clock_minutes' in req.body) // 298: modifiable à tout moment, même tournoi lancé (logué dans l'audit maj_tournoi)
      ? ((time_clock === false || Number(time_clock_minutes) === 0) ? 0 : Math.max(1, Math.min(480, Math.floor(Number(time_clock_minutes) || 60))))
      : t.time_clock_minutes;
    db.prepare('UPDATE tournoi SET nom = ?, tetes_de_serie = ?, nb_tables = ?, ajustement_auto = ?, date_heure = ?, lieu = ?, zone_tables = ?, consolante_tours = ?, categorie = ?, evenement = ?, rating_officiel = ?, rating_min = ?, validation_requise = ?, score_protege = ?, time_clock_minutes = ? WHERE id = ?')
      .run(enCours ? t.nom : (nom || t.nom), enCours ? t.tetes_de_serie : (tetes_de_serie ? 1 : 0), nbCible, enCours ? t.ajustement_auto : (ajustement_auto === false ? 0 : 1), setDate, setLieu, zoneEdit19d, consEdit81, enCours ? t.categorie : catEdit176, enCours ? t.evenement : evEdit176, rOffEdit202, rMinEdit202, valEdit204, spEdit259, tcEdit298, t.id);
    const t2 = db.prepare('SELECT * FROM tournoi WHERE id = ?').get(t.id);
    const existantes2 = db.prepare('SELECT numero FROM table_billard WHERE tournoi_id = ?').all(t.id).map(r => r.numero);
    // ne recréer des tables que si on a AUGMENTÉ (en phase inscriptions ou ajout en cours) — jamais après une réduction
    if (t2.nb_tables > existantes2.length) {
      for (let i = 1; i <= t2.nb_tables; i++) {
        if (!existantes2.includes(i)) db.prepare('INSERT INTO table_billard (tournoi_id, numero) VALUES (?, ?)').run(t.id, i);
      }
    }
    logAuditReq(req, 'maj_tournoi', `tournoi ${t.id}`, null, req.body);
    majEtBroadcast();
    res.json({ ok: true, ...etatGlobal(req) });
  });

  router.post('/api/admin/joueur', requireAdmin, (req, res) => {
    const t = tournoiCibleOuErreur19c(req, res, true); // 19c: inscription ciblée (sans cible: l unique ouvert aux inscriptions = origine, plusieurs = 409 explicite)
    if (!t) return;
    if (t.statut !== 'inscription') return res.status(409).json({ error: 'Inscriptions closes : le tournoi en cours n\'est pas terminé' });
    if (t.inscriptions_cloturees) return res.status(409).json({ error: 'Inscriptions clôturées — en attente du tirage au sort' }); // 128
    const pseudo = cleanPseudo(req.body.pseudo, 40);
    if (!pseudo) return res.status(400).json({ error: 'Pseudo requis' });
    const count = db.prepare(`SELECT COUNT(*) c FROM joueur WHERE tournoi_id = ? AND statut NOT IN ('demande','liste_attente')`).get(t.id).c; // 204: les places = hors demande/liste_attente
    if (count >= t.taille) return res.status(409).json({ error: `Tableau complet (${t.taille} joueurs max)` });
    const q37j = quotasClub(req.club); // 37. quota de joueurs du club, tous tournois confondus (0 = illimité)
    if (q37j.joueurs > 0) {
      const nJ37 = db.prepare('SELECT COUNT(*) c FROM joueur j JOIN tournoi t2 ON t2.id = j.tournoi_id WHERE t2.club_id = ?').get(req.club.id).c;
      if (nJ37 >= q37j.joueurs) return res.status(409).json({ error: `Quota de joueurs atteint pour ce club (${q37j.joueurs} max)`, quota: 'joueurs', joueurs: nJ37, max: q37j.joueurs });
    }
    let tds = null;
    if (t.tetes_de_serie && req.body.tete_de_serie != null && req.body.tete_de_serie !== '') {
      tds = Number(req.body.tete_de_serie);
    }
    // pseudo d'un compte = réservé: confirmation explicite requise (l'UI admin demande, puis renvoie confirme=true)
    const cReserve = compteAvecPseudo(pseudo); // 17u: réservé sur TOUTE la plateforme
    if (cReserve && !req.body.confirme) {
      return res.status(409).json({ error: `Un compte existe déjà avec le pseudo « ${pseudo} » — inscrire quand même ce joueur à la place du titulaire ?`, compte_pseudo: true });
    }
    try {
      const info = db.prepare('INSERT INTO joueur (tournoi_id, pseudo, tete_de_serie) VALUES (?, ?, ?)').run(t.id, pseudo, tds);
      // admin a confirmé: on rattache le joueur au compte (notifs « à toi de jouer » et amis fonctionnent)
      if (cReserve) db.prepare('UPDATE joueur SET compte_id = ? WHERE id = ?').run(cReserve.id, info.lastInsertRowid);
      logAuditReq(req, 'inscription', `joueur ${info.lastInsertRowid}`, null, { pseudo, tds, rattache_compte: cReserve ? cReserve.id : null });
      // push « inscription d'un ami » aux comptes qui ont ce compte en ami ou suivent ce pseudo (même comportement que /api/joueur et /api/tournoi/inscrire)
      try { push.notifierInscriptionAmi(cReserve ? cReserve.id : null, pseudo, t.nom, req.club.id); } catch (e) { console.error('[PUSH] notifierInscriptionAmi:', e.message); }
      majEtBroadcast();
      res.json({ ok: true, id: Number(info.lastInsertRowid) });
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'Pseudo déjà pris' });
      throw e;
    }
  });

  router.post('/api/admin/joueurs/simulation', requireAdmin, (req, res) => {
    const t = tournoiCibleOuErreur19c(req, res, true); // 19c: simulation ciblée sur le tournoi ouvert aux inscriptions
    if (!t) return;
    if (t.statut !== 'inscription') return res.status(409).json({ error: 'Inscriptions closes' });
    if (t.inscriptions_cloturees) return res.status(409).json({ error: 'Inscriptions clôturées — en attente du tirage au sort' }); // 128
    const count = Math.max(1, Math.min(128, Number(req.body.count) || 8));
    const prefix = String(req.body.prefix || 'Simu').replace(/[^\w\-]/g, '').slice(0, 20) || 'Simu';
    const deja = db.prepare('SELECT COUNT(*) c FROM joueur WHERE tournoi_id = ?').get(t.id).c;
    const places = t.taille - deja;
    if (places <= 0) return res.status(409).json({ error: 'Tableau déjà plein' });
    const n = Math.min(count, places);
    const ins = db.prepare('INSERT INTO joueur (tournoi_id, pseudo, statut) VALUES (?, ?, ?)');
    const crees = [];
    let k = 1;
    const existe = db.prepare('SELECT 1 FROM joueur WHERE tournoi_id = ? AND pseudo = ?');
    const existeCompte = db.prepare('SELECT 1 FROM compte WHERE pseudo = ? COLLATE NOCASE'); // pseudo d'un compte = réservé
    while (crees.length < n) {
      const pseudo = `${prefix}${String(k).padStart(2, '0')}`;
      if (!existe.get(t.id, pseudo) && !existeCompte.get(pseudo)) {
        const info = ins.run(t.id, pseudo, 'paye');
        crees.push({ id: Number(info.lastInsertRowid), pseudo });
      }
      k++;
      if (k > 999) break;
    }
    logAuditReq(req, 'simulation_joueurs', `tournoi ${t.id}`, null, { prefix, demandes: count, crees: crees.length, statut: 'paye' });
    majEtBroadcast();
    res.json({ ok: true, crees: crees.length, joueurs: crees });
  });

  router.post('/api/joueur', (req, res) => {
    if (!ratePublic256('joueur:' + ipClient(req), 60, 'JOUEUR')) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' }); // 256
    const t = tournoiCibleOuErreur19c(req, res, true); // 19c: l inscription rejoint le tournoi CHOISI (le sélecteur du bandeau l envoie), sinon l unique ouvert aux inscriptions
    if (!t) return;
    if (t.statut !== 'inscription') return res.status(409).json({ error: 'Inscriptions closes : le tournoi en cours n\'est pas terminé' });
    if (t.inscriptions_cloturees) return res.status(409).json({ error: 'Inscriptions clôturées — en attente du tirage au sort' }); // 128
    const errR202a = M.verifRatingMin202(t, null); // 202 (ROADMAP 101): tournoi à rating restreint = compte requis (anonyme refusé)
    if (errR202a) return res.status(409).json({ error: errR202a });
    const pseudo = cleanPseudo(req.body.pseudo, 40);
    if (!pseudo) return res.status(400).json({ error: 'Pseudo requis' });
    // compte connecté : l'inscription anonyme n'est pas proposée (l'accueil n'affiche plus le champ pseudo),
    // le joueur passe par son compte (bouton « M'inscrire » -> /api/tournoi/inscrire)
    if (req.compte) {
      return res.status(409).json({ error: 'Compte connecté : inscris-toi avec le bouton « M\'inscrire » de ton compte', compte_connecte: true });
    }
    // pseudo d'un compte = réservé (anti-usurpation): l'inscription anonyme est refusée, le titulaire doit se connecter
    if (compteAvecPseudo(pseudo)) { // 17u: réservé sur TOUTE la plateforme
      return res.status(409).json({ error: 'Ce pseudo appartient à un compte : connecte-toi pour t\'inscrire, ou choisis un autre pseudo', compte_pseudo: true });
    }
    const count = db.prepare(`SELECT COUNT(*) c FROM joueur WHERE tournoi_id = ? AND statut NOT IN ('demande','liste_attente')`).get(t.id).c; // 204: les places = hors demande/liste_attente
    const q37j = quotasClub(req.club); // 37. quota de joueurs du club, tous tournois confondus (0 = illimité)
    if (q37j.joueurs > 0) {
      const nJ37 = db.prepare('SELECT COUNT(*) c FROM joueur j JOIN tournoi t2 ON t2.id = j.tournoi_id WHERE t2.club_id = ?').get(req.club.id).c;
      if (nJ37 >= q37j.joueurs) return res.status(409).json({ error: `Quota de joueurs atteint pour ce club (${q37j.joueurs} max)`, quota: 'joueurs', joueurs: nJ37, max: q37j.joueurs });
    }
    try {
      // 204 (#8/#131): validation_requise -> 'demande' (à valider par le club) ; tableau plein -> 'liste_attente' au lieu de 409
      const statut204 = t.validation_requise ? 'demande' : (count >= t.taille ? 'liste_attente' : 'en_attente');
      const info = db.prepare('INSERT INTO joueur (tournoi_id, pseudo, statut) VALUES (?, ?, ?)').run(t.id, pseudo, statut204);
      logAuditReq(req, 'inscription_publique', `joueur ${info.lastInsertRowid}`, null, { pseudo });
      // push « inscription d'un ami » aux comptes qui suivent ce pseudo (ami sans compte)
      try { push.notifierInscriptionAmi(null, pseudo, t.nom, req.club.id); } catch (e) { console.error('[PUSH] notifierInscriptionAmi (pseudo):', e.message); }
      majEtBroadcast();
      res.json({ ok: true, id: Number(info.lastInsertRowid), pseudo, statut: statut204 }); // 204
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'Pseudo déjà pris' });
      throw e;
    }
  });

  router.delete('/api/admin/joueur/:id', requireAdmin, (req, res) => { // désinscription: pas de re-confirmation PIN (routine, phase inscription uniquement)
    const j = joueurDuClub(req, req.params.id);
    if (!j) return res.status(404).json({ error: 'Joueur introuvable' }); // 19c: le tournoi vient du JOUEUR, plus du tournoi actif unique
    const t = tournoiDuClub(req, j.tournoi_id);
    if (!t || t.statut === 'termine') return res.status(404).json({ error: 'Joueur introuvable' }); // joueur d un tournoi terminé: rien à désinscrire
    if (t.statut !== 'inscription') return res.status(409).json({ error: 'Tournoi lancé' });
    db.prepare('DELETE FROM joueur WHERE id = ?').run(j.id);
    M.promouvoirListeAttente204(t.id); // 204 (#8): promotion auto de la liste d'attente quand une place se libère
    logAuditReq(req, 'desinscription', `joueur ${j.id}`, { pseudo: j.pseudo }, null);
    majEtBroadcast();
    res.json({ ok: true });
  });

  router.put('/api/admin/joueur/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const j = joueurDuClub(req, id);
    if (!j) return res.status(404).json({ error: 'Joueur introuvable' });
    const pseudo = cleanPseudo(req.body.pseudo, 40);
    if (pseudo.length >= 2) {
      const pris = db.prepare('SELECT id FROM joueur WHERE tournoi_id = ? AND pseudo = ? COLLATE NOCASE AND id != ?').get(j.tournoi_id, pseudo, id);
      if (pris) return res.status(409).json({ error: 'Pseudo déjà pris dans ce tournoi' });
      // pseudo d'un compte = réservé (sauf si le joueur est déjà rattaché à CE compte: alignement de pseudo autorisé)
      const cReserve = compteAvecPseudo(pseudo); // 17u: réservé sur TOUTE la plateforme
      if (cReserve && cReserve.id !== j.compte_id) {
        return res.status(409).json({ error: `Le pseudo « ${pseudo} » appartient à un compte (pseudo réservé)`, compte_pseudo: true });
      }
      db.prepare('UPDATE joueur SET pseudo = ? WHERE id = ?').run(pseudo, id);
    }
    if (req.body.statut === 'paye' || req.body.statut === 'inscrit' || req.body.statut === 'absent') {
      db.prepare('UPDATE joueur SET statut = ? WHERE id = ?').run(req.body.statut, id);
    }
    logAuditReq(req, 'joueur_edite', `joueur #${id}`, j.tournoi_id, { pseudo });
    majEtBroadcast();
    res.json({ ok: true, joueur: db.prepare('SELECT * FROM joueur WHERE id = ?').get(id) });
  });

  router.post('/api/admin/joueur/:id/paiement', requireAdmin, (req, res) => {
    const j = joueurDuClub(req, req.params.id);
    if (!j) return res.status(404).json({ error: 'Joueur introuvable' }); // 19c: le tournoi vient du JOUEUR, plus du tournoi actif unique
    const t = tournoiDuClub(req, j.tournoi_id);
    if (!t || t.statut === 'termine') return res.status(404).json({ error: 'Joueur introuvable' });
    if (t.statut !== 'inscription') return res.status(409).json({ error: 'Tournoi lancé' });
    const nouveau = req.body.statut === 'paye' ? 'paye' : 'en_attente';
    db.prepare('UPDATE joueur SET statut = ? WHERE id = ?').run(nouveau, j.id);
    logAuditReq(req, 'paiement', `joueur ${j.id}`, { statut: j.statut }, { statut: nouveau, pseudo: j.pseudo });
    majEtBroadcast();
    res.json({ ok: true });
  });

  router.post('/api/admin/joueur/:id/remplace', requireAdmin, (req, res) => { // routine comme l édition du pseudo: pas de re-confirmation PIN
    const j23a = joueurDuClub(req, req.params.id);
    if (!j23a) return res.status(404).json({ error: 'Joueur introuvable' }); // 19c: le tournoi vient du JOUEUR, plus du tournoi actif unique
    const t = tournoiDuClub(req, j23a.tournoi_id);
    if (!t || t.statut === 'termine') return res.status(404).json({ error: 'Joueur introuvable' });
    if (t.statut !== 'en_cours') return res.status(409).json({ error: 'Phase inscriptions : retire le joueur et inscris le remplaçant' });
    const j = j23a;
    const joue = db.prepare("SELECT COUNT(*) c FROM match WHERE tournoi_id = ? AND (joueur1_id = ? OR joueur2_id = ?) AND joueur1_id IS NOT NULL AND joueur2_id IS NOT NULL AND etat IN ('en_cours', 'termine', 'forfait')").get(t.id, j.id, j.id).c; // matchs REELS: une qualification par bye (adversaire absent) n est pas un match joué
    if (joue > 0) return res.status(409).json({ error: `${j.pseudo} a déjà un match lancé ou terminé : impossible de remplacer` });
    const pseudo = cleanPseudo(req.body.pseudo, 40);
    if (!pseudo) return res.status(400).json({ error: 'Pseudo du remplaçant requis' });
    const pris = db.prepare('SELECT id FROM joueur WHERE tournoi_id = ? AND pseudo = ? COLLATE NOCASE AND id != ?').get(j.tournoi_id, pseudo, j.id);
    if (pris) return res.status(409).json({ error: 'Pseudo déjà pris dans ce tournoi' });
    // pseudo d un compte = réservé: confirmation explicite puis rattachement du remplaçant au compte (même mécanique que l ajout admin)
    const cReserve = compteAvecPseudo(pseudo); // 17u: réservé sur TOUTE la plateforme
    if (cReserve && cReserve.id !== j.compte_id && !req.body.confirme) {
      // exception implicite conservée: l alignement sur SON propre compte passe sans confirmation (même règle que l édition)
      return res.status(409).json({ error: `Le pseudo « ${pseudo} » appartient à un compte : remplacer quand même ?`, compte_pseudo: true });
    }
    const compte = cReserve ? cReserve.id : null; // le remplaçant devient titulaire du pseudo: les notifs et liens de compte suivent
    db.prepare('UPDATE joueur SET pseudo = ?, compte_id = ? WHERE id = ?').run(pseudo, compte, j.id);
    logAuditReq(req, 'joueur_remplace', `joueur ${j.id}`, { pseudo: j.pseudo, compte_id: j.compte_id }, { pseudo, compte_id: compte, statut: j.statut, tete_de_serie: j.tete_de_serie });
    // push « inscription d un ami » au titre du remplaçant (même comportement que l ajout admin)
    try { push.notifierInscriptionAmi(compte, pseudo, t.nom, req.club.id); } catch (e) { console.error('[PUSH] notifierInscriptionAmi:', e.message); }
    majEtBroadcast();
    res.json({ ok: true, joueur: db.prepare('SELECT * FROM joueur WHERE id = ?').get(j.id) });
  });

  router.post('/api/admin/tournoi/cloturer', requireAdmin, (req, res) => {
    const t = tournoiCibleOuErreur19c(req, res, true); // 19c: clôture ciblée sur le tournoi choisi
    if (!t) return;
    if (t.statut !== 'inscription') return res.status(409).json({ error: 'Clôture impossible : le tournoi n est pas en phase inscriptions' });
    if (t.inscriptions_cloturees) return res.status(409).json({ error: 'Inscriptions déjà clôturées' });
    db.prepare('UPDATE tournoi SET inscriptions_cloturees = 1 WHERE id = ?').run(t.id);
    logAuditReq(req, 'inscriptions_cloturees', `tournoi ${t.id}`, { inscriptions_cloturees: 0, nom: t.nom }, { inscriptions_cloturees: 1 });
    majEtBroadcast();
    res.json({ ok: true, inscriptions_cloturees: 1 });
  });

  router.post('/api/admin/tournoi/rouvrir', requireAdmin, (req, res) => {
    const t = tournoiCibleOuErreur19c(req, res, true); // 19c: réouverture ciblée sur le tournoi choisi, phase inscription uniquement
    if (!t) return;
    if (t.statut !== 'inscription') return res.status(409).json({ error: 'Réouverture impossible : le tirage est déjà lancé' });
    if (!t.inscriptions_cloturees) return res.status(409).json({ error: 'Inscriptions déjà ouvertes' });
    db.prepare('UPDATE tournoi SET inscriptions_cloturees = 0 WHERE id = ?').run(t.id);
    logAuditReq(req, 'inscriptions_rouvrires', `tournoi ${t.id}`, { inscriptions_cloturees: 1, nom: t.nom }, { inscriptions_cloturees: 0 });
    majEtBroadcast();
    res.json({ ok: true, inscriptions_cloturees: 0 });
  });

  router.post('/api/admin/tirage', requireAdmin, (req, res) => {
    const t = tournoiCibleOuErreur19c(req, res); // 19c: tirage ciblé sur le tournoi CHOISI
    if (!t) return;
    if (t.statut !== 'inscription') return res.status(409).json({ error: 'Tirage déjà effectué' });
    if (!t.inscriptions_cloturees) { // 128: le tirage clôt implicitement (comme avant), mais la colonne le trace désormais
      db.prepare('UPDATE tournoi SET inscriptions_cloturees = 1 WHERE id = ?').run(t.id);
      logAuditReq(req, 'inscriptions_cloturees', `tournoi ${t.id} (auto au tirage)`, { inscriptions_cloturees: 0 }, { inscriptions_cloturees: 1, nom: t.nom });
      t.inscriptions_cloturees = 1;
    }
    const joueurs = db.prepare(`SELECT * FROM joueur WHERE tournoi_id = ? AND statut = 'paye' ORDER BY id`).all(t.id);
    if (joueurs.length < 2) return res.status(400).json({ error: `Au moins 2 joueurs payés requis (actuellement ${joueurs.length})` });
    if (t.ajustement_auto) {
      const tailleEff = bracket.tailleAuto(joueurs.length, t.taille);
      if (tailleEff !== t.taille) {
        db.prepare('UPDATE tournoi SET taille = ? WHERE id = ?').run(tailleEff, t.id);
        db.prepare('DELETE FROM distance_round WHERE tournoi_id = ?').run(t.id);
        const rounds = bracket.listeRounds(tailleEff, t.format, t.dko_tours);
        const def = bracket.manchesDefaut(rounds, t.seuil_distance, t.distance_speciale);
        const ins = db.prepare('INSERT INTO distance_round (tournoi_id, round, manches) VALUES (?, ?, ?)');
        for (const rr of rounds) ins.run(t.id, rr.key, def[rr.key]);
        logAuditReq(req, 'ajustement_taille', `tournoi ${t.id}`, { taille_max: t.taille }, { taille_effective: tailleEff, nb_payes: joueurs.length });
        Object.assign(t, { taille: tailleEff });
      }
    }
    // 117. Tirage MANUEL : body.slots = [[j1, j2], ...] pour les matchs du 1er tour WB
    // (j = id d un joueur PAYÉ du tournoi, null/'' = blanc/bye). Validé ici, appliqué dans genererBracket.
    let slotsManuel117 = null;
    if (req.body && Array.isArray(req.body.slots)) {
      const attendu117 = t.taille / 2;
      if (!Number.isInteger(attendu117) || req.body.slots.length !== attendu117)
        return res.status(400).json({ error: `Tableau manuel : ${attendu117} match(s) attendus au 1er tour (taille ${t.taille}), ${req.body.slots.length} reçu(s)` });
      const idsPayes117 = new Set(joueurs.map(j => j.id));
      const vus117 = new Set();
      let nbReels117 = 0;
      slotsManuel117 = [];
      for (let i = 0; i < req.body.slots.length; i++) {
        const paire = req.body.slots[i];
        if (!Array.isArray(paire) || paire.length !== 2)
          return res.status(400).json({ error: `Tableau manuel : le match ${i + 1} doit être une paire [j1, j2]` });
        const a117 = paire[0] == null || paire[0] === '' ? null : Number(paire[0]);
        const b117 = paire[1] == null || paire[1] === '' ? null : Number(paire[1]);
        for (const [v117, s117] of [[a117, 1], [b117, 2]]) {
          if (v117 === null) continue;
          if (!Number.isInteger(v117) || !idsPayes117.has(v117))
            return res.status(400).json({ error: `Tableau manuel : match ${i + 1}, côté ${s117} — joueur inconnu ou non payé (${paire[s117 - 1]})` });
          if (vus117.has(v117))
            return res.status(400).json({ error: `Tableau manuel : le joueur #${v117} est placé deux fois` });
          vus117.add(v117); nbReels117++;
        }
        slotsManuel117.push([a117, b117]);
      }
      if (nbReels117 < 2)
        return res.status(400).json({ error: `Tableau manuel : au moins 2 joueurs réels requis (reçu ${nbReels117})` });
    }
    const manchesMap = distancesMap(t.id);
    // Tirage VRAIMENT aléatoire (crypto), pas Math.random prévisible
    const rngCrypto = () => crypto.randomInt(0, 2 ** 31) / 2 ** 31;
    // 202 (ROADMAP 101): seeding automatique par ELO au tirage quand « têtes de série » est actif et PAS de slots manuels (117) —
    // les N meilleurs ELO payés du tournoi deviennent graines 1..N (N = min(8, max(2, floor(nb/2)))), les autres NULL
    if (t.tetes_de_serie && !slotsManuel117) {
      const elos202 = db.prepare('SELECT j.id, COALESCE(c.elo, 1200) elo FROM joueur j LEFT JOIN compte c ON c.id = j.compte_id WHERE j.tournoi_id = ? AND j.statut = ? ORDER BY elo DESC, j.id').all(t.id, 'paye');
      const nbG202 = Math.min(8, Math.max(2, Math.floor(joueurs.length / 2)));
      const graines202 = elos202.slice(0, nbG202);
      db.prepare('UPDATE joueur SET tete_de_serie = NULL WHERE tournoi_id = ? AND statut = ?').run(t.id, 'paye');
      const upG202 = db.prepare('UPDATE joueur SET tete_de_serie = ? WHERE id = ?');
      graines202.forEach((g202, i202) => upG202.run(i202 + 1, g202.id));
      const mapG202 = new Map(graines202.map((g202, i202) => [g202.id, i202 + 1])); // aussi en mémoire pour genererBracket
      for (const j of joueurs) j.tete_de_serie = mapG202.has(j.id) ? mapG202.get(j.id) : null;
      logAuditReq(req, 'seeding_elo202', `tournoi ${t.id}`, null, { graines: graines202.map(g202 => g202.id), nb: nbG202 });
    }
    bracket.genererBracket(t, joueurs, manchesMap, rngCrypto, slotsManuel117);
    db.prepare(`UPDATE tournoi SET statut = 'en_cours' WHERE id = ?`).run(t.id);
    // 81. Consolante automatique : au tirage du principal, création du tournoi consolante
    // (même club, même règle/taille effective, format double k tours SANS WB : seuls les matchs LB+F
    // sont créés) + câblage des perdants des WB tours 1..k du principal vers les slots LB
    if (t.consolante_tours > 0) {
      const k81 = Math.min(t.consolante_tours, bracket.log2int(t.taille) - 1); // la taille auto peut avoir réduit
      if (k81 >= 1) {
        const infoC = db.prepare(`
          INSERT INTO tournoi (club_id, nom, regle, taille, format, dko_tours, tetes_de_serie, nb_tables, ajustement_auto, seuil_distance, distance_speciale, date_heure, lieu, statut, est_consolante, score_protege)
          VALUES (?, ?, ?, ?, 'double', ?, 0, ?, 0, 'jamais', 3, ?, ?, 'en_cours', 1, ?)
        `).run(req.club.id, `${t.nom} — Consolante`, t.regle, t.taille, k81, t.nb_tables, t.date_heure, t.lieu, t.score_protege || 0); // 259: la consolante hérite de la protection
        const tC = db.prepare('SELECT * FROM tournoi WHERE id = ?').get(Number(infoC.lastInsertRowid));
        for (let i = 1; i <= tC.nb_tables; i++) db.prepare('INSERT INTO table_billard (tournoi_id, numero) VALUES (?, ?)').run(tC.id, i);
        const roundsC = bracket.listeRoundsConsolante(tC.taille, k81); // LB + F redimensionné (pas de WB)
        const defC = bracket.manchesDefaut(roundsC, 'jamais', 3);
        const insC = db.prepare('INSERT INTO distance_round (tournoi_id, round, manches) VALUES (?, ?, ?)');
        for (const r of roundsC) insC.run(tC.id, r.key, defC[r.key]);
        bracket.genererBracketConsolante(t, tC, distancesMap(tC.id));
        db.prepare('UPDATE tournoi SET consolante_id = ? WHERE id = ?').run(tC.id, t.id);
        logAuditReq(req, 'consolante_creee', `tournoi ${t.id} -> consolante ${tC.id} (${k81} tour(s))`, null, { nom: tC.nom, taille: tC.taille, dko_tours: k81, club_id: tC.club_id });
      }
    }
    logAuditReq(req, 'tirage', `tournoi ${t.id}`, { nb_joueurs: joueurs.length, mode: slotsManuel117 ? 'manuel' : 'aleatoire', nb_blancs: slotsManuel117 ? slotsManuel117.flat().filter(x => x == null).length : undefined }, null); // 117: mode manuel tracé
    majEtBroadcast();
    res.json({ ok: true, ...etatGlobal(req) });
  });

  router.post('/api/admin/tournoi/rappel-inscriptions', requireAdmin, async (req, res) => {
    const t = tournoiCibleOuErreur19c(req, res, true); // 19c: rappel ciblé sur le tournoi ouvert aux inscriptions
    if (!t) return;
    if (t.statut !== 'inscription') return res.status(409).json({ error: 'Les inscriptions ne sont pas ouvertes (tirage déjà effectué)' });
    const inscrits = db.prepare('SELECT COUNT(*) AS c FROM joueur WHERE tournoi_id = ?').get(t.id).c;
    const dateH = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(t.date_heure || '') ? t.date_heure.replace('T', ' ').slice(0, 16) : bracket.prochainMardi20h();
    const envoyes = await push.envoyerTous({
      title: '🎱 Rappel — inscriptions ouvertes',
      body: `« ${t.nom} » · ${inscrits}/${t.taille} inscrits · ${dateH}`,
      url: '/',
      tag: 'tournoi-' + t.id, // même tag que la notif de création : le rappel remplace la précédente au lieu de s'empiler
    }, req.club.id, { // versions traduites pour les comptes selon leur langue (compte.lang)
      en: {
        title: '🎱 Reminder — registration open',
        body: `"${t.nom}" · ${inscrits}/${t.taille} signed up · ${dateH}`,
        url: '/',
        tag: 'tournoi-' + t.id, // même tag que la notif de création : le rappel remplace la précédente au lieu de s'empiler
      },
      es: {
        title: '🎱 Recordatorio — inscripciones abiertas',
        body: `« ${t.nom} » · ${inscrits}/${t.taille} inscritos · ${dateH}`,
        url: '/',
        tag: 'tournoi-' + t.id,
      },
      it: {
        title: '🎱 Promemoria — iscrizioni aperte',
        body: `« ${t.nom} » · ${inscrits}/${t.taille} iscritti · ${dateH}`,
        url: '/',
        tag: 'tournoi-' + t.id,
      },
      de: {
        title: '🎱 Erinnerung — Anmeldung offen',
        body: `« ${t.nom} » · ${inscrits}/${t.taille} eingeschrieben · ${dateH}`,
        url: '/',
        tag: 'tournoi-' + t.id,
      },
    }).catch(() => 0);
    logAuditReq(req, 'rappel_inscriptions', `tournoi ${t.id}`, null, { envoyes });
    res.json({ ok: true, envoyes });
  });

  router.post('/api/admin/tournoi/rappel-paiement', requireAdmin, async (req, res) => {
    const t = tournoiCibleOuErreur19c(req, res); // 19c: cible tournoi_id explicite si plusieurs actifs (sinon l unique actif, 404 si aucun)
    if (!t) return;
    if (t.statut !== 'inscription') return res.status(409).json({ error: 'Rappel de paiement uniquement en phase inscriptions (avant le tirage)' });
    const nonPayes = db.prepare(`SELECT id, pseudo, compte_id FROM joueur WHERE tournoi_id = ? AND statut != 'paye' ORDER BY id`).all(t.id);
    let envoyes = 0;
    for (const j of nonPayes) {
      if (!j.compte_id) continue; // pas de compte -> pas de push possible
      try { envoyes += await push.notifierRappelPaiement(j.compte_id, t.nom, t.id, req.club.id); } catch (e) { console.error('[PUSH] rappelPaiement:', e.message); }
    }
    logAuditReq(req, 'rappel_paiement', `tournoi ${t.id}`, { non_payes: nonPayes.length, sans_compte: nonPayes.filter(j => !j.compte_id).length }, { envoyes });
    res.json({ ok: true, non_payes: nonPayes.length, envoyes });
  });

  router.post('/api/tournoi/rsvp', (req, res) => {
    if (!ratePublic256('rsvp:' + ipClient(req), 30, 'RSVP')) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' }); // 256
    const t = tournoiCibleOuErreur19c(req, res); // 19c: tournoi choisi (sélecteur du bandeau), sinon l'unique actif
    if (!t) return;
    if (t.statut !== 'inscription') return res.status(409).json({ error: 'Le RSVP se fait avant le tirage (tournoi lancé)' });
    const rsvp203 = req.body.rsvp === 'participe' || req.body.rsvp === 'absent' ? req.body.rsvp : (req.body.rsvp == null || req.body.rsvp === '' ? null : undefined);
    if (rsvp203 === undefined) return res.status(400).json({ error: 'RSVP invalide (participe ou absent)' });
    let j203 = null;
    if (req.compte) {
      j203 = db.prepare('SELECT * FROM joueur WHERE tournoi_id = ? AND compte_id = ?').get(t.id, req.compte.id);
      if (!j203) return res.status(404).json({ error: 'Inscris-toi d’abord pour répondre (RSVP)' });
    } else {
      const p203 = cleanPseudo(req.body.pseudo, 40);
      if (!p203) return res.status(400).json({ error: 'Pseudo requis (non connecté)' });
      j203 = db.prepare('SELECT * FROM joueur WHERE tournoi_id = ? AND compte_id IS NULL AND pseudo = ? COLLATE NOCASE').get(t.id, p203);
      if (!j203) return res.status(404).json({ error: 'Aucun inscrit anonyme avec ce pseudo dans ce tournoi' });
    }
    db.prepare('UPDATE joueur SET rsvp = ? WHERE id = ?').run(rsvp203, j203.id);
    logAuditReq(req, 'rsvp', `joueur ${j203.id}`, { rsvp: j203.rsvp }, { rsvp: rsvp203, pseudo: j203.pseudo });
    majEtBroadcast();
    res.json({ ok: true, rsvp: rsvp203 });
  });

  router.post('/api/admin/joueur/:id/rsvp', requireAdmin, (req, res) => {
    const j = joueurDuClub(req, req.params.id);
    if (!j) return res.status(404).json({ error: 'Joueur introuvable' });
    const t = tournoiDuClub(req, j.tournoi_id);
    if (!t || t.statut === 'termine') return res.status(404).json({ error: 'Joueur introuvable' });
    const rsvp203 = req.body.rsvp === 'participe' || req.body.rsvp === 'absent' ? req.body.rsvp : (req.body.rsvp == null || req.body.rsvp === '' ? null : undefined);
    if (rsvp203 === undefined) return res.status(400).json({ error: 'RSVP invalide (participe, absent ou vide)' });
    db.prepare('UPDATE joueur SET rsvp = ? WHERE id = ?').run(rsvp203, j.id);
    logAuditReq(req, 'rsvp_admin', `joueur ${j.id}`, { rsvp: j.rsvp }, { rsvp: rsvp203, pseudo: j.pseudo });
    majEtBroadcast();
    res.json({ ok: true, rsvp: rsvp203 });
  });

  router.post('/api/admin/joueur/:id/valider', requireAdmin, (req, res) => {
    const j = joueurDuClub(req, req.params.id);
    if (!j) return res.status(404).json({ error: 'Joueur introuvable' });
    const t = tournoiDuClub(req, j.tournoi_id);
    if (!t || t.statut === 'termine') return res.status(404).json({ error: 'Joueur introuvable' });
    if (t.statut !== 'inscription') return res.status(409).json({ error: 'Tournoi lancé' });
    if (j.statut !== 'demande') return res.status(409).json({ error: 'Seule une préinscription (demande) peut être validée' });
    const places = db.prepare(`SELECT COUNT(*) c FROM joueur WHERE tournoi_id = ? AND statut NOT IN ('demande','liste_attente')`).get(t.id).c;
    const nouveau = places >= t.taille ? 'liste_attente' : 'en_attente';
    db.prepare('UPDATE joueur SET statut = ? WHERE id = ?').run(nouveau, j.id);
    logAuditReq(req, 'validation_joueur', `joueur ${j.id}`, { statut: j.statut }, { statut: nouveau, pseudo: j.pseudo });
    if (j.compte_id && nouveau === 'en_attente') { try { push.notifierStatutInscription204(j.compte_id, t.nom, t.id, 'validee', req.club.id).catch(() => {}); } catch {} }
    majEtBroadcast();
    res.json({ ok: true, statut: nouveau });
  });

  router.post('/api/admin/tournoi/rappel-veille', requireAdmin, async (req, res) => {
    const r203 = await verifierRappelsVeille203();
    res.json({ ok: true, ...r203 });
  });

  router.post('/api/admin/tournoi/rollback', requireAdmin, requireConfirmPin, (req, res) => {
    const auditId = Number(req.body.audit_id);
    const snap = db.prepare('SELECT * FROM audit_snapshot WHERE audit_id = ?').get(auditId);
    if (!snap) return res.status(404).json({ error: 'Aucun snapshot pour cet événement' });
    // FIX 164 (19c): on restaure le tournoi DU SNAPSHOT (et plus "le" tournoi actif = plus grand id) :
    // avec plusieurs tournois actifs, tournoiActif pouvait viser un autre tournoi -> restauration "ok"
    // mais appliquée au mauvais tournoi, le tournoi lancé restait en cours inchangé.
    const tSnap = db.prepare('SELECT * FROM tournoi WHERE id = ?').get(snap.tournoi_id);
    if (!tSnap || clubIdOf(tSnap) !== req.club.id) return res.status(404).json({ error: 'Snapshot inconnu dans ce club' });
    if (!['inscription', 'en_cours'].includes(tSnap.statut)) {
      return res.status(409).json({ error: 'Ce tournoi est terminé : restauration impossible' });
    }
    const data = JSON.parse(snap.payload);
    const tid = snap.tournoi_id;
    const reinsert = (table, rows) => {
      if (!rows || !rows.length) return;
      const cols = Object.keys(rows[0]);
      const ins = db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
      for (const r of rows) ins.run(...cols.map(c => r[c]));
    };
    // transaction atomique : tout ou rien, ordre des FK respecté
    const tx = db.transaction(() => {
      db.pragma('defer_foreign_keys = ON'); // match.suivant_id/perdant_id sont des auto-références: vérifiées au COMMIT
      db.prepare('DELETE FROM match_event WHERE match_id IN (SELECT id FROM match WHERE tournoi_id = ?)').run(tid);
      db.prepare('DELETE FROM match WHERE tournoi_id = ?').run(tid);
      db.prepare('DELETE FROM distance_round WHERE tournoi_id = ?').run(tid);
      db.prepare('DELETE FROM table_billard WHERE tournoi_id = ?').run(tid);
      db.prepare('DELETE FROM joueur WHERE tournoi_id = ?').run(tid);
      db.prepare('DELETE FROM tournoi WHERE id = ?').run(tid);
      reinsert('tournoi', [data.tournoi]);
      reinsert('joueur', data.joueurs);
      reinsert('table_billard', data.tables);
      reinsert('distance_round', data.distances);
      reinsert('match', data.matchs);
      reinsert('match_event', data.events);
    });
    tx();
    logAuditReq(req, 'rollback', `tournoi ${tid} restauré à l'événement #${auditId}`, null, { audit_id: auditId, taken_at: snap.taken_at });
    majEtBroadcast();
    res.json({ ok: true, ...etatGlobal(req) });
  });

  router.get('/api/admin/tournoi/export', requireAdmin, (req, res) => {
    const t = req.query.id ? tournoiDuClub(req, req.query.id) : tournoiActif(req.club.id); // isolation club
    if (!t) return res.status(404).json({ error: 'Tournoi introuvable (ou aucun tournoi actif)' });
    res.setHeader('Content-Disposition', `attachment; filename="tournoi-${t.id}-${String(t.nom).replace(/[^\w-]+/g, '_')}.json"`);
    res.json(payloadTournoi(t.id));
  });

  router.get('/api/admin/tournoi/usage', requireAdmin, (req, res) => {
    let t31;
    if (req.query.tournoi_id != null) {
      t31 = tournoiDuClub(req, req.query.tournoi_id); // isolation club : jamais le tournoi d un autre club
      if (!t31) return res.status(404).json({ error: 'Tournoi introuvable dans ce club' });
    } else {
      t31 = tournoiActif(req.club.id) || db.prepare('SELECT * FROM tournoi WHERE club_id = ? ORDER BY id DESC LIMIT 1').get(req.club.id) || null;
    }
    if (!t31) return res.json({ usage: null });
    const pages31 = db.prepare('SELECT page, compte_id, created_at FROM usage_page WHERE tournoi_id = ?').all(t31.id);
    const compteParPage31 = new Map();
    for (const p of pages31) compteParPage31.set(p.page, (compteParPage31.get(p.page) || 0) + 1);
    const dates31 = pages31.map((p) => p.created_at).sort();
    const identifiees31 = pages31.filter((p) => p.compte_id != null).length;
    const joueurs31 = db.prepare('SELECT id, compte_id FROM joueur WHERE tournoi_id = ?').all(t31.id);
    const comptesVus31 = new Set(pages31.filter((p) => p.compte_id != null).map((p) => p.compte_id));
    const avecCompte31 = joueurs31.filter((j) => j.compte_id != null);
    // adoption : joueurs inscrits dont le COMPTE a consulté au moins une page pendant le tournoi
    const ontOuvert31 = avecCompte31.filter((j) => comptesVus31.has(j.compte_id));
    // persistance : sorti = dernier match terminé du joueur PERDU ; revenu = une page consultée après
    const matchs31 = db.prepare("SELECT joueur1_id, joueur2_id, gagnant_id, ended_at FROM match WHERE tournoi_id = ? AND etat IN ('termine','forfait') AND gagnant_id IS NOT NULL AND ended_at IS NOT NULL").all(t31.id);
    const dernier31 = new Map(); // joueur_id -> { ts, perdu } du match le plus récent
    for (const m of matchs31) {
      for (const jid of [m.joueur1_id, m.joueur2_id]) {
        if (jid == null) continue;
        const ts = ts31(m.ended_at);
        const cur = dernier31.get(jid);
        if (ts != null && (!cur || ts > cur.ts)) dernier31.set(jid, { ts, perdu: m.gagnant_id !== jid });
      }
    }
    const joueursIndex31 = new Map(joueurs31.map((j) => [j.id, j]));
    const elimines31 = [...dernier31.entries()].filter(([, v]) => v.perdu).map(([jid, v]) => ({ jid, ts: v.ts }));
    const eliminesCompte31 = elimines31.filter((e) => joueursIndex31.get(e.jid) && joueursIndex31.get(e.jid).compte_id != null);
    const pagesParCompte31 = new Map();
    for (const p of pages31) {
      if (p.compte_id == null) continue;
      const ts = ts31(p.created_at);
      if (ts == null) continue;
      if (!pagesParCompte31.has(p.compte_id)) pagesParCompte31.set(p.compte_id, []);
      pagesParCompte31.get(p.compte_id).push(ts);
    }
    const revenus31 = eliminesCompte31.filter((e) => (pagesParCompte31.get(joueursIndex31.get(e.jid).compte_id) || []).some((ts) => ts != null && ts > e.ts));
    // réactivité : pour chaque manche saisie, délai jusqu à la prochaine consultation du tournoi
    const manches31 = db.prepare("SELECT created_at FROM match_event WHERE type = 'manche' AND match_id IN (SELECT id FROM match WHERE tournoi_id = ?) ORDER BY created_at").all(t31.id)
      .map((e) => ts31(e.created_at)).filter((v) => v != null);
    const pagesTs31 = pages31.map((p) => ts31(p.created_at)).filter((v) => v != null).sort((a, b) => a - b);
    const delais31 = [];
    for (const ev of manches31) {
      let lo = 0, hi = pagesTs31.length; // première consultation STRICTEMENT après la manche
      while (lo < hi) { const mid = (lo + hi) >> 1; if (pagesTs31[mid] > ev) hi = mid; else lo = mid + 1; }
      if (lo < pagesTs31.length) delais31.push(pagesTs31[lo] - ev);
    }
    // santé d usage : relevés usage_api du tournoi (échantillons + toutes les erreurs)
    const sante31 = db.prepare('SELECT code, ms FROM usage_api WHERE tournoi_id = ?').all(t31.id);
    const requetes31 = sante31.length;
    const erreurs31 = sante31.filter((r) => r.code >= 400).length;
    res.json({ usage: {
      tournoi: { id: t31.id, nom: t31.nom, statut: t31.statut },
      fenetre: dates31.length ? { du: dates31[0], au: dates31[dates31.length - 1] } : null,
      pages: { total: pages31.length, identifiees: identifiees31, anonymes: pages31.length - identifiees31 },
      par_page: [...compteParPage31.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([page, n]) => ({ page, n })),
      adoption: {
        inscrits: joueurs31.length,
        avec_compte: avecCompte31.length,
        ont_ouvert: ontOuvert31.length,
        taux: avecCompte31.length ? Math.round((ontOuvert31.length * 100) / avecCompte31.length) : null,
      },
      persistance: {
        elimines: elimines31.length,
        elimines_avec_compte: eliminesCompte31.length,
        revenus: revenus31.length,
        taux: eliminesCompte31.length ? Math.round((revenus31.length * 100) / eliminesCompte31.length) : null,
      },
      reactivite: { manches: manches31.length, delai_median_s: mediane31(delais31) },
      sante: {
        requetes: requetes31,
        erreurs: erreurs31,
        taux_erreurs: requetes31 ? Math.round((erreurs31 * 100) / requetes31) : null,
        latence_mediane_ms: mediane31(sante31.filter((r) => r.ms != null).map((r) => r.ms)),
      },
    } });
  });

  router.post('/api/admin/tournoi/import', requireAdmin, requireConfirmPin, (req, res) => {
    const p = req.body && req.body.payload && typeof req.body.payload === 'object' ? req.body.payload : req.body;
    const t = p && p.tournoi;
    const err400 = (m) => res.status(400).json({ error: m });
    if (!t || typeof t.nom !== 'string' || !t.nom) return err400('Export invalide (tournoi.nom manquant)');
    if (!['blackball', 'ultimate'].includes(t.regle)) return err400('Export invalide (règle)');
    if (![16, 32, 64, 128].includes(Number(t.taille))) return err400('Export invalide (taille)');
    if (!['simple', 'double'].includes(t.format)) return err400('Export invalide (format)');
    for (const k of ['joueurs', 'matchs', 'events', 'distances', 'tables']) if (p[k] != null && !Array.isArray(p[k])) return err400(`Export invalide (${k} doit être un tableau)`);
    const joueurs = p.joueurs || [], matchs = p.matchs || [], events = p.events || [], distances = p.distances || [], tables = p.tables || [];
    const actif = tournoiActif(req.club.id);
    if (actif && req.body.replace !== true) {
      return res.status(409).json({ error: `Un tournoi est actif (${actif.nom}). Envoyez replace=true + confirm_pin pour le remplacer par l'import.`, actif_id: actif.id });
    }
    // remap des ids (le tournoi importé reçoit de nouveaux ids, on recopie les FK)
    const mapJ = new Map(), mapM = new Map(), mapT = new Map();
    // validation préalable des références (évite un 500 FK au COMMIT): toute ref doit exister dans l'export
    const refs = [];
    for (const m of matchs) for (const c of ['joueur1_id', 'joueur2_id', 'gagnant_id', 'casseur_id']) if (m[c] != null) refs.push(['joueur', m[c]]);
    for (const m of matchs) { if (m.table_id != null) refs.push(['table', m.table_id]); if (m.suivant_id != null) refs.push(['match', m.suivant_id]); if (m.perdant_id != null) refs.push(['match', m.perdant_id]); }
    for (const e of events) { if (e.match_id != null) refs.push(['match', e.match_id]); if (e.joueur_id != null) refs.push(['joueur', e.joueur_id]); }
    if (t.champion_id != null) refs.push(['joueur', t.champion_id]);
    const setJ = new Set(joueurs.map(j => j.id)), setM = new Set(matchs.map(m => m.id)), setT = new Set(tables.map(tb => tb.id));
    // 81. un lien perdant_id peut pointer HORS du tournoi exporté (consolante liée, inter-tournois) :
    // accepté seulement si la cible existe encore en base, mapId garde alors l'id brut
    const casses = refs.filter(([k, v]) => {
      if (k === 'joueur') return !setJ.has(v);
      if (k === 'match') return !setM.has(v) && !db.prepare('SELECT 1 FROM match WHERE id = ?').get(v);
      return !setT.has(v);
    });
    if (casses.length) return err400(`Export invalide: ${casses.length} référence(s) cassée(s) (ex: ${casses[0][0]} #${casses[0][1]})`);
    t.club_id = req.club.id; // un import atterrit toujours dans le club courant
    t.categorie = normTxt187(t.categorie, 40); // 187: jamais de chaîne littérale "null"/"undefined" en base
    t.evenement = normTxt187(t.evenement, 80);
    const tx = db.transaction(() => {
      db.pragma('defer_foreign_keys = ON');
      if (actif) {
        db.prepare('UPDATE tournoi SET champion_id = NULL WHERE id = ?').run(actif.id);
        db.prepare('DELETE FROM match_event WHERE match_id IN (SELECT id FROM match WHERE tournoi_id = ?)').run(actif.id);
        db.prepare('DELETE FROM match WHERE tournoi_id = ?').run(actif.id);
        db.prepare('DELETE FROM joueur WHERE tournoi_id = ?').run(actif.id);
        db.prepare('DELETE FROM table_billard WHERE tournoi_id = ?').run(actif.id);
        db.prepare('DELETE FROM distance_round WHERE tournoi_id = ?').run(actif.id);
        db.prepare('DELETE FROM audit_snapshot WHERE tournoi_id = ?').run(actif.id);
        db.prepare('DELETE FROM tournoi WHERE id = ?').run(actif.id);
      }
      const tCols = Object.keys(t).filter(c => c !== 'id');
      const newTid = db.prepare(`INSERT INTO tournoi (${tCols.join(',')}) VALUES (${tCols.map(() => '?').join(',')})`).run(...tCols.map(c => t[c])).lastInsertRowid;
      for (const j of joueurs) {
        const cols = Object.keys(j).filter(c => c !== 'id' && c !== 'tournoi_id');
        const nj = db.prepare(`INSERT INTO joueur (tournoi_id, ${cols.join(',')}) VALUES (?, ${cols.map(() => '?').join(',')})`).run(newTid, ...cols.map(c => j[c]));
        mapJ.set(j.id, Number(nj.lastInsertRowid));
      }
      for (const tb of tables) {
        const cols = Object.keys(tb).filter(c => c !== 'id' && c !== 'tournoi_id');
        const nt = db.prepare(`INSERT INTO table_billard (tournoi_id, ${cols.join(',')}) VALUES (?, ${cols.map(() => '?').join(',')})`).run(newTid, ...cols.map(c => tb[c]));
        mapT.set(tb.id, Number(nt.lastInsertRowid));
      }
      const mapId = (v, map) => (v == null ? null : (map.get(v) != null ? map.get(v) : v));
      // 1re passe: insère les matchs SANS les liens self-FK (suivant_id/perdant_id), en remplissant mapM
      for (const m of matchs) {
        const cols = Object.keys(m).filter(c => c !== 'id' && c !== 'suivant_id' && c !== 'perdant_id');
        const vals = cols.map(c => {
          if (c === 'tournoi_id') return newTid;
          if (['joueur1_id', 'joueur2_id', 'gagnant_id', 'casseur_id'].includes(c)) return mapId(m[c], mapJ);
          if (c === 'table_id') return mapId(m[c], mapT);
          return m[c];
        });
        const nm = db.prepare(`INSERT INTO match (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...vals);
        mapM.set(m.id, Number(nm.lastInsertRowid));
      }
      // 2e passe: liens self-FK, maintenant que tous les matchs (et leur mapM) existent
      for (const m of matchs) {
        if (m.suivant_id == null && m.perdant_id == null) continue;
        db.prepare('UPDATE match SET suivant_id = ?, perdant_id = ? WHERE id = ?')
          .run(mapId(m.suivant_id, mapM), mapId(m.perdant_id, mapM), mapM.get(m.id));
      }
      for (const e of events) {
        const cols = Object.keys(e).filter(c => c !== 'id');
        const vals = cols.map(c => {
          if (c === 'match_id') return mapId(e[c], mapM);
          if (c === 'joueur_id') return mapId(e[c], mapJ);
          return e[c];
        });
        db.prepare(`INSERT INTO match_event (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...vals);
      }
      for (const d of distances) {
        db.prepare('INSERT INTO distance_round (tournoi_id, round, manches) VALUES (?, ?, ?)').run(newTid, d.round, d.manches);
      }
      // champion_id après coup (les joueurs sont insérés)
      if (t.champion_id != null && mapJ.has(t.champion_id)) {
        db.prepare('UPDATE tournoi SET champion_id = ? WHERE id = ?').run(mapJ.get(t.champion_id), newTid);
      }
      // 81. consolante_id sans FK : vidé si la cible n'existe pas (plus) dans cette base
      if (t.consolante_id != null && !db.prepare('SELECT 1 FROM tournoi WHERE id = ?').get(t.consolante_id)) {
        db.prepare('UPDATE tournoi SET consolante_id = NULL WHERE id = ?').run(newTid);
      }
      // sécurité: aucune FK cassée avant le COMMIT (sinon rollback + 400 explicite au lieu d'un 500)
      const vios = db.prepare('PRAGMA foreign_key_check').all();
      if (vios.length) { const e = new Error('Export invalide: références cassées: ' + vios.slice(0, 5).map(v => `${v.table}#${v.rowid} -> ${v.parent}`).join(', ')); e.status = 400; throw e; }
      return newTid;
    });
    const newTid = tx();
    logAuditReq(req, 'import_tournoi', `tournoi importé -> #${newTid} (${t.nom})`, null, { nom: t.nom, joueurs: joueurs.length, matchs: matchs.length, remplace: !!actif });
    majEtBroadcast();
    res.json({ ok: true, tournoi_id: Number(newTid), ...etatGlobal(req) });
  });

  router.get('/api/admin/tournoi/rollback/diff', requireAdmin, (req, res) => {
    const auditId = Number(req.query.audit_id);
    const snap = db.prepare('SELECT * FROM audit_snapshot WHERE audit_id = ?').get(auditId);
    if (!snap) return res.status(404).json({ error: 'Aucun snapshot pour cet événement' });
    const tSnap = db.prepare('SELECT * FROM tournoi WHERE id = ?').get(snap.tournoi_id);
    if (!tSnap || clubIdOf(tSnap) !== req.club.id) return res.status(404).json({ error: 'Snapshot inconnu dans ce club' });
    if (!['inscription', 'en_cours'].includes(tSnap.statut)) return res.status(409).json({ error: 'Ce tournoi est terminé : comparaison impossible' });
    const data = JSON.parse(snap.payload);
    const cur = db.prepare('SELECT * FROM match WHERE tournoi_id = ?').all(tSnap.id);
    const snapM = new Map(data.matchs.map(m => [m.id, m]));
    const curM = new Map(cur.map(m => [m.id, m]));
    const cmp = ['etat', 'score1', 'score2', 'joueur1_id', 'joueur2_id', 'gagnant_id', 'table_id', 'manches'];
    const modifies = [];
    for (const m of cur) {
      const s = snapM.get(m.id);
      if (!s) continue;
      if (cmp.some(c => s[c] !== m[c])) {
        modifies.push({
          id: m.id, code: `${String(m.bracket).toLowerCase()}${m.tour}-${String(m.position).padStart(3, '0')}`,
          avant: Object.fromEntries(cmp.map(c => [c, s[c]])), apres: Object.fromEntries(cmp.map(c => [c, m[c]])),
        });
      }
    }
    const ajoutes = cur.filter(m => !snapM.has(m.id)).map(m => ({ id: m.id, code: `${String(m.bracket).toLowerCase()}${m.tour}-${String(m.position).padStart(3, '0')}` }));
    const supprimes = data.matchs.filter(m => !curM.has(m.id)).map(m => ({ id: m.id, code: `${String(m.bracket).toLowerCase()}${m.tour}-${String(m.position).padStart(3, '0')}` }));
    const jAv = data.joueurs.length, jAp = db.prepare('SELECT COUNT(*) c FROM joueur WHERE tournoi_id = ?').get(tSnap.id).c;
    res.json({
      audit_id: auditId, taken_at: snap.taken_at,
      resume: {
        matchs_modifies: modifies.length, matchs_ajoutes: ajoutes.length, matchs_supprimes: supprimes.length,
        joueurs_avant: jAv, joueurs_apres: jAp,
        statut_avant: data.tournoi.statut, statut_apres: tSnap.statut,
        champion_avant: data.tournoi.champion_id, champion_apres: tSnap.champion_id,
      },
      modifies: modifies.slice(0, 100), ajoutes, supprimes,
    });
  });

  router.get('/api/joueur/:id/profil', (req, res) => {
    if (!joueurDuClub(req, req.params.id)) return res.status(404).json({ error: 'Joueur introuvable' });
    const j = db.prepare('SELECT compte_id FROM joueur WHERE id = ?').get(Number(req.params.id));
    if (!j || !j.compte_id) return res.json({ profil: null });
    const c = db.prepare('SELECT profil_json FROM compte WHERE id = ?').get(j.compte_id);
    let out = null;
    try {
      const p = JSON.parse((c && c.profil_json) || '{}');
      out = {};
      if (p.club) out.club = String(p.club);
      if (p.pays) out.pays = String(p.pays);
      if (p.cuescore) out.cuescore = String(p.cuescore);
      if (!Object.keys(out).length) out = null;
    } catch { out = null; }
    res.json({ profil: out });
  });

  router.get('/api/joueur/:id/stats', (req, res) => {
    if (!joueurDuClub(req, req.params.id)) return res.status(404).json({ error: "Joueur introuvable" }); // isolation club
    const id = Number(req.params.id);
    const j = db.prepare('SELECT j.id, j.pseudo, c.elo FROM joueur j LEFT JOIN compte c ON c.id = j.compte_id WHERE j.id = ?').get(id);
    if (!j) return res.status(404).json({ error: 'Joueur introuvable' });
    const { ids } = idsMemeJoueur(id, req.club.id); // 201: elo du compte rattaché (null si anonyme)
    const ph = ids.map(() => '?').join(',');
    const matchs = db.prepare(`SELECT m.* FROM match m JOIN tournoi t ON t.id = m.tournoi_id AND t.statut <> 'amical' WHERE (m.joueur1_id IN (${ph}) OR m.joueur2_id IN (${ph})) AND m.joueur1_id IS NOT NULL AND m.joueur2_id IS NOT NULL`).all(...ids, ...ids);
    const evs = db.prepare(`SELECT e.type, e.detail, e.match_id, m.tournoi_id FROM match_event e JOIN match m ON m.id = e.match_id JOIN tournoi t ON t.id = m.tournoi_id AND t.statut <> 'amical' WHERE e.joueur_id IN (${ph})`).all(...ids);
    // manches gagnées = somme des scores du joueur (fiable, pas de double comptage runout+manche)
    const manches = matchs.reduce((a, m) => a + (ids.includes(m.joueur1_id) ? m.score1 : 0) + (ids.includes(m.joueur2_id) ? m.score2 : 0), 0);
    const runouts = evs.filter(e => e.type === 'runout');
    const casse = runouts.filter(e => { try { return JSON.parse(e.detail || '{}').kind === 'casse'; } catch { return false; } }).length;
    const reprise = runouts.length - casse;
    // un match clôturé sans gagnant (tournoi arrêté) ne compte ni comme joué ni comme perdu
    const termines = matchs.filter(m => (m.etat === 'termine' || m.etat === 'forfait') && m.gagnant_id != null);
    const gagnes = termines.filter(m => ids.includes(m.gagnant_id)).length;
    const joues = termines.length;
    const enCours = matchs.filter(m => m.etat === 'en_cours').length;
    res.json({ joueur: j, elo: (j.elo == null ? null : j.elo), joues, gagnes, perdus: joues - gagnes, enCours, manches, runouts: runouts.length, casse, reprise, winrate: joues ? Math.round(100 * gagnes / joues) : 0 }); // 201: elo affiché sur la fiche
  });

  router.get('/api/joueur/:id/matchs', (req, res) => {
    if (!joueurDuClub(req, req.params.id)) return res.status(404).json({ error: "Joueur introuvable" }); // isolation club
    const id = Number(req.params.id);
    const { ids: idsM } = idsMemeJoueur(id, req.club.id);
    const phM = idsM.map(() => '?').join(',');
    const rows = db.prepare(`
      SELECT * FROM match WHERE joueur1_id IN (${phM}) OR joueur2_id IN (${phM})
      ORDER BY tournoi_id DESC, CASE bracket WHEN 'WB' THEN 1 WHEN 'LB' THEN 2 ELSE 3 END, tour, position
    `).all(...idsM, ...idsM);
    res.json({ matchs: rows.map(vueMatch) });
  });

  router.get('/api/joueur/:id/historique', (req, res) => {
    if (!joueurDuClub(req, req.params.id)) return res.status(404).json({ error: "Joueur introuvable" }); // isolation club
    const id = Number(req.params.id);
    const j = db.prepare('SELECT id, pseudo FROM joueur WHERE id = ?').get(id);
    if (!j) return res.status(404).json({ error: 'Joueur introuvable' });
    const { ids: idsH } = idsMemeJoueur(id, req.club.id);
    const phH = idsH.map(() => '?').join(',');
    const rows = db.prepare(`
      SELECT m.*, t.nom AS tournoi_nom, t.date_heure AS tournoi_date, t.statut AS tournoi_statut,
             j1.pseudo AS j1_pseudo, j2.pseudo AS j2_pseudo,
             gw.pseudo AS gagnant_pseudo
      FROM match m
      JOIN tournoi t ON t.id = m.tournoi_id AND t.statut <> 'amical'
      LEFT JOIN joueur j1 ON j1.id = m.joueur1_id
      LEFT JOIN joueur j2 ON j2.id = m.joueur2_id
      LEFT JOIN joueur gw ON gw.id = m.gagnant_id
      WHERE (m.joueur1_id IN (${phH}) OR m.joueur2_id IN (${phH})) AND m.joueur1_id IS NOT NULL AND m.joueur2_id IS NOT NULL AND m.etat IN ('termine', 'forfait')
      ORDER BY m.ended_at DESC, m.id DESC
    `).all(...idsH, ...idsH);
    // head-to-head : bilan V/D contre chaque adversaire rencontré, agrégé par personne
    // (même compte ou même pseudo hors compte, exactement comme idsMemeJoueur) ;
    // rows étant triées par date décroissante, le premier match croisé = le plus récent
    const h2hMap = new Map();
    for (const m of rows) {
      if (m.gagnant_id == null) continue; // tournoi arrêté : ni V ni D
      const advRowId = idsH.includes(m.joueur1_id) ? m.joueur2_id : m.joueur1_id;
      if (advRowId == null) continue;
      const cle = Math.min(...idsMemeJoueur(advRowId, req.club.id).ids);
      const gagne = idsH.includes(m.gagnant_id);
      let e = h2hMap.get(cle);
      if (!e) {
        e = { adversaire: idsH.includes(m.joueur1_id) ? m.j2_pseudo : m.j1_pseudo, adversaire_id: advRowId, joues: 0, victoires: 0, defaites: 0, dernier_victoire: gagne };
        h2hMap.set(cle, e);
      }
      e.joues++;
      if (gagne) e.victoires++; else e.defaites++;
    }
    const h2h = [...h2hMap.values()].sort((a, b) => b.joues - a.joues || String(a.adversaire).localeCompare(String(b.adversaire)));
    res.json({
      joueur: j,
      h2h,
      historique: rows.map(m => ({
        id: m.id,
        code: `${m.bracket.toLowerCase()}${m.tour}-${String(m.position).padStart(3, '0')}`,
        tournoi: m.tournoi_nom,
        tournoi_date: m.tournoi_date,
        tournoi_statut: m.tournoi_statut,
        date: m.ended_at || m.started_at,
        adversaire: idsH.includes(m.joueur1_id) ? m.j2_pseudo : m.j1_pseudo,
        adversaire_id: idsH.includes(m.joueur1_id) ? m.joueur2_id : m.joueur1_id,
        moi: idsH.includes(m.joueur1_id) ? m.score1 : m.score2,
        lui: idsH.includes(m.joueur1_id) ? m.score2 : m.score1,
        victoire: idsH.includes(m.gagnant_id),
        forfait: m.etat === 'forfait',
        gagnant: m.gagnant_pseudo,
        manches: m.manches,
      })),
    });
  });

  return router;
};
