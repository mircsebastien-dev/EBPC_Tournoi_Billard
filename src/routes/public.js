// 314. Routeur public (42 routes /api/* restantes : etat, usage, elo, clubs, annuaire, plateforme*,
// club-theme/actu/calendrier/banniere/tv-fond/icone/splash/stats, og/*, pronostics*, stats-joueurs,
// classement-saison, signalement, chat*, dispo*, fil*, defi*, qrcode.svg) extrait de server.js —
// AUCUN changement fonctionnel. Chemins complets conservés.
// Montage à la racine juste avant /api/health (après toutes les déclarations const de server.js,
// aucun chevauchement de chemins avec les autres routeurs).
// Modules en require directs : express, crypto, qrcode ; ../db (db + clubParDefaut + clubParSlug),
// ../bracket, ../push, ../comptes ; le reste en deps explicites :
//   app.use(require('./routes/public')({ ACCENT_PLATEFORME_226, BASE_URL, EMOJIS_FIL_194, PSEUDO_190, anneeDebutSaison26b, chatRate206, classementSaison, cleanPseudo, createurJoueur216, decoderPng17q, defiParId217, defiRate216, dispoRate190, distanceKmServeur192, encoderPng17q, etatGlobal, filRate194, geocodeRate179, geocoder165, iconeClub17o, ipClient, joueurDuClub, logAuditReq, majEtBroadcast, matchDuClub, normDate190, plateformeIcone226, pointsParTournoi, providerGeocode165, ratePublic256, reglesProno284, servirImageClub17n, sigRate205, themeDuClub, tournoiActif, tournoiAmical216, usageBeacons31, vueMatch }));
const express = require('express');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { db, clubParDefaut, clubParSlug } = require('../db');
const bracket = require('../bracket');
const push = require('../push');
const comptes = require('../comptes');

module.exports = function publicRoutes314({ ACCENT_PLATEFORME_226, BASE_URL, EMOJIS_FIL_194, PSEUDO_190, anneeDebutSaison26b, chatRate206, classementSaison, cleanPseudo, createurJoueur216, decoderPng17q, defiParId217, defiRate216, dispoRate190, distanceKmServeur192, encoderPng17q, etatGlobal, filRate194, geocodeRate179, geocoder165, iconeClub17o, ipClient, joueurDuClub, logAuditReq, majEtBroadcast, matchDuClub, normDate190, plateformeIcone226, pointsParTournoi, providerGeocode165, ratePublic256, reglesProno284, servirImageClub17n, sigRate205, themeDuClub, tournoiActif, tournoiAmical216, usageBeacons31, vueMatch }) {
  const router = express.Router();

  router.get('/api/etat', (req, res) => res.json(etatGlobal(req)));

  router.post('/api/usage', (req, res) => {
    try {
      const page31 = String((req.body && req.body.page) || '').trim().slice(0, 80) || 'accueil'; // 267: query incluse (UTM des liens partagés)
      const cle31 = ipClient(req) + '\u0001' + req.club.id + '\u0001' + (req.compte ? req.compte.id : '-') + '\u0001' + page31;
      const maintenant31 = Date.now();
      if (maintenant31 - (usageBeacons31.get(cle31) || 0) < 30000) return res.status(204).end();
      if (usageBeacons31.size > 50000) usageBeacons31.clear(); // garde-fou mémoire
      usageBeacons31.set(cle31, maintenant31);
      const actif31 = tournoiActif(req.club.id);
      db.prepare("INSERT INTO usage_page (club_id, tournoi_id, page, compte_id, created_at) VALUES (?, ?, ?, ?, datetime('now'))")
        .run(req.club.id, actif31 ? actif31.id : null, page31, req.compte ? req.compte.id : null);
    } catch {}
    res.status(204).end();
  });

  router.get('/api/elo', (req, res) => {
    const rows = db.prepare(`
      SELECT c.id, c.pseudo, c.elo, cl.slug AS club_slug, cl.nom AS club_nom,
        (SELECT COUNT(*) FROM match m
          JOIN joueur ja ON ja.id = m.joueur1_id JOIN joueur jb ON jb.id = m.joueur2_id
          WHERE m.etat IN ('termine','forfait') AND m.gagnant_id IS NOT NULL
            AND (ja.compte_id = c.id OR jb.compte_id = c.id)) AS matchs
      FROM compte c LEFT JOIN club cl ON cl.id = c.club_id
      WHERE c.actif = 1 ORDER BY c.elo DESC, c.pseudo COLLATE NOCASE LIMIT 50`).all();
    res.json({ base: 1200, k: 32, classement: rows });
  });

  router.get('/api/clubs', (req, res) => {
    res.json({ clubs: db.prepare('SELECT * FROM club WHERE actif = 1 ORDER BY id').all().map(c => { // 84 + 165: liste publique du hub ; 165 expose adresse + lat/lon UNIQUEMENT si le club a coché partager_position (on ne renvoie que id/slug/nom/demo/adresse/lat/lon, jamais de champ sensible)
      const th = themeDuClub(c);
      return { id: c.id, slug: c.slug, nom: c.nom, demo: !!c.demo, adresse: th.adresse, ...(th.partager_position ? { lat: th.lat, lon: th.lon } : {}) };
    }) });
  });

  router.get('/api/annuaire', (req, res) => {
    const q237 = String(req.query.q || '').trim().toLowerCase().slice(0, 80);
    const disc237 = String(req.query.discipline || '').trim().toLowerCase().slice(0, 30);
    const ffb237 = req.query.ffb === '1';
    const com237 = req.query.commercial === '1';
    const lat237 = req.query.lat !== undefined && req.query.lat !== '' ? Number(req.query.lat) : null;
    const lon237 = req.query.lon !== undefined && req.query.lon !== '' ? Number(req.query.lon) : null;
    const rayon237 = Math.min(500, Math.max(1, Number(req.query.rayon) || 50));
    const limit237 = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
    let rows = db.prepare('SELECT * FROM club_externe WHERE actif = 1').all(); // jamais les salles fermées
    if (q237) rows = rows.filter(r => (r.nom + ' ' + r.ville + ' ' + r.cp + ' ' + r.departement + ' ' + r.region + ' ' + r.adresse).toLowerCase().includes(q237));
    if (disc237) rows = rows.filter(r => { try { return (JSON.parse(r.disciplines_json || '{}')[disc237] || 0) > 0; } catch (e) { return false; } });
    if (ffb237) rows = rows.filter(r => r.ffb === 1);
    if (com237) rows = rows.filter(r => r.salle_commerciale === 1);
    const avecPos237 = lat237 != null && !Number.isNaN(lat237) && lon237 != null && !Number.isNaN(lon237);
    if (avecPos237) {
      for (const r of rows) { const d = distanceKmServeur192({ lat: r.lat, lon: r.lon }, { lat: lat237, lon: lon237 }); r.distance_km = d != null ? Math.round(d * 10) / 10 : null; }
      rows = rows.filter(r => r.distance_km != null && r.distance_km <= rayon237);
      rows.sort((a, b) => (a.distance_km - b.distance_km) || String(a.nom).localeCompare(String(b.nom)));
    } else {
      rows.sort((a, b) => String(a.region + '|' + a.departement + '|' + a.ville + '|' + a.nom).localeCompare(String(b.region + '|' + b.departement + '|' + b.ville + '|' + b.nom)));
    }
    const total237 = rows.length;
    res.json({
      total: total237,
      clubs: rows.slice(0, limit237).map(r => ({
        id: r.id, nom: r.nom, adresse: r.adresse, ville: r.ville, cp: r.cp, departement: r.departement, region: r.region,
        tel: r.tel, email: r.email, lat: r.lat, lon: r.lon,
        ffb: !!r.ffb, salle_commerciale: !!r.salle_commerciale, type_lieu: r.type_lieu,
        disciplines: (() => { try { return JSON.parse(r.disciplines_json || '{}'); } catch (e) { return {}; } })(),
        distance_km: r.distance_km != null ? r.distance_km : null,
        maps: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(r.adresse + ', ' + r.cp + ' ' + r.ville + ', France'),
      })),
    });
  });

  router.get('/api/plateforme', (req, res) => {
    const clubs20a = db.prepare('SELECT * FROM club WHERE actif = 1 ORDER BY id').all().map(c => { // 165: adresse + lat/lon (opt-in partager_position) pour le hub « autour de moi »
      const th = themeDuClub(c);
      return { id: c.id, slug: c.slug, nom: c.nom, adresse: th.adresse, ...(th.partager_position ? { lat: th.lat, lon: th.lon } : {}) }; // 180: id (déjà public via /api/clubs) pour épingler un favori depuis « Rechercher un club »
    });
    // 176: t.categorie + t.evenement exposés pour le calendrier du hub
    const t20a = db.prepare(`SELECT t.id, t.nom, t.statut, t.taille, t.date_heure, t.lieu, t.categorie, t.evenement, c.slug AS club_slug, c.nom AS club_nom,
      (SELECT COUNT(*) FROM joueur j WHERE j.tournoi_id = t.id) AS inscrits
      FROM tournoi t JOIN club c ON c.id = COALESCE(t.club_id, (SELECT MIN(id) FROM club))
      WHERE t.statut IN ('inscription', 'en_cours') AND c.actif = 1
      ORDER BY CASE t.statut WHEN 'en_cours' THEN 0 ELSE 1 END, t.id DESC`).all();
    const actus20a = db.prepare(`SELECT a.id, a.texte, a.epingle, a.created_at, c.slug AS club_slug, c.nom AS club_nom
      FROM actu a JOIN club c ON c.id = a.club_id
      WHERE c.actif = 1 ORDER BY a.epingle DESC, a.id DESC LIMIT 12`).all(); // 168: actus des clubs actifs (épinglées d'abord) pour le hub
    // 228: jamais de null en JSON cote hub (categorie/evenement/lieu SQL NULL -> '') : plus de « nullnull » affiche a cote du nom
    res.json({ clubs: clubs20a, tournois: t20a.map(tn => ({ ...tn, categorie: tn.categorie || '', evenement: tn.evenement || '', lieu: tn.lieu || '' })), actus: actus20a, annuaire_total: db.prepare('SELECT COUNT(*) c FROM club_externe WHERE actif = 1').get().c }); // 237: nb de salles vivantes pour le lien annuaire du hub
  });

  router.get('/api/plateforme/dispos', (req, res) => {
    db.prepare("DELETE FROM disponibilite WHERE expire_at <= datetime('now')").run(); // 191: purge lazy globale
    const q192 = req.query || {};
    const latQ192 = Number(q192.lat), lonQ192 = Number(q192.lon);
    const avecPos192 = Number.isFinite(latQ192) && Number.isFinite(lonQ192) && Math.abs(latQ192) <= 90 && Math.abs(lonQ192) <= 180;
    const rayon192 = Math.min(200, Math.max(1, Number(q192.rayon) || 50)); // clamp 1-200 km, défaut 50
    let rows = db.prepare(`SELECT d.id, d.club_id, d.compte_id, d.pseudo, d.message, d.debut, d.fin, d.created_at, d.statut, d.pris_par, c.slug AS club_slug, c.nom AS club_nom
      FROM disponibilite d JOIN club c ON c.id = d.club_id
      WHERE c.actif = 1 AND d.expire_at > datetime('now')
      ORDER BY d.debut ASC, d.id ASC LIMIT 50`).all();
    if (avecPos192) { // 192: filtre rayon + distance_km, tri distance puis début ; club sans partage_position exclu (jamais de fuite de position)
      const pos192 = { lat: latQ192, lon: lonQ192 };
      const themes192 = new Map();
      rows = rows.map(r => {
        if (!themes192.has(r.club_id)) themes192.set(r.club_id, db.prepare('SELECT theme_json FROM club WHERE id = ?').get(r.club_id));
        const th = themeDuClub(themes192.get(r.club_id));
        const d = (th.partager_position && typeof th.lat === 'number' && typeof th.lon === 'number') ? distanceKmServeur192(pos192, { lat: th.lat, lon: th.lon }) : null;
        return d == null ? null : { ...r, distance_km: Math.round(d * 10) / 10, _d: d };
      }).filter(Boolean).filter(r => r._d <= rayon192)
        .sort((a, b) => (a._d - b._d) || (a.debut < b.debut ? -1 : 1))
        .map(r => { const { _d, ...pub } = r; return pub; });
    }
    rows = rows.map(({ club_id, compte_id, ...pub }) => ({ ...pub, mine: !!(req.compte && compte_id === req.compte.id) })); // 193: jamais de club_id/compte_id, flag mine uniquement
    res.json({ dispos: rows });
  });

  router.get('/api/plateforme/geocode', async (req, res) => {
    const q179 = String(req.query.q || '').trim().slice(0, 120);
    if (!q179) return res.status(400).json({ error: 'Paramètre q requis (ville ou code postal)' });
    const provider = providerGeocode165();
    if (provider === 'off') return res.status(503).json({ error: 'Géocodage désactivé sur ce serveur (GEOCODE_PROVIDER=off)', provider });
    const ip179 = req.ip || 'inconnu';
    const now179 = Date.now();
    const arr179 = (geocodeRate179.get(ip179) || []).filter((t) => now179 - t < 600000);
    if (arr179.length >= 10) return res.status(429).json({ error: 'Trop de recherches — réessaie dans une minute.', provider });
    arr179.push(now179);
    geocodeRate179.set(ip179, arr179);
    if (geocodeRate179.size > 5000) geocodeRate179.clear();
    const out = await geocoder165(q179, provider);
    if (out.status !== 200) return res.status(out.status).json({ error: out.error, provider });
    res.json({ ok: true, provider, lat: out.lat, lon: out.lon, label: out.label });
  });

  router.get('/api/plateforme/joueurs', (req, res) => {
    const q20a = String(req.query.q || '').trim().slice(0, 40);
    if (q20a.length < 2) return res.json({ joueurs: [] });
    const like20a = '%' + q20a.replace(/[\\%_]/g, (m) => '\\' + m) + '%';
    const rows20a = db.prepare(`SELECT j.pseudo, COUNT(*) AS nb20a, MAX(j.id) AS joueur_id20a, c.slug AS club_slug, c.nom AS club_nom
      FROM joueur j JOIN tournoi t ON t.id = j.tournoi_id
      JOIN club c ON c.id = COALESCE(t.club_id, (SELECT MIN(id) FROM club))
      WHERE j.pseudo LIKE ? ESCAPE '\\' AND c.actif = 1
      GROUP BY j.pseudo COLLATE NOCASE, c.id
      ORDER BY UPPER(j.pseudo), nb20a DESC
      LIMIT 120`).all(like20a);
    const parPseudo20a = new Map();
    for (const r of rows20a) {
      const cle20a = r.pseudo.toUpperCase();
      if (!parPseudo20a.has(cle20a)) { if (parPseudo20a.size >= 20) break; parPseudo20a.set(cle20a, { pseudo: r.pseudo, clubs: [] }); }
      parPseudo20a.get(cle20a).clubs.push({ slug: r.club_slug, nom: r.club_nom, nb: r.nb20a, joueur_id: r.joueur_id20a });
    }
    res.json({ joueurs: [...parPseudo20a.values()] });
  });

  router.get('/api/club-theme', (req, res) => {
    const th17k = themeDuClub(req.club);
    // 17n: textes courts de la page Le club servis ici (adresse/description/contact) ; les images lourdes (bannière, fond TV)
    // ne passent JAMAIS dans ce payload appelé à chaque page : routes dédiées ci-dessous avec cache navigateur
    res.json({ slug: req.club.slug, nom: req.club.nom, accent: th17k.accent, font: th17k.font, logo: th17k.logo, logo_mode: th17k.logo_mode, adresse: th17k.adresse, description: th17k.description, contact: th17k.contact, demo: !!req.club.demo }); // 17k + 84: demo public (badge 🧪)
  });

  router.get('/api/club-actu', (req, res) => {
    const actus = db.prepare('SELECT id, texte, epingle, created_at FROM actu WHERE club_id = ? ORDER BY epingle DESC, id DESC LIMIT 50').all(req.club.id);
    res.json({ actus }); // épinglées d abord, puis de la plus récente à la plus ancienne
  });

  router.get('/api/club-calendrier', (req, res) => {
    const base = 'FROM tournoi t LEFT JOIN joueur j ON j.id = t.champion_id WHERE t.club_id = ?';
    const a_venir = db.prepare('SELECT t.id, t.nom, t.statut, t.lieu, t.date_heure AS date ' + base + " AND t.statut IN ('inscription','en_cours') ORDER BY COALESCE(t.date_heure, t.created_at) ASC LIMIT 30").all(req.club.id);
    const passes = db.prepare('SELECT t.id, t.nom, t.statut, t.lieu, t.date_heure AS date, COALESCE(t.date_heure, t.created_at) AS tri, j.pseudo AS champion ' + base + " AND t.statut = 'termine' ORDER BY tri DESC LIMIT 30").all(req.club.id);
    res.json({ a_venir, passes }); // à venir : inscriptions et tournois en cours, passés : champion a la médaille
  });

  router.get('/api/club-banniere', (req, res) => servirImageClub17n(req, res, 'banniere'));

  router.get('/api/club-tv-fond', (req, res) => servirImageClub17n(req, res, 'tv_fond'));

  router.get('/api/club-icone', (req, res) => { // 17o: ?club= pris en charge (la requête d un manifeste n envoie pas X-Club)
    const ic17o = iconeClub17o(req.club);
    if (!ic17o) return res.redirect(302, '/icon-192.png'); // pas d icône -> générique de l app (jamais 204 : iOS et Android n aiment pas)
    res.setHeader('Content-Type', ic17o.type);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(ic17o.donnees);
  });

  router.get('/api/club-splash', (req, res) => {
    const slug17q = String(req.query.club || '').trim();
    const club17q = slug17q === 'plateforme' ? null : (slug17q ? (clubParSlug(slug17q) || clubParDefaut()) : clubParDefaut()); // 226: club=plateforme -> splash plateforme ; sinon slug inconnu -> club par défaut
    const w17q = Number(req.query.w), h17q = Number(req.query.h);
    if (!Number.isInteger(w17q) || !Number.isInteger(h17q) || w17q < 320 || w17q > 3000 || h17q < 480 || h17q > 3500)
      return res.status(400).json({ error: 'Dimensions invalides (attendu : w entre 320 et 3000, h entre 480 et 3500)' });
    const th17q = club17q ? themeDuClub(club17q) : { accent: ACCENT_PLATEFORME_226 }; // 226
    const hex17q = /^#([0-9a-fA-F]{6})$/.exec(String(th17q.accent || ''));
    const fond17q = hex17q ? [parseInt(hex17q[1].slice(0, 2), 16), parseInt(hex17q[1].slice(2, 4), 16), parseInt(hex17q[1].slice(4, 6), 16)] : [230, 59, 122];
    const ic17q = club17q ? iconeClub17o(club17q) : plateformeIcone226(); // 226
    const pngSrc17q = ic17q && ic17q.type === 'image/png' ? decoderPng17q(ic17q.donnees) : null; // JPEG : pas de décodeur -> fond seul
    const rgba17q = Buffer.alloc(w17q * h17q * 4);
    for (let i = 0; i < w17q * h17q; i++) { rgba17q[i * 4] = fond17q[0]; rgba17q[i * 4 + 1] = fond17q[1]; rgba17q[i * 4 + 2] = fond17q[2]; rgba17q[i * 4 + 3] = 255; }
    if (pngSrc17q) {
      const cible17q = Math.round(w17q * 0.45);
      const x017q = Math.round((w17q - cible17q) / 2), y017q = Math.round((h17q - cible17q) / 2);
      for (let dy17q = 0; dy17q < cible17q; dy17q++) for (let dx17q = 0; dx17q < cible17q; dx17q++) {
        const sx17q = Math.min(pngSrc17q.w - 1, Math.floor(dx17q * pngSrc17q.w / cible17q));
        const sy17q = Math.min(pngSrc17q.h - 1, Math.floor(dy17q * pngSrc17q.h / cible17q));
        const s17q = (sy17q * pngSrc17q.w + sx17q) * 4;
        const al17q = pngSrc17q.rgba[s17q + 3] / 255;
        const d17q = ((y017q + dy17q) * w17q + x017q + dx17q) * 4;
        rgba17q[d17q] = Math.round(pngSrc17q.rgba[s17q] * al17q + fond17q[0] * (1 - al17q));
        rgba17q[d17q + 1] = Math.round(pngSrc17q.rgba[s17q + 1] * al17q + fond17q[1] * (1 - al17q));
        rgba17q[d17q + 2] = Math.round(pngSrc17q.rgba[s17q + 2] * al17q + fond17q[2] * (1 - al17q));
      }
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(encoderPng17q(w17q, h17q, rgba17q));
  });

  router.get('/api/og/defaut.png', (req, res) => res.redirect(302, '/api/club-splash?w=1200&h=630&club=plateforme'));

  router.get('/api/og/club.png', (req, res) => res.redirect(302, '/api/club-splash?w=1200&h=630' + (String(req.query.club || '').trim() ? '&club=' + encodeURIComponent(String(req.query.club).trim()) : '')));

  router.get('/api/og/match.png', (req, res) => res.redirect(302, '/api/og/club.png' + (req.query.club ? '?club=' + encodeURIComponent(String(req.query.club)) : '')));

  router.get('/api/og/tournoi.png', (req, res) => res.redirect(302, '/api/og/club.png' + (req.query.club ? '?club=' + encodeURIComponent(String(req.query.club)) : '')));

  router.get('/api/og/story.png', (req, res) => res.redirect(302, '/api/club-splash?w=1080&h=1920' + (String(req.query.club || '').trim() ? '&club=' + encodeURIComponent(String(req.query.club).trim()) : '')));

  router.get('/api/pronostics', (req, res) => {
    const t = db.prepare('SELECT * FROM tournoi WHERE id = ? AND club_id = ?').get(Number(req.query.tournoi_id), req.club.id);
    if (!t) return res.status(404).json({ error: 'Tournoi introuvable' });
    const gagnants = {}; for (const m of db.prepare('SELECT id, gagnant_id FROM match WHERE tournoi_id = ?').all(t.id)) gagnants[m.id] = m.gagnant_id;
    const regles284 = reglesProno284(req.club); // 284. barème du club (défaut 10/2)
    const pointsDe275 = (p) => p.type === 'champion'
      ? (t.champion_id != null && p.valeur === t.champion_id ? regles284.champion : 0)
      : (gagnants[p.cible_id] != null && p.valeur === gagnants[p.cible_id] ? regles284.match : 0); // à la volée : aucun hook, aucune incohérence possible
    const mes = req.compte ? db.prepare('SELECT type, cible_id, valeur FROM pronostic WHERE tournoi_id = ? AND compte_id = ?').all(t.id, req.compte.id).map(p => ({ type: p.type, cible_id: p.cible_id, valeur: p.valeur, points: pointsDe275(p) })) : [];
    const classement = db.prepare(`
      SELECT c.pseudo, SUM(
        CASE WHEN p.type = 'champion' THEN (CASE WHEN p.valeur = ? THEN ? ELSE 0 END)
             ELSE (CASE WHEN m.gagnant_id IS NOT NULL AND p.valeur = m.gagnant_id THEN ? ELSE 0 END)
        END) AS pts, COUNT(*) AS n
      FROM pronostic p JOIN compte c ON c.id = p.compte_id
      LEFT JOIN match m ON p.type = 'match' AND m.id = p.cible_id
      WHERE p.tournoi_id = ? AND p.club_id = ?
      GROUP BY c.id ORDER BY pts DESC, n DESC, c.pseudo LIMIT 10`).all(t.champion_id, regles284.champion, regles284.match, t.id, req.club.id);
    res.json({ tournoi: { id: t.id, statut: t.statut, champion_id: t.champion_id }, mes, classement, regles: regles284 }); // 284. barème du club renvoyé au front
  });

  router.post('/api/pronostics', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Compte requis pour pronostiquer' });
    const t = db.prepare('SELECT * FROM tournoi WHERE id = ? AND club_id = ?').get(Number(req.body && req.body.tournoi_id), req.club.id);
    if (!t) return res.status(404).json({ error: 'Tournoi introuvable' });
    const type = String((req.body && req.body.type) || '');
    const valeur = Number(req.body && req.body.valeur);
    if (!['champion', 'match'].includes(type) || !valeur) return res.status(400).json({ error: 'type (champion|match) et valeur (joueur_id) requis' });
    const cible = type === 'champion' ? t.id : Number(req.body.cible_id);
    if (type === 'champion') {
      if (t.statut !== 'inscription') return res.status(409).json({ error: 'Pronostic champion ouvert uniquement pendant les inscriptions (avant le tirage)' });
      if (!db.prepare('SELECT 1 FROM joueur WHERE id = ? AND tournoi_id = ?').get(valeur, t.id)) return res.status(400).json({ error: 'Joueur inconnu dans ce tournoi' });
    } else {
      const m = db.prepare('SELECT * FROM match WHERE id = ? AND tournoi_id = ?').get(cible, t.id);
      if (!m) return res.status(404).json({ error: 'Match introuvable' });
      // 289: un match auto-lancé (en_cours) à 0-0 ne divulgue encore rien -> prono autorisé ; dès qu'une manche est terminée (score > 0), c'est fermé (anti-triche)
      if (!['prevu', 'pret', 'en_cours'].includes(m.etat) || (m.etat === 'en_cours' && ((m.score1 || 0) + (m.score2 || 0)) > 0))
        return res.status(409).json({ error: 'Pronostic ouvert uniquement avant la première manche terminée (prevu/pret, ou en cours à 0-0)' });
      // 319: un joueur ne peut PAS pronostiquer son propre match (compte rattaché à joueur1 ou joueur2) — le prono « champion = soi » reste autorisé en phase inscriptions
      if (db.prepare('SELECT 1 FROM joueur WHERE id IN (?, ?) AND compte_id = ?').get(m.joueur1_id, m.joueur2_id, req.compte.id))
        return res.status(409).json({ error: 'Pronostic sur son propre match interdit' });
      if (m.joueur1_id !== valeur && m.joueur2_id !== valeur) return res.status(400).json({ error: 'valeur doit être l’un des 2 joueurs du match' });
    }
    db.prepare(`INSERT INTO pronostic (club_id, tournoi_id, compte_id, type, cible_id, valeur) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(compte_id, tournoi_id, type, cible_id) DO UPDATE SET valeur = excluded.valeur`).run(req.club.id, t.id, req.compte.id, type, cible, valeur);
    logAuditReq(req, 'pronostic', `tournoi ${t.id} ${type} cible ${cible}`, null, { valeur });
    res.json({ ok: true });
  });

  router.get('/api/pronostics/saison', (req, res) => {
    const annee = /^\d{4}$/.test(String(req.query.annee || '')) ? String(req.query.annee).trim() : String(new Date().getUTCFullYear());
    const regles = reglesProno284(req.club);
    // points gagnés sur les pronos de l'année (champion + matchs), barème du club appliqué à la volée
    const rows = db.prepare(`
      SELECT p.compte_id, c.pseudo,
        SUM(CASE WHEN p.type = 'champion' THEN (CASE WHEN p.valeur = t.champion_id THEN ? ELSE 0 END)
                 ELSE (CASE WHEN m.gagnant_id IS NOT NULL AND p.valeur = m.gagnant_id THEN ? ELSE 0 END) END) AS pts,
        COUNT(*) AS n
      FROM pronostic p
      JOIN compte c ON c.id = p.compte_id
      JOIN tournoi t ON t.id = p.tournoi_id
      LEFT JOIN match m ON p.type = 'match' AND m.id = p.cible_id
      WHERE p.club_id = ? AND strftime('%Y', t.created_at) = ?
      GROUP BY p.compte_id`).all(regles.champion, regles.match, req.club.id, annee);
    // ajustements manuels de la même année
    const ajusts = db.prepare(`SELECT compte_id, SUM(delta) AS ajust FROM prono_ajustement
      WHERE club_id = ? AND strftime('%Y', created_at) = ? GROUP BY compte_id`).all(req.club.id, annee);
    const mapAjust = {}; for (const a of ajusts) mapAjust[a.compte_id] = a.ajust;
    const classement = rows.map(r => ({ compte_id: r.compte_id, pseudo: r.pseudo, pts: r.pts, n: r.n, ajust: mapAjust[r.compte_id] || 0, total: r.pts + (mapAjust[r.compte_id] || 0) }));
    for (const a of ajusts) { // comptes avec un ajustement mais aucun prono cette année
      if (!rows.some(r => r.compte_id === a.compte_id)) {
        const c = db.prepare('SELECT pseudo FROM compte WHERE id = ?').get(a.compte_id);
        if (c) classement.push({ compte_id: a.compte_id, pseudo: c.pseudo, pts: 0, n: 0, ajust: a.ajust, total: a.ajust });
      }
    }
    classement.sort((x, y) => y.total - x.total || y.pts - x.pts || String(x.pseudo).localeCompare(String(y.pseudo)));
    const annees = db.prepare("SELECT DISTINCT strftime('%Y', created_at) AS y FROM tournoi WHERE club_id = ? ORDER BY y DESC").all(req.club.id).map(r => r.y);
    const mes = req.compte ? (classement.find(r => r.compte_id === req.compte.id) || null) : null;
    res.json({ annee, regles, annees, classement: classement.slice(0, 100), mes });
  });

  router.get('/api/club/stats', (req, res) => {
    const clubId = req.club.id;
    const resume = db.prepare(`SELECT COUNT(*) matchs,
      SUM(CASE WHEN etat IN ('termine','forfait') THEN 1 ELSE 0 END) termines,
      SUM(CASE WHEN etat = 'forfait' THEN 1 ELSE 0 END) forfaits,
      COUNT(DISTINCT table_id) tables_utilisees
      FROM match WHERE tournoi_id IN (SELECT id FROM tournoi WHERE club_id = ?)`).get(clubId) || {};
    // durée moyenne d'un match terminé = dernier match_event - started_at (pas de colonne duree_s en base)
    const durees234 = db.prepare(`SELECT m.started_at s, (SELECT MAX(created_at) FROM match_event e WHERE e.match_id = m.id) fin FROM match m
      WHERE m.tournoi_id IN (SELECT id FROM tournoi WHERE club_id = ?) AND m.started_at IS NOT NULL AND m.etat IN ('termine','forfait')`).all(clubId);
    resume.duree_moy = durees234.length ? Math.round(durees234.reduce((a, r) => a + Math.max(0, (Date.parse(String(r.fin).replace(' ', 'T') + 'Z') - Date.parse(String(r.s).replace(' ', 'T') + 'Z')) / 1000), 0) / durees234.length) : null;
    const parJour = db.prepare(`SELECT substr(started_at, 1, 10) jour, COUNT(*) n FROM match
      WHERE tournoi_id IN (SELECT id FROM tournoi WHERE club_id = ?) AND started_at IS NOT NULL AND started_at >= datetime('now', '-30 days')
      GROUP BY jour ORDER BY jour`).all(clubId);
    const parTable = db.prepare(`SELECT table_id, COUNT(*) n FROM match
      WHERE tournoi_id IN (SELECT id FROM tournoi WHERE club_id = ?) AND table_id IS NOT NULL
      GROUP BY table_id ORDER BY n DESC, table_id LIMIT 8`).all(clubId);
    const topJoueur = db.prepare(`SELECT j.pseudo, COUNT(DISTINCT m.id) n FROM match m JOIN joueur j ON (j.id = m.joueur1_id OR j.id = m.joueur2_id)
      WHERE m.tournoi_id IN (SELECT id FROM tournoi WHERE club_id = ?) AND m.etat IN ('termine','forfait') AND m.joueur1_id IS NOT NULL AND m.joueur2_id IS NOT NULL
      GROUP BY LOWER(j.pseudo) ORDER BY n DESC, j.pseudo LIMIT 1`).get(clubId) || null;
    const totaux = db.prepare(`SELECT (SELECT COUNT(*) FROM tournoi WHERE club_id = ?) tournois,
      (SELECT COUNT(DISTINCT LOWER(pseudo)) FROM joueur j JOIN tournoi t ON t.id = j.tournoi_id WHERE t.club_id = ?) joueurs`).get(clubId, clubId);
    res.json({ resume, parJour, parTable, topJoueur, tournois: totaux.tournois || 0, joueurs: totaux.joueurs || 0 });
  });

  router.get('/api/stats-joueurs', (req, res) => {
    const rows = db.prepare(`
      SELECT MIN(j.id) id, j.pseudo,
             COUNT(DISTINCT m.id) joues,
             SUM(CASE WHEN m.gagnant_id IS NOT NULL AND (m.joueur1_id = j.id OR m.joueur2_id = j.id) AND m.gagnant_id = j.id THEN 1 ELSE 0 END) gagnes,
             COUNT(DISTINCT t.id) tournois,
             COUNT(DISTINCT CASE WHEN t.champion_id = j.id THEN t.id END) titres
      FROM joueur j
      JOIN tournoi t ON t.id = j.tournoi_id AND t.club_id = ? AND t.statut <> 'amical'
      LEFT JOIN match m ON m.tournoi_id = j.tournoi_id AND (m.joueur1_id = j.id OR m.joueur2_id = j.id) AND m.joueur1_id IS NOT NULL AND m.joueur2_id IS NOT NULL AND m.etat IN ('termine', 'forfait') AND m.gagnant_id IS NOT NULL
      GROUP BY LOWER(j.pseudo)
      ORDER BY gagnes DESC, joues DESC
    `).all(req.club.id);
    // points totaux = somme sur tous les tournois (passés inclus)
    const ptsAgg = {}; // par pseudo (un joueur = plusieurs ids, un par tournoi)
    for (const j of db.prepare('SELECT j.id, LOWER(j.pseudo) p FROM joueur j JOIN tournoi t ON t.id = j.tournoi_id AND t.club_id = ?').all(req.club.id)) {
      for (const t of db.prepare("SELECT id FROM tournoi WHERE club_id = ? AND statut <> 'amical'").all(req.club.id)) { // 216
        const pts = pointsParTournoi(t.id);
        if (pts[j.id]) ptsAgg[j.p] = (ptsAgg[j.p] || 0) + pts[j.id];
      }
    }
    const evAgg = db.prepare(`
      SELECT e.joueur_id,
             SUM(CASE WHEN e.type = 'runout' THEN 1 ELSE 0 END) runouts
      FROM match_event e JOIN match m ON m.id = e.match_id JOIN tournoi t ON t.id = m.tournoi_id AND t.club_id = ? AND t.statut <> 'amical'
      GROUP BY e.joueur_id
    `).all(req.club.id).reduce((a, r) => (a[r.joueur_id] = r, a), {});
    // manches gagnées par joueur = somme de ses scores dans ses matchs (évite le double comptage runout+manche)
    const manchesAgg = db.prepare(`
      SELECT m.joueur1_id jid, SUM(m.score1) s FROM match m JOIN tournoi t ON t.id = m.tournoi_id AND t.club_id = ? WHERE m.joueur1_id IS NOT NULL AND m.joueur2_id IS NOT NULL AND m.etat != 'prevu' GROUP BY m.joueur1_id
      UNION ALL
      SELECT m.joueur2_id jid, SUM(m.score2) s FROM match m JOIN tournoi t ON t.id = m.tournoi_id AND t.club_id = ? WHERE m.joueur1_id IS NOT NULL AND m.joueur2_id IS NOT NULL AND m.etat != 'prevu' GROUP BY m.joueur2_id
    `).all(req.club.id, req.club.id).reduce((a, r) => (a[r.jid] = (a[r.jid] || 0) + (r.s || 0), a), {});
    res.json({ joueurs: rows.map(r => ({
      id: r.id,
      pseudo: r.pseudo,
      points: ptsAgg[r.pseudo.toLowerCase()] || 0,
      manches: manchesAgg[r.id] || 0,
      runouts: evAgg[r.id] ? evAgg[r.id].runouts : 0,
      joues: r.joues,
      gagnes: r.gagnes || 0,
      perdus: r.joues - (r.gagnes || 0),
      pct: r.joues ? Math.round(((r.gagnes || 0) / r.joues) * 100) : 0,
      tournois: r.tournois || 0,
      titres: r.titres || 0,
    })) });
  });

  router.get('/api/classement-saison', (req, res) => {
    let annee26 = null;
    if (req.query.annee != null && /^\d{4}$/.test(String(req.query.annee).trim())) annee26 = String(req.query.annee).trim();
    const debut26b = themeDuClub(req.club).saison_debut; // 26b: début de saison du club (MM-JJ)
    const dmj26b = debut26b.split('-').map(Number);
    const annees26 = [...new Set(db.prepare("SELECT created_at FROM tournoi WHERE club_id = ? AND statut = 'termine' ORDER BY id").all(req.club.id)
      .map((r26b) => anneeDebutSaison26b(r26b.created_at, dmj26b[0], dmj26b[1])).filter((v26b) => v26b != null))].sort((a26b, b26b) => b26b - a26b); // 26b: années de DÉBUT de saison, jamais l année civile
    const label26b = (dmj26b[0] === 1 && dmj26b[1] === 1) ? ((a26b) => String(a26b)) : ((a26b) => a26b + '-' + (a26b + 1)); // 01-01 = année civile : libellé réduit à l année seule
    res.json({
      classement: classementSaison(req.club.id, annee26, debut26b),
      annees: annees26, // compat 26a : année de DÉBUT de saison
      saisons: annees26.map((a26b) => ({ annee: String(a26b), label: label26b(a26b) })), // 26b: « Saison 2026-2027 » dans le sélecteur
    });
  });

  router.post('/api/signalement', (req, res) => {
    const ip = ipClient(req);
    const maintenant = Date.now();
    const file = (sigRate205.get(ip) || []).filter(ts => maintenant - ts < 10 * 60 * 1000);
    if (file.length >= 3) return res.status(429).json({ error: 'Trop de signalements, réessaie dans 10 min' });
    file.push(maintenant);
    sigRate205.set(ip, file);
    if (sigRate205.size > 5000) sigRate205.clear();
    const motif = (typeof req.body.motif === 'string' ? req.body.motif.trim() : '').slice(0, 200);
    if (!motif) return res.status(400).json({ error: 'Motif requis (200 caractères max)' });
    const clubId205 = req.club ? req.club.id : clubParDefaut().id;
    let tournoiId205 = null, matchId205 = null, joueurId205 = null, cible205 = '';
    if (req.body.match_id != null) {
      const m205 = matchDuClub(req, req.body.match_id);
      if (!m205) return res.status(404).json({ error: 'Match introuvable dans ce club' });
      matchId205 = m205.id; tournoiId205 = m205.tournoi_id;
      cible205 = `match ${m205.bracket.toLowerCase()}${m205.tour}-${String(m205.position).padStart(3, '0')}`;
    } else if (req.body.joueur_id != null) {
      const j205 = joueurDuClub(req, req.body.joueur_id);
      if (!j205) return res.status(404).json({ error: 'Joueur introuvable dans ce club' });
      joueurId205 = j205.id; tournoiId205 = j205.tournoi_id;
      cible205 = `joueur ${j205.pseudo}`;
    } else {
      return res.status(400).json({ error: 'match_id ou joueur_id requis' });
    }
    let auteur205, compteId205 = null;
    if (req.compte) { compteId205 = req.compte.id; auteur205 = req.compte.pseudo; }
    else {
      auteur205 = cleanPseudo(req.body.pseudo, 40);
      if (!auteur205) return res.status(400).json({ error: 'Pseudo requis (non connecté)' });
    }
    const info = db.prepare('INSERT INTO signalement (club_id, tournoi_id, match_id, joueur_id, auteur_pseudo, auteur_compte_id, motif) VALUES (?, ?, ?, ?, ?, ?, ?)').run(clubId205, tournoiId205, matchId205, joueurId205, auteur205, compteId205, motif);
    logAuditReq(req, 'signalement_cree', `signalement ${info.lastInsertRowid}`, null, { cible: cible205, auteur: auteur205, motif });
    try {
      push.envoyerAdminsClub({
        title: '🚩 Nouveau signalement',
        body: `${auteur205} signale ${cible205} : ${motif.slice(0, 80)}`,
        url: '/admin-tournoi.html',
        tag: 'signalement-' + info.lastInsertRowid,
      }, clubId205, {
        en: { title: '🚩 New report', body: `${auteur205} reports ${cible205}: ${motif.slice(0, 80)}`, url: '/admin-tournoi.html', tag: 'signalement-' + info.lastInsertRowid },
        es: { title: '🚩 Nueva denuncia', body: `${auteur205} denuncia ${cible205}: ${motif.slice(0, 80)}`, url: '/admin-tournoi.html', tag: 'signalement-' + info.lastInsertRowid },
        it: { title: '🚩 Nuova segnalazione', body: `${auteur205} segnala ${cible205}: ${motif.slice(0, 80)}`, url: '/admin-tournoi.html', tag: 'signalement-' + info.lastInsertRowid },
        de: { title: '🚩 Neue Meldung', body: `${auteur205} meldet ${cible205}: ${motif.slice(0, 80)}`, url: '/admin-tournoi.html', tag: 'signalement-' + info.lastInsertRowid },
      }).catch(() => {});
    } catch (e) { console.error('[PUSH] signalement:', e.message); }
    majEtBroadcast();
    res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
  });

  router.post('/api/chat', (req, res) => {
    const ip = ipClient(req);
    const maintenant = Date.now();
    const file = (chatRate206.get(ip) || []).filter(ts => maintenant - ts < 10 * 60 * 1000);
    if (file.length >= 10) return res.status(429).json({ error: 'Trop de messages, réessaie dans 10 min' });
    file.push(maintenant);
    chatRate206.set(ip, file);
    if (chatRate206.size > 5000) chatRate206.clear();
    const brut = (typeof req.body.texte === 'string' ? req.body.texte : '').trim();
    if (!brut || brut.length > 280) return res.status(400).json({ error: 'Message vide ou trop long (280 caractères max)' });
    const clubId206 = req.club ? req.club.id : clubParDefaut().id;
    const recu206 = Number((req.query.tournoi_id || (req.body && req.body.tournoi_id)) || 0) || 0;
    const t206 = (recu206 ? db.prepare("SELECT * FROM tournoi WHERE id = ? AND club_id = ? AND statut IN ('inscription','en_cours')").get(recu206, clubId206) : null) || tournoiActif(clubId206);
    if (!t206) return res.status(409).json({ error: 'Aucun tournoi actif dans ce club' });
    let auteur206, compteId206 = null;
    if (req.compte) { compteId206 = req.compte.id; auteur206 = req.compte.pseudo; }
    else {
      auteur206 = cleanPseudo(req.body.pseudo, 40);
      if (!auteur206) return res.status(400).json({ error: 'Pseudo requis (non connecté)' });
    }
    const ban206 = db.prepare(`SELECT * FROM chat_ban WHERE club_id = ? AND (compte_id = ? OR (? IS NOT NULL AND LOWER(pseudo) = LOWER(?))) AND jusqua > datetime('now') ORDER BY jusqua DESC LIMIT 1`)
      .get(clubId206, compteId206, auteur206, auteur206);
    if (ban206) return res.status(403).json({ error: `Tu es temporairement exclu du chat (jusqu’à ${ban206.jusqua.replace(' ', ' à ')})${ban206.raison ? ' — ' + ban206.raison : ''}` });
    const tok259 = crypto.randomBytes(24).toString('base64url'); // 259: token secret remis UNE FOIS à l'auteur (anti-spoof suppression)
    const info = db.prepare('INSERT INTO chat_msg (club_id, tournoi_id, auteur_pseudo, compte_id, texte, token_hash) VALUES (?, ?, ?, ?, ?, ?)').run(clubId206, t206.id, auteur206, compteId206, brut, crypto.createHash('sha256').update(tok259).digest('hex'));
    logAuditReq(req, 'chat_msg', `chat_msg ${info.lastInsertRowid}`, null, { auteur: auteur206, tournoi: t206.id, len: brut.length });
    majEtBroadcast();
    res.status(201).json({ ok: true, token: tok259, msg: { id: Number(info.lastInsertRowid), auteur_pseudo: auteur206, texte: brut, created_at: db.prepare("SELECT datetime('now') n").get().n } });
  });

  router.delete('/api/chat/msg/:id', (req, res) => {
    if (!ratePublic256('chatdel:' + ipClient(req), 10, 'CHAT_DEL')) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' }); // 256 // 206: l'auteur supprime SON message (compte OU pseudo anonyme), comme 197
    const clubId206 = req.club ? req.club.id : clubParDefaut().id;
    const m = db.prepare('SELECT * FROM chat_msg WHERE id = ? AND club_id = ?').get(req.params.id, clubId206);
    if (!m) return res.status(404).json({ error: 'Message introuvable' });
    const tokBody259 = String((req.body && req.body.token) || '');
    const hashBody259 = tokBody259 ? crypto.createHash('sha256').update(tokBody259).digest('hex') : '';
    // 259: plus de vérification par pseudo (spoofable) — token secret remis à la création, hashé en base
    const estAuteur = req.compte ? (m.compte_id === req.compte.id) : (m.compte_id == null && !!m.token_hash && m.token_hash === hashBody259);
    if (!estAuteur) return res.status(403).json({ error: 'Seul l’auteur peut supprimer son message (token requis pour un message anonyme ; sinon suppression par un admin)' });
    db.prepare('DELETE FROM chat_msg WHERE id = ?').run(m.id);
    logAuditReq(req, 'chat_supprime', 'chat_msg ' + m.id, null, { auteur: m.auteur_pseudo });
    majEtBroadcast();
    res.json({ ok: true });
  });

  router.get('/api/dispos', (req, res) => {
    const clubId190 = req.club ? req.club.id : clubParDefaut().id;
    db.prepare("DELETE FROM disponibilite WHERE expire_at <= datetime('now')").run(); // 190: purge lazy à la lecture
    const rows = db.prepare(`SELECT id, compte_id, pseudo, message, debut, fin, created_at, statut, pris_par, pris_at FROM disponibilite
      WHERE club_id = ? AND expire_at > datetime('now') ORDER BY debut ASC, id ASC`).all(clubId190);
    res.json({ dispos: rows.map(({ compte_id, ...r }) => ({ ...r, mine: !!(req.compte && compte_id === req.compte.id) })) }); // 193: mine (jamais compte_id exposé)
  });

  router.post('/api/dispo', (req, res) => {
    const ip = ipClient(req);
    const maintenant = Date.now();
    const file = (dispoRate190.get(ip) || []).filter(ts => maintenant - ts < 10 * 60 * 1000);
    if (file.length >= 5) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' });
    file.push(maintenant);
    dispoRate190.set(ip, file);
    if (dispoRate190.size > 5000) dispoRate190.clear();
    const clubId190 = req.club ? req.club.id : clubParDefaut().id;
    let compteId = null, pseudo;
    if (req.compte) { compteId = req.compte.id; pseudo = req.compte.pseudo; }
    else {
      pseudo = String(req.body.pseudo || '').trim();
      if (!PSEUDO_190.test(pseudo)) return res.status(400).json({ error: 'Pseudo invalide (2-24 caractères : lettres, chiffres, _ -)' });
    }
    const message = String(req.body.message || '').trim().slice(0, 200);
    const debut = normDate190(req.body.debut);
    const fin = normDate190(req.body.fin);
    if (!debut || !fin) return res.status(400).json({ error: 'Créneau invalide (début et fin requis, format AAAA-MM-JJ HH:MM)' });
    const nowSql = db.prepare("SELECT datetime('now') n").get().n;
    const dMs = new Date(debut.replace(' ', 'T') + 'Z').getTime();
    const fMs = new Date(fin.replace(' ', 'T') + 'Z').getTime();
    if (fin <= nowSql) return res.status(400).json({ error: 'La fin du créneau est déjà passée' });
    if (fMs <= dMs) return res.status(400).json({ error: 'La fin doit être après le début' });
    if (fMs > maintenant + 48 * 3600 * 1000) return res.status(400).json({ error: 'Créneau trop lointain (48 h max : annonce à court terme uniquement)' });
    // 193: un joueur ne peut pas être « dispo » sur deux clubs en même temps — chevauchement de créneau -> 409 (même compte OU même pseudo, tous clubs)
    const chevauchement193 = db.prepare(`SELECT d.id, d.debut, d.fin, c.slug AS club_slug, c.nom AS club_nom FROM disponibilite d JOIN club c ON c.id = d.club_id
      WHERE d.expire_at > datetime('now') AND d.debut < ? AND d.fin > ?
      AND ((? IS NOT NULL AND d.compte_id = ?) OR (? IS NULL AND LOWER(d.pseudo) = LOWER(?)))`)
      .get(fin, debut, compteId, compteId, compteId, pseudo);
    if (chevauchement193) return res.status(409).json({ error: 'Tu as déjà une annonce sur ce créneau (' + chevauchement193.club_nom + ', ' + chevauchement193.debut + ' → ' + chevauchement193.fin + ') — supprime-la d abord', dispo: chevauchement193 });
    const tok265 = crypto.randomBytes(18).toString('base64url'); // 265: token remis UNE FOIS, seul le hash sha256 est stocké
    const r = db.prepare('INSERT INTO disponibilite (club_id, compte_id, pseudo, message, debut, fin, expire_at, token_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(clubId190, compteId, pseudo, message, debut, fin, fin, crypto.createHash('sha256').update(tok265).digest('hex')); // expire_at = fin : jamais de périodicité
    logAuditReq(req, 'dispo_cree', 'dispo ' + r.lastInsertRowid, null, { pseudo, debut, fin, message: message.slice(0, 80) });
    res.status(201).json({ ok: true, dispo: { id: Number(r.lastInsertRowid), pseudo, message, debut, fin, statut: 'ouverte' }, token: tok265 }); // 265: token renvoyé une seule fois
  });

  router.post('/api/dispo/:id/accept', (req, res) => {
    if (!ratePublic256('dispoaccept:' + ipClient(req), 20, 'DISPO_ACCEPT')) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' }); // 256
    const clubId190 = req.club ? req.club.id : clubParDefaut().id;
    const d = db.prepare('SELECT * FROM disponibilite WHERE id = ? AND club_id = ?').get(req.params.id, clubId190);
    if (!d) return res.status(404).json({ error: 'Annonce introuvable' });
    const nowSql = db.prepare("SELECT datetime('now') n").get().n;
    if (d.expire_at <= nowSql) return res.status(410).json({ error: 'Annonce expirée' });
    if (d.statut !== 'ouverte') return res.status(409).json({ error: 'Déjà prise par ' + d.pris_par });
    const prisPar = req.compte ? req.compte.pseudo : String(req.body.pseudo || '').trim();
    if (!PSEUDO_190.test(prisPar)) return res.status(400).json({ error: 'Pseudo invalide (2-24 caractères : lettres, chiffres, _ -)' });
    const r = db.prepare(`UPDATE disponibilite SET statut = 'prise', pris_par = ?, pris_at = datetime('now') WHERE id = ? AND statut = 'ouverte'`).run(prisPar, d.id);
    if (r.changes === 0) return res.status(409).json({ error: 'Déjà prise' });
    logAuditReq(req, 'dispo_prise', 'dispo ' + d.id, null, { par: prisPar, auteur: d.pseudo });
    if (d.compte_id) push.notifierDispoPrise(d.compte_id, prisPar, clubId190, d.pseudo, d.debut, d.fin).catch(() => {});
    res.json({ ok: true, dispo: { id: d.id, statut: 'prise', pris_par: prisPar } });
  });

  router.delete('/api/dispo/:id', (req, res) => {
    const clubId190 = req.club ? req.club.id : clubParDefaut().id;
    const d = db.prepare('SELECT * FROM disponibilite WHERE id = ? AND club_id = ?').get(req.params.id, clubId190);
    if (!d) return res.status(404).json({ error: 'Annonce introuvable' });
    if (d.token_hash) { // 265: hash du token vérifié (anti-spoof pseudo), comme chat/fil 259
      const tok = String((req.body && req.body.token) || '');
      if (!tok || crypto.createHash('sha256').update(tok).digest('hex') !== d.token_hash) return res.status(403).json({ error: 'Token de l’annonce requis (fourni à la publication)' });
    } else if (req.compte && d.compte_id === req.compte.id) { /* 265: annonce legacy d’un compte connecté : la session suffit */ }
    else return res.status(403).json({ error: 'Seul l’auteur peut supprimer son annonce (annonce ancienne sans token : table de marque uniquement)' }); // 265: legacy anonyme -> plus de spoof par pseudo
    db.prepare('DELETE FROM disponibilite WHERE id = ?').run(d.id);
    logAuditReq(req, 'dispo_suppr', 'dispo ' + d.id, null, { pseudo: d.pseudo });
    res.json({ ok: true });
  });

  router.post('/api/fil/encourager', (req, res) => {
    const ip = ipClient(req);
    const maintenant = Date.now();
    const file = (filRate194.get(ip) || []).filter(ts => maintenant - ts < 10 * 60 * 1000);
    if (file.length >= 10) return res.status(429).json({ error: 'Trop de messages, réessaie dans 10 min' });
    file.push(maintenant);
    filRate194.set(ip, file);
    if (filRate194.size > 5000) filRate194.clear();
    const clubId194 = req.club ? req.club.id : clubParDefaut().id;
    const t194 = (req.query.tournoi_id ? db.prepare("SELECT * FROM tournoi WHERE id = ? AND club_id = ? AND statut IN ('inscription','en_cours')").get(Number(req.query.tournoi_id), clubId194) : null) || tournoiActif(clubId194);
    if (!t194) return res.status(409).json({ error: 'Aucun tournoi actif dans ce club' });
    let auteur, compteId194 = null;
    if (req.compte) { compteId194 = req.compte.id; auteur = req.compte.pseudo; }
    else {
      auteur = String(req.body.auteur || '').trim();
      if (!/^[A-Za-z0-9_-]{2,24}$/.test(auteur)) return res.status(400).json({ error: 'Pseudo invalide (2-24 caractères : lettres, chiffres, _ -)' });
    }
    const cible = String(req.body.cible_pseudo || '').trim();
    const inscrit194 = db.prepare('SELECT id, compte_id FROM joueur WHERE tournoi_id = ? AND LOWER(pseudo) = LOWER(?)').get(t194.id, cible);
    if (!inscrit194) return res.status(400).json({ error: 'Ce joueur n est pas inscrit à ce tournoi' });
    let texte = String(req.body.texte || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!texte) return res.status(400).json({ error: 'Message vide' });
    if (!texte.includes('{pseudo}')) texte += (texte.endsWith('!') ? ' {pseudo}' : ' {pseudo} !'); // personnalisation auto avec le nom du joueur
    texte = texte.replaceAll('{pseudo}', cible).slice(0, 80);
    const emoji = String(req.body.emoji || '').trim();
    if (emoji && !EMOJIS_FIL_194.includes(emoji)) return res.status(400).json({ error: 'Emoji non autorisé' });
    if (emoji) texte += ' ' + emoji;
    const replyTo196 = String(req.body.reply_to || '').trim(); // 196: réponse à une ligne du fil (clé client champion/m<id>/f<id>/s83-*, jamais une FK)
    if (replyTo196 && !/^[A-Za-z0-9_-]{1,40}$/.test(replyTo196)) return res.status(400).json({ error: 'reply_to invalide' });
    const tok259 = crypto.randomBytes(24).toString('base64url'); // 259: token remis UNE FOIS à l'auteur (anti-spoof)
    const r = db.prepare('INSERT INTO fil_msg (club_id, tournoi_id, auteur_pseudo, compte_id, cible_pseudo, texte, reply_to, token_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(clubId194, t194.id, auteur, compteId194, cible, texte, replyTo196 || null, crypto.createHash('sha256').update(tok259).digest('hex'));
    const row = db.prepare('SELECT id, auteur_pseudo, cible_pseudo, texte, created_at, reply_to FROM fil_msg WHERE id = ?').get(Number(r.lastInsertRowid));
    logAuditReq(req, 'fil_encourage', 'fil_msg ' + r.lastInsertRowid, null, { auteur, cible, texte: texte.slice(0, 80) });
    if (inscrit194.compte_id) push.notifierEncourage194(inscrit194.compte_id, auteur, texte, clubId194).catch(() => {}); // push au joueur encouragé
    majEtBroadcast(); // 194: le fil est dans le payload etat -> SSE pousse aux TV / accueil / embed
    res.status(201).json({ ok: true, token: tok259, msg: row }); // 259: token remis une seule fois à l'auteur
  });

  router.delete('/api/fil/msg/:id', (req, res) => {
    if (!ratePublic256('fildel:' + ipClient(req), 10, 'FIL_DEL')) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' }); // 256 // 197: l auteur supprime SON encouragement (compte OU pseudo anonyme)
    const clubId197 = req.club ? req.club.id : clubParDefaut().id;
    const m = db.prepare('SELECT * FROM fil_msg WHERE id = ? AND club_id = ?').get(req.params.id, clubId197);
    if (!m) return res.status(404).json({ error: 'Message introuvable' });
    const tokBody259 = String((req.body && req.body.token) || '');
    const hashBody259 = tokBody259 ? crypto.createHash('sha256').update(tokBody259).digest('hex') : '';
    // 259: plus de vérification par pseudo (spoofable) — token secret remis à la création, hashé en base
    const estAuteur = req.compte ? (m.compte_id === req.compte.id) : (m.compte_id == null && !!m.token_hash && m.token_hash === hashBody259);
    if (!estAuteur) return res.status(403).json({ error: 'Seul l’auteur peut supprimer son message (token requis pour un message anonyme ; sinon suppression par un admin)' });
    db.prepare('DELETE FROM fil_msg WHERE id = ?').run(m.id);
    logAuditReq(req, 'fil_supprime', 'fil_msg ' + m.id, null, { auteur: m.auteur_pseudo });
    majEtBroadcast(); // 197: le fil est dans le payload etat -> SSE pousse la suppression
    res.json({ ok: true });
  });

  router.post('/api/defi', (req, res) => { // créer un défi (compte requis) vers un joueur du club
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    const ip216 = ipClient(req);
    const now216 = Date.now();
    const file216 = (defiRate216.get(ip216) || []).filter(t => now216 - t < 10 * 60 * 1000);
    if (file216.length >= 5) return res.status(429).json({ error: 'Trop de défis, réessaie plus tard' });
    file216.push(now216);
    defiRate216.set(ip216, file216);
    if (defiRate216.size > 5000) defiRate216.clear();
    const cible = db.prepare('SELECT * FROM joueur WHERE id = ?').get(Number(req.body.joueur_id) || 0); // 217: lookup plateforme, sans filtre club
    if (!cible) return res.status(404).json({ error: 'Joueur introuvable' });
    if (!cible.compte_id) return res.status(400).json({ error: 'Le joueur visé doit avoir un compte' });
    if (cible.compte_id === req.compte.id) return res.status(400).json({ error: 'Tu ne peux pas te défier toi-même' });
    const createur = createurJoueur216(req.compte);
    const compteCible217 = db.prepare('SELECT * FROM compte WHERE id = ?').get(cible.compte_id);
    const cibleP217 = createurJoueur216(compteCible217); // 217: ligne du compte visé dans le tournoi amical plateforme
    const manches = [3, 4, 5, 6, 7, 8].includes(Number(req.body.manches)) ? Number(req.body.manches) : 3;
    const deja216 = db.prepare("SELECT id FROM defi WHERE statut = 'en_attente' AND ((createur_joueur_id = ? AND cible_joueur_id = ?) OR (createur_joueur_id = ? AND cible_joueur_id = ?))").get(createur.id, cibleP217.id, cibleP217.id, createur.id); // 217: plateforme, sans club_id
    if (deja216) return res.status(409).json({ error: 'Un défi est déjà en attente entre vous.' });
    const ta216 = tournoiAmical216();
    const mc216 = db.prepare('SELECT id FROM match WHERE tournoi_id = ? AND etat IN (\'pret\', \'en_cours\') AND ((joueur1_id = ? AND joueur2_id = ?) OR (joueur1_id = ? AND joueur2_id = ?))').get(ta216.id, createur.id, cibleP217.id, cibleP217.id, createur.id);
    if (mc216) return res.status(409).json({ error: 'Un match amical est déjà en cours entre vous.' });
    const r = db.prepare('INSERT INTO defi (club_id, createur_compte_id, createur_joueur_id, createur_pseudo, cible_joueur_id, manches) VALUES (NULL, ?, ?, ?, ?, ?)').run(req.compte.id, createur.id, req.compte.pseudo, cibleP217.id, manches); // 217: club_id NULL (plateforme), cible = ligne plateforme du compte visé
    logAuditReq(req, 'defi_cree', `défi #${r.lastInsertRowid} ${req.compte.pseudo} -> ${cible.pseudo} (race to ${manches})`, null, {});
    try { push.notifierDefiRecu216(cible.compte_id, req.compte.pseudo, manches, Number(r.lastInsertRowid), null); } catch (e) { console.error('[PUSH]', e.message); }
    res.json({ ok: true, defi: defiParId217(r.lastInsertRowid) });
  });

  router.get('/api/defis', (req, res) => { // mes défis : reçus (cible = mon compte) + envoyés (créateur)
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    const mesJ = db.prepare('SELECT id FROM joueur WHERE compte_id = ?').all(req.compte.id).map(r => r.id);
    const phJ = mesJ.length ? mesJ.map(() => '?').join(',') : 'NULL';
    const recus = db.prepare(`SELECT d.*, cj.pseudo AS cible_pseudo, cr.pseudo AS createur_pseudo, m.etat AS match_etat, m.score1 AS m_score1, m.score2 AS m_score2, m.gagnant_id AS m_gagnant_id, CASE WHEN m.gagnant_id IS NOT NULL AND m.gagnant_id IN (SELECT id FROM joueur WHERE compte_id = ?) THEN 1 WHEN m.gagnant_id IS NOT NULL THEN 0 ELSE NULL END AS victoire222 FROM defi d JOIN joueur cj ON cj.id = d.cible_joueur_id JOIN joueur cr ON cr.id = d.createur_joueur_id LEFT JOIN match m ON m.id = d.match_id WHERE d.cible_joueur_id IN (${phJ}) ORDER BY d.id DESC`).all(req.compte.id, ...mesJ); // 217: plateforme ; 221: + infos match ; 223: + victoire222 (1 = mon compte a gagné)
    const envoyes = db.prepare('SELECT d.*, cj.pseudo AS cible_pseudo, cr.pseudo AS createur_pseudo, m.etat AS match_etat, m.score1 AS m_score1, m.score2 AS m_score2, m.gagnant_id AS m_gagnant_id, CASE WHEN m.gagnant_id IS NOT NULL AND m.gagnant_id IN (SELECT id FROM joueur WHERE compte_id = ?) THEN 1 WHEN m.gagnant_id IS NOT NULL THEN 0 ELSE NULL END AS victoire222 FROM defi d JOIN joueur cj ON cj.id = d.cible_joueur_id JOIN joueur cr ON cr.id = d.createur_joueur_id LEFT JOIN match m ON m.id = d.match_id WHERE d.createur_compte_id = ? ORDER BY d.id DESC').all(req.compte.id, req.compte.id); // 217: plateforme ; 221: + infos match ; 223: + victoire222
    res.json({ recus, envoyes });
  });

  router.post('/api/defi/:id/accepter', (req, res) => {
    if (!ratePublic256('defi:' + ipClient(req), 30, 'DEFI')) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' }); // 256 // la cible accepte -> match amical créé (en_cours, tirage à la bande sur la card)
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    const d = defiParId217(req.params.id);
    if (!d) return res.status(404).json({ error: 'Défi introuvable' });
    if (d.statut !== 'en_attente') return res.status(409).json({ error: 'Défi déjà traité' });
    const cible = db.prepare('SELECT * FROM joueur WHERE id = ?').get(d.cible_joueur_id);
    if (!cible || cible.compte_id !== req.compte.id) return res.status(403).json({ error: 'Seul le joueur défié peut accepter' });
    const ta = tournoiAmical216();
    const pos = db.prepare("SELECT COALESCE(MAX(position), 0) + 1 p FROM match WHERE tournoi_id = ? AND bracket = 'F' AND tour = 1").get(ta.id).p;
    const ins = db.prepare(`INSERT INTO match (tournoi_id, bracket, tour, position, joueur1_id, joueur2_id, etat, score1, score2, manches, started_at) VALUES (?, 'F', 1, ?, ?, ?, 'en_cours', 0, 0, ?, datetime('now'))`).run(ta.id, pos, d.createur_joueur_id, d.cible_joueur_id, d.manches);
    db.prepare("UPDATE defi SET statut = \'accepte\', match_id = ?, repondu_at = datetime('now') WHERE id = ?").run(ins.lastInsertRowid, d.id);
    logAuditReq(req, 'defi_accepte', `défi #${d.id} -> match #${ins.lastInsertRowid} (race to ${d.manches})`, null, {});
    const createur = db.prepare('SELECT compte_id FROM joueur WHERE id = ?').get(d.createur_joueur_id);
    if (createur && createur.compte_id) { try { push.notifierDefiStatut216(createur.compte_id, 'accepte', cible.pseudo, d.manches, d.id, null); } catch (e) { console.error('[PUSH]', e.message); } }
    majEtBroadcast();
    res.json({ ok: true, match: vueMatch(db.prepare('SELECT * FROM match WHERE id = ?').get(ins.lastInsertRowid)) });
  });

  router.post('/api/defi/:id/refuser', (req, res) => {
    if (!ratePublic256('defi:' + ipClient(req), 30, 'DEFI')) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' }); // 256
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    const d = defiParId217(req.params.id);
    if (!d) return res.status(404).json({ error: 'Défi introuvable' });
    if (d.statut !== 'en_attente') return res.status(409).json({ error: 'Défi déjà traité' });
    const cible = db.prepare('SELECT * FROM joueur WHERE id = ?').get(d.cible_joueur_id);
    if (!cible || cible.compte_id !== req.compte.id) return res.status(403).json({ error: 'Seul le joueur défié peut refuser' });
    db.prepare("UPDATE defi SET statut = \'refuse\', repondu_at = datetime('now') WHERE id = ?").run(d.id);
    logAuditReq(req, 'defi_refuse', `défi #${d.id}`, null, {});
    const createur = db.prepare('SELECT compte_id FROM joueur WHERE id = ?').get(d.createur_joueur_id);
    if (createur && createur.compte_id) { try { push.notifierDefiStatut216(createur.compte_id, 'refuse', cible.pseudo, d.manches, d.id, null); } catch (e) { console.error('[PUSH]', e.message); } }
    res.json({ ok: true });
  });

  router.delete('/api/defi/:id', (req, res) => {
    if (!ratePublic256('defi:' + ipClient(req), 30, 'DEFI')) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' }); // 256 // le créateur annule son défi en attente
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    const d = defiParId217(req.params.id);
    if (!d) return res.status(404).json({ error: 'Défi introuvable' });
    if (d.createur_compte_id !== req.compte.id) return res.status(403).json({ error: 'Seul le créateur peut annuler' });
    if (d.statut !== 'en_attente') return res.status(409).json({ error: 'Défi déjà traité' });
    db.prepare("UPDATE defi SET statut = \'annule\', repondu_at = datetime('now') WHERE id = ?").run(d.id);
    logAuditReq(req, 'defi_annule', `défi #${d.id}`, null, {});
    const cible = db.prepare('SELECT compte_id, pseudo FROM joueur WHERE id = ?').get(d.cible_joueur_id);
    if (cible && cible.compte_id) { try { push.notifierDefiStatut216(cible.compte_id, 'annule', cible.pseudo, d.manches, d.id, null); } catch (e) { console.error('[PUSH]', e.message); } }
    res.json({ ok: true });
  });

  router.get('/api/qrcode.svg', async (req, res) => {
    const text = String(req.query.text || BASE_URL).slice(0, 500);
    try {
      const svg = await QRCode.toString(text, { type: 'svg', margin: 1, color: { dark: '#0b0b10', light: '#ffffff' } });
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(svg);
    } catch (e) { res.status(500).json({ error: 'QR invalide' }); }
  });

  return router;
};
