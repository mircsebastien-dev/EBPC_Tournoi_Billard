const express = require('express');
const path = require('path');
const fs = require('fs'); // 115: lecture des pages .html pour injecter les <link> splash dans le <head> initial
const crypto = require('crypto');
const { db, setSetting, getSetting, delSetting, logAudit, clubParDefaut, clubParSlug, reparerComptes17u, quotasClub, validerQuotas37, reloadAnnuaire237 } = require('./db');
const bracket = require('./bracket');
const M = require('./matchs');
const comptes = require('./comptes');
const QRCode = require('qrcode');
const push = require('./push');
const { traduireErreur } = require('./i18n');
const MAX_TABLES = 64; // 118: plafond de tables par tournoi (grande salle ~40 tables ; au-delà -> 400 explicite, jamais de clamp silencieux)

// robustesse process: on logue sans crasher (écritures SQLite synchrones + WAL = état toujours cohérent)
process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
process.on('uncaughtException', (e) => console.error('[uncaughtException]', e));

const app = express();
// headers de sécurité
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  // 17k v6: blob: requis dans img-src pour l import de logo (URL.createObjectURL) : sans lui, la CSP bloquait le chargement de l image choisie -> refus de TOUT import, tous navigateurs
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'");
  next();
});
// limite élargie UNIQUEMENT pour la restauration de TOUTE la base (une sauvegarde complète peut dépasser 256ko)
app.use('/api/admin/base/import', express.json({ limit: '25mb' }));
app.use('/api/admin/base/import-club', express.json({ limit: '25mb' })); // périmètre club: même limite (journal + snapshots volumineux)
app.use('/api/super/base/import', express.json({ limit: '25mb' })); // 17i: import de base depuis la zone super (même limite, monté AVANT le parseur global 256kb)
app.use('/api/admin/club/prefs', express.json({ limit: '2mb' })); // 17n: bannière + photo de fond TV importées ensemble dépassent 256ko (même mécanique que les import de base, route PIN/session admin)
app.use(express.json({ limit: '256kb' })); // body > 256ko -> 413 (géré par le middleware d'erreur)
app.use(express.urlencoded({ extended: true, limit: '256kb' }));

// 175 (ROADMAP 29+154): idempotence des mutations rejouées depuis la file hors ligne du client (header X-HL-Id) —
// un id déjà enregistré -> 409 {deja:true} SANS réappliquer ; enregistré au finish si statut < 400 (purge > 7 j).
app.use((req, res, next) => {
  const hlId = req.headers['x-hl-id'];
  if (hlId && ['POST', 'PUT', 'DELETE'].includes(req.method)) {
    const id = String(hlId).slice(0, 100);
    if (db.prepare('SELECT 1 FROM hl_op WHERE id = ?').get(id)) return res.status(409).json({ ok: true, deja: true, error: 'Opération déjà appliquée (rejeu hors ligne)' });
    res.on('finish', () => {
      if (res.statusCode < 400) {
        try {
          db.prepare('INSERT OR IGNORE INTO hl_op (id) VALUES (?)').run(id);
          db.prepare("DELETE FROM hl_op WHERE created_at < datetime('now', '-7 days')").run();
        } catch {}
      }
    });
  }
  next();
});

// i18n API : X-Lang: en/es/it/de -> traduit les champs error/message des reponses JSON (defaut fr, repli francais)
app.use((req, res, next) => {
  const l = String(req.headers['x-lang'] || '');
  req.lang = ['en', 'es', 'it', 'de'].includes(l) ? l : 'fr';
  const jsonOrig = res.json.bind(res);
  res.json = (data) => {
    if (req.lang !== 'fr' && data && typeof data === 'object' && !Array.isArray(data)) {
      let modifie = false;
      if (typeof data.error === 'string') { const tr = traduireErreur(data.error, req.lang); if (tr !== data.error) { data = { ...data, error: tr }; modifie = true; } }
      if (typeof data.message === 'string') { const tr = traduireErreur(data.message, req.lang); if (tr !== data.message) { data = { ...data, message: tr }; modifie = true; } }
    }
    return jsonOrig(data);
  };
  next();
});

// nettoie un pseudo: retire les caractères de contrôle, trim, tronque
function cleanPseudo(v, max = 40) {
  return String(v || '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max);
}

// pseudo d'un compte = réservé: aucune inscription anonyme ne peut le prendre (anti-usurpation d'identité)
function compteAvecPseudo(pseudo) { // 17u: réservation de pseudo sur TOUTE la plateforme (les comptes ne sont plus cloisonnés par club)
  return db.prepare('SELECT id, pseudo FROM compte WHERE pseudo = ? COLLATE NOCASE').get(String(pseudo || '')) || null;
}

const PORT = process.env.PORT || 3000;
const ADMIN_PIN = process.env.ADMIN_PIN || '0000';
setSetting('admin_pin_hash', crypto.createHash('sha256').update(ADMIN_PIN).digest('hex'));
// compte admin bootstrap (optionnel): ADMIN_EMAIL + ADMIN_PASSWORD -> compte role=admin au boot
if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
  try { comptes.ensureAdminCompte(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD); } catch (e) { console.error('[ADMIN] bootstrap:', e.message); }
}

const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
app.use(comptes.middlewareSession);

// 307. Hub SSE de l'état (/api/events) + broadcast extraits dans src/routes/sse.js (mêmes noms exposés)
const { router: sseRouter307, broadcast, clients } = require('./routes/sse')();

// ---------- anti brute-force sur le code PIN admin ----------
// fenêtre glissante d'échecs par IP + lockout temporaire (même le bon code est refusé pendant le lockout)
// 308. Cluster auth (session, admin, PIN, anti brute-force, rate-limit public) extrait dans src/middleware/auth.js
// (factory à deps explicites { db, getSetting }) — les mêmes noms sont destructurés ici, le reste de server.js est inchangé
const { pinAttempts, publicRate256, ipClient, ratePublic256, pinBloque, pinEchec, verifierPinAdmin, estAdminSession, roleClubSession, requireAdmin, requireConfirmPin, auteurAdmin, requireSuperAdmin, hashPin, superAdminSoumis, requireRoleClub } = require('./middleware/auth')({ db, getSetting });
// 310. Services métier (audit + noyau « état ») extraits dans src/services/ — factory à deps explicites ;
// les mêmes noms sont destructurés ici : routes, middlewares et monteurs de server.js inchangés.
const services310 = require('./services')({ broadcast, verifierAlertes82, pointsParTournoi, themeDuClub, alertes82Seui, verifierTimeClocks298, auteurAdmin });
const { logAuditReq, etatGlobal, vueTournoiListe, vueTournoiComplet, tournoiActif, tournoisActifs19c, tournoiInscription19c, vueMatch, h2hPourMatchs, distancesMap, previsionsLancement299, calculerStats, vueAmical216, notifierAutoLances, majEtBroadcast, codeMatchRow, codesLances } = services310;






 // 17i: comptes plateforme (super_admin dedie ou admin legacy), DISTINCTS des admins de club (compte_club)







app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

// ---------- 17q. Codec PNG maison (SANS dépendance) pour l écran de lancement du club ----------
// Encodeur + décodeur PNG (types couleur 0/2/4/6, profondeur 8, filtres 0-4, non entrelacé).
// Uniquement pour le splash : les images servies viennent du champ icone 17o (canvas -> PNG).
const zlib17q = require('zlib');
let CRC_TABLE_17q = null;
function crcTable17q() {
  if (CRC_TABLE_17q) return CRC_TABLE_17q;
  CRC_TABLE_17q = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    CRC_TABLE_17q[n] = c;
  }
  return CRC_TABLE_17q;
}
function crc32_17q(buf) {
  const t = crcTable17q();
  let c = 0 ^ 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = (c >>> 8) ^ t[(c ^ buf[i]) & 0xff];
  return (c ^ 0xffffffff) >>> 0;
}
function tramePng17q(type, donnees) {
  const b = Buffer.alloc(8 + donnees.length + 4);
  b.writeUInt32BE(donnees.length, 0);
  b.write(type, 4, 'ascii');
  donnees.copy(b, 8);
  b.writeUInt32BE(crc32_17q(Buffer.concat([Buffer.from(type, 'ascii'), donnees])), 8 + donnees.length);
  return b;
}
const PNG_SIG_17q = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function encoderPng17q(w, h, rgba) { // RGBA 8 bits -> PNG (filtre None), sans savoir dessiner autre chose que du pixel brut
  const ligne = w * 4;
  const brut = Buffer.alloc((ligne + 1) * h);
  for (let y = 0; y < h; y++) {
    brut[y * (ligne + 1)] = 0;
    rgba.copy(brut, y * (ligne + 1) + 1, y * ligne, (y + 1) * ligne);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([PNG_SIG_17q, tramePng17q('IHDR', ihdr), tramePng17q('IDAT', zlib17q.deflateSync(brut, { level: 6 })), tramePng17q('IEND', Buffer.alloc(0))]);
}
function decoderPng17q(buf) { // PNG -> { w, h, rgba }, null si non décodable (entrelacé, 16 bits, palette...)
  try {
    if (!buf || buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIG_17q)) return null;
    let pos = 8, w = 0, h = 0, prof = 0, couleur = 0, entrelace = 0;
    const trames = [];
    while (pos + 8 <= buf.length) {
      const lg = buf.readUInt32BE(pos);
      const type = buf.toString('ascii', pos + 4, pos + 8);
      if (pos + 12 + lg > buf.length) return null;
      const donnees = buf.subarray(pos + 8, pos + 8 + lg);
      if (type === 'IHDR') { w = donnees.readUInt32BE(0); h = donnees.readUInt32BE(4); prof = donnees[8]; couleur = donnees[9]; entrelace = donnees[12]; }
      else if (type === 'IDAT') trames.push(donnees);
      else if (type === 'IEND') break;
      pos += 12 + lg;
    }
    if (prof !== 8 || entrelace !== 0 || ![0, 2, 4, 6].includes(couleur) || w <= 0 || h <= 0 || w > 2000 || h > 2000) return null;
    const canaux = couleur === 6 ? 4 : couleur === 2 ? 3 : couleur === 4 ? 2 : 1;
    const ligne = w * canaux;
    const filtres = zlib17q.inflateSync(Buffer.concat(trames));
    const rgba = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) {
      const f = filtres[y * (ligne + 1)];
      const off = y * (ligne + 1) + 1;
      for (let x = 0; x < ligne; x++) {
        const courant = filtres[off + x];
        const gauche = x >= canaux ? filtres[off + x - canaux] : 0;
        const haut = y > 0 ? filtres[off - (ligne + 1) + x] : 0;
        const diag = y > 0 && x >= canaux ? filtres[off - (ligne + 1) + x - canaux] : 0;
        let v;
        if (f === 0) v = courant;
        else if (f === 1) v = courant + gauche;
        else if (f === 2) v = courant + haut;
        else if (f === 3) v = courant + ((gauche + haut) >> 1);
        else if (f === 4) { const p = gauche + haut - diag; const pa = Math.abs(p - gauche), pb = Math.abs(p - haut), pc = Math.abs(p - diag); v = courant + (pa <= pb && pa <= pc ? gauche : pb <= pc ? haut : diag); }
        else return null;
        filtres[off + x] = v & 0xff;
      }
      for (let x = 0; x < w; x++) {
        const s = off + x * canaux, d = (y * w + x) * 4;
        if (couleur === 6) { rgba[d] = filtres[s]; rgba[d + 1] = filtres[s + 1]; rgba[d + 2] = filtres[s + 2]; rgba[d + 3] = filtres[s + 3]; }
        else if (couleur === 2) { rgba[d] = filtres[s]; rgba[d + 1] = filtres[s + 1]; rgba[d + 2] = filtres[s + 2]; rgba[d + 3] = 255; }
        else if (couleur === 4) { const g = filtres[s]; rgba[d] = rgba[d + 1] = rgba[d + 2] = g; rgba[d + 3] = filtres[s + 1]; }
        else { const g = filtres[s]; rgba[d] = rgba[d + 1] = rgba[d + 2] = g; rgba[d + 3] = 255; }
      }
    }
    return { w, h, rgba };
  } catch (e) { return null; }
}

// 17o. Manifeste PWA dynamique : « Ajouter à l écran d accueil » installe l app avec le nom, la couleur et l icône
// du club courant (?club= posé par le front : le navigateur n envoie ni X-Club ni session à la requête du manifeste).
// Monté AVANT express.static (sinon public/manifest.webmanifest masquerait la route) ; club résolu à la main car le
// middleware multi-club vient après. Slug inconnu -> club par défaut (jamais 404 : l installabilité est préservée).
// 226. Identité plateforme « The Pool Corner » : accent cuivre + manifeste/icône/splash dédiés, servis quand AUCUN
// club n est en contexte (hub : ni ?club= ni X-Club ni sous-domaine club). Les pages club gardent leur manifeste club.
const ACCENT_PLATEFORME_226 = '#d97b3f';
function plateformeIcone226() { // 226: icône PNG plateforme (fichier statique cuivre), lu une seule fois
  try {
    if (!plateformeIcone226._c) plateformeIcone226._c = { type: 'image/png', donnees: fs.readFileSync(path.join(__dirname, '..', 'public', 'icon-plateforme-192.png')) };
    return plateformeIcone226._c;
  } catch { return null; }
}
function manifestePlateforme226() {
  return {
    name: 'The Pool Corner',
    short_name: 'Pool Corner',
    description: 'Tournois de billard, défis entre joueurs et clubs — tableaux, scores en direct, notifications',
    start_url: '/?hub=1', // 226: l app installée depuis le hub démarre sur le hub plateforme
    scope: '/',
    display: 'standalone',
    background_color: ACCENT_PLATEFORME_226,
    theme_color: ACCENT_PLATEFORME_226,
    icons: [
      { src: '/icon-plateforme-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-plateforme-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  };
}
app.get('/manifest-plateforme.webmanifest', (req, res) => { // 226: chemin dédié hub (Safari/iOS retire la query des liens d installation)
  res.setHeader('Content-Type', 'application/manifest+json');
  res.setHeader('Cache-Control', 'no-store');
  res.send(JSON.stringify(manifestePlateforme226()));
});
app.get('/manifest.webmanifest', (req, res) => {
  const slug17o = String(req.query.club || '').trim();
  const hostClub17o = clubDepuisHote20(req.headers.host); // 20. sous-domaine
  const club17o = slug17o ? (clubParSlug(slug17o) || clubParDefaut()) : hostClub17o; // 226: aucun club explicite (hub) -> manifeste PLATEFORME
  if (!club17o) { res.setHeader('Content-Type', 'application/manifest+json'); res.setHeader('Cache-Control', 'no-store'); res.send(JSON.stringify(manifestePlateforme226())); return; }
  const th17o = themeDuClub(club17o);
  const ic17o = iconeClub17o(club17o); // 17o: icône PNG du club, sinon icône générique de l app
  res.setHeader('Content-Type', 'application/manifest+json');
  res.setHeader('Cache-Control', 'no-store'); // fraîche au moment de l installation (changement de logo vite répercuté)
  res.send(JSON.stringify({
    name: club17o.nom + ' — Tournois',
    short_name: club17o.nom.slice(0, 12),
    description: th17o.description ? th17o.description.slice(0, 200) : 'Tournois de billard — tableaux, scores en direct, notifications',
    start_url: '/?club=' + encodeURIComponent(club17o.slug), // 20a: accueil = hub plateforme, chaque install (même le club par défaut) démarre sur SON club
    scope: '/',
    display: 'standalone',
    background_color: th17o.accent, // 17q: écran de lancement Android aux couleurs du club (Chrome compose le splash depuis le manifeste)
    theme_color: th17o.accent, // 17o: barre d état du téléphone aux couleurs du club
    icons: [
      { src: ic17o ? '/icone-' + encodeURIComponent(club17o.slug) + '.png' : '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' }, // 17t: chemin par club, jamais de query (iOS la retire)
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  }));
});
// 17t. Manifeste par CHEMIN : Safari/iOS RETIRE la query string des liens d installation (manifeste, icône, splash)
// et ne considère que le PREMIER manifeste posé sur la page : le lien manifeste du front pointe ici, sans query.
// Même contenu que /manifest.webmanifest?club= ; slug inconnu -> club par défaut (jamais 404, l installabilité est préservée).
app.get('/manifest-:slug17t.webmanifest', (req, res) => {
  if (String(req.params.slug17t || '').trim() === 'plateforme') { res.setHeader('Content-Type', 'application/manifest+json'); res.setHeader('Cache-Control', 'no-store'); res.send(JSON.stringify(manifestePlateforme226())); return; } // 226: chemin plateforme
  const club17t = clubParSlug(String(req.params.slug17t || '').trim()) || clubParDefaut();
  const th17t = themeDuClub(club17t);
  const ic17t = iconeClub17o(club17t); // 17o: icône PNG du club, sinon icône générique de l app
  res.setHeader('Content-Type', 'application/manifest+json');
  res.setHeader('Cache-Control', 'no-store'); // fraîche au moment de l installation (changement de logo vite répercuté)
  res.send(JSON.stringify({
    name: club17t.nom + ' — Tournois',
    short_name: club17t.nom.slice(0, 12),
    description: th17t.description ? th17t.description.slice(0, 200) : 'Tournois de billard — tableaux, scores en direct, notifications',
    start_url: '/?club=' + encodeURIComponent(club17t.slug), // 20a: idem route ?club= : même le club par défaut démarre sur SON club
    scope: '/',
    display: 'standalone',
    background_color: th17t.accent, // 17q: écran de lancement Android aux couleurs du club (Chrome compose le splash depuis le manifeste)
    theme_color: th17t.accent, // 17o: barre d état du téléphone aux couleurs du club
    icons: [
      { src: ic17t ? '/icone-' + encodeURIComponent(club17t.slug) + '.png' : '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' }, // 17t: chemin par club, jamais de query (iOS la retire)
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  }));
});
// 115. Splash iOS dans le HTML INITIAL : Safari ne lit apple-touch-startup-image qu'au parse du <head>,
// les liens poses en JS (common.js 17q) arrivaient trop tard -> le splash n'a jamais marche. Ici on sert les
// pages .html nous-memes (avant express.static) avec les <link> splash du club résolu (host/?club=/X-Club).
const TAILLES_SPLASH_115 = [[320,568,2,640,1136],[375,667,2,750,1334],[375,812,3,1125,2436],[390,844,3,1170,2532],[393,852,3,1179,2556],[414,736,3,1242,2208],[414,896,2,828,1792],[414,896,3,1242,2688],[428,926,3,1284,2778],[430,932,3,1290,2796]];
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  let p115 = req.path === '/' ? '/index.html' : req.path;
  if (!p115.endsWith('.html')) return next();
  const racinePub = path.join(__dirname, '..', 'public');
  const fichier115 = path.join(racinePub, p115);
  if (!fichier115.startsWith(racinePub + path.sep)) return next();
  fs.readFile(fichier115, (err, data) => {
    if (err) return next(); // 404 gere par la suite
    const slugQ115 = String(req.headers['x-club'] || req.query.club || '').trim();
    let club115 = slugQ115 ? clubParSlug(slugQ115) : null;
    const hostClub115 = clubDepuisHote20(req.headers.host);
    if (!club115) club115 = hostClub115 || clubParDefaut();
    // 226: hub (aucun club explicite : ni ?club=/X-Club ni sous-domaine) -> splash de la PLATEFORME (cuivre)
    const p115s = (!slugQ115 && !hostClub115) ? 'plateforme' : (club115 && club115.slug ? encodeURIComponent(club115.slug) : '');
    const liens115 = TAILLES_SPLASH_115.map((d) => {
      const media = `screen and (device-width: ${d[0]}px) and (device-height: ${d[1]}px) and (-webkit-device-pixel-ratio: ${d[2]})`;
      const href = p115s ? `/splash/${p115s}/${d[3]}x${d[4]}.png` : `/api/club-splash?w=${d[3]}&h=${d[4]}`;
      return `<link rel="apple-touch-startup-image" media="${media}" href="${href}">`;
    }).join('\n');
    let body = data.toString('utf8');
    const proto115 = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim() || 'https';
    const hote115 = String(req.headers.host || 'localhost');
    const ogDefaut266 = '<meta property="og:site_name" content="The Pool Corner"><meta property="og:type" content="website"><meta property="og:title" content="The Pool Corner — Tournois de billard"><meta property="og:description" content="Tournois de billard en club : tableaux en direct, scores live, écran TV."><meta property="og:image" content="' + proto115 + '://' + hote115 + '/api/og/defaut.png"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="The Pool Corner — Tournois de billard"><meta name="twitter:description" content="Tournois de billard en club : tableaux en direct, scores live, écran TV."><meta name="twitter:image" content="' + proto115 + '://' + hote115 + '/api/og/defaut.png">';
    if (body.includes('</head>')) body = body.replace('</head>', liens115 + '\n' + ogDefaut266 + '\n</head>'); // 266: OG/Twitter par défaut dans TOUTES les pages (metaOG266 côté client affine par entité)
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, must-revalidate');
    res.send(body);
  });
});
app.use(express.static(path.join(__dirname, '..', 'public'), {
  setHeaders: (res, filePath) => {
    // HTML/JS/CSS toujours revalidés (évite le vieux common.js en cache sur mobile)
    if (/\.(html|js|css)$/.test(filePath)) res.setHeader('Cache-Control', 'no-store, must-revalidate');
  },
}));

// ---------- multi-club: résolution du club courant ----------
// Header X-Club ou ?club=<slug> ; rien -> sous-domaine 20 (1er label d un host à >= 3 labels, jamais www,
// UNIQUEMENT s il correspond à un club existant) ; sinon club par défaut (mono-club: comportement inchangé).
// Un sous-domaine INCONNU retombe sur le club par défaut (jamais 404 : le domaine racine de l instance
// genre ebpc-tournoi-billard.fly.dev a aussi 3 labels et son 1er label n est pas un club).
// 309. Résolution du club courant (req.club) extraite dans src/middleware/club.js — mêmes noms exposés
const { clubDepuisHote20, middleware: clubCourant309 } = require('./middleware/club')({ clubParSlug, clubParDefaut });
app.use(clubCourant309);

app.use((req, res, next) => {
  const slug = String(req.headers['x-club'] || req.query.club || '').trim();
  let club = null;
  if (slug === 'plateforme') { club = null; } // 226: slug réservé marque plateforme (The Pool Corner), jamais un club -> pas de 404, req.club = défaut
  else if (slug) {
    club = clubParSlug(slug);
    if (!club) return res.status(404).json({ error: `Club inconnu « ${slug} »` }); // contrat historique: slug EXPLICITE inconnu -> 404
  } else {
    club = clubDepuisHote20(req.headers.host); // 20. sous-domaine (dmo.ebpc-....fly.dev -> dmo)
  }
  req.club = club || clubParDefaut();
  next();
});

// ---------- 31. KPI d usage : santé des API (relevé serveur, sans cookie ni tracker) ----------
// Latence + code de réponse de CHAQUE erreur (4xx/5xx) et d une requête normale sur dix
// (échantillon), hors flux SSE. Rattaché au club courant et au tournoi actif du moment ;
// jamais bloquant (try/catch, fire-and-forget sur le finish), table usage_api purgée à 90 jours.
let compteurEchantillon31 = 0;
const usageApi31 = (req, res, next) => {
  const debut31 = process.hrtime.bigint();
  res.on('finish', () => {
    try {
      // req.originalUrl : dans un middleware MONTÉ sur /api, req.url perd le préfixe /api
      const route31 = String(req.originalUrl || '').split('?')[0].replace(/\d+/g, ':n').slice(0, 60);
      if (!route31.startsWith('/api/') || route31.startsWith('/api/events') || route31 === '/api/usage') return;
      const erreur31 = res.statusCode >= 400;
      if (!erreur31 && (compteurEchantillon31++ % 10) !== 0) return;
      const clubId31 = req.club ? req.club.id : null;
      const actif31 = clubId31 != null ? tournoiActif(clubId31) : null;
      db.prepare("INSERT INTO usage_api (club_id, tournoi_id, route, code, ms, echantillon, created_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))")
        .run(clubId31, actif31 ? actif31.id : null, route31, res.statusCode,
          Number((process.hrtime.bigint() - debut31) / 1000000n), erreur31 ? 0 : 1);
    } catch {}
  });
  next();
};
app.use('/api', usageApi31);




function tournoiCibleOuErreur19c(req, res, phaseInscription19c) { // renvoie le tournoi ciblé, ou null AVEC la réponse déjà envoyée
  const actifs = tournoisActifs19c(req.club.id, phaseInscription19c);
  const recu = Number((req.body && req.body.tournoi_id) || (req.query && req.query.tournoi_id)) || 0;
  if (recu > 0) {
    const t = actifs.find((a) => a.id === recu);
    if (!t) { res.status(404).json({ error: 'Tournoi inconnu ou pas actif ici (tournoi_id)' }); return null; }
    return t;
  }
  if (actifs.length === 1) return actifs[0]; // comportement d origine: un seul actif -> lui, sans cible
  if (actifs.length === 0) { res.status(404).json({ error: phaseInscription19c ? 'Aucun tournoi ouvert aux inscriptions (le précédent doit être terminé et le prochain créé)' : 'Aucun tournoi actif' }); return null; }
  res.status(409).json({ error: phaseInscription19c ? 'Plusieurs tournois sont ouverts aux inscriptions : précise lequel (tournoi_id)' : 'Plusieurs tournois actifs : précise lequel (tournoi_id)', actifs: actifs.map((a) => ({ id: a.id, nom: a.nom, categorie: a.categorie || '', evenement: a.evenement || '' })) }); // 176
  return null;
}


// helpers d'isolation: une entité n'existe que si son tournoi appartient au club courant
function clubIdOf(t) { return t && t.club_id != null ? t.club_id : clubParDefaut().id; }
function tournoiDuClub(req, id) { const t = db.prepare('SELECT * FROM tournoi WHERE id = ?').get(Number(id)); return (t && t.statut !== 'amical' && clubIdOf(t) === req.club.id) ? t : null; } // 217: le tournoi amical (plateforme, club_id NULL) n est géré par aucun club
function matchDuClub(req, id) { return db.prepare("SELECT m.* FROM match m JOIN tournoi t ON t.id = m.tournoi_id WHERE m.id = ? AND (t.club_id = ? OR t.statut = 'amical')").get(Number(id), req.club.id) || null; }
function joueurDuClub(req, id) { return db.prepare('SELECT j.* FROM joueur j JOIN tournoi t ON t.id = j.tournoi_id WHERE j.id = ? AND t.club_id = ?').get(Number(id), req.club.id) || null; }
function accesMatch259(req, m) { // 259: true si la requête peut saisir le score du match (bande/manche/runout/retirer)
  const t259 = db.prepare('SELECT score_protege FROM tournoi WHERE id = ?').get(m.tournoi_id);
  if (!t259 || !t259.score_protege) return true; // tournoi non protégé : comportement historique (ouvert au club)
  if (verifierPinAdmin(req, req.headers['x-admin-pin']).ok || estAdminSession(req) || roleClubSession(req)) return true; // admin / PIN
  if (req.compte) { // compte d'un des 2 joueurs du match
    for (const jid of [m.joueur1_id, m.joueur2_id]) {
      if (jid == null) continue;
      const j = db.prepare('SELECT compte_id FROM joueur WHERE id = ?').get(jid);
      if (j && j.compte_id === req.compte.id) return true;
    }
  }
  const k259 = String(req.query.k || (req.body && req.body.acces) || req.headers['x-match-acces'] || '');
  return !!m.code_acces && k259 === m.code_acces;
}

 // 17i: en zone super (/api/super/*), l audit n est rattache a aucun club



// Tous les ids joueur d'un même joueur (même pseudo, ou même compte) -> agrège tous les tournois
function idsMemeJoueur(id, clubId) {
  const j = db.prepare('SELECT pseudo, compte_id FROM joueur WHERE id = ?').get(id);
  if (!j) return { pseudo: null, ids: [] };
  let ids;
  if (j.compte_id) {
    ids = clubId != null
      ? db.prepare('SELECT j.id FROM joueur j JOIN tournoi t ON t.id = j.tournoi_id WHERE j.compte_id = ? AND t.club_id = ?').all(j.compte_id, clubId).map(r => r.id)
      : db.prepare('SELECT id FROM joueur WHERE compte_id = ?').all(j.compte_id).map(r => r.id);
  } else {
    ids = clubId != null
      ? db.prepare('SELECT j.id FROM joueur j JOIN tournoi t ON t.id = j.tournoi_id WHERE LOWER(j.pseudo) = LOWER(?) AND t.club_id = ?').all(j.pseudo, clubId).map(r => r.id)
      : db.prepare('SELECT id FROM joueur WHERE LOWER(pseudo) = LOWER(?)').all(j.pseudo).map(r => r.id);
  }
  if (!ids.includes(id)) ids.push(id);
  return { pseudo: j.pseudo, ids };
}



// points par joueur pour un tournoi: dernier tour WB/F atteint + 1 si passé par le LB
function pointsParTournoi(tournoiId) {
  // points = profondeur max atteinte dans le tableau principal (WB: tour, F: k+tour), sans bonus LB
  // => tous les demi-finalistes ont le même score ; perd 2 premiers matchs = 1 ; gagne 1 perd 2 = 2 ; rentre en F (k=2) = 3 min
  const t = db.prepare('SELECT format, dko_tours FROM tournoi WHERE id = ?').get(tournoiId);
  const k = (t && t.format === 'double') ? (t.dko_tours || 1) : 0;
  const matchs = db.prepare(`SELECT joueur1_id j1, joueur2_id j2, bracket, tour FROM match WHERE tournoi_id = ? AND (joueur1_id IS NOT NULL OR joueur2_id IS NOT NULL) AND etat != 'annule'`).all(tournoiId); // un seul côté peuplé = qualifié pour ce tour
  const out = {};
  for (const j of db.prepare('SELECT id FROM joueur WHERE tournoi_id = ?').all(tournoiId)) {
    let nivMax = 0;
    for (const m of matchs) {
      if (m.j1 !== j.id && m.j2 !== j.id) continue;
      const niv = m.bracket === 'WB' ? m.tour : m.bracket === 'F' ? k + m.tour : 0;
      if (niv > nivMax) nivMax = niv;
    }
    out[j.id] = nivMax;
  }
  return out;
}












// 17j. Personnalisation du club : couleur d accent de l interface + défauts de tournoi (nom, jour récurrent, heure)
// stockés dans club.theme_json (jamais de secret) ; relus et validés à chaque accès (repli sur les valeurs d origine)
// 17k. Logo du club : bibliothèque de prédéfinis servie statiquement (/public/logos, whitelist stricte)
// ou logo importé en data:image (png/jpeg/svg+xml;base64), plafonné côté serveur (garde-fou stockage club.theme_json)
const LOGOS_PRESETS = ['bille-noire', 'bille-8', 'queue', 'triangle', 'table', 'etoile', 'bouclier', 'couronne', 'flamme', 'cercle'];
const LOGO_DATA_RE = /^data:image\/(?:png|jpeg|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/; // jamais text/html ni aucun autre type
const LOGO_TAILLE_MAX = 200000; // caractères (~150 Ko) : un petit logo réduit à 256 px passe très largement
const LOGO_MODES = ['entete', 'filigrane', 'les-deux']; // 17k: où afficher le logo (switch du panneau Apparence)
function logoModeValide(m) { return LOGO_MODES.includes(m); }
// 17n. Identité visuelle du club : bannière de l accueil (réduite à 1600 px) et photo de fond de la page TV (1280 px),
// importées depuis le panneau Apparence, stockées en data:image dans club.theme_json (jamais de secret, aucun prédéfini)
const PHOTO_TAILLE_MAX = 400000; // caractères (~300 Ko) : largement au-dessus d une photo JPEG réduite à 1600/1280 px
const PHOTO_DATA_RE = LOGO_DATA_RE; // mêmes types que le logo (png/jpeg/svg+xml), jamais text/html ni les autres
function photoClubValide(v) { // '' = aucune photo
  if (typeof v !== 'string') return false;
  return v === '' || (v.length <= PHOTO_TAILLE_MAX && PHOTO_DATA_RE.test(v));
}

// 17o. Icône du club sur l écran d accueil du téléphone : PNG (ou JPEG) 192 px généré par le front depuis le logo
// (le SVG y est refusé : Android n affiche pas les icônes vectorielles d un manifeste), stocké dans club.theme_json
const ICONE_TAILLE_MAX = 200000; // caractères : largement au-dessus d un PNG 192 px sur fond uni
const ICONE_DATA_RE = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/; // jamais SVG ni aucun autre type
function iconeClubValide17o(v) { // '' = aucune icône (repli logo raster puis icône générique de l app)
  if (typeof v !== 'string') return false;
  return v === '' || (v.length <= ICONE_TAILLE_MAX && ICONE_DATA_RE.test(v));
}
function logoClubValide(logo) {
  if (typeof logo !== 'string') return false;
  if (logo === '') return true; // aucun logo
  if (logo.startsWith('/logos/')) return logo.endsWith('.svg') && LOGOS_PRESETS.includes(logo.slice('/logos/'.length, -'.svg'.length)); // whitelist stricte
  return logo.length <= LOGO_TAILLE_MAX && LOGO_DATA_RE.test(logo);
}

function saisonDebutValide26b(sd) { // 26b: MM-JJ réelle (le 29/02 est accepté, contrôle sur 2024 bissextile)
  if (!/^((0[1-9])|(1[0-2]))-((0[1-9])|([12][0-9])|(3[01]))$/.test(String(sd || ''))) return false;
  const m26b = Number(sd.slice(0, 2)), j26b = Number(sd.slice(3, 5));
  return new Date(Date.UTC(2024, m26b - 1, j26b)).getUTCDate() === j26b;
}
const POLICES_DISPLAY_235 = ['bigshoulders', 'orbitron', 'rajdhani', 'audiowide']; // 235 (ROADMAP 159a): galerie de polices scoreboard (OFL auto-hébergées), whitelist
function themeDuClub(cible) {
  let p = {};
  try { p = cible && cible.theme_json ? (JSON.parse(cible.theme_json) || {}) : {}; } catch (e) { p = {}; }
  if (typeof p !== 'object' || !p) p = {};
  const jour = Number.isInteger(p.defaut_jour) ? p.defaut_jour : null;
  return {
    accent: (typeof p.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(p.accent)) ? p.accent : '#d6336c',
    font: POLICES_DISPLAY_235.includes(p.font) ? p.font : 'bigshoulders', // 235: police display du scoreboard/TV choisie par le club
    defaut_nom: typeof p.defaut_nom === 'string' ? p.defaut_nom : '',
    defaut_jour: (jour !== null && jour >= 0 && jour <= 6) ? jour : null, // 0 = dimanche (convention JS getDay)
    defaut_heure: (typeof p.defaut_heure === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(p.defaut_heure)) ? p.defaut_heure : '20:00',
    saison_debut: (typeof p.saison_debut === 'string' && saisonDebutValide26b(p.saison_debut)) ? p.saison_debut : '09-01', // 26b: début de saison du classement (MM-JJ, défaut 09-01)
    adresse: (typeof p.adresse === 'string') ? p.adresse.trim().slice(0, 200) : '', // 17j v2: adresse par défaut du club (prérenseigne le lieu de création de tournoi)
    logo: (typeof p.logo === 'string' && logoClubValide(p.logo)) ? p.logo : '', // 17k: '' = aucun logo
    logo_mode: logoModeValide(p.logo_mode) ? p.logo_mode : 'les-deux', // 17k: entete / filigrane / les-deux
    banniere: (typeof p.banniere === 'string' && photoClubValide(p.banniere)) ? p.banniere : '', // 17n: bannière de l accueil ('' = aucune)
    tv_fond: (typeof p.tv_fond === 'string' && photoClubValide(p.tv_fond)) ? p.tv_fond : '', // 17n: photo de fond de la TV ('' = décor noir d origine)
    icone: (typeof p.icone === 'string' && iconeClubValide17o(p.icone)) ? p.icone : '', // 17o: PNG 192 px de l app installée sur l écran du téléphone ('' = repli)
    description: (typeof p.description === 'string') ? p.description.trim().slice(0, 500) : '', // 17n: présentation de la page Le club
    contact: (typeof p.contact === 'string') ? p.contact.trim().slice(0, 200) : '', // 17n: contact affiché sur la page Le club
    lat: (typeof p.lat === 'number' && Number.isFinite(p.lat) && p.lat >= -90 && p.lat <= 90) ? p.lat : null, // 165: latitude du club (saisie manuelle, ex Google Maps) — publiée seulement si partager_position
    lon: (typeof p.lon === 'number' && Number.isFinite(p.lon) && p.lon >= -180 && p.lon <= 180) ? p.lon : null, // 165: longitude du club
    partager_position: (p.partager_position === 1 || p.partager_position === true) ? 1 : 0, // 165: opt-in publication lat/lon sur la plateforme (0 par défaut)
  };
}

// 298 (#7). Time-clock global du match : si tournoi.time_clock_minutes > 0, un match en_cours se termine
// automatiquement à started_at + time_clock_minutes (source de vérité = timestamp en base, aucun arbitre requis).
// Le leader (+ de manches) gagne ; à égalité -> mort_subite, et la prochaine manche déclarée termine le match.
function verifierTimeClocks298() {
  let rows298 = [];
  try {
    rows298 = db.prepare(`SELECT m.*, t.time_clock_minutes tc FROM match m JOIN tournoi t ON t.id = m.tournoi_id WHERE m.etat = 'en_cours' AND m.started_at IS NOT NULL AND t.time_clock_minutes > 0`).all();
  } catch (e) { return; }
  const now298 = Date.now();
  for (const m of rows298) {
    const startMs298 = new Date(m.started_at.replace(' ', 'T') + 'Z').getTime();
    if (Number.isNaN(startMs298) || now298 < startMs298 + m.tc * 60000) continue;
    const club298 = db.prepare('SELECT club_id FROM tournoi WHERE id = ?').get(m.tournoi_id);
    let g298, p298;
    if (m.score1 > m.score2) { g298 = m.joueur1_id; p298 = m.joueur2_id; }
    else if (m.score2 > m.score1) { g298 = m.joueur2_id; p298 = m.joueur1_id; }
    else {
      if (!m.mort_subite) {
        db.prepare(`UPDATE match SET mort_subite = 1, updated_at = datetime('now') WHERE id = ?`).run(m.id);
        db.prepare(`INSERT INTO match_event (match_id, joueur_id, type, detail) VALUES (?, ?, 'time_clock', ?)`).run(m.id, null, JSON.stringify({ raison: 'mort_subite', score1: m.score1, score2: m.score2, minutes: m.tc }));
        logAudit('time_clock_mort_subite', `match ${m.id} (${codeMatchRow(m)})`, null, { tournoi: m.tournoi_id, score1: m.score1, score2: m.score2, minutes: m.tc }, club298 ? club298.club_id : null);
        majEtBroadcast();
      }
      continue;
    }
    db.prepare(`INSERT INTO match_event (match_id, joueur_id, type, detail) VALUES (?, ?, 'time_clock', ?)`).run(m.id, g298, JSON.stringify({ raison: 'temps écoulé', score1: m.score1, score2: m.score2, minutes: m.tc }));
    logAudit('time_clock_fin', `match ${m.id} (${codeMatchRow(m)}) — ${M.pseudo(g298)} gagne ${m.score1}-${m.score2} au time clock`, null, { tournoi: m.tournoi_id, minutes: m.tc, score1: m.score1, score2: m.score2 }, club298 ? club298.club_id : null);
    M.terminerMatch(m.id, g298, p298, 'time clock atteint (durée max du match)');
    majEtBroadcast();
  }
}
setInterval(() => { try { verifierTimeClocks298(); } catch (e) { console.error('[TIMECLOCK]', e.message); } }, 5000); // 298





// 19a: ?tournoi_id= cible un tournoi ACTIF du club courant (sélecteur du bandeau) ; un tournoi d un autre club
// ou terminé -> repli silencieux sur le tournoi actif du club dans etatGlobal (données publiques de toute façon)
app.get('/api/etat', (req, res) => res.json(etatGlobal(req)));

// 31. Beacon public d usage : le front envoie le nom de sa page une fois par chargement (fire-and-forget,
// réponse 204 sans corps). Le serveur repère le club, le tournoi actif du club et la session éventuelle :
// SANS cookie ni tracker, aucune donnée individuelle n est collectée au-delà de ce qui existe déjà.
// Anti-flood en mémoire : même page du même émetteur ignorée pendant 30 s (repli silencieux).
const usageBeacons31 = new Map();
app.post('/api/usage', (req, res) => {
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

// liste publique des clubs actifs (slug pour ?club= / X-Club)
// 201 (ROADMAP 9). Classement ELO all-time de la plateforme (comptes actifs), base 1200 / K=32 — public
app.get('/api/elo', (req, res) => {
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

app.get('/api/clubs', (req, res) => {
  res.json({ clubs: db.prepare('SELECT * FROM club WHERE actif = 1 ORDER BY id').all().map(c => { // 84 + 165: liste publique du hub ; 165 expose adresse + lat/lon UNIQUEMENT si le club a coché partager_position (on ne renvoie que id/slug/nom/demo/adresse/lat/lon, jamais de champ sensible)
    const th = themeDuClub(c);
    return { id: c.id, slug: c.slug, nom: c.nom, demo: !!c.demo, adresse: th.adresse, ...(th.partager_position ? { lat: th.lat, lon: th.lon } : {}) };
  }) });
});

// 237: annuaire public des salles de billard (billard-passion.fr, géocodé) — lecture seule, salles VIVANTES uniquement
// ?q= (nom/ville/CP/dépt/région/adresse) &discipline=blackball|americain|snooker|carambole &ffb=1 &commercial=1
// &lat=&lon=&rayon= (km, défaut 50, max 500) -> distance_km + tri distance ; sinon tri région/dépt/ville ; limit défaut 100 (max 200)
app.get('/api/annuaire', (req, res) => {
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

// 20a. Hub plateforme : la page d accueil globale n appartient à AUCUN club ; elle présente les clubs actifs
// et TOUS les tournois en cours / inscriptions ouvertes, toutes clubs confondus (données déjà publiques par
// club ; aucune authentification, le hub ne fait que lister, jamais de compte ni d email).
app.get('/api/plateforme', (req, res) => {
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

// 191: disponibilités « jouer maintenant » de TOUTE la plateforme (panneau hub + page joueurs) — annonces non expirées des clubs actifs
// 192: mode géo optionnel ?lat=&lon=&rayon= (km, clamp 1-200, défaut 50) — seules les dispos des clubs avec partage_position opt-in (165)
function distanceKmServeur192(a, b) { // 192: haversine serveur (miroir de distanceKm165 côté client), R = 6371 km
  if (!a || !b || typeof a.lat !== 'number' || typeof a.lon !== 'number' || typeof b.lat !== 'number' || typeof b.lon !== 'number') return null;
  const R = 6371, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
app.get('/api/plateforme/dispos', (req, res) => {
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

// 179: géocodage PUBLIC d'une ville saisie sur le hub (« Rechercher un club ») — mêmes providers que 165b
// (GEOCODE_PROVIDER, aucune clé exposée), rate-limit 10 recherches / 10 min / IP ; la position géocodée
// n'est renvoyée qu'au client qui la demande (jamais stockée côté serveur).
const geocodeRate179 = new Map(); // ip -> [timestamps]
app.get('/api/plateforme/geocode', async (req, res) => {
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

// 20a. Recherche PUBLIQUE de joueurs sur toute la plateforme (page joueur globale) : un pseudo -> les clubs
// où il a joué et un lien direct vers sa fiche dans le contexte du club. Moins de 2 caractères -> vide (pas
// d annuaire complet), pas de donnée privée (pseudo public déjà sur les pages des clubs).
app.get('/api/plateforme/joueurs', (req, res) => {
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

// 17j. personnalisation publique : l accent de l interface du club résolu (léger, sans authentification, pour TOUS les visiteurs)
app.get('/api/club-theme', (req, res) => {
  const th17k = themeDuClub(req.club);
  // 17n: textes courts de la page Le club servis ici (adresse/description/contact) ; les images lourdes (bannière, fond TV)
  // ne passent JAMAIS dans ce payload appelé à chaque page : routes dédiées ci-dessous avec cache navigateur
  res.json({ slug: req.club.slug, nom: req.club.nom, accent: th17k.accent, font: th17k.font, logo: th17k.logo, logo_mode: th17k.logo_mode, adresse: th17k.adresse, description: th17k.description, contact: th17k.contact, demo: !!req.club.demo }); // 17k + 84: demo public (badge 🧪)
});

// 27a. Portail du club : les news rédigées par le club (page dédiée de la table de marque) et le calendrier
// de ses tournois (à venir + passés avec champion), deux routes PUBLIQUES de la page « Le club ».
app.get('/api/club-actu', (req, res) => {
  const actus = db.prepare('SELECT id, texte, epingle, created_at FROM actu WHERE club_id = ? ORDER BY epingle DESC, id DESC LIMIT 50').all(req.club.id);
  res.json({ actus }); // épinglées d abord, puis de la plus récente à la plus ancienne
});
app.get('/api/club-calendrier', (req, res) => {
  const base = 'FROM tournoi t LEFT JOIN joueur j ON j.id = t.champion_id WHERE t.club_id = ?';
  const a_venir = db.prepare('SELECT t.id, t.nom, t.statut, t.lieu, t.date_heure AS date ' + base + " AND t.statut IN ('inscription','en_cours') ORDER BY COALESCE(t.date_heure, t.created_at) ASC LIMIT 30").all(req.club.id);
  const passes = db.prepare('SELECT t.id, t.nom, t.statut, t.lieu, t.date_heure AS date, COALESCE(t.date_heure, t.created_at) AS tri, j.pseudo AS champion ' + base + " AND t.statut = 'termine' ORDER BY tri DESC LIMIT 30").all(req.club.id);
  res.json({ a_venir, passes }); // à venir : inscriptions et tournois en cours, passés : champion a la médaille
});

// 17n. Images du club décodées du theme_json et servies en image avec cache navigateur :
// /api/club-banniere (tête de l accueil + page Le club) et /api/club-tv-fond (écran TV), ?club= pris en charge (les <img> ne portent pas X-Club),
// aucune image configurée -> 204 (le front reste sur son décor d origine, pas d erreur visible côté visiteur)
function servirImageClub17n(req, res, champ) {
  const m17n = /^data:image\/(png|jpeg|svg\+xml);base64,([A-Za-z0-9+/]+={0,2})$/.exec(themeDuClub(req.club)[champ] || '');
  if (!m17n) return res.status(204).end();
  res.setHeader('Content-Type', 'image/' + m17n[1]);
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(Buffer.from(m17n[2], 'base64'));
}
app.get('/api/club-banniere', (req, res) => servirImageClub17n(req, res, 'banniere')); // 17n: bannière du club
app.get('/api/club-tv-fond', (req, res) => servirImageClub17n(req, res, 'tv_fond')); // 17n: photo de fond de l écran TV

// 17o. Icône PNG du club pour l écran du téléphone (manifeste dynamique + apple-touch-icon pointent ici) :
// préférence au champ icone (généré par le front à l Enregistrement), repli sur le logo s il est raster
// (data:image png/jpeg : un SVG ne peut pas servir d icône de manifeste), sinon redirection 302 vers l icône générique.
function iconeClub17o(cible) {
  const th17o = themeDuClub(cible);
  const logo17o = typeof th17o.logo === 'string' ? th17o.logo : '';
  const brut17o = (th17o.icone && ICONE_DATA_RE.test(th17o.icone)) ? th17o.icone : ((logo17o.startsWith('data:image/png') || logo17o.startsWith('data:image/jpeg')) ? logo17o : '');
  const m17o = brut17o ? /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(brut17o) : null;
  return m17o ? { type: 'image/' + m17o[1], donnees: Buffer.from(m17o[2], 'base64') } : null;
}
app.get('/api/club-icone', (req, res) => { // 17o: ?club= pris en charge (la requête d un manifeste n envoie pas X-Club)
  const ic17o = iconeClub17o(req.club);
  if (!ic17o) return res.redirect(302, '/icon-192.png'); // pas d icône -> générique de l app (jamais 204 : iOS et Android n aiment pas)
  res.setHeader('Content-Type', ic17o.type);
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(ic17o.donnees);
});

// 17t. Icône du club par CHEMIN : /icone-<slug>.png = /api/club-icone?club=<slug> (Safari/iOS retire la query
// des liens d installation : le manifeste et apple-touch-icon pointent ici) ; slug inconnu -> club par défaut
// -> 302 vers l icône générique (même repli que la route à query).
app.get('/icone-:slug17t.png', (req, res) => {
  const cl274 = clubParSlug(String(req.params.slug17t || '').trim()); // 274: slug inconnu/inactif -> PAS de repli sur le club par défaut (sinon logo EBPC sur les notifs des autres clubs) -> générique
  const ic17t = cl274 ? iconeClub17o(cl274) : null;
  if (!ic17t) return res.redirect(302, '/icon-192.png'); // pas d icône -> générique de l app (jamais 204 : iOS et Android n aiment pas)
  res.setHeader('Content-Type', ic17t.type);
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(ic17t.donnees);
});

// 17q. Écran de lancement (splash) du club : PNG généré à la demande, SANS dépendance (codec maison ci-dessus).
// Fond de la couleur d accent + icône 17o (PNG) centrée à 45 % de la largeur (fusion alpha), repli fond uni.
// Android compose son écran depuis le manifeste (background_color accent), iOS consomme ces images via
// <link rel=apple-touch-startup-image> posés par taille d écran (voir common.js), une seule requête par appareil.
app.get('/api/club-splash', (req, res) => {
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


// 266: images Open Graph / partage social — redirection vers le rendu PNG 17q (fond accent + logo) : 1200x630 (OG) et 1080x1920 (Story, dans les bornes 320-3000 x 480-3500 du codec)
app.get('/api/og/defaut.png', (req, res) => res.redirect(302, '/api/club-splash?w=1200&h=630&club=plateforme'));
app.get('/api/og/club.png', (req, res) => res.redirect(302, '/api/club-splash?w=1200&h=630' + (String(req.query.club || '').trim() ? '&club=' + encodeURIComponent(String(req.query.club).trim()) : '')));
app.get('/api/og/match.png', (req, res) => res.redirect(302, '/api/og/club.png' + (req.query.club ? '?club=' + encodeURIComponent(String(req.query.club)) : ''))); // visuel du club ; og:title/description portent le score
app.get('/api/og/tournoi.png', (req, res) => res.redirect(302, '/api/og/club.png' + (req.query.club ? '?club=' + encodeURIComponent(String(req.query.club)) : '')));
app.get('/api/og/story.png', (req, res) => res.redirect(302, '/api/club-splash?w=1080&h=1920' + (String(req.query.club || '').trim() ? '&club=' + encodeURIComponent(String(req.query.club).trim()) : '')));

// 17t. Splash par CHEMIN : /splash/<slug>/<w>x<h>.png = /api/club-splash?club=&w=&h= (Safari/iOS retire la query
// des liens d installation : apple-touch-startup-image du front pointe ici) ; mêmes bornes 400 hors bornes, même
// rendu (fond accent + icône 17o centrée), slug inconnu -> club par défaut (jamais 404).
app.get('/splash/:slug17t/:dim17t', (req, res) => {
  const dm17t = String(req.params.dim17t || '');
  const px17t = dm17t.endsWith('.png') ? dm17t.slice(0, -4).split('x') : [];
  const w17q = Number(px17t[0]), h17q = Number(px17t[1]);
  if (!Number.isInteger(w17q) || !Number.isInteger(h17q) || w17q < 320 || w17q > 3000 || h17q < 480 || h17q > 3500)
    return res.status(400).json({ error: 'Dimensions invalides (attendu : w entre 320 et 3000, h entre 480 et 3500)' });
  const slug17tP = String(req.params.slug17t || '').trim();
  const club17t = slug17tP === 'plateforme' ? null : (clubParSlug(slug17tP) || clubParDefaut()); // 226: slug 'plateforme' -> splash plateforme cuivre
  const th17q = club17t ? themeDuClub(club17t) : { accent: ACCENT_PLATEFORME_226 };
  const hexS17t = String(th17q.accent || '');
  const fond17q = (hexS17t.length === 7 && hexS17t[0] === '#') ? [parseInt(hexS17t.slice(1, 3), 16), parseInt(hexS17t.slice(3, 5), 16), parseInt(hexS17t.slice(5, 7), 16)] : [230, 59, 122];
  const ic17q = club17t ? iconeClub17o(club17t) : plateformeIcone226(); // 226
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


// 284. Barème de points des pronos du club (colonnes club.prono_pts_*, défaut 10/2, modifiable par l'admin)
function reglesProno284(club) {
  return {
    champion: Number.isInteger(club.prono_pts_champion) ? club.prono_pts_champion : 10,
    match: Number.isInteger(club.prono_pts_match) ? club.prono_pts_match : 2,
  };
}

// 275. Pronostics gratuits : GET = mes pronos + classement du tournoi (points calculés à la volée) ; POST = poser/modifier un prono
app.get('/api/pronostics', (req, res) => {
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
app.post('/api/pronostics', (req, res) => {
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
    if (m.joueur1_id !== valeur && m.joueur2_id !== valeur) return res.status(400).json({ error: 'valeur doit être l’un des 2 joueurs du match' });
  }
  db.prepare(`INSERT INTO pronostic (club_id, tournoi_id, compte_id, type, cible_id, valeur) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(compte_id, tournoi_id, type, cible_id) DO UPDATE SET valeur = excluded.valeur`).run(req.club.id, t.id, req.compte.id, type, cible, valeur);
  logAuditReq(req, 'pronostic', `tournoi ${t.id} ${type} cible ${cible}`, null, { valeur });
  res.json({ ok: true });
});

// 284. Pronos « tournoi dans le tournoi » : classement de la SAISON (année civile, tous les tournois du club) + gestion admin des points
app.get('/api/pronostics/saison', (req, res) => {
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









// 290/292. Quiz du jour (éducatif, niveau plateforme) — 301 : routes extraites dans src/routes/quiz.js
// (factory à dépendances explicites, montage à la même place : mêmes URL/réponses, aucun changement fonctionnel)
app.use('/api/quiz', require('./routes/quiz')({ db, logAuditReq }));



// 312. Routes tournoi/joueurs/tirage (31 routes) extraites dans src/routes/tournoi.js
// (factory à deps explicites, montage à la place de la 1re route tournoi — aucun chevauchement de chemins, ordre effectif conservé)
app.use(require('./routes/tournoi')({ MAX_TABLES, cleanPseudo, clubIdOf, compteAvecPseudo, idsMemeJoueur, joueurDuClub, mediane31, normTxt187, payloadTournoi, supprimerTournoiComplet, themeDuClub, tournoiCibleOuErreur19c, tournoiDuClub, ts31, distancesMap, etatGlobal, h2hPourMatchs, logAuditReq, majEtBroadcast, tournoiActif, vueMatch, vueTournoiComplet, vueTournoiListe, ipClient, ratePublic256, requireAdmin, requireConfirmPin, verifierRappelsVeille203 }));




// 234 (ROADMAP 156): stats du club — agrégats sur match/tournoi/joueur (données déjà publiques ailleurs)
app.get('/api/club/stats', (req, res) => {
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

// 234 (ROADMAP 156): stats détaillées d'un match, calculées depuis match_event (immuable)
// 311. Routes matchs (/api/match/* + /api/admin/match/*, 18 routes) extraites dans src/routes/matchs.js
// (factory à deps explicites, montage à la place de la 1re route match — ordre relatif conservé, aucun changement fonctionnel)
app.use(require('./routes/matchs')({ matchDuClub, accesMatch259, tokenRef199, refTokenMatch199, requireAdminOuRef199, requireAdmin, requireConfirmPin, auteurAdmin, estAdminSession, roleClubSession, ipClient, ratePublic256, codeMatchRow, logAuditReq, majEtBroadcast, vueMatch }));



app.get('/api/stats-joueurs', (req, res) => {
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

// ---------- 26a. Classement saison du club : points cumulés des tournois terminés ----------
// Les points du classement = la profondeur atteinte dans CHAQUE tournoi terminé du club
// (pointsParTournoi, même mécanique que les stats du tournoi), sommée : les joueurs reviennent
// d un tournoi à l autre défendre leur place. Identité = compte si connu (rattachement par
// pseudo au boot), sinon le pseudo. 26b : la saison du club est PARAMÉTRABLE, chaque admin
// règle son début de saison (préf saison_debut MM-JJ, défaut 09-01 : la saison 2026-2027
// court du 1er septembre 2026 au 31 août 2027 ; 01-01 = année civile). ?annee= reste
// l année de DÉBUT de saison, toute date appartient à une saison (au pire celle commencée
// l année d avant : les tournois de juillet et août comptent dans la saison qui vient de
// se jouer, aucune date orpheline), la réponse liste les saisons disponibles {annee, label}.
function anneeDebutSaison26b(d26, dm26, dj26) { // d26 'AAAA-MM-JJ...' (UTC) ; (dm26, dj26) début de saison du club
  const s26 = String(d26 || '');
  const a26 = Number(s26.slice(0, 4)), m26 = Number(s26.slice(5, 7)), j26 = Number(s26.slice(8, 10));
  if (!Number.isInteger(a26) || a26 < 1) return null;
  return (m26 > dm26 || (m26 === dm26 && j26 >= dj26)) ? a26 : a26 - 1; // >= le début de saison : partie de la saison ouverte cette année-là
}
function classementSaison(clubId, annee, saisonDebut26b) {
  const dmj26b = String(saisonDebut26b || '09-01').split('-').map(Number); // 26b: [mois, jour] de début de saison
  const ts26 = db.prepare("SELECT id, nom, champion_id, created_at FROM tournoi WHERE club_id = ? AND statut = 'termine' ORDER BY id").all(clubId); // 26b: plus de découpe SQL à l année civile
  const parIdentite26 = new Map();
  for (const tr of ts26) {
    if (annee && String(anneeDebutSaison26b(tr.created_at, dmj26b[0], dmj26b[1])) !== String(annee)) continue; // 26b: ne retient que la saison demandée
    const pts26 = pointsParTournoi(tr.id);
    for (const j of db.prepare('SELECT id, pseudo, compte_id FROM joueur WHERE tournoi_id = ?').all(tr.id)) {
      const cle26 = j.compte_id != null ? 'c' + j.compte_id : 'p' + String(j.pseudo).toLowerCase();
      let e26 = parIdentite26.get(cle26);
      if (!e26) { e26 = { pseudo: j.pseudo, points: 0, tournois: 0, titres: 0, dernier: null, idDernier: null }; parIdentite26.set(cle26, e26); }
      e26.points += pts26[j.id] || 0;
      e26.tournois += 1;
      if (tr.champion_id === j.id) e26.titres += 1;
      if (!e26.dernier || String(tr.created_at) > e26.dernier) { e26.dernier = tr.created_at; e26.pseudo = j.pseudo; e26.idDernier = j.id; } // dernier joué : pseudo et fiche courants (renommé 23a)
    }
  }
  const liste26 = [...parIdentite26.values()]
    .sort((a, b) => (b.points - a.points) || (b.titres - a.titres) || (b.tournois - a.tournois) || String(a.pseudo).localeCompare(String(b.pseudo)));
  return liste26.map((e, i) => ({ rang: i + 1, pseudo: e.pseudo, points: e.points, tournois: e.tournois, titres: e.titres, dernier: e.dernier, id: e.idDernier }));
}
app.get('/api/classement-saison', (req, res) => {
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

app.use(sseRouter307); // 307: GET /api/events, monté à la même place — hub (clients/broadcast) dans src/routes/sse.js






// 82. Alertes table de marque : un match en cours qui dépasse le seuil (min) ou une table restée
// libre avec des matchs en attente déclenchent un push aux ADMINS du club (abonnés push) ;
// une seule alerte par match et par période libre. État persisté par tournoi dans settings
// (alerte82_t<id>), nettoyé à la terminaison du tournoi. Audit direct SANS snapshot.
function logAlerte82(action, cible, apres, clubId) {
  db.prepare('INSERT INTO audit_log (action, cible, avant, apres, club_id, auteur) VALUES (?, ?, NULL, ?, ?, NULL)')
    .run(action, String(cible), JSON.stringify(apres), clubId != null ? clubId : clubParDefaut().id);
}
function alertes82Seui() {
  return {
    on: getSetting('alertes_on') !== '0', // actif par défaut
    match_min: Math.min(240, Math.max(0, parseInt(getSetting('alerte_match_min') || '60', 10) || 0)),
    table_min: Math.min(240, Math.max(0, parseInt(getSetting('alerte_table_min') || '30', 10) || 0)),
  };
}
// 203 (ROADMAP 102): scan périodique — push « la veille » aux inscrits (compte + rsvp != 'absent') des tournois à moins de 24 h, une fois par tournoi
async function verifierRappelsVeille203() {
  const maintenant203 = Date.now();
  const traites = []; let cibles = 0, envoyes = 0;
  for (const t of db.prepare(`SELECT * FROM tournoi WHERE statut IN ('inscription','en_cours') AND rappel_veille_envoye = 0`).all()) {
    const ts203 = Date.parse(String(t.date_heure || '').replace(' ', 'T')); // date_heure saisie en heure locale
    if (isNaN(ts203) || ts203 <= maintenant203 || ts203 > maintenant203 + 24 * 3600 * 1000) continue;
    const clubId203 = t.club_id != null ? t.club_id : clubParDefaut().id;
    const inscrits203 = db.prepare(`SELECT id, pseudo, compte_id, rsvp FROM joueur WHERE tournoi_id = ? AND compte_id IS NOT NULL AND (rsvp IS NULL OR rsvp != 'absent') ORDER BY id`).all(t.id);
    for (const j of inscrits203) {
      cibles++;
      try { envoyes += await push.notifierRsvpVeille203(j.compte_id, t.nom, t.id, String(t.date_heure).slice(11), t.lieu, clubId203); } catch (e) { console.error('[PUSH] rappelVeille203:', e.message); }
    }
    db.prepare('UPDATE tournoi SET rappel_veille_envoye = 1 WHERE id = ?').run(t.id);
    traites.push(t.id);
    logAudit('rappel_veille', `tournoi ${t.id}`, null, { date_heure: t.date_heure, cibles, envoyes }, clubId203);
  }
  return { traites, cibles, envoyes };
}

function verifierAlertes82() {
  const seuils = alertes82Seui();
  if (!seuils.on) return;
  const maintenant = Date.now();
  const ts = (x) => { const d = new Date(String(x || '').replace(' ', 'T') + 'Z'); return isNaN(d.getTime()) ? null : d.getTime(); };
  for (const t of db.prepare(`SELECT * FROM tournoi WHERE statut = 'en_cours'`).all()) {
    const clubId = t.club_id != null ? t.club_id : clubParDefaut().id;
    let state;
    try { state = JSON.parse(getSetting(`alerte82_t${t.id}`) || '{"m":{},"t":{}}'); } catch { state = { m: {}, t: {} }; }
    if (!state.m) state.m = {};
    if (!state.t) state.t = {};
    // match en cours trop long -> push admins, une fois par match
    for (const m of db.prepare(`
      SELECT m.id, m.bracket, m.tour, m.position, m.started_at, m.table_id, j1.pseudo p1, j2.pseudo p2
      FROM match m LEFT JOIN joueur j1 ON j1.id = m.joueur1_id LEFT JOIN joueur j2 ON j2.id = m.joueur2_id
      WHERE m.tournoi_id = ? AND m.etat = 'en_cours'
    `).all(t.id)) {
      const st = ts(m.started_at);
      if (st == null || state.m[m.id]) continue;
      const ageMin = (maintenant - st) / 60000;
      if (ageMin < seuils.match_min) continue;
      state.m[m.id] = 1;
      const code = `${m.bracket.toLowerCase()}${m.tour}-${String(m.position).padStart(3, '0')}`;
      const tb = m.table_id != null ? db.prepare('SELECT numero FROM table_billard WHERE id = ?').get(m.table_id) : null;
      const tableNum = tb ? tb.numero : null;
      logAlerte82('alerte_match_long', `match ${code} (tournoi ${t.id})`, { match_id: m.id, age_min: Math.round(ageMin), table: tableNum }, clubId);
      push.envoyerAdminsClub({
        title: '⏱️ Match long — table de marque',
        body: `${m.p1 || '—'} vs ${m.p2 || '—'} · ${code}${tableNum != null ? ' · table ' + tableNum : ''} · en cours depuis ${Math.round(ageMin)} min`,
        url: '/admin-tournoi.html',
        tag: 'alerte-match-' + m.id,
      }, clubId, {
        en: { title: '⏱️ Long match — scoreboard', body: `${m.p1 || '—'} vs ${m.p2 || '—'} · ${code}${tableNum != null ? ' · table ' + tableNum : ''} · ongoing for ${Math.round(ageMin)} min`, url: '/admin-tournoi.html', tag: 'alerte-match-' + m.id },
        es: { title: '⏱️ Partido largo — mesa de marca', body: `${m.p1 || '—'} vs ${m.p2 || '—'} · ${code}${tableNum != null ? ' · mesa ' + tableNum : ''} · en juego desde hace ${Math.round(ageMin)} min`, url: '/admin-tournoi.html', tag: 'alerte-match-' + m.id },
        it: { title: '⏱️ Match lungo — banco segnapunti', body: `${m.p1 || '—'} vs ${m.p2 || '—'} · ${code}${tableNum != null ? ' · tavolo ' + tableNum : ''} · in corso da ${Math.round(ageMin)} min`, url: '/admin-tournoi.html', tag: 'alerte-match-' + m.id },
        de: { title: '⏱️ Langes Match — Punketafel', body: `${m.p1 || '—'} vs ${m.p2 || '—'} · ${code}${tableNum != null ? ' · Tisch ' + tableNum : ''} · seit ${Math.round(ageMin)} Min. im Gang`, url: '/admin-tournoi.html', tag: 'alerte-match-' + m.id },
      }).catch(() => {});
    }
    // table libre avec des matchs en attente -> push admins, une fois par période libre
    const tables = db.prepare('SELECT * FROM table_billard WHERE tournoi_id = ? ORDER BY numero').all(t.id);
    const occup = new Set(db.prepare(`SELECT table_id FROM match WHERE tournoi_id = ? AND etat = 'en_cours' AND table_id IS NOT NULL`).all(t.id).map(r => r.table_id));
    const enAttente = db.prepare(`SELECT COUNT(*) c FROM match WHERE tournoi_id = ? AND etat = 'pret' AND joueur1_id IS NOT NULL AND joueur2_id IS NOT NULL`).get(t.id).c;
    for (const tb of tables) {
      if (occup.has(tb.id) || !enAttente) { delete state.t[tb.numero]; delete state.t['a' + tb.numero]; continue; }
      const depuis = state.t[tb.numero];
      if (depuis == null) { state.t[tb.numero] = maintenant; continue; }
      const ageMin = (maintenant - depuis) / 60000;
      if (ageMin >= seuils.table_min && !state.t['a' + tb.numero]) {
        state.t['a' + tb.numero] = 1;
        logAlerte82('alerte_table_libre', `table ${tb.numero} libre (tournoi ${t.id})`, { table: tb.numero, age_min: Math.round(ageMin), en_attente: enAttente }, clubId);
        push.envoyerAdminsClub({
          title: '🕳️ Table libre — table de marque',
          body: `Table ${tb.numero} libre depuis ${Math.round(ageMin)} min · ${enAttente} match(s) en attente`,
          url: '/admin-tournoi.html',
          tag: `alerte-table-${clubId}-${tb.numero}`,
        }, clubId, {
          en: { title: '🕳️ Free table — scoreboard', body: `Table ${tb.numero} free for ${Math.round(ageMin)} min · ${enAttente} match(es) waiting`, url: '/admin-tournoi.html', tag: `alerte-table-${clubId}-${tb.numero}` },
          es: { title: '🕳️ Mesa libre — mesa de marca', body: `Mesa ${tb.numero} libre desde hace ${Math.round(ageMin)} min · ${enAttente} partido(s) en espera`, url: '/admin-tournoi.html', tag: `alerte-table-${clubId}-${tb.numero}` },
          it: { title: '🕳️ Tavolo libero — banco segnapunti', body: `Tavolo ${tb.numero} libero da ${Math.round(ageMin)} min · ${enAttente} partita/e in attesa`, url: '/admin-tournoi.html', tag: `alerte-table-${clubId}-${tb.numero}` },
          de: { title: '🕳️ Freier Tisch — Punketafel', body: `Tisch ${tb.numero} seit ${Math.round(ageMin)} Min. frei · ${enAttente} Match(es) wartend`, url: '/admin-tournoi.html', tag: `alerte-table-${clubId}-${tb.numero}` },
        }).catch(() => {});
      }
    }
    setSetting(`alerte82_t${t.id}`, JSON.stringify(state));
  }
}

// 82. Réglages des alertes table de marque (push aux admins du club) : activation + seuils en minutes




function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

function normTxt187(v, max) { // 187: normalise un champ texte libre — jamais de chaîne littérale "null"/"undefined" stockée (affichée telle quelle sinon, ex « nullnull » à côté du nom sur le hub)
  if (typeof v !== 'string') return '';
  const s = v.trim().slice(0, max);
  return (s === 'null' || s === 'undefined') ? '' : s;
}
function insererTournoi176(club, body) { // 176/177: cœur de création d'un tournoi (POST /api/admin/tournoi = 1 tournoi ; POST /api/admin/evenement = 1 tournoi PAR catégorie)
  const { nom, regle, taille, format, dko_tours, tetes_de_serie, nb_tables, ajustement_auto, seuil_distance, distance_speciale, date_heure, lieu, evenement, categorie, rating_officiel, rating_min, validation_requise, score_protege } = body; // 259: score_protege (défaut 0 = ouvert)
  // 176 (ROADMAP 138): événement multi-catégories — une catégorie appartient à un événement (les deux sont libres, vides = tournoi autonome)
  const ev176 = normTxt187(evenement, 80); // 187
  const cat176 = normTxt187(categorie, 40);
  if (cat176 && !ev176) throw httpError(400, 'Une catégorie appartient à un événement : renseigne aussi le nom de l’événement (176)' );
  // 19c: PLUS DE VERROU « un tournoi est encore actif »: la création pendant un tournoi actif du
  // même club est permise (le blackball et l ultimate le même soir, chacun son tirage et ses tables)
  if (!['blackball', 'ultimate'].includes(regle)) throw httpError(400, 'Règle invalide' );
  if (![16, 32, 64, 128].includes(Number(taille))) throw httpError(400, 'Taille invalide (max)');
  if (!['simple', 'double'].includes(format)) throw httpError(400, 'Format invalide' );
  const k = format === 'double' ? Math.min(3, Math.max(1, Number(dko_tours) || 1)) : 0;
  const seuil = ['jamais', 'quarts', 'demis', 'finale'].includes(seuil_distance) ? seuil_distance : 'jamais';
  const distSpe = [3, 4, 5, 6, 7, 8].includes(Number(distance_speciale)) ? Number(distance_speciale) : 3;
  const dateH = (typeof date_heure === 'string' && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(date_heure)) ? date_heure.replace('T', ' ').slice(0, 16) : bracket.prochainMardi20h();
  // 19d: zone de tables du tournoi (« 1-4 » ou « 1,3,5-8 », vide = toutes), stockée normalisée en numéros à virgule
  // 81. Tournoi consolante automatique (case à la création) : uniquement en épreuve simple
  // (le double KO a déjà son loser bracket), 1 à 3 tours du principal alimentent la consolante
  const consOn81 = body.consolante === true || body.consolante === 'true' || body.consolante === 1;
  let consTours81 = 0;
  if (consOn81) {
    if (format !== 'simple') throw httpError(400, 'Consolante disponible uniquement en épreuve simple (le double KO a déjà son loser bracket)' );
    consTours81 = Number(body.consolante_tours);
    if (![1, 2, 3].includes(consTours81)) throw httpError(400, 'consolante_tours invalide (1, 2 ou 3 tours)' );
    if (consTours81 > bracket.log2int(Number(taille)) - 1) throw httpError(400, `Trop de tours de consolante pour une taille de ${taille} (max ${bracket.log2int(Number(taille)) - 1})` );
  }
  const nbTables19d = Math.max(1, Number(nb_tables) || 8);
  // 202 (ROADMAP 101): ELO optionnel par tournoi (défaut = officiel) + seuil ELO min (0 = ouvert à tous)
  const rOff202 = rating_officiel === false ? 0 : 1;
  const rMin202 = Math.max(0, Math.min(3000, Math.floor(Number(rating_min) || 0)));
  const valReq204 = validation_requise === true ? 1 : 0; // 204 (#131): préinscriptions à valider par le club
  if (nbTables19d > MAX_TABLES) throw httpError(400, `Trop de tables : ${MAX_TABLES} max par tournoi (reçu ${nbTables19d})` ); // 118
  let zoneSave19d = null;
  if (body.zone_tables != null && typeof body.zone_tables !== 'string') {
    throw httpError(400, 'Zone de tables invalide (attendu : ex 1-4 ou 1,3)' );
  }
  if (typeof body.zone_tables === 'string' && body.zone_tables.trim()) {
    const numsZone19d = M.parserZone19d(body.zone_tables);
    if (numsZone19d === 'INVALIDE') throw httpError(400, 'Zone de tables invalide (attendu : ex 1-4 ou 1,3)' );
    if (!numsZone19d || numsZone19d.some(nz19d => nz19d > nbTables19d)) {
      throw httpError(400, `Zone hors des ${nbTables19d} tables de ce tournoi (ex : 1-${nbTables19d})` );
    }
    zoneSave19d = numsZone19d.join(',');
  }
  const q37 = quotasClub(club); // 37. quota de tournois actifs du club (0 = illimité)
  if (q37.tournois_actifs > 0) {
    const nActifs37 = db.prepare("SELECT COUNT(*) c FROM tournoi WHERE club_id = ? AND statut IN ('inscription', 'en_cours')").get(club.id).c;
    if (nActifs37 >= q37.tournois_actifs) throw httpError(409, `Quota de tournois actifs atteint pour ce club (${q37.tournois_actifs} max)`);
  }
  const th17j = themeDuClub(club); // 17j v2: repli sur l adresse par défaut du club si définie, sinon Le 147 (comportement d origine)
  const lieuT = (typeof lieu === 'string' && lieu.trim()) ? lieu.trim().slice(0, 200) : (th17j.adresse || 'Le 147, 12 Rue des Amidonniers 31000 Toulouse');
  const info = db.prepare(`
    INSERT INTO tournoi (club_id, nom, regle, taille, format, dko_tours, tetes_de_serie, nb_tables, ajustement_auto, seuil_distance, distance_speciale, date_heure, lieu, zone_tables, consolante_tours, evenement, categorie, rating_officiel, rating_min, validation_requise, score_protege, statut)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'inscription')
  `).run(club.id, nom || ('Tournoi ' + club.nom), regle, Number(taille), format, k, tetes_de_serie ? 1 : 0, Math.max(1, Number(nb_tables) || 8), ajustement_auto === false ? 0 : 1, seuil, distSpe, dateH, lieuT, zoneSave19d, consTours81, ev176, cat176, rOff202, rMin202, valReq204, score_protege ? 1 : 0);
  const t = db.prepare('SELECT * FROM tournoi WHERE id = ?').get(Number(info.lastInsertRowid));
  for (let i = 1; i <= t.nb_tables; i++) {
    db.prepare('INSERT INTO table_billard (tournoi_id, numero) VALUES (?, ?)').run(t.id, i);
  }
  const rounds = bracket.listeRounds(t.taille, t.format, t.dko_tours);
  const def = bracket.manchesDefaut(rounds, t.seuil_distance, t.distance_speciale);
  const ins = db.prepare('INSERT INTO distance_round (tournoi_id, round, manches) VALUES (?, ?, ?)');
  for (const r of rounds) ins.run(t.id, r.key, def[r.key]);
  return { t, dateH };
}

// 177 (ROADMAP 138 v2): création d'un ÉVÉNEMENT multi-catégories en UN coup — chaque catégorie cochée
// crée un tournoi (même label `evenement`, nom « <événement> · <catégorie> »), le tout en transaction.




// Suppression complète d'un tournoi + de sa consolante liée (81) : la consolante est supprimée
// AVANT (ses matchs référencent les joueurs du principal, FK), et si le tournoi supprimé EST une
// consolante, on coupe d'abord les liens perdant_id des matchs du principal qui pointaient dessus.
function supprimerTournoiComplet(id) {
  const t = db.prepare('SELECT * FROM tournoi WHERE id = ?').get(id);
  if (!t) return null;
  if (t.consolante_id) supprimerTournoiComplet(t.consolante_id); // 81. cascade vers la consolante
  db.prepare('UPDATE match SET perdant_id = NULL, perdant_slot = NULL WHERE perdant_id IN (SELECT id FROM match WHERE tournoi_id = ?)').run(id);
  db.prepare('UPDATE tournoi SET consolante_id = NULL WHERE consolante_id = ?').run(id);
  db.prepare('UPDATE tournoi SET champion_id = NULL WHERE id = ?').run(id);
  db.prepare('DELETE FROM match_event WHERE match_id IN (SELECT id FROM match WHERE tournoi_id = ?)').run(id);
  db.prepare('DELETE FROM match WHERE tournoi_id = ?').run(id);
  db.prepare('DELETE FROM joueur WHERE tournoi_id = ?').run(id);
  db.prepare('DELETE FROM table_billard WHERE tournoi_id = ?').run(id);
  db.prepare('DELETE FROM distance_round WHERE tournoi_id = ?').run(id);
  db.prepare('DELETE FROM audit_snapshot WHERE tournoi_id = ?').run(id);
  db.prepare('DELETE FROM fil_msg WHERE tournoi_id = ?').run(id); // 196: le fil est archivé avec le tournoi, supprimé avec lui
  db.prepare('DELETE FROM signalement WHERE tournoi_id = ?').run(id); // 205: les signalements partent avec le tournoi
  db.prepare('DELETE FROM chat_msg WHERE tournoi_id = ?').run(id); // 206: le chat part avec le tournoi
  delSetting(`alerte82_t${id}`); // 82. état des alertes du tournoi
  db.prepare('DELETE FROM tournoi WHERE id = ?').run(id);
  return t;
}





















// 23a: remplacer un joueur APRÈS le tirage (le remplaçant prend la place, bracket et matchs inchangés)


// 128. Clôture EXPLICITE des inscriptions avant le tirage (la liste est figée, plus aucun ajout n est accepté ;
// le tirage reste possible ensuite et clôt de toute façon au moment du tirage). Paiement et désinscription restent possibles.


// 148. Réouverture EXPLICITE des inscriptions (inverse de 128) : possible uniquement en phase inscriptions
// (tirage pas encore lancé) ; la liste redevient modifiable, les routes d ajout bloquées en 128 redeviennent OK.




// ---------- 199. Lien arbitre du match (ROADMAP 6) : ?ref=<token> ouvre les opérations admin de CE match sans PIN club ----------
function tokenRef199() { return crypto.randomBytes(18).toString('base64url'); } // 24 car URL-safe, secret
function refTokenMatch199(m) { // 199: token généré à la création (bracket) ou à la demande ici
  if (!m.ref_token) { const tk = tokenRef199(); db.prepare('UPDATE match SET ref_token = ? WHERE id = ?').run(tk, m.id); return tk; }
  return m.ref_token;
}
function requireAdminOuRef199(req, res, next) { // 199: ref valide -> opérations du match sans PIN ; sinon requireAdmin classique
  const ref = String(req.query.ref || (req.body && req.body.ref) || '').trim();
  if (ref) {
    const m = matchDuClub(req, req.params.id);
    if (!m) return res.status(404).json({ error: 'Match introuvable' });
    if (m.ref_token !== ref) return res.status(403).json({ error: 'Lien arbitre invalide pour ce match' });
    req.viaRef199 = true; // auteur null dans l'audit (comme un PIN), la route est tracée quand même
    return next();
  }
  return requireAdmin(req, res, next);
}
















// 23b: suspendre un match lancé à 0 manche jouée (repasse pret, table libérée, relançable plus tard)




// 91. Coupe nette d'un tournoi, partagée par /api/admin/terminer (manuel) et la fin forcée
// de /api/admin/simuler : statut termine + matchs restants terminés + consolante liée coupée aussi (81)
function couperTournoiNet(req, t, championId, actionAudit) {
  db.prepare(`UPDATE tournoi SET statut = 'termine', champion_id = ? WHERE id = ?`).run(championId, t.id);
  db.prepare(`UPDATE match SET etat = 'termine', ended_at = COALESCE(ended_at, datetime('now')), updated_at = datetime('now') WHERE tournoi_id = ? AND etat IN ('prevu', 'pret', 'en_cours')`).run(t.id);
  logAuditReq(req, actionAudit, `tournoi ${t.id}`, { statut: t.statut }, { champion_id: championId });
  // 81. la consolante liée est coupée aussi (coupe nette comme le principal) : champion = gagnant
  // de sa dernière finale F si elle a été jouée, sinon aucun
  if (t.consolante_id) {
    const tc = db.prepare('SELECT * FROM tournoi WHERE id = ?').get(t.consolante_id);
    if (tc && tc.statut !== 'termine') {
      db.prepare(`UPDATE tournoi SET statut = 'termine' WHERE id = ?`).run(tc.id);
      db.prepare(`UPDATE match SET etat = 'termine', ended_at = COALESCE(ended_at, datetime('now')), updated_at = datetime('now') WHERE tournoi_id = ? AND etat IN ('prevu', 'pret', 'en_cours')`).run(tc.id);
      const derC = db.prepare(`SELECT gagnant_id FROM match WHERE tournoi_id = ? AND bracket = 'F' ORDER BY tour DESC, position ASC LIMIT 1`).get(tc.id);
      if (derC && derC.gagnant_id != null) db.prepare('UPDATE tournoi SET champion_id = ? WHERE id = ?').run(derC.gagnant_id, tc.id);
      delSetting(`alerte82_t${tc.id}`); // 82. état des alertes
      logAuditReq(req, 'consolante_terminee', `consolante ${tc.id} (liée au tournoi ${t.id})`, { statut: tc.statut }, { champion_id: derC ? derC.gagnant_id : null });
    }
  }
}





// Rappel push « inscriptions ouvertes » : réservé aux admins, uniquement tant que le tournoi actif est en phase inscription


// Rappel de PAIEMENT : push aux inscrits du tournoi actif NON payés (statut != 'paye') ayant un compte abonné


// 203 (ROADMAP 102). RSVP « je participe / absent » : l'inscrit répond à la convocation (phase inscriptions uniquement)


// 203: la table de marque fixe / modifie le RSVP d'un joueur (bilan des dispos)


// 204 (#131): la table de marque valide une préinscription ('demande' -> 'en_attente', ou 'liste_attente' si tableau plein)


// 205 (ROADMAP 135). Signalement joueur/match -> file examinée par l'équipe du club (anti-flood 3/10 min/IP, push aux admins)
app.post('/api/signalement', (req, res) => {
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


// 279: purge DÉFINITIVE des signalements + messages du fil des tournois TERMINÉS du club (confirm_pin ou session admin)



// 205: l'équipe du club traite un signalement (résoudre / rejeter + commentaire) — notif push à l'auteur si compte


// ---------- 240. Agent LLM du club (chatbot admin) : messages scopés au club, compte requis ; actions = propositions cliquables exécutées après clic admin ----------
// 240/246/260. Agent LLM du club — 302 : routes + helpers (agentPeutAgir240, rate-limit, quota LLM, SSE) extraits dans src/routes/agent.js
// (factory à dépendances explicites, montage à la même place : mêmes URL/réponses, aucun changement fonctionnel)
app.use('/api/agent', require('./routes/agent')({ db, logAudit, logAuditReq, auteurAdmin, majEtBroadcast, estAdminSession, roleClubSession, verifierPinAdmin }));

// 206 (ROADMAP 35). Chat live du tournoi, visible par tous (SSE via etat.chat_msgs) — anti-flood 10/10 min/IP + bannissements temporaires
const chatRate206 = new Map(); // ip -> [timestamps]
app.post('/api/chat', (req, res) => {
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

app.delete('/api/chat/msg/:id', (req, res) => {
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





// 203: déclenche le scan « la veille » maintenant (le scan auto tourne aussi toutes les 5 min)





// ---- Gestion des comptes joueurs (admin) ----
// un compte compte comme « du club courant » s il a un rôle sur le club ou un joueur
// inscrit dans un tournoi du club (les comptes restent globaux à la plateforme)
function comptePresentClub(clubId, compteId) { // 17f: un compte appartient désormais à UN club (compte.club_id)
  return !!(db.prepare('SELECT 1 FROM compte WHERE id = ? AND club_id = ?').get(compteId, clubId)
    || db.prepare('SELECT 1 FROM compte_club WHERE compte_id = ? AND club_id = ?').get(compteId, clubId)
    || db.prepare('SELECT 1 FROM joueur j JOIN tournoi t ON t.id = j.tournoi_id WHERE j.compte_id = ? AND t.club_id = ?').get(compteId, clubId));
}
// super-admin: tous les comptes. Session de club: uniquement les comptes de son club (404 sinon)
function requireGestionCompte(req, res, next) {
  if (superAdminSoumis(req)) return next();
  if (comptePresentClub(req.club.id, Number(req.params.id))) return next();
  return res.status(404).json({ error: 'Compte introuvable' });
}
// 17h: la table de marque est TOUJOURS scopée au club du contexte, MÊME pour le super-admin
// (le tenant principal ne voit plus les comptes des autres clubs). La vue « tous les clubs »
// est explicite: GET ?tous=1, réservée au super-admin (page Clubs, interface plateforme).




// rôle GLOBAL d'un compte (user/admin): réglage plateforme, super-admin uniquement.
// Les rôles de club (admin/operateur d un club) se gèrent via /api/admin/club/compte.
function handlerRoleGlobal(req, res) {
  const role = req.body && req.body.role;
  if (!['admin', 'user', 'super_admin'].includes(role)) return res.status(400).json({ error: "role invalide ('admin', 'user' ou 'super_admin')" });
  const id = Number(req.params.id);
  const c = db.prepare('SELECT id, pseudo, role FROM compte WHERE id = ?').get(id);
  if (!c) return res.status(404).json({ error: 'Compte introuvable' });
  db.prepare('UPDATE compte SET role = ? WHERE id = ?').run(role, id);
  logAuditReq(req, 'compte_role_change', `compte #${id} (${c.pseudo}) -> ${role}`, { role: c.role }, { role });
  majEtBroadcast();
  res.json({ ok: true, id, role });
}














// le front s'en sert pour ne proposer le menu Clubs qu aux super-admins (jamais aux comptes de club)


function handlerCreateClub(req, res) {
  const slug = String(req.body.slug || '').trim().toLowerCase();
  const nom = String(req.body.nom || '').trim().slice(0, 80);
  if (!/^[a-z0-9][a-z0-9-]{1,29}$/.test(slug)) return res.status(400).json({ error: 'slug invalide (2-30 car. a-z 0-9 -)' });
  if (!nom) return res.status(400).json({ error: 'nom requis' });
  if (clubParSlug(slug)) return res.status(409).json({ error: `slug « ${slug} » déjà pris` });
  const pinHash = req.body.pin ? crypto.createHash('sha256').update(String(req.body.pin)).digest('hex') : null;
  let quotasJson37 = null; // 37. quotas optionnels à la création
  if ('quotas' in req.body) {
    const errQ37 = validerQuotas37(req.body.quotas);
    if (errQ37) return res.status(400).json({ error: errQ37 });
    quotasJson37 = JSON.stringify(req.body.quotas);
  }
  const info = db.prepare('INSERT INTO club (slug, nom, pin_hash, quotas_json) VALUES (?, ?, ?, ?)').run(slug, nom, pinHash, quotasJson37);
  logAuditReq(req, 'club_cree', `club ${slug}`, null, { nom });
  res.json({ ok: true, club: db.prepare('SELECT id, slug, nom, actif FROM club WHERE id = ?').get(Number(info.lastInsertRowid)) });
}


// ---------- Multi-club: réglages d'un club (nom, PIN propre, actif) ----------
// GET /api/admin/clubs : liste complète (super-admin), pin_propre = a son propre PIN, jamais de hash ni PIN en réponse
function handlerListeClubs(req, res) {
  const clubs = db.prepare(`
    SELECT c.id, c.slug, c.nom, c.actif, c.pin_hash, c.demo, c.quotas_json, c.created_at,
      (SELECT COUNT(*) FROM compte_club cc WHERE cc.club_id = c.id) nb_comptes
    FROM club c ORDER BY c.id
  `).all()
    .map(c => ({ id: c.id, slug: c.slug, nom: c.nom, actif: !!c.actif, pin_propre: !!c.pin_hash, demo: !!c.demo, quotas: quotasClub(c), agent_usage: db.prepare('SELECT mois, msgs, tokens FROM agent_usage WHERE club_id = ? ORDER BY mois DESC LIMIT 1').get(c.id) || null, nb_comptes: c.nb_comptes || 0, created_at: c.created_at })); // 84: demo ; 37: quotas ; 265: usage LLM courant du club (mois, msgs, tokens)
  res.json({ clubs });
}



// PUT /api/admin/club : modifie le club courant ; body.slug = modifie un autre club (super-admin uniquement)


// 84. Reset du bac à sable : réservé aux clubs demo=1, confirm_pin exigé (destructif).
// Purge les tournois du club (avec cascade consolante 81 + état alertes 82), actus, relevés
// d'usage et journal d'audit du club ; les COMPTES plateforme et abonnements push sont conservés.


// 17j. Personnalisation du club : accent de l interface + défauts de tournoi (nom, jour récurrent, heure)
// GET/PUT de SON club : PIN du club ou session admin (geste NON sensible, aucun confirm_pin)
// ?slug (GET) / body.slug (PUT) = un autre club : super-admin uniquement (code global ou compte admin), comme PUT club




// 165b. Géocodage de l'adresse du club (auto lat/lon) — provider via env GEOCODE_PROVIDER :
//   gouv (DÉFAUT depuis 189 : API Adresse data.gouv.fr, gratuite, SANS clé, codes postaux FR exacts — 31000 ne resolve plus vers Oran) |
//   nominatim (gratuit, countrycodes=fr depuis 189) | google (GOOGLE_MAPS_API_KEY requis, fly secrets) | stub (tests CI, aucun réseau) | off (503)
// La clé API ne quitte JAMAIS le serveur (appel server-side, jamais servie au front). La route NE touche PAS aux prefs :
// elle renvoie { ok, provider, lat, lon, label } ; le front préremplit les champs lat/lon et c'est l'admin qui Enregistre (audit club_prefs).
// Politique Nominatim (max 1 req/s) : rate-limit mémoire 1,1 s par club -> 429.
const geocodeRate165 = new Map(); // clubId -> timestamp du dernier appel
function providerGeocode165() { return String(process.env.GEOCODE_PROVIDER || 'gouv').trim().toLowerCase(); } // 189: défaut = API Adresse (gouv), CP français exacts
function parseNominatim165(json) { // Nominatim : [{ lat: "43.6", lon: "1.4", display_name: "..." }]
  const r = Array.isArray(json) ? json[0] : null;
  if (!r) return null;
  const lat = Number(r.lat), lon = Number(r.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon, label: String(r.display_name || '').slice(0, 200) };
}
function parseGouv189(json) { // 189: API Adresse (data.gouv.fr) — GeoJSON { features: [{ geometry: { coordinates: [lon, lat] }, properties: { label, postcode, city } }] }
  const f = Array.isArray(json && json.features) ? json.features[0] : null;
  if (!f || !f.geometry || !Array.isArray(f.geometry.coordinates)) return null;
  const lon = Number(f.geometry.coordinates[0]), lat = Number(f.geometry.coordinates[1]); // GeoJSON = [lon, lat]
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const p = f.properties || {};
  return { lat, lon, label: String(p.label || ((p.postcode || '') + ' ' + (p.city || '')).trim()).slice(0, 200) };
}
function parseGoogle165(json) { // Google : { status: 'OK', results: [{ geometry: { location: { lat, lng } }, formatted_address }] }
  if (!json || json.status !== 'OK' || !Array.isArray(json.results) || !json.results[0]) return null;
  const loc = json.results[0].geometry && json.results[0].geometry.location;
  if (!loc) return null;
  const lat = Number(loc.lat), lon = Number(loc.lng); // Google -> lng
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon, label: String(json.results[0].formatted_address || '').slice(0, 200) };
}
async function geocoder165(adresse, provider) {
  if (provider === 'stub') { // tests CI : aucun appel réseau ('toulouse' -> coordonnées de Toulouse)
    if (adresse.toLowerCase().includes('toulouse')) return { status: 200, lat: 43.6047, lon: 1.4442, label: 'Toulouse, Haute-Garonne, France (stub)' };
    return { status: 404, error: 'Adresse introuvable (stub)' };
  }
  if (provider === 'google' && !(process.env.GOOGLE_MAPS_API_KEY || '')) return { status: 400, error: 'GEOCODE_PROVIDER=google mais GOOGLE_MAPS_API_KEY absent (fly secrets set GOOGLE_MAPS_API_KEY=...)' };
  const url = provider === 'google'
    ? 'https://maps.googleapis.com/maps/api/geocode/json?address=' + encodeURIComponent(adresse) + '&key=' + encodeURIComponent(process.env.GOOGLE_MAPS_API_KEY || '')
    : provider === 'gouv'
      ? 'https://api-adresse.data.gouv.fr/search/?limit=5&q=' + encodeURIComponent(adresse) // 189: API Adresse officielle, CP FR exacts
      : 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=fr&q=' + encodeURIComponent(adresse); // 189: France uniquement
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch(url, { headers: { 'User-Agent': 'ThePoolCorner/1.0 (geocodage adresse club)', 'Accept': 'application/json' }, signal: ctl.signal });
    clearTimeout(timer);
    if (!r.ok) return { status: 502, error: 'Service de géocodage indisponible (HTTP ' + r.status + ')' };
    const json = await r.json();
    const found = provider === 'google' ? parseGoogle165(json) : provider === 'gouv' ? parseGouv189(json) : parseNominatim165(json); // 189
    if (!found) return { status: 404, error: 'Adresse introuvable — vérifie l’adresse ou saisis lat/lon à la main' };
    return { status: 200, lat: found.lat, lon: found.lon, label: found.label };
  } catch (e) {
    return { status: 502, error: 'Géocodage indisponible (réseau ou timeout 8 s)' };
  }
}



// ---------- 190. « Disponible pour jouer » : annonces one-shot par club (créneau UTC naive + message), visibles jusqu'à la fin du créneau ----------
const dispoRate190 = new Map(); // ip -> [timestamps], anti-spam (5 annonces / 10 min / IP)
function normDate190(v) { // 'YYYY-MM-DD HH:MM' ou 'YYYY-MM-DDTHH:MM' (UTC naive envoyé par le front via toISOString) -> 'YYYY-MM-DD HH:MM' ou null
  if (typeof v !== 'string') return null;
  const m = v.trim().replace('T', ' ').match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/);
  if (!m) return null;
  const d = new Date(m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':00Z');
  if (Number.isNaN(d.getTime())) return null;
  const p = n => String(n).padStart(2, '0');
  const roundtrip = p(d.getUTCFullYear()) + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
  if (roundtrip !== m[1] + '-' + m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5]) return null; // ex 25:00
  return roundtrip;
}
const PSEUDO_190 = /^[A-Za-z0-9_-]{2,24}$/;
app.get('/api/dispos', (req, res) => {
  const clubId190 = req.club ? req.club.id : clubParDefaut().id;
  db.prepare("DELETE FROM disponibilite WHERE expire_at <= datetime('now')").run(); // 190: purge lazy à la lecture
  const rows = db.prepare(`SELECT id, compte_id, pseudo, message, debut, fin, created_at, statut, pris_par, pris_at FROM disponibilite
    WHERE club_id = ? AND expire_at > datetime('now') ORDER BY debut ASC, id ASC`).all(clubId190);
  res.json({ dispos: rows.map(({ compte_id, ...r }) => ({ ...r, mine: !!(req.compte && compte_id === req.compte.id) })) }); // 193: mine (jamais compte_id exposé)
});
app.post('/api/dispo', (req, res) => {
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
app.post('/api/dispo/:id/accept', (req, res) => {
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
app.delete('/api/dispo/:id', (req, res) => {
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


// ---------- 194. Encouragements dans le fil du tournoi (« Allez Seb ! 👏 ») ----------
const sigRate205 = new Map(); // 205: ip -> [timestamps], 3 signalements / 10 min / IP (anti-flood, sujet sensible)
const filRate194 = new Map(); // ip -> [timestamps], 10 messages / 10 min / IP
const EMOJIS_FIL_194 = ['👏', '🔥', '💪', '🎉', '🏆', '😄', '❤️'];
app.post('/api/fil/encourager', (req, res) => {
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
app.delete('/api/fil/msg/:id', (req, res) => {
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




// 27a. News du club (page dédiée /admin-actu.html de la table de marque) : geste non sensible, PIN de l espace
// admin requis mais aucun confirm_pin (pas de suppression de données historiques) ; texte de 1 à 500 caractères,
// épinglable en tête de la page « Le club » ; CRUD isolé par club (une actu d un autre club -> 404, jamais éditable).




// DELETE /api/admin/club (super-admin uniquement): supprime un club créé par erreur.
// - club par défaut protégé (400) - un club avec des tournois (même terminés) est refusé (409): pas d effacement d historique par accident
// - rôles compte_club et abonnements push du club purgés ; le journal d audit du club est conservé (FK coupé le temps de la suppression)
function handlerSuppressionClub(req, res) {
  const slug = String(req.body.slug || '').trim().toLowerCase();
  const club = slug ? db.prepare('SELECT * FROM club WHERE slug = ? COLLATE NOCASE').get(slug) : null;
  if (!club) return res.status(404).json({ error: `Club inconnu « ${slug} »` });
  if (club.id === clubParDefaut().id) return res.status(400).json({ error: 'Le club par défaut ne peut pas être supprimé' });
  const nbT = db.prepare('SELECT COUNT(*) AS n FROM tournoi WHERE club_id = ?').get(club.id).n;
  if (nbT > 0) return res.status(409).json({ error: `Impossible de supprimer « ${club.nom} » : ${nbT} tournoi(s) rattaché(s) à ce club` });
  const nbComptes = db.prepare('SELECT COUNT(*) AS n FROM compte_club WHERE club_id = ?').get(club.id).n;
  db.prepare('DELETE FROM compte_club WHERE club_id = ?').run(club.id); // rôles purgés
  db.prepare('DELETE FROM push_subscription WHERE club_id = ?').run(club.id); // abonnements push du club
  db.pragma('foreign_keys = OFF'); // le journal d audit du club est conservé
  try { db.prepare('DELETE FROM club WHERE id = ?').run(club.id); }
  finally { db.pragma('foreign_keys = ON'); }
  // trace dans le journal du club par défaut: le journal du club supprimé disparaît avec lui,
  // et une insertion visant le club effacé violerait la clé étrangère. Jamais de hash ni de PIN.
  logAudit('club_supprime', `club ${club.slug}`, { nom: club.nom, nb_tournois: nbT, comptes_rattaches: nbComptes }, null, clubParDefaut().id, auteurAdmin(req));
  res.json({ ok: true });
}



// 17i/37/238/239. Zone super-admin (/api/super/*, console plateforme) — 305 : extraite dans src/routes/super.js
// (factory à dépendances explicites, montage à la même place : mêmes URL/réponses, aucun changement fonctionnel)
app.use(require('./routes/super')({ db, logAuditReq, clubParDefaut, quotasClub, validerQuotas37, reloadAnnuaire237, geocoder165, providerGeocode165, handlerListeClubs, handlerCreateClub, handlerSuppressionClub, handlerRoleGlobal, handlerExportBase, handlerImportBase, estAdminSession, ipClient, pinBloque, pinEchec, pinAttempts, hashPin, getSetting }));


// rôles du club courant (jamais de hash ni d email en réponse)

// attribuer ou changer le rôle d un compte sur le club courant (idempotent: mise à jour du rôle si déjà lié)

// retirer le rôle d un compte sur le club courant (destructif: confirmation exigée, sauf session admin)


// ---------- Sauvegarde / restauration de TOUTE la base (super-admin: code global ou compte admin global) ----------
// Un code de club administre SON club : il n'a pas à exporter/importer la base entière de la plateforme.
function tablesBase() { // toutes les tables du schéma (hors tables internes sqlite_*), ordre stable
  return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r => r.name);
}

// Sauvegarde complète: TOUTES les tables, TOUTES les lignes, ids exacts -> fichier JSON téléchargeable
function handlerExportBase(req, res) {
  const tables = {};
  for (const t of tablesBase()) tables[t] = db.prepare(`SELECT * FROM ${t}`).all();
  const lignes = Object.values(tables).reduce((n, rows) => n + rows.length, 0);
  // orphelins hérités (opérations FK-OFF, ex: club supprimé): déclarés dans l'export pour une restauration à l'identique
  const fkViol = db.prepare('PRAGMA foreign_key_check').all().map(v => `${v.table}#${v.rowid}->${v.parent}`);
  const payload = { sauvegarde: 'ebpc-tournoi-billard', version: 1, genere_le: new Date().toISOString(), tables, fk_violations: fkViol };
  logAuditReq(req, 'export_base', `${Object.keys(tables).length} tables / ${lignes} lignes`, null, { format: 1 });
  res.setHeader('Content-Disposition', `attachment; filename="base-${payload.genere_le.slice(0, 19).replace(/[:T]/g, '-')}.json"`);
  res.json(payload);
}


// Restauration complète: REMPLACE tout le contenu actuel par la sauvegarde, dans UNE transaction (tout ou rien, FK différées, ids préservés)
function handlerImportBase(req, res) {
  const p = req.body && req.body.payload && typeof req.body.payload === 'object' ? req.body.payload : req.body;
  const err400 = (m) => res.status(400).json({ error: m });
  if (!p || typeof p !== 'object' || Array.isArray(p) || p.sauvegarde !== 'ebpc-tournoi-billard' ||
      !p.tables || typeof p.tables !== 'object' || Array.isArray(p.tables)) return err400("Sauvegarde invalide (format: attend un export de /api/admin/base/export)");
  const connues = tablesBase();
  const cols = {}; for (const t of connues) cols[t] = new Set(db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name));
  const lignes = [];
  for (const nom of Object.keys(p.tables)) {
    if (!cols[nom]) return err400(`Sauvegarde invalide (table inconnue: ${nom})`);
    if (!Array.isArray(p.tables[nom])) return err400(`Sauvegarde invalide (${nom} doit être un tableau)`);
    for (const row of p.tables[nom]) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return err400(`Sauvegarde invalide (${nom}: ligne invalide)`);
      for (const c of Object.keys(row)) if (!cols[nom].has(c)) return err400(`Sauvegarde invalide (${nom}: colonne inconnue ${c})`);
      lignes.push([nom, row]);
    }
  }
  // 17d v2: sauvegarde générée AVANT le cloisonnement des comptes par club (17f): les lignes de compte
  // n ont pas club_id (devenu NOT NULL à la reconstruction 17f, ex: prod ancienne restaurée sur l app de test)
  // -> même règle que la migration 17f au boot: rattachées au club par défaut de la sauvegarde (MIN des ids du club exporté)
  let rattaches17f = 0;
  if (Array.isArray(p.tables.compte) && p.tables.compte.some((c) => c && !('club_id' in c))) {
    const idsClubs17d = (Array.isArray(p.tables.club) ? p.tables.club : []).map((c) => c && Number(c.id)).filter((n) => Number.isInteger(n) && n > 0);
    const clubDefaut17d = idsClubs17d.length ? Math.min(...idsClubs17d) : clubParDefaut().id;
    for (const c of p.tables.compte) if (c && !('club_id' in c)) { c.club_id = clubDefaut17d; rattaches17f++; }
  }
  const annoncees = new Set((Array.isArray(p.fk_violations) ? p.fk_violations : []).map(String)); // orphelins hérités acceptés à l'identique
  const avant = {}; for (const t of connues) avant[t] = db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
  db.pragma('foreign_keys = OFF'); // orphelins hérités (clubs supprimés): le COMMIT ne les refuse pas, ils sont validés par foreign_key_check ci-dessous
  let txImport;
  let fusion17u = null;
  try {
  txImport = db.transaction(() => {
    for (const t of connues) db.prepare(`DELETE FROM ${t}`).run();
    db.exec('DROP INDEX IF EXISTS idx17u_pseudo'); // 17u: index uniques plateforme relâchés le temps de l import (jumeaux d une sauvegarde ancienne)
    db.exec('DROP INDEX IF EXISTS idx17u_email');
    for (const [nom, row] of lignes) {
      const cles = Object.keys(row);
      if (!cles.length) continue;
      db.prepare(`INSERT INTO ${nom} (${cles.map(c => `"${c}"`).join(', ')}) VALUES (${cles.map(() => '?').join(', ')})`).run(...cles.map(c => row[c]));
    }
    fusion17u = reparerComptes17u(); // 17u: fusion des jumeaux + unicité plateforme AVANT la validation des références
    const vios = db.prepare('PRAGMA foreign_key_check').all();
    const nouvelles = vios.filter(v => !annoncees.has(`${v.table}#${v.rowid}->${v.parent}`)); // hors orphelins déjà déclarés par l'export
    if (nouvelles.length) { const e = new Error('Sauvegarde invalide: références cassées: ' + nouvelles.slice(0, 5).map(v => `${v.table}#${v.rowid} -> ${v.parent}`).join(', ')); e.status = 400; throw e; }
  });
  txImport(); // n'importe quelle erreur -> rollback intégral, la base actuelle reste intacte
  } finally {
    db.pragma('foreign_keys = ON'); // contraintes réactivées même en cas d'erreur
  }
  const apres = {}; for (const t of connues) apres[t] = db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
  logAuditReq(req, 'import_base', `${lignes.length} lignes restaurées sur ${connues.length} tables`, { tables: avant }, { tables: apres, ...(rattaches17f ? { comptes_rattaches_pre17f: rattaches17f } : {}), ...(fusion17u && (fusion17u.fusionnes || fusion17u.renommes) ? { comptes_plateforme_17u: fusion17u } : {}) });
  majEtBroadcast();
  res.json({ ok: true, tables: apres, ...etatGlobal(req) });
}


// ---------- 17e. Sauvegarde / restauration des DONNÉES du club (un code de club administre SON club) ----------
// Périmètre club uniquement: jamais les comptes, sessions, emails ou préférences des utilisateurs (données plateforme).
const TABLES_CLUB = {
  tournoi: 'SELECT r.* FROM tournoi r WHERE r.club_id = ?',
  distance_round: 'SELECT r.* FROM distance_round r JOIN tournoi t ON t.id = r.tournoi_id WHERE t.club_id = ?',
  joueur: 'SELECT r.* FROM joueur r JOIN tournoi t ON t.id = r.tournoi_id WHERE t.club_id = ?',
  table_billard: 'SELECT r.* FROM table_billard r JOIN tournoi t ON t.id = r.tournoi_id WHERE t.club_id = ?',
  match: 'SELECT r.* FROM "match" r JOIN tournoi t ON t.id = r.tournoi_id WHERE t.club_id = ?',
  match_event: 'SELECT r.* FROM match_event r JOIN "match" m ON m.id = r.match_id JOIN tournoi t ON t.id = m.tournoi_id WHERE t.club_id = ?',
  audit_log: 'SELECT r.* FROM audit_log r WHERE r.club_id = ?',
  audit_snapshot: 'SELECT r.* FROM audit_snapshot r WHERE r.club_id = ?',
};
function compterClub(table, clubId) { // compteurs before/after de la restauration ciblée (lignes du périmètre club)
  const SQL = {
    tournoi: 'SELECT COUNT(*) n FROM tournoi WHERE club_id = ?',
    distance_round: 'SELECT COUNT(*) n FROM distance_round WHERE tournoi_id IN (SELECT id FROM tournoi WHERE club_id = ?)',
    joueur: 'SELECT COUNT(*) n FROM joueur WHERE tournoi_id IN (SELECT id FROM tournoi WHERE club_id = ?)',
    table_billard: 'SELECT COUNT(*) n FROM table_billard WHERE tournoi_id IN (SELECT id FROM tournoi WHERE club_id = ?)',
    match: 'SELECT COUNT(*) n FROM "match" WHERE tournoi_id IN (SELECT id FROM tournoi WHERE club_id = ?)',
    match_event: 'SELECT COUNT(*) n FROM match_event WHERE match_id IN (SELECT m.id FROM "match" m JOIN tournoi t ON t.id = m.tournoi_id WHERE t.club_id = ?)',
    audit_log: 'SELECT COUNT(*) n FROM audit_log WHERE club_id = ?',
    audit_snapshot: 'SELECT COUNT(*) n FROM audit_snapshot WHERE club_id = ?',
  };
  return db.prepare(SQL[table]).get(clubId).n;
}

// Export club: les données DU club courant (8 tables périmètre club), ids exacts -> fichier JSON téléchargeable.
// Ouvert à TOUS les admins du club (code de club accepté): le club sauvegarde SES données, pas celles des autres.


// Import club: REMPLACE uniquement les données du club courant par une sauvegarde de CE club.
// Jamais les autres clubs, jamais les comptes/sessions de la plateforme. Transaction intégrale, rollback si erreur.


// Rollback point-in-time : restaure le tournoi actif à l'état du snapshot d'un événement d'audit


// ---------- Export / import JSON d'un tournoi (backup + rejouer ailleurs) ----------
function payloadTournoi(tid) {
  return {
    app: 'ebpc-tournoi-billard', version: 1, exported_at: new Date().toISOString(),
    tournoi: db.prepare('SELECT * FROM tournoi WHERE id = ?').get(tid),
    joueurs: db.prepare('SELECT * FROM joueur WHERE tournoi_id = ? ORDER BY id').all(tid),
    matchs: db.prepare('SELECT * FROM match WHERE tournoi_id = ? ORDER BY id').all(tid),
    events: db.prepare('SELECT * FROM match_event WHERE match_id IN (SELECT id FROM match WHERE tournoi_id = ?) ORDER BY id').all(tid),
    distances: db.prepare('SELECT * FROM distance_round WHERE tournoi_id = ? ORDER BY round').all(tid),
    tables: db.prepare('SELECT * FROM table_billard WHERE tournoi_id = ? ORDER BY numero').all(tid),
  };
}



// ---------- 31. Rapport d usage par tournoi (KPI) : adoption, pages, persistance, réactivité, santé ----------
// Tout est agrégé côté serveur depuis usage_page et usage_api (compteurs et taux uniquement,
// aucune donnée individuelle exposée). ?tournoi_id= : un tournoi du club courant seulement
// (isolation 404 sinon) ; sans paramètre : le tournoi actif, à défaut le dernier du club.
function mediane31(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}
function ts31(s) { // 'YYYY-MM-DD HH:MM:SS' (UTC sqlite) -> secondes
  if (typeof s !== 'string' || s.length < 19) return null;
  return Math.floor(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16), +s.slice(17, 19)) / 1000);
}


// Import: recrée un tournoi depuis un export JSON. Si un tournoi est actif -> exige replace=true + confirm_pin.


// ---------- Diff avant rollback: ce qui va changer si on restaure à cet événement ----------



// ---------- 216. Défis / matchs amicaux (défier depuis la recherche joueur, ROADMAP) ----------
function tournoiAmical216() { // tournoi amical du club, créé à la volée — jamais actif ni historique (statut 'amical', rating_officiel=0, inscriptions clôturées)
  let t = db.prepare("SELECT * FROM tournoi WHERE club_id IS NULL AND statut = 'amical' ORDER BY id LIMIT 1").get();
  if (!t) {
    const r = db.prepare(`INSERT INTO tournoi (club_id, nom, regle, taille, format, dko_tours, nb_tables, ajustement_auto, statut, inscriptions_cloturees, rating_officiel) VALUES (NULL, '⚔️ Matchs amicaux', 'blackball', 16, 'simple', 0, 0, 0, 'amical', 1, 0)`).run();
    t = db.prepare('SELECT * FROM tournoi WHERE id = ?').get(r.lastInsertRowid);
  }
  return t;
}
function createurJoueur216(compte) { // joueur du compte DANS le tournoi amical (créé si besoin) — garantit les 2 ids du match
  const ta = tournoiAmical216(); // 217: tournoi amical plateforme
  let j = db.prepare('SELECT * FROM joueur WHERE tournoi_id = ? AND (compte_id = ? OR LOWER(pseudo) = LOWER(?)) ORDER BY id LIMIT 1').get(ta.id, compte.id, compte.pseudo);
  if (!j) {
    const r = db.prepare('INSERT INTO joueur (tournoi_id, pseudo, compte_id, statut) VALUES (?, ?, ?, ?)').run(ta.id, compte.pseudo, compte.id, 'paye');
    j = db.prepare('SELECT * FROM joueur WHERE id = ?').get(r.lastInsertRowid);
  }
  return j;
}

const defiRate216 = new Map(); // 216: ip -> [timestamps], 5 défis / 10 min / IP (anti-flood)
function defiParId217(id) { return db.prepare('SELECT * FROM defi WHERE id = ?').get(Number(id)) || null; } // 217: défi plateforme, sans filtre club
app.post('/api/defi', (req, res) => { // créer un défi (compte requis) vers un joueur du club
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
app.get('/api/defis', (req, res) => { // mes défis : reçus (cible = mon compte) + envoyés (créateur)
  if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
  const mesJ = db.prepare('SELECT id FROM joueur WHERE compte_id = ?').all(req.compte.id).map(r => r.id);
  const phJ = mesJ.length ? mesJ.map(() => '?').join(',') : 'NULL';
  const recus = db.prepare(`SELECT d.*, cj.pseudo AS cible_pseudo, cr.pseudo AS createur_pseudo, m.etat AS match_etat, m.score1 AS m_score1, m.score2 AS m_score2, m.gagnant_id AS m_gagnant_id, CASE WHEN m.gagnant_id IS NOT NULL AND m.gagnant_id IN (SELECT id FROM joueur WHERE compte_id = ?) THEN 1 WHEN m.gagnant_id IS NOT NULL THEN 0 ELSE NULL END AS victoire222 FROM defi d JOIN joueur cj ON cj.id = d.cible_joueur_id JOIN joueur cr ON cr.id = d.createur_joueur_id LEFT JOIN match m ON m.id = d.match_id WHERE d.cible_joueur_id IN (${phJ}) ORDER BY d.id DESC`).all(req.compte.id, ...mesJ); // 217: plateforme ; 221: + infos match ; 223: + victoire222 (1 = mon compte a gagné)
  const envoyes = db.prepare('SELECT d.*, cj.pseudo AS cible_pseudo, cr.pseudo AS createur_pseudo, m.etat AS match_etat, m.score1 AS m_score1, m.score2 AS m_score2, m.gagnant_id AS m_gagnant_id, CASE WHEN m.gagnant_id IS NOT NULL AND m.gagnant_id IN (SELECT id FROM joueur WHERE compte_id = ?) THEN 1 WHEN m.gagnant_id IS NOT NULL THEN 0 ELSE NULL END AS victoire222 FROM defi d JOIN joueur cj ON cj.id = d.cible_joueur_id JOIN joueur cr ON cr.id = d.createur_joueur_id LEFT JOIN match m ON m.id = d.match_id WHERE d.createur_compte_id = ? ORDER BY d.id DESC').all(req.compte.id, req.compte.id); // 217: plateforme ; 221: + infos match ; 223: + victoire222
  res.json({ recus, envoyes });
});
app.post('/api/defi/:id/accepter', (req, res) => {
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
app.post('/api/defi/:id/refuser', (req, res) => {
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
app.delete('/api/defi/:id', (req, res) => {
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

// Tirage à la bande: déclare qui casse en premier (joueur du match ou admin)






// 200 (ROADMAP 96). Profil public de la fiche joueur : champs opt-in non vides uniquement ; joueur sans compte -> null










app.use(require('./routes/comptes')({ baseUrl: BASE_URL, tournoiActif, tournoiInscription19c, majEtBroadcast, vueMatch })); // 304: routeur comptes via src/routes/comptes.js (Router, chemins complets conservés, même position) — tournoiInscription19c: course d inscription ciblée (19c)
app.use(require('./routes/push')({ vueMatch })); // 306: routeur push via src/routes/push.js (Router, chemins complets conservés, même position)

app.get('/api/qrcode.svg', async (req, res) => {
  const text = String(req.query.text || BASE_URL).slice(0, 500);
  try {
    const svg = await QRCode.toString(text, { type: 'svg', margin: 1, color: { dark: '#0b0b10', light: '#ffffff' } });
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(svg);
  } catch (e) { res.status(500).json({ error: 'QR invalide' }); }
});

// health check (monitoring Fly/Render): vérifie que la BDD répond
app.get('/api/health', (req, res) => {
  try {
    db.prepare('SELECT 1').get();
    res.json({ ok: true, db: 'ok', uptime_s: Math.round(process.uptime()) });
  } catch (e) {
    res.status(503).json({ ok: false, db: e.message });
  }
});

// 313. Routes admin (46 routes /api/admin/*) extraites dans src/routes/admin.js
// (factory à deps explicites ; montage après le dernier span admin pour que les const
//  TABLES_CLUB/geocodeRate165 de server.js soient déclarées ; aucun chevauchement de chemins)
app.use(require('./routes/admin')({ ICONE_TAILLE_MAX, LOGO_TAILLE_MAX, PHOTO_TAILLE_MAX, POLICES_DISPLAY_235, TABLES_CLUB, auteurAdmin, cleanPseudo, codesLances, comptePresentClub, compterClub, couperTournoiNet, estAdminSession, etatGlobal, geocodeRate165, geocoder165, handlerCreateClub, handlerExportBase, handlerImportBase, handlerListeClubs, handlerRoleGlobal, handlerSuppressionClub, hashPin, iconeClubValide17o, insererTournoi176, logAuditReq, logoClubValide, logoModeValide, majEtBroadcast, normTxt187, notifierAutoLances, photoClubValide, providerGeocode165, reglesProno284, requireAdmin, requireConfirmPin, requireGestionCompte, requireRoleClub, requireSuperAdmin, roleClubSession, saisonDebutValide26b, superAdminSoumis, supprimerTournoiComplet, themeDuClub, tournoiCibleOuErreur19c, tournoisActifs19c, verifierPinAdmin }));
app.use('/api', (req, res) => res.status(404).json({ error: 'Route inconnue' }));

// middleware d'erreur global: toujours du JSON, jamais une page HTML d'erreur
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON invalide' });
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'Body trop volumineux (max 256ko)' });
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  if (res.headersSent) return next(err);
  res.status(status).json({ error: err.message || 'Erreur serveur' });
});

// Purge auto des comptes inactifs > 18 mois (au boot + toutes les heures)
if (typeof comptes.purgerComptesInactifs === 'function') {
  try { comptes.purgerComptesInactifs(); } catch (e) { console.error('[PURGE]', e.message); }
  setInterval(() => { try { comptes.purgerComptesInactifs(); } catch {} }, 60 * 60 * 1000);
  setInterval(() => { try { verifierAlertes82(); } catch {} }, 60 * 1000).unref(); // 82. scan alertes même sans action
  setInterval(() => { verifierRappelsVeille203().catch(() => {}); }, 5 * 60 * 1000).unref(); // 203 (ROADMAP 102): scan du rappel « la veille » toutes les 5 min
}

// 253: réparation au boot — matchs terminés/forfaits dont le gagnant n'est plus l'un des 2 joueurs
// (héritage de corrections anciennes, ex. bug 251) -> rouverts en 'prevu', byes re-joués en cascade
try {
  const n253 = M.reparerMatchsIncoherents253();
  if (n253 > 0) { console.log(`[boot 253] ${n253} match(s) incohérent(s) rouvert(s)`); M.rafraichirPrets(); }
} catch (e) { console.error('[boot 253]', e.message); }

if (require.main === module) {
  const server = app.listen(PORT, '0.0.0.0', () => { // 0.0.0.0 obligatoire sur Fly/Render sinon 'instance refused connection'
    console.log(`EBPC Tournoi Billard démarré sur 0.0.0.0:${PORT}`);
    // JAMAIS de log du PIN en clair (fuite dans les logs Fly/Render)
    console.log(process.env.ADMIN_PIN ? 'PIN admin: défini via ADMIN_PIN (secret)' : 'PIN admin: non défini, valeur par défaut active -> définis ADMIN_PIN !');
  });
  // arrêt propre (SIGTERM Fly au deploy, SIGINT local): on ferme les flux SSE puis la BDD
  let arretEnCours = false;
  function arretPropre(signal) {
    if (arretEnCours) return;
    arretEnCours = true;
    console.log(`[${signal}] arrêt propre…`);
    for (const c of clients) { try { c.write('event: bye\ndata: {}\n\n'); c.end(); } catch {} }
    clients.clear();
    server.close(() => {
      try { db.close(); } catch {}
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref(); // garde-fou si des connexions restent ouvertes
  }
  process.on('SIGTERM', () => arretPropre('SIGTERM'));
  process.on('SIGINT', () => arretPropre('SIGINT'));
}

module.exports = { app, broadcast, couperTournoiNet }; // 260: réutilisé par l'outil agent terminer_tournoi
