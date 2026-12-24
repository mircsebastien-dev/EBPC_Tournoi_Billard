// 305. Routeur de la zone super-admin (/api/super/*) extrait de server.js — AUCUN changement fonctionnel.
// Factory à dépendances explicites : server.js monte à la même place
//   app.use(require('./routes/super')({ db, logAuditReq, clubParDefaut, quotasClub, validerQuotas37, reloadAnnuaire237, geocoder165, providerGeocode165, handlerListeClubs, handlerCreateClub, handlerSuppressionClub, handlerRoleGlobal, handlerExportBase, handlerImportBase, estAdminSession, ipClient, pinBloque, pinEchec, pinAttempts, hashPin, getSetting }));
// Les chemins complets (/api/super/…) sont conservés dans le Router (montage à la racine).
// Handlers partagés avec /api/admin/* (handlerListeClubs, handlerCreateClub, handlerSuppressionClub,
// handlerRoleGlobal, handlerExportBase, handlerImportBase) restent dans server.js et passent en deps.
const express = require('express');

module.exports = function superRoutes305({ db, logAuditReq, clubParDefaut, quotasClub, validerQuotas37, reloadAnnuaire237, geocoder165, providerGeocode165, handlerListeClubs, handlerCreateClub, handlerSuppressionClub, handlerRoleGlobal, handlerExportBase, handlerImportBase, estAdminSession, ipClient, pinBloque, pinEchec, pinAttempts, hashPin, getSetting }) {{
  const router = express.Router();

  // ---------- 17i. Zone super-admin décorrelée des clubs (/api/super/*, page console.html) ----------
  // La console plateforme n appartient à AUCUN club: le PIN d un club, une session de club
  // (admin comme operateur) ou un compte de club n y ont AUCUN accès. Accès: code global OU
  // session d un compte plateforme (super_admin dédié, ou admin legacy). Les routes /api/admin/*
  // restent le terrain des clubs (avec surpouvoirs super-admin quand superAdminSoumis),
  // les routes /api/super/* sont le terrain réservé de la plateforme (clubs, tous les comptes,
  // base complète, rôles plateforme). Le club par défaut reste protégé (non supprimable,
  // non désactivable, rattrapage des données héritées à club_id nul).
  function requireSuperZone(req, res, next) {
    if (estAdminSession(req)) { req.superVia = 'session'; req.superZone = true; return next(); }
    const ip = ipClient(req);
    const bloque = pinBloque(ip);
    if (bloque) return res.status(429).json({ error: bloque });
    const pin = req.headers['x-admin-pin'] || (req.body && req.body.pin);
    if (pin != null && String(pin) !== '' && hashPin(pin) === getSetting('admin_pin_hash')) { pinAttempts.delete(ip); req.superVia = 'global'; req.superZone = true; return next(); }
    if (pin != null && String(pin) !== '') pinEchec(ip); // un PIN de club ne compte ici que comme un échec
    return res.status(pin != null && String(pin) !== '' ? 401 : 403).json({ error: 'Zone super-admin : code global ou compte super-admin requis (un code de club n y a jamais accès)' });
  }
  // geste sensible en zone super (PIN de club, club supprimé, base restaurée, rôle plateforme):
  // confirmation par le code GLOBAL uniquement (jamais un PIN de club, jamais une session de club)
  function requireConfirmGlobal(req, res, next) {
    if (estAdminSession(req)) return next();
    const ip = ipClient(req);
    const bloque = pinBloque(ip);
    if (bloque) return res.status(429).json({ error: bloque });
    const pin = req.body && req.body.confirm_pin;
    if (pin != null && String(pin) !== '' && hashPin(pin) === getSetting('admin_pin_hash')) { pinAttempts.delete(ip); return next(); }
    if (pin != null && String(pin) !== '') pinEchec(ip);
    return res.status(401).json({ error: 'Code global requis pour confirmer ce geste' });
  }
  // vue « tous les comptes de la plateforme » (17h via ?tous=1, 17i depuis la console dédiée)
  function vueComptesTous() {
    return db.prepare(`
      SELECT c.id, c.pseudo, c.email, c.role, c.actif, c.created_at,
             (SELECT COUNT(*) FROM session s WHERE s.compte_id = c.id) sessions,
             c.last_login_at,
             (SELECT COUNT(*) FROM joueur j WHERE j.compte_id = c.id) joueurs,
             (SELECT COUNT(*) FROM match m WHERE m.joueur1_id IN (SELECT id FROM joueur WHERE compte_id = c.id) OR m.joueur2_id IN (SELECT id FROM joueur WHERE compte_id = c.id)) matchs,
             (SELECT COUNT(*) FROM push_subscription ps WHERE ps.compte_id = c.id) push_abonnements,
             c.club_id,
             (SELECT cl.slug FROM club cl WHERE cl.id = c.club_id) club_slug,
             (SELECT group_concat(cl.slug || ':' || cc.role, ', ') FROM compte_club cc JOIN club cl ON cl.id = cc.club_id WHERE cc.compte_id = c.id) roles_clubs,
             (SELECT group_concat(c2.pseudo, ', ') FROM ami a JOIN compte c2 ON c2.id = a.ami_compte_id WHERE a.compte_id = c.id) amis_comptes,
             (SELECT group_concat(p.pseudo, ', ') FROM ami_pseudo p WHERE p.compte_id = c.id) amis_pseudos
      FROM compte c
      ORDER BY c.id DESC
    `).all();
  }
  // modification d un club DEPUIS la console plateforme (slug explicite requis, jamais le club du contexte)
  function handlerSuperModifClub(req, res) {
    const slugCible = String(req.body.slug || '').trim().toLowerCase();
    if (!slugCible) return res.status(400).json({ error: 'slug requis en zone super-admin' });
    const cible = db.prepare('SELECT * FROM club WHERE slug = ? COLLATE NOCASE').get(slugCible);
    if (!cible) return res.status(404).json({ error: `Club inconnu « ${slugCible} »` });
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
    if ('quotas' in req.body) { // 37. quotas du club
      const errQ37 = validerQuotas37(req.body.quotas);
      if (errQ37) return res.status(400).json({ error: errQ37 });
      maj.quotas_json = JSON.stringify(req.body.quotas);
    }
    if (!Object.keys(maj).length) {
      return res.json({ ok: true, club: { id: cible.id, slug: cible.slug, nom: cible.nom, actif: !!cible.actif, pin_propre: !!cible.pin_hash, quotas: quotasClub(cible) } });
    }
    const sets = Object.keys(maj).map(k => `${k} = ?`).join(', ');
    db.prepare(`UPDATE club SET ${sets} WHERE id = ?`).run(...Object.values(maj), cible.id);
    const majRow37 = db.prepare('SELECT * FROM club WHERE id = ?').get(cible.id);
    logAuditReq(req, 'club_modifie', `club ${cible.slug}`, null, { changements: Object.keys(maj) }); // jamais le PIN lui-même
    res.json({ ok: true, club: { id: cible.id, slug: cible.slug, nom: maj.nom != null ? maj.nom : cible.nom, actif: maj.actif != null ? !!maj.actif : !!cible.actif, pin_propre: maj.pin_hash ? true : !!cible.pin_hash, quotas: quotasClub(majRow37) } });
  }

  // montée des routes super: aucune ne lit req.club, l audit y est rattaché à aucun club (superZone)
  router.get('/api/super/scan', requireSuperZone, (req, res) => res.json({ super_admin: true, via: req.superVia }));
  router.post('/api/super/annuaire/refresh', requireSuperZone, (req, res) => { // 237: recharge l'annuaire embarqué (src/annuaire.json) en base (238: préserve les salles manuelles)
    const n = reloadAnnuaire237();
    logAuditReq(req, 'annuaire_refresh', 'club_externe', null, { lignes: n });
    res.json({ ok: true, lignes: n });
  });

  // 238: CRUD super-admin de l'annuaire des salles — la console voit la source (import vs manuel), l'API publique non
  function salleConsole238(r) {
    return {
      id: r.id, nom: r.nom, adresse: r.adresse, ville: r.ville, cp: r.cp, departement: r.departement, region: r.region,
      tel: r.tel, email: r.email, lat: r.lat, lon: r.lon, ffb: !!r.ffb, salle_commerciale: !!r.salle_commerciale,
      type_lieu: r.type_lieu, disciplines: (() => { try { return JSON.parse(r.disciplines_json || '{}'); } catch (e) { return {}; } })(),
      actif: !!r.actif, source: r.source,
    };
  }
  router.get('/api/super/annuaire', requireSuperZone, (req, res) => { // liste console (vivantes + mortes), filtre q optionnel
    const q238 = String(req.query.q || '').trim().toLowerCase().slice(0, 80);
    let rows = db.prepare('SELECT * FROM club_externe ORDER BY actif DESC, region, departement, ville, nom').all();
    if (q238) rows = rows.filter(r => (r.nom + ' ' + r.ville + ' ' + r.cp + ' ' + r.adresse + ' ' + r.departement).toLowerCase().includes(q238));
    res.json({ total: rows.length, vivants: rows.filter(r => r.actif).length, salles: rows.slice(0, 500).map(salleConsole238) });
  });
  router.post('/api/super/annuaire', requireSuperZone, async (req, res) => { // 238: ajout manuel d'une salle — géocodée auto si lat/lon absents, dédoublonnée
    const b = req.body || {};
    const nom = String(b.nom || '').trim().slice(0, 120);
    const adresse = String(b.adresse || '').trim().slice(0, 200);
    const ville = String(b.ville || '').trim().slice(0, 80);
    const cp = String(b.cp || '').trim().slice(0, 10);
    if (!nom || !adresse || !ville) return res.status(400).json({ error: 'nom, adresse et ville requis' });
    const departement = String(b.departement || '').trim().slice(0, 60);
    const region = String(b.region || '').trim().slice(0, 60);
    const tel = String(b.tel || '').trim().slice(0, 30);
    const email = String(b.email || '').trim().slice(0, 120);
    const typeLieu = String(b.type_lieu || '').trim().slice(0, 120);
    const ffb = b.ffb ? 1 : 0, com = b.salle_commerciale ? 1 : 0;
    const disc = {};
    for (const k of ['blackball', 'americain', 'snooker', 'carambole', 'autres']) {
      const v = Math.floor(Number((b.disciplines || {})[k]) || 0);
      disc[k] = Math.max(0, Math.min(99, v));
    }
    let lat = b.lat !== undefined && b.lat !== null && b.lat !== '' && !Number.isNaN(Number(b.lat)) ? Number(b.lat) : null;
    let lon = b.lon !== undefined && b.lon !== null && b.lon !== '' && !Number.isNaN(Number(b.lon)) ? Number(b.lon) : null;
    if (lat == null || lon == null) { // géocodage auto de l'adresse (même provider que le club, ex gouv en prod)
      const g = await geocoder165(adresse + (cp ? ', ' + cp + ' ' + ville : ', ' + ville) + ', France', providerGeocode165());
      if (g.status !== 200 || typeof g.lat !== 'number') return res.status(400).json({ error: (g.error || 'Adresse introuvable') + ' — corrige l’adresse ou saisis lat/lon à la main' });
      lat = g.lat; lon = g.lon;
    }
    const existe = db.prepare('SELECT id FROM club_externe WHERE lower(nom) = ? AND lower(ville) = ? AND lower(adresse) = ?').get(nom.toLowerCase(), ville.toLowerCase(), adresse.toLowerCase());
    if (existe) return res.status(409).json({ error: 'Une salle identique existe déjà (id ' + existe.id + ') — modifie-la ou supprime-la d’abord' });
    const info = db.prepare("INSERT INTO club_externe (nom, adresse, ville, cp, departement, region, tel, email, lat, lon, ffb, salle_commerciale, type_lieu, disciplines_json, actif, source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,'manuel')")
      .run(nom, adresse, ville, cp, departement, region, tel, email, lat, lon, ffb, com, typeLieu, JSON.stringify(disc));
    logAuditReq(req, 'annuaire_ajout', 'club_externe #' + info.lastInsertRowid + ' — ' + nom, null, { ville, cp, lat, lon, ffb, salle_commerciale: com, source: 'manuel' });
    res.json({ ok: true, salle: salleConsole238(db.prepare('SELECT * FROM club_externe WHERE id = ?').get(info.lastInsertRowid)) });
  });
  router.delete('/api/super/annuaire/:id', requireSuperZone, requireConfirmGlobal, (req, res) => { // 238: suppression (code global re-saisi), auditée
    const row = db.prepare('SELECT * FROM club_externe WHERE id = ?').get(Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'Salle introuvable' });
    db.prepare('DELETE FROM club_externe WHERE id = ?').run(row.id);
    logAuditReq(req, 'annuaire_suppression', 'club_externe #' + row.id + ' — ' + row.nom, { nom: row.nom, ville: row.ville, source: row.source }, null);
    res.json({ ok: true });
  });
  router.put('/api/super/annuaire/:id', requireSuperZone, async (req, res) => { // 239: édition d'une salle — re-géocode si l'adresse a changé et qu'aucun lat/lon n'est fourni ; actif=0 la rend invisible publiquement
    const row = db.prepare('SELECT * FROM club_externe WHERE id = ?').get(Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'Salle introuvable' });
    const b = req.body || {};
    const pick = (v, def, max) => String(v != null ? v : def).trim().slice(0, max);
    const nom = pick(b.nom, row.nom, 120);
    const adresse = pick(b.adresse, row.adresse, 200);
    const ville = pick(b.ville, row.ville, 80);
    const cp = pick(b.cp, row.cp, 10);
    if (!nom || !adresse || !ville) return res.status(400).json({ error: 'nom, adresse et ville requis' });
    const departement = pick(b.departement, row.departement, 60);
    const region = pick(b.region, row.region, 60);
    const tel = pick(b.tel, row.tel, 30);
    const email = pick(b.email, row.email, 120);
    const typeLieu = pick(b.type_lieu, row.type_lieu, 120);
    const ffb = b.ffb != null ? (b.ffb ? 1 : 0) : row.ffb;
    const com = b.salle_commerciale != null ? (b.salle_commerciale ? 1 : 0) : row.salle_commerciale;
    const actif = b.actif != null ? (b.actif ? 1 : 0) : row.actif; // 239: actif=0 -> plus servie par /api/annuaire (salles vivantes uniquement)
    let disc;
    if (b.disciplines != null) {
      disc = {};
      for (const k of ['blackball', 'americain', 'snooker', 'carambole', 'autres']) {
        const v = Math.floor(Number(b.disciplines[k]) || 0);
        disc[k] = Math.max(0, Math.min(99, v));
      }
    } else { try { disc = JSON.parse(row.disciplines_json || '{}'); } catch (e) { disc = {}; } }
    let lat, lon;
    const adresseChangee = adresse.toLowerCase() !== String(row.adresse).toLowerCase() || ville.toLowerCase() !== String(row.ville).toLowerCase() || cp !== row.cp;
    if (b.lat !== undefined || b.lon !== undefined) { // lat/lon fournis (ou vidés -> null)
      lat = b.lat !== null && b.lat !== '' && !Number.isNaN(Number(b.lat)) ? Number(b.lat) : null;
      lon = b.lon !== null && b.lon !== '' && !Number.isNaN(Number(b.lon)) ? Number(b.lon) : null;
    } else if (adresseChangee) { // adresse modifiée sans lat/lon -> re-géocodage auto
      const g = await geocoder165(adresse + (cp ? ', ' + cp + ' ' + ville : ', ' + ville) + ', France', providerGeocode165());
      if (g.status !== 200 || typeof g.lat !== 'number') return res.status(400).json({ error: (g.error || 'Adresse introuvable') + ' — corrige l’adresse ou saisis lat/lon à la main' });
      lat = g.lat; lon = g.lon;
    } else { lat = row.lat; lon = row.lon; }
    const existe = db.prepare('SELECT id FROM club_externe WHERE lower(nom) = ? AND lower(ville) = ? AND lower(adresse) = ? AND id != ?').get(nom.toLowerCase(), ville.toLowerCase(), adresse.toLowerCase(), row.id);
    if (existe) return res.status(409).json({ error: 'Une autre salle identique existe déjà (id ' + existe.id + ')' });
    db.prepare('UPDATE club_externe SET nom = ?, adresse = ?, ville = ?, cp = ?, departement = ?, region = ?, tel = ?, email = ?, lat = ?, lon = ?, ffb = ?, salle_commerciale = ?, type_lieu = ?, disciplines_json = ?, actif = ? WHERE id = ?')
      .run(nom, adresse, ville, cp, departement, region, tel, email, lat, lon, ffb, com, typeLieu, JSON.stringify(disc), actif, row.id);
    logAuditReq(req, 'annuaire_edition', 'club_externe #' + row.id, { nom: row.nom, adresse: row.adresse, ville: row.ville, actif: row.actif, lat: row.lat, lon: row.lon, ffb: row.ffb, salle_commerciale: row.salle_commerciale }, { nom, adresse, ville, actif, lat, lon, ffb, salle_commerciale: com });
    res.json({ ok: true, salle: salleConsole238(db.prepare('SELECT * FROM club_externe WHERE id = ?').get(row.id)) });
  });
  router.get('/api/super/clubs', requireSuperZone, handlerListeClubs);
  router.post('/api/super/club', requireSuperZone, handlerCreateClub);
  router.put('/api/super/club', requireSuperZone, requireConfirmGlobal, handlerSuperModifClub);
  router.delete('/api/super/club', requireSuperZone, requireConfirmGlobal, handlerSuppressionClub);
  router.get('/api/super/comptes', requireSuperZone, (req, res) => res.json({ comptes: vueComptesTous(), tous: true }));
  router.post('/api/super/compte/:id/role', requireSuperZone, handlerRoleGlobal);

  // ---------- 37. KPI globaux de la plateforme (super-admin uniquement) ----------
  // Agrégats SQL sur toute la base : clubs, comptes, tournois, matchs, joueurs, push,
  // relevés d usage 31 (pages + santé API : volume, erreurs, latence moyenne/p50/max) et journal,
  // globaux ET détaillés par club. Rien de sensible (jamais de hash, de PIN, d email en clair).
  function handlerKpi37(req, res) {
    const one = (sql, ...params) => db.prepare(sql).get(...params);
    const clubs = db.prepare('SELECT COUNT(*) total, COALESCE(SUM(actif), 0) actifs, COALESCE(SUM(demo), 0) demo FROM club').get();
    const comptes = db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(role = 'super_admin'), 0) super_admin, COALESCE(SUM(role = 'admin'), 0) admin,
      COALESCE(SUM(actif = 0), 0) suspendus, (SELECT COUNT(*) FROM session s WHERE s.expires > datetime('now')) sessions
      FROM compte`).get();
    const tournois = db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(statut = 'inscription'), 0) inscription, COALESCE(SUM(statut = 'en_cours'), 0) en_cours, COALESCE(SUM(statut = 'termine'), 0) termine FROM tournoi`).get();
    const matchs = db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(etat = 'prevu'), 0) prevu, COALESCE(SUM(etat = 'pret'), 0) pret, COALESCE(SUM(etat = 'en_cours'), 0) en_cours, COALESCE(SUM(etat IN ('termine', 'forfait')), 0) finis FROM match`).get();
    const joueurs = one('SELECT COUNT(*) c FROM joueur').c;
    const push = one('SELECT COUNT(*) c FROM push_subscription').c;
    const usagePage = db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(created_at >= datetime('now', '-24 hours')), 0) h24, COALESCE(SUM(created_at >= datetime('now', '-7 days')), 0) j7 FROM usage_page`).get();
    const usageApi = db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(code >= 400), 0) erreurs, ROUND(AVG(ms), 1) ms_moyen, MAX(ms) ms_max, COALESCE(SUM(created_at >= datetime('now', '-24 hours')), 0) h24 FROM usage_api`).get();
    const nMs = one("SELECT COUNT(*) c FROM usage_api WHERE ms IS NOT NULL").c;
    const msP50 = nMs ? one('SELECT ms FROM usage_api WHERE ms IS NOT NULL ORDER BY ms LIMIT 1 OFFSET ?', Math.floor(nMs / 2)).ms : null;
    const audit = db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(created_at >= datetime('now', '-24 hours')), 0) h24 FROM audit_log`).get();
    const parClub = db.prepare(`
      SELECT c.slug, c.nom, c.actif, c.demo, c.quotas_json,
        (SELECT COUNT(*) FROM compte cc WHERE cc.club_id = c.id) comptes,
        (SELECT COUNT(*) FROM tournoi t WHERE t.club_id = c.id) tournois,
        (SELECT COUNT(*) FROM tournoi t WHERE t.club_id = c.id AND t.statut IN ('inscription', 'en_cours')) tournois_actifs,
        (SELECT COUNT(*) FROM joueur j JOIN tournoi t ON t.id = j.tournoi_id WHERE t.club_id = c.id) joueurs,
        (SELECT COUNT(*) FROM match m JOIN tournoi t ON t.id = m.tournoi_id WHERE t.club_id = c.id) matchs,
        (SELECT COUNT(*) FROM usage_page u WHERE u.club_id = c.id) pages,
        (SELECT COUNT(*) FROM usage_api u WHERE u.club_id = c.id) api,
        (SELECT COUNT(*) FROM usage_api u WHERE u.club_id = c.id AND u.code >= 400) erreurs_api,
        (SELECT ROUND(AVG(u.ms), 1) FROM usage_api u WHERE u.club_id = c.id AND u.ms IS NOT NULL) ms_moyen,
        (SELECT COUNT(*) FROM audit_log a WHERE a.club_id = c.id) audit
      FROM club c ORDER BY c.id`).all()
      .map(c => ({ ...c, actif: !!c.actif, demo: !!c.demo, quotas: quotasClub(c) }));
    res.json({
      genere_a: new Date().toISOString(),
      clubs, comptes, tournois, matchs, joueurs, push,
      usage_page: usagePage,
      usage_api: { total: usageApi.total, erreurs: usageApi.erreurs, taux_erreur: usageApi.total ? +(100 * usageApi.erreurs / usageApi.total).toFixed(2) : 0, ms_moyen: usageApi.ms_moyen, ms_p50: msP50, ms_max: usageApi.ms_max, h24: usageApi.h24 },
      audit,
      par_club: parClub,
    });
  }

  // ---------- 37. Journal des opérations plateforme : l audit de TOUS les clubs ----------
  // Mêmes filtres que le journal du club (?q=, ?action=) + ?club=<slug> ; club_slug résolu par jointure.
  function handlerAuditSuper37(req, res) {
    const q = String(req.query.q || '').trim().slice(0, 80);
    const action = String(req.query.action || '').trim().slice(0, 60);
    const clubSlug = String(req.query.club || '').trim().slice(0, 40);
    let sql = 'SELECT a.*, (SELECT cl.slug FROM club cl WHERE cl.id = a.club_id) AS club_slug FROM audit_log a';
    const where = [], params = [];
    if (q) { where.push('(a.action LIKE ? OR a.cible LIKE ? OR a.avant LIKE ? OR a.apres LIKE ?)'); const like = `%${q}%`; params.push(like, like, like, like); }
    if (action) { where.push('a.action = ?'); params.push(action); }
    if (clubSlug) { where.push('(SELECT cl.slug FROM club cl WHERE cl.id = a.club_id) = ? COLLATE NOCASE'); params.push(clubSlug); }
    if (where.length) sql += ' WHERE ' + where.join(' AND ');
    sql += ' ORDER BY a.id DESC LIMIT 500';
    const total = db.prepare('SELECT COUNT(*) c FROM audit_log').get().c;
    res.json({ audit: db.prepare(sql).all(...params), total, q, action, club: clubSlug });
  }

  // ---------- 37. Modération : suspendre / réactiver un compte (super-admin + code global re-saisi) ----------
  // Suspension = compte.actif 0 : sessions existantes supprimées (invalidées immédiatement), connexion refusée 403.
  // Gardes: jamais un compte super_admin, jamais son propre compte (session).
  function handlerActifCompte37(req, res) {
    if (![true, false, 1, 0, '1', '0'].includes(req.body.actif)) return res.status(400).json({ error: 'actif invalide (0/1)' });
    const actif = req.body.actif === true || req.body.actif === 1 || req.body.actif === '1';
    const id = Number(req.params.id);
    const c = db.prepare('SELECT * FROM compte WHERE id = ?').get(id);
    if (!c) return res.status(404).json({ error: 'Compte inconnu' });
    if (c.role === 'super_admin') return res.status(403).json({ error: 'Impossible de suspendre un compte super-admin de la plateforme' });
    if (req.compte && Number(req.compte.id) === id) return res.status(403).json({ error: 'Tu ne peux pas suspendre ton propre compte' });
    if (!!c.actif === actif) return res.json({ ok: true, actif: !!c.actif, inchange: true });
    db.prepare('UPDATE compte SET actif = ? WHERE id = ?').run(actif ? 1 : 0, id);
    if (!actif) db.prepare('DELETE FROM session WHERE compte_id = ?').run(id); // sessions invalidées immédiatement
    logAuditReq(req, actif ? 'compte_reactive' : 'compte_suspendu', `compte ${id} (${c.pseudo})`, { actif: !!c.actif }, { actif });
    res.json({ ok: true, actif });
  }

  router.get('/api/super/kpi', requireSuperZone, handlerKpi37);
  router.get('/api/super/audit', requireSuperZone, handlerAuditSuper37);
  router.post('/api/super/compte/:id/actif', requireSuperZone, requireConfirmGlobal, handlerActifCompte37);
  router.get('/api/super/base/export', requireSuperZone, handlerExportBase);
  router.post('/api/super/base/import', requireSuperZone, requireConfirmGlobal, handlerImportBase);

  return router;
}};
