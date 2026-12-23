const express = require('express');
const path = require('path');
const fs = require('fs'); // 115: lecture des pages .html pour injecter les <link> splash dans le <head> initial
const crypto = require('crypto');
const { db, setSetting, getSetting, delSetting, logAudit, clubParDefaut, clubParSlug, reparerComptes17u, quotasClub, validerQuotas37, reloadAnnuaire237 } = require('./db');
const agent240 = require('./agent');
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

const clients = new Set();
function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try { res.write(payload); } catch { clients.delete(res); }
  }
}

// ---------- anti brute-force sur le code PIN admin ----------
// fenêtre glissante d'échecs par IP + lockout temporaire (même le bon code est refusé pendant le lockout)
const pinAttempts = new Map(); // ip -> { echecs: number[], bloqueJusqua: number }
const PIN_MAX_ESSAIS = Number(process.env.PIN_MAX_ESSAIS || 10);
const PIN_FENETRE_MS = Number(process.env.PIN_FENETRE_MS || 10 * 60 * 1000);
const PIN_BLOCAGE_MS = Number(process.env.PIN_BLOCAGE_MS || 10 * 60 * 1000);
function ipClient(req) {
  const xf = req.headers['x-forwarded-for'];
  return (xf ? String(xf).split(',')[0].trim() : '') || req.ip || 'local';
}
// 256: rate limit en mémoire pour les routes PUBLIQUES mutantes (anti-flood), fenêtre 10 min, seuil surchargeable par env RATE_<NOM>_MAX
const publicRate256 = new Map(); // cle -> [timestamps]
function ratePublic256(cle, maxDefaut, envNom) {
  const max = Math.max(1, Number(process.env['RATE_' + envNom + '_MAX']) || maxDefaut);
  const maintenant = Date.now();
  const file = (publicRate256.get(cle) || []).filter(ts => maintenant - ts < 10 * 60 * 1000);
  if (file.length >= max) return false;
  file.push(maintenant);
  publicRate256.set(cle, file);
  if (publicRate256.size > 5000) publicRate256.clear();
  return true;
}
function pinBloque(ip) {
  const now = Date.now();
  const e = pinAttempts.get(ip);
  if (!e) return null;
  if (e.bloqueJusqua > now) return `Trop de tentatives de code admin, réessaie dans ${Math.ceil((e.bloqueJusqua - now) / 1000)}s`;
  return null;
}
function pinEchec(ip) {
  const now = Date.now();
  const e = pinAttempts.get(ip) || { echecs: [], bloqueJusqua: 0 };
  e.echecs = e.echecs.filter(t => now - t < PIN_FENETRE_MS);
  e.echecs.push(now);
  if (e.echecs.length >= PIN_MAX_ESSAIS) {
    e.bloqueJusqua = now + PIN_BLOCAGE_MS;
    console.warn(`[SECU] lockout PIN admin pour ${ip} (${PIN_MAX_ESSAIS} échecs) pendant ${PIN_BLOCAGE_MS / 1000}s`);
  }
  if (pinAttempts.size > 10000) pinAttempts.clear(); // garde-fou mémoire
  pinAttempts.set(ip, e);
}
function verifierPinAdmin(req, pin) {
  const ip = ipClient(req);
  const bloque = pinBloque(ip);
  if (bloque) return { bloque: true, message: bloque };
  const hash = crypto.createHash('sha256').update(String(pin || '')).digest('hex');
  // PIN global (super-admin) OU pin_hash du club courant (multi-club)
  const clubHash = req.club && req.club.pin_hash;
  if (hash === getSetting('admin_pin_hash')) { pinAttempts.delete(ip); return { ok: true, via: 'global' }; }
  if (clubHash && hash === clubHash) { pinAttempts.delete(ip); return { ok: true, via: 'club' }; } // PIN du CLUB courant (17g: suffit pour gérer les rôles de SON club)
  pinEchec(ip);
  return { ok: false };
}

// Auth admin à deux niveaux: session d'un compte role=admin (méthode produit),
// sinon fallback par code PIN (anti brute-force). Le PIN n'est exigé QUE si pas de session admin.
function estAdminSession(req) { return !!(req.compte && (req.compte.role === 'admin' || req.compte.role === 'super_admin')); } // 17i: comptes plateforme (super_admin dedie ou admin legacy), DISTINCTS des admins de club (compte_club)

// multi-club: rôle du compte (via sa session) sur le club courant, null sinon.
// 'admin' = gestion complète du club par session ; 'operateur' = routes admin du club ouvertes, confirmations et rôles refusés.
function roleClubSession(req) {
  if (!req.compte || !req.club) return null;
  const rc = db.prepare('SELECT role FROM compte_club WHERE compte_id = ? AND club_id = ?').get(req.compte.id, req.club.id);
  return rc ? rc.role : null;
}

function requireAdmin(req, res, next) {
  // 19b: un compte role=admin (global, mécanique d origine) n administre QUE son club d origine ;
  // seul super_admin (17i) garde l admin sur tous les clubs ; les rôles compte_club ne changent pas
  if (estAdminSession(req) && (req.compte.role === 'super_admin' || !req.club || req.compte.club_id === req.club.id)) { req.adminVia = 'session'; return next(); }
  if (roleClubSession(req)) { req.adminVia = 'session_club'; return next(); } // session d un compte rattaché au club
  // PAS de req.query.pin: le PIN dans l'URL fuirait dans les logs des proxies
  const pin = req.headers['x-admin-pin'] || (req.body && req.body.pin);
  const r = verifierPinAdmin(req, pin);
  if (r.bloque) return res.status(429).json({ error: r.message });
  if (!r.ok) return res.status(401).json({ error: 'PIN administrateur invalide (ou connectez-vous avec un compte admin)' });
  req.adminVia = 'pin';
  req.adminViaPin = r.via || null; // 17g: 'club' = code du club courant, 'global' = code plateforme
  next();
}

// geste admin destructif : exige le code re-saisi dans le body (confirm_pin), pas juste la session PIN —
// sauf si session d'un compte admin (déjà authentifié fortement par mdp + session)
function requireConfirmPin(req, res, next) {
  if ((estAdminSession(req) && (req.compte.role === 'super_admin' || !req.club || req.compte.club_id === req.club.id)) || roleClubSession(req) === 'admin') return next(); // 19b: admin global de son club d origine ou super_admin ; admin du club (auth forte par mdp + session)
  const pin = req.body && req.body.confirm_pin;
  const r = verifierPinAdmin(req, pin);
  if (r.bloque) return res.status(429).json({ error: r.message });
  if (!r.ok) return res.status(401).json({ error: 'Code administrateur requis pour confirmer cette suppression' });
  next();
}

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
function clubDepuisHote20(host) {
  if (!host) return null;
  const labels = String(host).split(':')[0].toLowerCase().split('.').filter(Boolean);
  if (labels.length < 3) return null;
  const premier = labels[0];
  if (premier === 'www' || !/^[a-z0-9][a-z0-9-]{1,29}$/.test(premier)) return null;
  return clubParSlug(premier);
}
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

function tournoiActif(clubId) {
  // 81. une consolante (est_consolante=1) n'est jamais le tournoi actif par défaut : c'est son principal qui pilote
  if (clubId != null) {
    return db.prepare(`SELECT * FROM tournoi WHERE club_id = ? AND statut IN ('inscription', 'en_cours') AND COALESCE(est_consolante, 0) = 0 ORDER BY id DESC LIMIT 1`).get(clubId) || null;
  }
  return db.prepare(`SELECT * FROM tournoi WHERE statut IN ('inscription', 'en_cours') AND COALESCE(est_consolante, 0) = 0 ORDER BY id DESC LIMIT 1`).get()
    || null;
}

// 19c. Écriture multi-tournois : plusieurs tournois ACTIFS en même temps dans LE MÊME club (la
// lecture suit depuis 19a via ?tournoi_id=). L admin cible le tournoi choisi (?tournoi_id= ou
// champ tournoi_id du body, forcément ACTIF dans le club ouvert sinon 404) ; sans cible on garde
// le comportement d origine si UN SEUL actif correspond, sinon 409 explicite : JAMAIS le plus
// grand id par accident silencieux. inscription=true filtre sur la phase inscription (inscriptions
// admin et publiques, simulation, rappel) pour garder le réflexe d origine côté joueurs.
function tournoisActifs19c(clubId, phaseInscription19c) {
  return db.prepare(`SELECT * FROM tournoi WHERE club_id = ? AND statut IN ('inscription', 'en_cours')${phaseInscription19c ? " AND statut = 'inscription'" : ''} ORDER BY id DESC`).all(clubId);
}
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
// 19c: résolution du tournoi d inscription pour les pages de comptes (src/comptes.js) : { t, plusieurs, inconnu }
// cible explicite sinon l unique ouvert aux inscriptions ; plusieurs sans cible -> t null + plusieurs (409 côté route)
function tournoiInscription19c(req) {
  const actifs = tournoisActifs19c(req.club.id, true);
  const recu = Number((req.body && req.body.tournoi_id) || (req.query && req.query.tournoi_id)) || 0;
  if (recu > 0) {
    const t = actifs.find((a) => a.id === recu);
    return { t: t || null, plusieurs: false, inconnu: !t };
  }
  if (actifs.length === 1) return { t: actifs[0], plusieurs: false };
  return { t: null, plusieurs: actifs.length > 1, inconnu: false };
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
// audit toujours rattaché au club de la requête
// pseudo du compte admin à l'origine d'une action (session admin), null si auth par code PIN ou action auto
function auteurAdmin(req) { return (req && req.compte && (estAdminSession(req) || roleClubSession(req))) ? req.compte.pseudo : null; }
function logAuditReq(req, action, cible, avant, apres) { logAudit(action, cible, avant, apres, req && req.superZone ? null : (req && req.club ? req.club.id : undefined), auteurAdmin(req)); } // 17i: en zone super (/api/super/*), l audit n est rattache a aucun club

function distancesMap(tournoiId) {
  const rows = db.prepare('SELECT round, manches FROM distance_round WHERE tournoi_id = ?').all(tournoiId);
  const map = {};
  for (const r of rows) map[r.round] = r.manches;
  return map;
}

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

function vueMatch(m) {
  const cids = m.joueur1_id ? db.prepare('SELECT compte_id FROM joueur WHERE id = ?').get(m.joueur1_id) : null;
  const cids2 = m.joueur2_id ? db.prepare('SELECT compte_id FROM joueur WHERE id = ?').get(m.joueur2_id) : null;
  const tStat216 = m.tournoi_id ? db.prepare('SELECT statut FROM tournoi WHERE id = ?').get(m.tournoi_id) : null; // 216
  m.joueur1_compte_id = cids ? cids.compte_id : null;
  m.joueur2_compte_id = cids2 ? cids2.compte_id : null;
  return {
    id: m.id,
    tournoi_id: m.tournoi_id,
    amical: !!(tStat216 && tStat216.statut === 'amical'), // 216: match amical = hors stats/ELO/historique
    bracket: m.bracket,
    tour: m.tour,
    position: m.position,
    joueur1: m.joueur1_id ? { id: m.joueur1_id, pseudo: M.pseudo(m.joueur1_id), compte_id: m.joueur1_compte_id ?? null } : null,
    joueur2: m.joueur2_id ? { id: m.joueur2_id, pseudo: M.pseudo(m.joueur2_id), compte_id: m.joueur2_compte_id ?? null } : null,
    casseur: m.casseur_id ? { id: m.casseur_id, pseudo: M.pseudo(m.casseur_id) } : null,
    score1: m.score1,
    score2: m.score2,
    manches: m.manches,
    gagnant_id: m.gagnant_id,
    gagnant: m.gagnant_id ? M.pseudo(m.gagnant_id) : null,
    etat: m.etat,
    table: m.table_id ? M.tableNumero(m.table_id) : null,
    acces: m.code_acces || null, // 259: code d'accès du match (badge card / lien / push / TV)
    suivant_id: m.suivant_id,
    suivant_slot: m.suivant_slot,
    perdant_id: m.perdant_id,
    perdant_slot: m.perdant_slot,
    mort_subite: !!m.mort_subite, // 298
    time_clock: (() => { const tt298 = m.tournoi_id ? db.prepare('SELECT time_clock_minutes tc FROM tournoi WHERE id = ?').get(m.tournoi_id) : null; if (!tt298 || !tt298.tc || tt298.tc <= 0 || m.etat !== 'en_cours' || !m.started_at) return null; const dms298 = new Date(m.started_at.replace(' ', 'T') + 'Z').getTime() + tt298.tc * 60000; return { minutes: tt298.tc, deadline_ms: dms298, deadline: new Date(dms298).toISOString() }; })(), // 298 (#7): time-clock global du match (deadline absolue, countdown front)
    started_at: m.started_at,
    ended_at: m.ended_at,
    duree_s: (m.started_at && m.ended_at)
      ? Math.max(0, Math.round((new Date(m.ended_at.replace(' ', 'T') + 'Z') - new Date(m.started_at.replace(' ', 'T') + 'Z')) / 1000))
      : null,
  };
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

function calculerStats(tournoiId) {
  // un match contre blanc (bye: un côté NULL) ne compte ni comme joué, ni gagné, ni perdu
  const rows = db.prepare(`
    SELECT joueur1_id j1, joueur2_id j2, gagnant_id, etat, started_at, ended_at, bracket, tour
    FROM match WHERE tournoi_id = ? AND etat IN ('termine', 'forfait') AND gagnant_id IS NOT NULL
      AND joueur1_id IS NOT NULL AND joueur2_id IS NOT NULL
  `).all(tournoiId);
  // matchs avec 2 joueurs (pour le calcul des points: dernier tour WB/F + passage en LB)
  const matchsJoues = db.prepare(`SELECT joueur1_id j1, joueur2_id j2, bracket, tour FROM match WHERE tournoi_id = ? AND joueur1_id IS NOT NULL AND joueur2_id IS NOT NULL AND etat != 'annule'`).all(tournoiId);
  const parJoueur = {};
  for (const j of db.prepare('SELECT id, pseudo FROM joueur WHERE tournoi_id = ?').all(tournoiId)) {
    parJoueur[j.id] = { id: j.id, pseudo: j.pseudo, joues: 0, gagnes: 0, perdus: 0, pct: 0, serie: 0 };
  }
  let dureeTot = 0, nbDurees = 0, plusRapide = null, plusLong = null, dernierGagnant = null, dernierFin = null;
  for (const r of rows) {
    for (const jid of [r.j1, r.j2]) {
      if (jid == null || !parJoueur[jid]) continue;
      const p = parJoueur[jid];
      p.joues++;
      if (r.gagnant_id === jid) { p.gagnes++; p.serie = p.serie >= 0 ? p.serie + 1 : 1; }
      else { p.perdus++; p.serie = p.serie <= 0 ? p.serie - 1 : -1; }
    }
    if (r.started_at && r.ended_at) {
      const d = Math.max(0, Math.round((new Date(r.ended_at.replace(' ', 'T') + 'Z') - new Date(r.started_at.replace(' ', 'T') + 'Z')) / 1000));
      dureeTot += d; nbDurees++;
      if (!plusRapide || d < plusRapide.d) plusRapide = { d, gagnant: M.pseudo(r.gagnant_id) };
      if (!plusLong || d > plusLong.d) plusLong = { d, gagnant: M.pseudo(r.gagnant_id) };
    }
    if (!dernierFin || (r.ended_at && r.ended_at > dernierFin)) { dernierFin = r.ended_at; dernierGagnant = M.pseudo(r.gagnant_id); }
  }
  for (const p of Object.values(parJoueur)) p.pct = p.joues ? Math.round((p.gagnes / p.joues || 0) * 100) : 0;
  const pts = pointsParTournoi(tournoiId);
  for (const p of Object.values(parJoueur)) p.points = pts[p.id] || 0;
  const classement = Object.values(parJoueur).sort((a, b) => (b.points - a.points) || (b.gagnes - a.gagnes) || (b.pct - a.pct) || a.pseudo.localeCompare(b.pseudo));
  const total = db.prepare('SELECT COUNT(*) c FROM match WHERE tournoi_id = ?').get(tournoiId).c;
  return {
    classement,
    resume: {
      joues: rows.length,
      total,
      restants: total - rows.length,
      duree_moyenne_s: nbDurees ? Math.round(dureeTot / nbDurees) : null,
      plus_rapide: plusRapide,
      plus_long: plusLong,
      dernier_gagnant: dernierGagnant,
    },
  };
}

function vueTournoiComplet(t, compteMoi197) { // 197: flag mine sur fil_msgs (compte courant), sans jamais exposer compte_id
  if (!t) return null;
  const joueurs = db.prepare('SELECT id, pseudo, tete_de_serie, statut, compte_id, rsvp FROM joueur WHERE tournoi_id = ? ORDER BY pseudo').all(t.id);
  let matchs = db.prepare(`SELECT * FROM match WHERE tournoi_id = ? ORDER BY CASE bracket WHEN 'WB' THEN 1 WHEN 'LB' THEN 2 ELSE 3 END, tour, position`).all(t.id);
  const distances = distancesMap(t.id);
  const rounds = (t.est_consolante // 81. consolante : LB + F redimensionné, pas de WB
    ? bracket.listeRoundsConsolante(t.taille, t.dko_tours).map(r => ({ ...r, label: bracket.labelRoundConsolante(r.key, t.taille, t.dko_tours), manches: distances[r.key] || 3 }))
    : bracket.listeRounds(t.taille, t.format, t.dko_tours).map(r => ({ ...r, label: bracket.labelRound(r.key, t.taille, t.format, t.dko_tours), manches: distances[r.key] || 3 })));
  const tables = db.prepare('SELECT * FROM table_billard WHERE tournoi_id = ? ORDER BY numero').all(t.id);
  const champion = t.champion_id ? { id: t.champion_id, pseudo: M.pseudo(t.champion_id) } : null;
  // Tableau « à vide » avant le tirage : la structure complète (câblage identique au futur
  // tirage) est exposée sous forme de matchs VIRTUELS (ids "v1".."vN", virtuel: true),
  // sans aucun joueur et non cliquables côté client. Le tour 1 WB est affiché j1..jN
  // par le front ; le vrai tirage remplace tout ça par les matchs réels.
  let matchsVirtuels = false;
  if (t.statut === 'inscription' && matchs.length === 0) {
    matchsVirtuels = true;
    const structure = bracket.structureBracket(t, distances);
    const idDe = (i) => `v${i + 1}`;
    matchs = structure.map((sm, i) => ({
      id: idDe(i),
      virtuel: true,
      tournoi_id: t.id,
      bracket: sm.bracket,
      tour: sm.tour,
      position: sm.position,
      joueur1: null,
      joueur2: null,
      casseur: null,
      score1: 0,
      score2: 0,
      manches: sm.manches,
      gagnant_id: null,
      gagnant: null,
      etat: 'prevu',
      table: null,
      suivant_id: sm.suivant ? idDe(sm.suivant.vers) : null,
      suivant_slot: sm.suivant ? sm.suivant.slot : null,
      perdant_id: sm.perdant ? idDe(sm.perdant.vers) : null,
      perdant_slot: sm.perdant ? sm.perdant.slot : null,
      started_at: null,
      ended_at: null,
      duree_s: null,
    }));
  }
  const prev299 = matchsVirtuels ? null : previsionsLancement299(t, matchs); // 299
  return {
    tournoi: t,
    joueurs,
    matchs: (matchsVirtuels ? matchs : matchs.map(vueMatch)).map(mv => { if (prev299 && prev299.est[mv.id]) mv.est_lancement_ms = prev299.est[mv.id]; return mv; }), // 299: est_lancement_ms sur les matchs prevu/pret
    prevision299: prev299 ? { duree_moyenne_s: prev299.duree_moyenne_s } : null,
    rounds,
    tables,
    champion,
    stats: calculerStats(t.id),
    fil_msgs: db.prepare('SELECT id, auteur_pseudo, compte_id, cible_pseudo, texte, created_at, reply_to FROM fil_msg WHERE tournoi_id = ? ORDER BY created_at DESC, id DESC LIMIT 20').all(t.id).map(f197 => { const mine197 = !!(compteMoi197 && f197.compte_id === compteMoi197); return { id: f197.id, auteur_pseudo: f197.auteur_pseudo, cible_pseudo: f197.cible_pseudo, texte: f197.texte, created_at: f197.created_at, reply_to: f197.reply_to, mine: mine197 }; }), // 194/196/197: encouragements dans le fil (+ reply_to thread 196, flag mine 197 sans compte_id), etat actif + /api/tournois/:id
    chat_msgs: db.prepare('SELECT id, auteur_pseudo, compte_id, texte, created_at FROM chat_msg WHERE tournoi_id = ? ORDER BY created_at DESC, id DESC LIMIT 20').all(t.id).map(c206 => ({ id: c206.id, auteur_pseudo: c206.auteur_pseudo, texte: c206.texte, created_at: c206.created_at, mine: !!(compteMoi197 && c206.compte_id === compteMoi197) })), // 206: chat live du tournoi, jamais de compte_id exposé
  };
}

function vueTournoiListe(clubId) {
  const sql = `
    SELECT t.*, (SELECT COUNT(*) FROM match WHERE tournoi_id = t.id) nb_matchs,
           (SELECT COUNT(*) FROM joueur WHERE tournoi_id = t.id) nb_joueurs
    FROM tournoi t ${clubId != null ? 'WHERE t.club_id = ?' : ''} ORDER BY t.id DESC
  `;
  const rows = clubId != null ? db.prepare(sql).all(clubId) : db.prepare(sql).all();
  return rows.map(t => ({
    ...t,
    champion: t.champion_id ? M.pseudo(t.champion_id) : null,
  }));
}


// notifie les matchs passés en_cours depuis `avant` (lancement auto)
function notifierAutoLances(tournoiId, avant) {
  const rows = db.prepare("SELECT * FROM match WHERE tournoi_id = ? AND etat = 'en_cours'").all(tournoiId);
  for (const r of rows) {
    if (avant.has(r.id)) continue;
    const m = vueMatch(r);
    if (!m.joueur1 && !m.joueur2) continue;
    push.notifierMatchLance(
      { id: m.id, joueur1_id: m.joueur1 ? m.joueur1.id : null, joueur2_id: m.joueur2 ? m.joueur2.id : null },
      m.joueur1 ? m.joueur1.pseudo : '—', m.joueur2 ? m.joueur2.pseudo : '—', m.table,
      `${m.bracket ? m.bracket.toLowerCase() : ''}${m.tour}-${String(m.position).padStart(3, '0')}`
    );
  }
}

// « revanche » du fil d'accueil : pour chaque paire de joueurs d'un match pas encore terminé,
// + traces « revanche prise / manquée » des matchs TERMINÉS ;
// bilan des confrontations STRICTEMENT antérieures au match, de TOUT l'historique du club (tournoi en cours compris) :
// nombre de duels, victoires de chaque côté, dernière rencontre. Identité historique = pseudo
// (le rattachement compte/inscriptions se fait déjà par pseudo).
function h2hPourMatchs(clubId, matchs) {
  const paires = new Map();
  for (const m of matchs) {
    if (m.virtuel || (m.etat !== 'pret' && m.etat !== 'en_cours' && m.etat !== 'termine' && m.etat !== 'forfait') || !m.joueur1 || !m.joueur2) continue;
    const ps = [m.joueur1.pseudo, m.joueur2.pseudo].sort();
    paires.set(ps[0] + '\u0001' + ps[1], ps);
  }
  const bilans = new Map();
  for (const [k, ps] of paires) {
    bilans.set(k, db.prepare(`
      SELECT m.id, m.joueur1_id, m.joueur2_id, m.gagnant_id, m.score1, m.score2, m.etat, m.ended_at,
             j1.pseudo p1, j2.pseudo p2, t.nom AS duel_tournoi
      FROM match m
      JOIN tournoi t ON t.id = m.tournoi_id
      JOIN joueur j1 ON j1.id = m.joueur1_id
      JOIN joueur j2 ON j2.id = m.joueur2_id
      WHERE (? IS NULL OR t.club_id = ?)
        AND ((j1.pseudo = ? AND j2.pseudo = ?) OR (j1.pseudo = ? AND j2.pseudo = ?))
        AND m.gagnant_id IS NOT NULL
      ORDER BY m.id DESC
    `).all(clubId ?? null, clubId ?? null, ps[0], ps[1], ps[1], ps[0]));
  }
  const gagnantPseudo = (r) => (r.gagnant_id === r.joueur1_id ? r.p1 : r.p2);
  const out = {};
  for (const m of matchs) {
    if (m.virtuel || (m.etat !== 'pret' && m.etat !== 'en_cours' && m.etat !== 'termine' && m.etat !== 'forfait') || !m.joueur1 || !m.joueur2) continue;
    const ps = [m.joueur1.pseudo, m.joueur2.pseudo].sort();
    const rows = (bilans.get(ps[0] + '\u0001' + ps[1]) || []).filter(r => r.id < m.id);   // rencontres STRICTEMENT antérieures : jamais le match lui-même ni un duel postérieur
    const v1 = rows.filter(r => gagnantPseudo(r) === m.joueur1.pseudo).length;
    const d = rows[0];   // ORDER BY m.id DESC : la dernière rencontre d'abord
    out[m.id] = { n: rows.length, v1, v2: rows.length - v1, dernier: d ? {
      gagnant: gagnantPseudo(d),
      score: d.etat === 'forfait' ? 'forfait' : (d.gagnant_id === d.joueur1_id ? `${d.score1}-${d.score2}` : `${d.score2}-${d.score1}`),
      quand: d.ended_at,
      tournoi: d.duel_tournoi,
    } : null };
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

// 299. Prévision de lancement des matchs à venir (indication au niveau du tableau) :
// durée moyenne constatée des matchs TERMINÉS du tournoi (started_at/ended_at), sinon le time-clock
// s'il est actif, sinon 25 min. Chaque match en cours libère sa table à started_at + durée moyenne
// (plafonné à la deadline du time-clock si actif) ; une table libre lance tout de suite.
// File d'attente des matchs prevu/pret ordonnée par (bracket WB<LB<F, tour, position).
function previsionsLancement299(t, matchsRows) {
  const durees299 = matchsRows.filter(m => m.started_at && m.ended_at && m.etat === 'termine')
    .map(m => (new Date(m.ended_at.replace(' ', 'T') + 'Z').getTime() - new Date(m.started_at.replace(' ', 'T') + 'Z').getTime()))
    .filter(d => d > 0);
  const dureeMoy299 = durees299.length ? (durees299.reduce((a, b) => a + b, 0) / durees299.length) : (t.time_clock_minutes > 0 ? t.time_clock_minutes * 60000 : 25 * 60000);
  const now299 = Date.now();
  const enCours299 = matchsRows.filter(m => m.etat === 'en_cours' && m.started_at);
  const freeTimes = [];
  const libres299 = Math.max(0, (t.nb_tables || 8) - enCours299.length);
  for (let i = 0; i < libres299; i++) freeTimes.push(now299);
  for (const m of enCours299) {
    const s = new Date(m.started_at.replace(' ', 'T') + 'Z').getTime();
    let e = s + dureeMoy299;
    if (t.time_clock_minutes > 0) e = Math.min(e, s + t.time_clock_minutes * 60000); // 298: plafonné à la deadline
    freeTimes.push(Math.max(now299, e));
  }
  freeTimes.sort((a, b) => a - b);
  const ordreBracket = { WB: 0, LB: 1, F: 2 };
  const pending = matchsRows.filter(m => !m.virtuel && (m.etat === 'prevu' || m.etat === 'pret'))
    .sort((a, b) => (ordreBracket[a.bracket] - ordreBracket[b.bracket]) || (a.tour - b.tour) || (a.position - b.position));
  const est = {};
  pending.forEach((m, i) => {
    while (freeTimes.length <= i) freeTimes.push(freeTimes[freeTimes.length - 1] + dureeMoy299);
    est[m.id] = freeTimes[i];
  });
  return { duree_moyenne_s: Math.round(dureeMoy299 / 1000), est };
}

function etatGlobal(req) {
  try { verifierTimeClocks298(); } catch (e) {} // 298: vérif aussi à chaque lecture d'état (déterministe)
  const clubId = req && req.club ? req.club.id : undefined;
  // 19a: lecture multi-tournois : le front peut cibler un tournoi précis du club (?tournoi_id=, sélecteur du
  // bandeau), forcément ACTIF dans le club OUVERT sinon repli silencieux sur le tournoi actif du club
  // (comportement d origine sans le paramètre) ; actifs = tournois ouverts du club pour le sélecteur (léger)
  let cible19a = null;
  if (req && req.query && req.query.tournoi_id != null && clubId != null) {
    cible19a = db.prepare("SELECT * FROM tournoi WHERE id = ? AND club_id = ? AND statut IN ('inscription', 'en_cours')").get(Number(req.query.tournoi_id), clubId);
  }
  const actif = vueTournoiComplet(cible19a || tournoiActif(clubId), req.compte ? req.compte.id : null); // 197: mine sur fil_msgs
  // fil du tournoi (accueil) : confrontations passées des matchs pas terminés (lignes « revanche »)
  if (actif && Array.isArray(actif.matchs)) actif.h2h = h2hPourMatchs(clubId, actif.matchs);
  return {
    actif,
    amical: vueAmical216(), // 216: matchs amicaux du club (défis), exposés à part — jamais dans actif ni historique
    historique: vueTournoiListe(clubId).filter(t => t.statut === 'termine'),
    club: req && req.club ? { id: req.club.id, slug: req.club.slug, nom: req.club.nom, accent: themeDuClub(req.club).accent, font: themeDuClub(req.club).font, demo: !!req.club.demo } : null, // 235: police display exposée dans /api/etat // 84: mode démo exposé au front
    actifs: clubId == null ? [] : db.prepare("SELECT id, nom, statut, inscriptions_cloturees, categorie, evenement, rating_officiel, rating_min FROM tournoi WHERE club_id = ? AND statut IN ('inscription', 'en_cours') ORDER BY id DESC").all(clubId), // 19a + 128: tournois ouverts du club (sélecteur du bandeau, liste accueil)
    auto: getSetting('auto_on') === '1',
    alertes: alertes82Seui(), // 82. alertes table de marque (push admins club)
    table_pref: getSetting('table_pref') || '',
    tables_reservees: getSetting('tables_reservees') || '',
    reservees_tour: getSetting('reservees_tour') || '',
    compte: req && req.compte ? { id: req.compte.id, pseudo: req.compte.pseudo, role: req.compte.role || 'user' } : null,
  };
}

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

app.put('/api/admin/pronostics/regles', requireAdmin, (req, res) => {
  const champion = Number(req.body && req.body.champion), match = Number(req.body && req.body.match);
  if (!Number.isInteger(champion) || !Number.isInteger(match) || champion < 0 || champion > 1000 || match < 0 || match > 1000)
    return res.status(400).json({ error: 'champion et match requis (entiers 0..1000)' });
  db.prepare('UPDATE club SET prono_pts_champion = ?, prono_pts_match = ? WHERE id = ?').run(champion, match, req.club.id);
  logAuditReq(req, 'prono_regles_284', `club ${req.club.id} barème pronos`, null, { champion, match });
  const clubApres284 = db.prepare('SELECT * FROM club WHERE id = ?').get(req.club.id); // req.club date d'avant l'UPDATE : on relit
  res.json({ ok: true, regles: reglesProno284(clubApres284) });
});

app.post('/api/admin/pronostics/ajustement', requireAdmin, (req, res) => {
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

app.get('/api/admin/pronostics/ajustements', requireAdmin, (req, res) => {
  const rows = db.prepare(`SELECT a.id, a.compte_id, c.pseudo, a.delta, a.motif, a.created_at, pc.pseudo AS par
    FROM prono_ajustement a JOIN compte c ON c.id = a.compte_id LEFT JOIN compte pc ON pc.id = a.par_compte_id
    WHERE a.club_id = ? ORDER BY a.id DESC LIMIT 50`).all(req.club.id);
  res.json({ ajustements: rows });
});

app.delete('/api/admin/pronostics/ajustement/:id', requireAdmin, requireConfirmPin, (req, res) => {
  const r = db.prepare('DELETE FROM prono_ajustement WHERE id = ? AND club_id = ?').run(Number(req.params.id), req.club.id);
  if (!r.changes) return res.status(404).json({ error: 'Ajustement introuvable' });
  logAuditReq(req, 'prono_ajustement_suppr_284', `ajustement ${req.params.id}`, null, null);
  res.json({ ok: true });
});

// 290. Quiz du jour (éducatif, sans classement) : question déterministe par (club, jour UTC) — src/quiz.js
const Q290 = require('./quiz');
function quizStats290(req) {
  const rows = db.prepare('SELECT jour, bonne FROM quiz_reponse WHERE compte_id = ? ORDER BY jour').all(req.compte.id); // 292: stats plateforme (tous clubs)
  const repondues = rows.length, correctes = rows.filter(r => r.bonne).length;
  const bonnes = new Set(rows.filter(r => r.bonne).map(r => r.jour));
  let serie = 0; const d = new Date();
  while (bonnes.has(d.toISOString().slice(0, 10))) { serie++; d.setUTCDate(d.getUTCDate() - 1); }
  return { repondues, correctes, pct: repondues ? Math.round(100 * correctes / repondues) : 0, serie };
}
app.get('/api/quiz/jour', (req, res) => {
  const jour = new Date().toISOString().slice(0, 10);
  const q = Q290.questionDuJour(jour);
  const row = req.compte ? db.prepare('SELECT reponse, bonne FROM quiz_reponse WHERE compte_id = ? AND jour = ?').get(req.compte.id, jour) : null;
  res.json({
    jour, total: Q290.QUESTIONS.length, index: q.index,
    question: { cat: q.cat, q: q.q, options: q.options }, // JAMAIS la bonne réponse ici (sauf si déjà répondu)
    maReponse: row ? { reponse: row.reponse, bonne: !!row.bonne, bonneReponse: q.a, explication: q.exp } : null,
    stats: req.compte ? quizStats290(req) : null,
  });
});
app.post('/api/quiz/repondre', (req, res) => {
  if (!req.compte) return res.status(401).json({ error: 'Compte requis pour répondre au quiz' });
  const jour = new Date().toISOString().slice(0, 10);
  const q = Q290.questionDuJour(jour);
  const reponse = Number(req.body && req.body.reponse);
  if (!Number.isInteger(reponse) || reponse < 0 || reponse >= q.options.length) return res.status(400).json({ error: 'reponse = index d’option requis (0..' + (q.options.length - 1) + ')' });
  const deja = db.prepare('SELECT reponse, bonne FROM quiz_reponse WHERE compte_id = ? AND jour = ?').get(req.compte.id, jour);
  if (deja) return res.json({ ok: true, dejaRepondu: true, bonne: !!deja.bonne, reponse: deja.reponse, bonneReponse: q.a, explication: q.exp, stats: quizStats290(req) });
  const bonne = reponse === q.a;
  db.prepare('INSERT INTO quiz_reponse (club_id, compte_id, jour, reponse, bonne) VALUES (?, ?, ?, ?, ?)').run(req.club.id, req.compte.id, jour, reponse, bonne ? 1 : 0);
  logAuditReq(req, 'quiz_reponse_290', `quiz ${jour} index ${q.index} bonne=${bonne ? 1 : 0}`, null, { reponse });
  res.json({ ok: true, dejaRepondu: false, bonne, reponse, bonneReponse: q.a, explication: q.exp, stats: quizStats290(req) });
});



app.get('/api/tournois', (req, res) => res.json({ tournois: vueTournoiListe(req.club.id) }));

app.get('/api/tournois/:id', (req, res) => {
  const t = tournoiDuClub(req, req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournoi introuvable' });
  const v = vueTournoiComplet(t, req.compte ? req.compte.id : null); // 197: mine sur fil_msgs
  v.h2h = h2hPourMatchs(req.club.id, v.matchs);   // fil sans tournoi actif : traces « belle / revanche » aussi sur les matchs terminés
  res.json({ tournoi: v });
});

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
app.get('/api/match/:id/stats', (req, res) => {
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

app.get('/api/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('event: hello\ndata: {}\n\n');
  clients.add(res);
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25000);
  req.on('close', () => { clearInterval(ping); clients.delete(res); });
});

function codeMatchRow(r) {
  return `${String(r.bracket || '').toLowerCase()}${r.tour}-${String(r.position).padStart(3, '0')}`;
}
function codesLances(tid, avant) {
  return db.prepare("SELECT id, bracket, tour, position FROM match WHERE tournoi_id = ? AND etat = 'en_cours'").all(tid)
    .filter(r => !avant.has(r.id)).map(codeMatchRow);
}

function majEtBroadcast() {
  M.rafraichirPrets();
  for (const c of db.prepare('SELECT id FROM club ORDER BY id').all()) { // auto-lancement par club
    for (const t of tournoisActifs19c(c.id)) { // 19c: TOUS les tournois actifs du club, pas seulement le plus grand id
      if (t.statut !== 'en_cours') continue;
      const avant = new Set(db.prepare("SELECT id FROM match WHERE tournoi_id = ? AND etat = 'en_cours'").all(t.id).map(r => r.id));
      const lances = M.autoLancer(t.id);
      notifierAutoLances(t.id, avant);
      if (lances > 0) logAudit('auto_lancement', `tournoi ${t.id}`, null, { lances, matchs: codesLances(t.id, avant) }, c.id); // pas de req ici: logAudit direct avec le club
    }
  }
  try { verifierAlertes82(); } catch (e) { console.error('[ALERTES82]', e.message); } // 82: alertes table de marque (fire-and-forget)
  broadcast('update', { changed: true, at: Date.now() }); // payload léger: le client re-fetch /api/etat
}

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
app.post('/api/admin/alertes', requireAdmin, (req, res) => {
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

app.post('/api/admin/auto', requireAdmin, (req, res) => {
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
app.post('/api/admin/evenement', requireAdmin, (req, res) => {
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

app.post('/api/admin/tournoi', requireAdmin, (req, res) => {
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

app.delete('/api/admin/tournoi', requireAdmin, requireConfirmPin, (req, res) => {
  const tSup19c = tournoiCibleOuErreur19c(req, res); // 19c: suppression ciblée du tournoi actif CHOISI (pas seulement le plus grand id)
  if (!tSup19c) return;
  const id = tSup19c.id;
  const t = supprimerTournoiComplet(id);
  if (!t) return res.status(404).json({ error: 'Tournoi introuvable' });
  logAuditReq(req, 'suppression_tournoi', `tournoi ${id}`, { nom: t.nom, statut: t.statut, consolante_id: t.consolante_id || null }, null);
  majEtBroadcast();
  res.json({ ok: true });
});

app.delete('/api/admin/tournoi/:id', requireAdmin, requireConfirmPin, (req, res) => {
  const id = Number(req.params.id);
  const t = tournoiDuClub(req, id); // isolation multi-club: un autre club -> 404
  if (!t) return res.status(404).json({ error: 'Tournoi introuvable' });
  supprimerTournoiComplet(id);
  logAuditReq(req, 'suppression_tournoi', `tournoi ${id}`, { nom: t.nom, statut: t.statut, consolante_id: t.consolante_id || null }, null);
  majEtBroadcast();
  res.json({ ok: true });
});

app.put('/api/admin/tournoi', requireAdmin, (req, res) => {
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

app.put('/api/admin/distances', requireAdmin, (req, res) => {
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

app.post('/api/admin/joueur', requireAdmin, (req, res) => {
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

app.post('/api/admin/joueurs/simulation', requireAdmin, (req, res) => {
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

app.post('/api/joueur', (req, res) => {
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

app.delete('/api/admin/joueur/:id', requireAdmin, (req, res) => { // désinscription: pas de re-confirmation PIN (routine, phase inscription uniquement)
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

app.put('/api/admin/joueur/:id', requireAdmin, (req, res) => {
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

app.post('/api/admin/joueur/:id/paiement', requireAdmin, (req, res) => {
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

// 23a: remplacer un joueur APRÈS le tirage (le remplaçant prend la place, bracket et matchs inchangés)
app.post('/api/admin/joueur/:id/remplace', requireAdmin, (req, res) => { // routine comme l édition du pseudo: pas de re-confirmation PIN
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

// 128. Clôture EXPLICITE des inscriptions avant le tirage (la liste est figée, plus aucun ajout n est accepté ;
// le tirage reste possible ensuite et clôt de toute façon au moment du tirage). Paiement et désinscription restent possibles.
app.post('/api/admin/tournoi/cloturer', requireAdmin, (req, res) => {
  const t = tournoiCibleOuErreur19c(req, res, true); // 19c: clôture ciblée sur le tournoi choisi
  if (!t) return;
  if (t.statut !== 'inscription') return res.status(409).json({ error: 'Clôture impossible : le tournoi n est pas en phase inscriptions' });
  if (t.inscriptions_cloturees) return res.status(409).json({ error: 'Inscriptions déjà clôturées' });
  db.prepare('UPDATE tournoi SET inscriptions_cloturees = 1 WHERE id = ?').run(t.id);
  logAuditReq(req, 'inscriptions_cloturees', `tournoi ${t.id}`, { inscriptions_cloturees: 0, nom: t.nom }, { inscriptions_cloturees: 1 });
  majEtBroadcast();
  res.json({ ok: true, inscriptions_cloturees: 1 });
});

// 148. Réouverture EXPLICITE des inscriptions (inverse de 128) : possible uniquement en phase inscriptions
// (tirage pas encore lancé) ; la liste redevient modifiable, les routes d ajout bloquées en 128 redeviennent OK.
app.post('/api/admin/tournoi/rouvrir', requireAdmin, (req, res) => {
  const t = tournoiCibleOuErreur19c(req, res, true); // 19c: réouverture ciblée sur le tournoi choisi, phase inscription uniquement
  if (!t) return;
  if (t.statut !== 'inscription') return res.status(409).json({ error: 'Réouverture impossible : le tirage est déjà lancé' });
  if (!t.inscriptions_cloturees) return res.status(409).json({ error: 'Inscriptions déjà ouvertes' });
  db.prepare('UPDATE tournoi SET inscriptions_cloturees = 0 WHERE id = ?').run(t.id);
  logAuditReq(req, 'inscriptions_rouvrires', `tournoi ${t.id}`, { inscriptions_cloturees: 1, nom: t.nom }, { inscriptions_cloturees: 0 });
  majEtBroadcast();
  res.json({ ok: true, inscriptions_cloturees: 0 });
});

app.post('/api/admin/tirage', requireAdmin, (req, res) => {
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
app.get('/api/match/:id/arbitre', (req, res) => { // 199: vérif publique du lien (le token EST le secret) -> match.html affiche le panneau arbitre
  const m = matchDuClub(req, req.params.id);
  if (!m) return res.status(404).json({ error: 'Match introuvable' });
  const ref = String(req.query.ref || '').trim();
  if (!ref || m.ref_token !== ref) return res.status(403).json({ error: 'Lien arbitre invalide' });
  res.json({ ok: true, match: vueMatch(m) });
});
app.get('/api/admin/match/:id/referee', requireAdmin, (req, res) => { // 199: lien arbitre du match, à partager à la personne de table
  const m = matchDuClub(req, req.params.id);
  if (!m) return res.status(404).json({ error: 'Match introuvable' });
  const tk = refTokenMatch199(m);
  res.json({ ok: true, url: `/match.html?id=${m.id}&club=${req.club.slug}&ref=${tk}` });
});
app.post('/api/admin/match/:id/referee/regenerer', requireAdmin, (req, res) => { // 199: nouveau lien, l'ancien est invalidé
  const m = matchDuClub(req, req.params.id);
  if (!m) return res.status(404).json({ error: 'Match introuvable' });
  const tk = tokenRef199();
  db.prepare('UPDATE match SET ref_token = ? WHERE id = ?').run(tk, m.id);
  logAuditReq(req, 'ref_match_regenere', 'match ' + m.id, null, {});
  res.json({ ok: true, url: `/match.html?id=${m.id}&club=${req.club.slug}&ref=${tk}` });
});

app.post('/api/admin/match/:id/lancer', requireAdminOuRef199, (req, res) => {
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



app.post('/api/admin/match/:id/joueurs', requireAdminOuRef199, (req, res) => {
  if (!matchDuClub(req, req.params.id)) return res.status(404).json({ error: "Match introuvable" }); // isolation club
  const j1 = req.body.joueur1_id == null || req.body.joueur1_id === '' ? null : Number(req.body.joueur1_id);
  const j2 = req.body.joueur2_id == null || req.body.joueur2_id === '' ? null : Number(req.body.joueur2_id);
  const m = M.setJoueursAdmin(Number(req.params.id), j1, j2);
  logAuditReq(req, 'match_joueurs_change', `match #${req.params.id} -> j1=${j1} j2=${j2}`, null, {});
  majEtBroadcast();
  res.json({ ok: true, match: vueMatch(m) });
});

app.post('/api/admin/match/:id/table', requireAdminOuRef199, (req, res) => {
  if (!matchDuClub(req, req.params.id)) return res.status(404).json({ error: "Match introuvable" }); // isolation club
  const m = M.setTableAdmin(Number(req.params.id), req.body.table_id == null ? null : Number(req.body.table_id));
  logAuditReq(req, 'match_table_change', `match #${req.params.id} -> table ${req.body.table_id}`, null, {});
  majEtBroadcast();
  res.json({ ok: true, match: vueMatch(m) });
});

app.post('/api/admin/match/:id/correction', requireAdminOuRef199, (req, res) => {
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

app.post('/api/admin/match/:id/rouvrir', requireAdminOuRef199, (req, res) => {
  if (!matchDuClub(req, req.params.id)) return res.status(404).json({ error: "Match introuvable" }); // isolation club
  const m = M.rouvrirMatch(Number(req.params.id));
  logAuditReq(req, 'rouvrir_match', `match ${m.id}`, null, { etat: 'en_cours' });
  majEtBroadcast();
  res.json({ ok: true, match: vueMatch(m) });
});

// 23b: suspendre un match lancé à 0 manche jouée (repasse pret, table libérée, relançable plus tard)
app.post('/api/admin/match/:id/suspendre', requireAdminOuRef199, (req, res) => {
  const lc = matchDuClub(req, req.params.id);
  if (!lc) return res.status(404).json({ error: "Match introuvable" }); // isolation club
  const m = M.suspendreMatch(Number(req.params.id));
  logAuditReq(req, 'suspendre_match', `match ${m.id}`, { etat: lc.etat, table: lc.table_id, score: `${lc.score1}-${lc.score2}` }, { etat: 'pret', table: null });
  majEtBroadcast();
  res.json({ ok: true, match: vueMatch(m) });
});

app.post('/api/admin/match/:id/forfait', requireAdminOuRef199, (req, res) => {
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

app.post('/api/admin/terminer', requireAdmin, (req, res) => {
  const t = tournoiCibleOuErreur19c(req, res); // 19c: terminaison ciblée: SEUL le tournoi choisi est arrêté, le voisin continue
  if (!t) return;
  if (t.statut === 'termine') return res.status(409).json({ error: 'Tournoi déjà terminé' });
  // arrêt manuel = coupe net: champion UNIQUEMENT si explicitement choisi (pas de fallback auto)
  const championId = req.body.champion_id ? Number(req.body.champion_id) : null;
  couperTournoiNet(req, t, championId, 'tournoi_termine_manuellement'); // 91: logique partagée avec la fin forcée de simuler
  majEtBroadcast();
  res.json({ ok: true, ...etatGlobal(req) });
});

app.post('/api/admin/push-test-ami', requireAdmin, async (req, res) => {
  const { envoyerTestAmi } = require('./push');
  const r = await envoyerTestAmi(Number(req.body.joueur_id));
  if (r.error) return res.status(404).json(r);
  res.json({ ok: true, ...r });
});

// Rappel push « inscriptions ouvertes » : réservé aux admins, uniquement tant que le tournoi actif est en phase inscription
app.post('/api/admin/tournoi/rappel-inscriptions', requireAdmin, async (req, res) => {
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

// Rappel de PAIEMENT : push aux inscrits du tournoi actif NON payés (statut != 'paye') ayant un compte abonné
app.post('/api/admin/tournoi/rappel-paiement', requireAdmin, async (req, res) => {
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

// 203 (ROADMAP 102). RSVP « je participe / absent » : l'inscrit répond à la convocation (phase inscriptions uniquement)
app.post('/api/tournoi/rsvp', (req, res) => {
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

// 203: la table de marque fixe / modifie le RSVP d'un joueur (bilan des dispos)
app.post('/api/admin/joueur/:id/rsvp', requireAdmin, (req, res) => {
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

// 204 (#131): la table de marque valide une préinscription ('demande' -> 'en_attente', ou 'liste_attente' si tableau plein)
app.post('/api/admin/joueur/:id/valider', requireAdmin, (req, res) => {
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

app.get('/api/admin/signalements', requireAdmin, (req, res) => {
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
// 279: purge DÉFINITIVE des signalements + messages du fil des tournois TERMINÉS du club (confirm_pin ou session admin)
app.delete('/api/admin/signalements/purge-anciens', requireAdmin, requireConfirmPin, (req, res) => {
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


// 205: l'équipe du club traite un signalement (résoudre / rejeter + commentaire) — notif push à l'auteur si compte
app.post('/api/admin/signalement/:id/traiter', requireAdmin, (req, res) => {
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

// ---------- 240. Agent LLM du club (chatbot admin) : messages scopés au club, compte requis ; actions = propositions cliquables exécutées après clic admin ----------
function agentPeutAgir240(req) { // action agent = session admin (club d'origine ou super_admin) OU rôle club OU PIN valide (club/global)
  if (estAdminSession(req) && (req.compte.role === 'super_admin' || !req.club || req.compte.club_id === req.club.id)) return true;
  if (roleClubSession(req)) return true;
  return verifierPinAdmin(req, req.headers['x-admin-pin'] || (req.body && req.body.pin)).ok;
}
const agentRate240 = new Map(); // compteId -> [timestamps]
const AGENT_RATE_MAX_250 = Math.max(1, Number(process.env.AGENT_RATE_MAX) || 10); // messages max par compte
const AGENT_RATE_WINDOW_250 = Math.max(1000, Number(process.env.AGENT_RATE_WINDOW_MS) || 10 * 60 * 1000); // fenetre en ms
// ---------- 260. Agent : SSE des messages + quota LLM mensuel par club ----------
const clientsAgent260 = new Set();
function broadcastAgent260(clubId) { for (const c of clientsAgent260) { if (c.clubId !== clubId) continue; try { c.res.write('event: agent\ndata: {"club":' + clubId + '}\n\n'); } catch {} } }
function quotaAgent260(club) { // plafond mensuel de messages LLM du club (défaut 5000 ; 0 = illimité ; env AGENT_QUOTA_MSGS ; override club via quotas_json.agent_msgs)
  let parClub = null;
  try { parClub = JSON.parse(club.quotas_json || '{}').agent_msgs; } catch {}
  const envMax = Number(process.env.AGENT_QUOTA_MSGS);
  const max = (parClub != null && Number.isFinite(Number(parClub))) ? Math.max(0, Math.floor(Number(parClub)))
    : (Number.isFinite(envMax) && envMax >= 0 ? Math.floor(envMax) : 5000);
  const mois = new Date().toISOString().slice(0, 7); // AAAA-MM (UTC)
  const u = db.prepare('SELECT msgs, tokens FROM agent_usage WHERE club_id = ? AND mois = ?').get(club.id, mois) || { msgs: 0, tokens: 0 };
  return { max, mois, msgs: u.msgs || 0, tokens: u.tokens || 0 };
}
function bumpAgentUsage260(clubId, tokens) { // +1 message consommé ce mois-ci (+ tokens si connus)
  const mois = new Date().toISOString().slice(0, 7);
  const tk = Math.max(0, Math.floor(Number(tokens) || 0));
  db.prepare(`INSERT INTO agent_usage (club_id, mois, msgs, tokens) VALUES (?, ?, 1, ?)
    ON CONFLICT(club_id, mois) DO UPDATE SET msgs = msgs + 1, tokens = tokens + ?`).run(clubId, mois, tk, tk);
}
app.post('/api/agent/message', (req, res) => {
  if (!req.compte) return res.status(401).json({ error: 'Compte requis pour parler à l’agent' });
  const q260 = quotaAgent260(req.club); // 260: quota LLM mensuel du club
  if (q260.max > 0 && q260.msgs >= q260.max) { logAuditReq(req, 'agent_quota_260', `club ${req.club.id}`, { mois: q260.mois, msgs: q260.msgs, max: q260.max }, null); return res.status(429).json({ error: `Quota LLM du club atteint pour ${q260.mois} (${q260.msgs}/${q260.max} messages) — attends le mois prochain ou relève le plafond (AGENT_QUOTA_MSGS / quotas_json.agent_msgs)`, quota: q260 }); }
  const maintenant = Date.now();
  const file = (agentRate240.get(req.compte.id) || []).filter(ts => maintenant - ts < AGENT_RATE_WINDOW_250);
  if (file.length >= AGENT_RATE_MAX_250) return res.status(429).json({ error: 'Trop de messages à l’agent, réessaie dans 10 min' });
  file.push(maintenant);
  agentRate240.set(req.compte.id, file);
  if (agentRate240.size > 5000) agentRate240.clear();
  const contenu = String((req.body && req.body.contenu) || '').trim().slice(0, 1000);
  if (!contenu) return res.status(400).json({ error: 'Message vide' });
  const info = db.prepare('INSERT INTO agent_msg (club_id, compte_id, role, contenu) VALUES (?, ?, ?, ?)').run(req.club.id, req.compte.id, 'user', contenu);
  bumpAgentUsage260(req.club.id, 0); // 260: +1 message consommé ce mois-ci
  broadcastAgent260(req.club.id); // 260: SSE
  const msgId = Number(info.lastInsertRowid);
  res.status(202).json({ ok: true, id: msgId });
  agent240.runAgent240({ club: req.club, compte: req.compte, msgId, onChange: () => { majEtBroadcast(); broadcastAgent260(req.club.id); } }).catch((e) => { // 260: SSE agent
    console.error('[AGENT]', e.message);
    agent240.insererMsgAssistant240(req.club.id, '⚠ Agent indisponible : ' + (e.message || 'erreur'));
    majEtBroadcast();
  });
});
app.get('/api/agent/usage', (req, res) => { // 260: quota LLM consommé du club (mois courant) + provider/modèle (sans la clé)
  if (!req.compte) return res.status(401).json({ error: 'Compte requis' });
  const conf = agent240.llmConfig240();
  res.json({ ...quotaAgent260(req.club), provider: conf.provider, model: conf.model });
});
app.get('/api/agent/sse', (req, res) => { // 260: SSE des nouveaux messages agent du club (remplace le polling)
  if (!req.compte) return res.status(401).json({ error: 'Compte requis' });
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('event: hello\ndata: {}\n\n');
  const entry = { res, clubId: req.club.id };
  clientsAgent260.add(entry);
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25000);
  req.on('close', () => { clearInterval(ping); clientsAgent260.delete(entry); });
});
app.get('/api/agent/messages', (req, res) => {
  if (!req.compte) return res.status(401).json({ error: 'Compte requis' });
  const since = Number(req.query.since) || 0;
  const rows = db.prepare(`SELECT m.*, c.pseudo AS auteur_pseudo FROM agent_msg m LEFT JOIN compte c ON c.id = m.compte_id
    WHERE m.club_id = ? AND m.id > ? ORDER BY m.id LIMIT 100`).all(req.club.id, since);
  res.json({ messages: rows.map(r => ({
    id: r.id, role: r.role, contenu: r.contenu,
    props: (() => { try { return JSON.parse(r.props_json || '[]'); } catch (e) { return []; } })(),
    auteur: r.role === 'assistant' ? '🤖 Assistant' : (r.auteur_pseudo || 'compte #' + r.compte_id),
    created_at: r.created_at,
  })) });
});
app.post('/api/agent/exec', (req, res) => { // exécute UNE proposition cliquée — admin du club requis, audité, la prop passe à fait=true
  if (!req.compte) return res.status(401).json({ error: 'Compte requis' });
  if (!agentPeutAgir240(req)) return res.status(403).json({ error: 'Admin du club requis pour exécuter une action de l’agent' });
  try {
    const out = agent240.execProposition240({ club: req.club, compte: req.compte, msgId: Number(req.body.msg_id), index: Number(req.body.index), auteur: auteurAdmin(req), onChange: () => { majEtBroadcast(); broadcastAgent260(req.club.id); } }); // 260: SSE
    res.json(out);
  } catch (e) {
    if (e.status !== 409) { try { agent240.insererMsgAssistant240(req.club.id, '⚠️ Proposition non exécutée : ' + (e.message || 'erreur') + ' — reformule ta demande.'); majEtBroadcast(); } catch (e2) {} } // 249: le LLM voit l'échec au prochain tour et peut re-proposer
    res.status(e.status || 500).json({ error: e.message || 'Erreur agent' });
  }
});
app.delete('/api/agent/messages', (req, res) => { // 246: vider la conversation de l'agent du club (admin requis, auditée) pour en redémarrer une autre
  if (!req.compte) return res.status(401).json({ error: 'Compte requis' });
  if (!agentPeutAgir240(req)) return res.status(403).json({ error: 'Admin du club requis pour vider la conversation' });
  const info = db.prepare('DELETE FROM agent_msg WHERE club_id = ?').run(req.club.id);
  logAudit('agent_conversation_effacee', 'conversation agent', null, { supprimes: info.changes }, req.club.id, auteurAdmin(req));
  majEtBroadcast();
  broadcastAgent260(req.club.id); // 260: SSE
  res.json({ ok: true, supprimes: info.changes });
});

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
app.delete('/api/admin/chat/msg/:id', requireAdmin, requireConfirmPin, (req, res) => { // 206: modération admin (suppression)
  const m = db.prepare('SELECT * FROM chat_msg WHERE id = ? AND club_id = ?').get(req.params.id, req.club.id);
  if (!m) return res.status(404).json({ error: 'Message introuvable' });
  db.prepare('DELETE FROM chat_msg WHERE id = ?').run(m.id);
  logAuditReq(req, 'chat_supprime_admin', 'chat_msg ' + m.id, null, { auteur: m.auteur_pseudo });
  majEtBroadcast();
  res.json({ ok: true });
});
app.get('/api/admin/chat', requireAdmin, (req, res) => { // 206: panneau modération — 50 derniers messages + bannissements actifs du club
  const msgs = db.prepare('SELECT id, tournoi_id, auteur_pseudo, compte_id, texte, created_at FROM chat_msg WHERE club_id = ? ORDER BY id DESC LIMIT 50').all(req.club.id)
    .map((r) => { const { compte_id, ...rest } = r; return { ...rest, compte_id: compte_id || undefined }; });
  const bans = db.prepare(`SELECT id, compte_id, pseudo, jusqua, raison, created_at FROM chat_ban WHERE club_id = ? AND jusqua > datetime('now') ORDER BY jusqua DESC`).all(req.club.id);
  res.json({ messages: msgs, bans });
});
app.post('/api/admin/chat/ban', requireAdmin, requireConfirmPin, (req, res) => { // 206: bannissement temporaire (1 min .. 7 jours)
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
app.delete('/api/admin/chat/ban/:id', requireAdmin, requireConfirmPin, (req, res) => { // 206: lever un bannissement
  const b = db.prepare('SELECT * FROM chat_ban WHERE id = ? AND club_id = ?').get(Number(req.params.id), req.club.id);
  if (!b) return res.status(404).json({ error: 'Bannissement introuvable' });
  db.prepare('DELETE FROM chat_ban WHERE id = ?').run(b.id);
  logAuditReq(req, 'chat_unban', `chat_ban ${b.id}`, null, { pseudo: b.pseudo, compte_id: b.compte_id });
  res.json({ ok: true });
});

// 203: déclenche le scan « la veille » maintenant (le scan auto tourne aussi toutes les 5 min)
app.post('/api/admin/tournoi/rappel-veille', requireAdmin, async (req, res) => {
  const r203 = await verifierRappelsVeille203();
  res.json({ ok: true, ...r203 });
});


app.post('/api/admin/simuler', requireAdmin, (req, res) => {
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
app.get('/api/admin/comptes', requireAdmin, (req, res) => {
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

app.post('/api/admin/compte/:id/pseudo', requireAdmin, requireGestionCompte, (req, res) => {
  try {
    const id = Number(req.params.id);
    const c = db.prepare('SELECT id FROM compte WHERE id = ?').get(id);
    if (!c) return res.status(404).json({ error: 'Compte introuvable' });
    const p = comptes.setPseudoAdmin(id, req.body.pseudo);
    logAuditReq(req, 'compte_pseudo_change', `compte #${id} -> ${p}`, null, {});
    res.json({ ok: true, pseudo: p });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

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
app.post('/api/admin/compte/:id/role', requireAdmin, requireSuperAdmin, handlerRoleGlobal);

app.post('/api/admin/compte/:id/password', requireAdmin, requireGestionCompte, (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!db.prepare('SELECT id FROM compte WHERE id = ?').get(id)) return res.status(404).json({ error: 'Compte introuvable' });
    comptes.setPasswordAdmin(id, req.body.password);
    logAuditReq(req, 'compte_mdp_change', `compte #${id}`, null, {});
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.delete('/api/admin/compte/:id', requireAdmin, requireGestionCompte, requireConfirmPin, (req, res) => {
  const id = Number(req.params.id);
  const c = comptes.supprimerCompte(id);
  if (!c) return res.status(404).json({ error: 'Compte introuvable' });
  logAuditReq(req, 'compte_supprime', `compte ${c.pseudo}`, null, { id });
  res.json({ ok: true });
});

app.get('/api/admin/match/:id/events', requireAdminOuRef199, (req, res) => {
  if (!matchDuClub(req, req.params.id)) return res.status(404).json({ error: "Match introuvable" }); // isolation club
  res.json({ events: M.listerEvents(Number(req.params.id)) });
});
app.delete('/api/admin/match/:id/event/:eventId', requireAdmin, requireConfirmPin, (req, res) => {
  if (!matchDuClub(req, req.params.id)) return res.status(404).json({ error: "Match introuvable" }); // isolation club
  const m = M.supprimerEventAdmin(Number(req.params.id), Number(req.params.eventId));
  logAuditReq(req, 'event_supprime', `match #${req.params.id} event #${req.params.eventId}`, null, {});
  majEtBroadcast();
  res.json({ ok: true, match: vueMatch(m) });
});

app.delete('/api/admin/audit', requireAdmin, requireConfirmPin, (req, res) => {
  const info = db.prepare('DELETE FROM audit_log WHERE club_id = ?').run(req.club.id); // vidage scopé au club
  logAuditReq(req, 'audit_purge', 'journal vidé', null, { supprimes: info.changes });
  res.json({ ok: true, supprimes: info.changes });
});

app.get('/api/admin/audit', requireAdmin, (req, res) => {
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

// ---------- Multi-club: gestion des clubs (réservé admin global/super-admin pour l'instant) ----------
// super-admin uniquement (code global OU session admin globale): liste complète et création des clubs.
// un compte de club (admin comme operateur) ou le seul PIN d'un club ne doivent pas gérer les clubs.
function requireSuperAdmin(req, res, next) {
  if (superAdminSoumis(req)) return next();
  return res.status(403).json({ error: 'Gestion des clubs réservée au super-admin (code global ou compte admin global)' });
}
// le front s'en sert pour ne proposer le menu Clubs qu aux super-admins (jamais aux comptes de club)
app.get('/api/admin/super', requireAdmin, (req, res) => {
  res.json({ super_admin: superAdminSoumis(req), via: req.adminVia });
});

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
app.post('/api/admin/club', requireAdmin, requireSuperAdmin, handlerCreateClub);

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
app.get('/api/admin/clubs', requireAdmin, requireSuperAdmin, handlerListeClubs);
function hashPin(p) { return crypto.createHash('sha256').update(String(p)).digest('hex'); }
// le PIN global (settings) ou une session admin = niveau super-admin ; le seul PIN d'un club ne l'est pas
function superAdminSoumis(req) {
  const gh = getSetting('admin_pin_hash');
  return estAdminSession(req) || [req.headers['x-admin-pin'], req.body && req.body.pin, req.body && req.body.confirm_pin]
    .some(x => x != null && hashPin(x) === gh);
}
// PUT /api/admin/club : modifie le club courant ; body.slug = modifie un autre club (super-admin uniquement)
app.put('/api/admin/club', requireAdmin, (req, res) => {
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

// 84. Reset du bac à sable : réservé aux clubs demo=1, confirm_pin exigé (destructif).
// Purge les tournois du club (avec cascade consolante 81 + état alertes 82), actus, relevés
// d'usage et journal d'audit du club ; les COMPTES plateforme et abonnements push sont conservés.
app.post('/api/admin/club/demo/reset', requireAdmin, requireConfirmPin, (req, res) => {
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

// 17j. Personnalisation du club : accent de l interface + défauts de tournoi (nom, jour récurrent, heure)
// GET/PUT de SON club : PIN du club ou session admin (geste NON sensible, aucun confirm_pin)
// ?slug (GET) / body.slug (PUT) = un autre club : super-admin uniquement (code global ou compte admin), comme PUT club
app.get('/api/admin/club/prefs', requireAdmin, (req, res) => {
  const slugCible = req.query.slug ? String(req.query.slug).trim().toLowerCase() : null;
  let cible = req.club;
  if (slugCible) {
    cible = db.prepare('SELECT * FROM club WHERE slug = ? COLLATE NOCASE').get(slugCible);
    if (!cible) return res.status(404).json({ error: `Club inconnu « ${slugCible} »` });
    if (cible.id !== req.club.id && !superAdminSoumis(req)) return res.status(403).json({ error: 'Voir la personnalisation d un autre club nécessite le code global ou un compte admin' });
  }
  res.json({ ok: true, slug: cible.slug, prefs: themeDuClub(cible), followers: db.prepare('SELECT COUNT(*) AS n FROM favori WHERE club_id = ?').get(cible.id).n }); // 172: seul le compteur agrégé de favoris est exposé au club (donnée privée des joueurs)
});

app.put('/api/admin/club/prefs', requireAdmin, (req, res) => {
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
app.post('/api/admin/club/geocode', requireAdmin, async (req, res) => {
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
app.delete('/api/admin/dispo/:id', requireAdmin, requireConfirmPin, (req, res) => {
  const d = db.prepare('SELECT * FROM disponibilite WHERE id = ? AND club_id = ?').get(req.params.id, req.club.id);
  if (!d) return res.status(404).json({ error: 'Annonce introuvable' });
  db.prepare('DELETE FROM disponibilite WHERE id = ?').run(d.id);
  logAuditReq(req, 'dispo_suppr_admin', 'dispo ' + d.id, null, { pseudo: d.pseudo });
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
app.delete('/api/admin/fil/msg/:id', requireAdmin, requireConfirmPin, (req, res) => { // 197: modération admin du club
  const m = db.prepare('SELECT * FROM fil_msg WHERE id = ? AND club_id = ?').get(req.params.id, req.club.id);
  if (!m) return res.status(404).json({ error: 'Message introuvable' });
  db.prepare('DELETE FROM fil_msg WHERE id = ?').run(m.id);
  logAuditReq(req, 'fil_supprime_admin', 'fil_msg ' + m.id, null, { auteur: m.auteur_pseudo });
  majEtBroadcast();
  res.json({ ok: true });
});



// 27a. News du club (page dédiée /admin-actu.html de la table de marque) : geste non sensible, PIN de l espace
// admin requis mais aucun confirm_pin (pas de suppression de données historiques) ; texte de 1 à 500 caractères,
// épinglable en tête de la page « Le club » ; CRUD isolé par club (une actu d un autre club -> 404, jamais éditable).
app.post('/api/admin/club/actu', requireAdmin, (req, res) => {
  const texte = String(req.body.texte || '').trim();
  if (!texte || texte.length > 500) return res.status(400).json({ error: 'Actualité refusée : 1 à 500 caractères attendus.' });
  const epingle = req.body.epingle ? 1 : 0;
  const r27a = db.prepare('INSERT INTO actu (club_id, texte, epingle) VALUES (?, ?, ?)').run(req.club.id, texte, epingle);
  logAuditReq(req, 'club_actu', `actu ${r27a.lastInsertRowid}`, null, { texte: texte.slice(0, 80), epingle }); // 27a: texte tronqué a 80 dans le journal, jamais de secret
  res.json({ ok: true, actu: { id: Number(r27a.lastInsertRowid), texte, epingle } });
});
app.put('/api/admin/club/actu/:id', requireAdmin, (req, res) => {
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
app.delete('/api/admin/club/actu/:id', requireAdmin, (req, res) => {
  const actu27a = db.prepare('SELECT id, club_id FROM actu WHERE id = ?').get(Number(req.params.id) || 0);
  if (!actu27a || actu27a.club_id !== req.club.id) return res.status(404).json({ error: 'Actualité inconnue.' }); // 27a: isolation par club
  db.prepare('DELETE FROM actu WHERE club_id = ? AND id = ?').run(req.club.id, actu27a.id);
  logAuditReq(req, 'club_actu', `actu ${actu27a.id} (supprimée)`, null, {}); // 27a: le texte lui-même n est JAMAIS journalisé entier, geste réversible (on recrée une actu)
  res.json({ ok: true });
});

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
app.delete('/api/admin/club', requireAdmin, requireSuperAdmin, requireConfirmPin, handlerSuppressionClub);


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
app.get('/api/super/scan', requireSuperZone, (req, res) => res.json({ super_admin: true, via: req.superVia }));
app.post('/api/super/annuaire/refresh', requireSuperZone, (req, res) => { // 237: recharge l'annuaire embarqué (src/annuaire.json) en base (238: préserve les salles manuelles)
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
app.get('/api/super/annuaire', requireSuperZone, (req, res) => { // liste console (vivantes + mortes), filtre q optionnel
  const q238 = String(req.query.q || '').trim().toLowerCase().slice(0, 80);
  let rows = db.prepare('SELECT * FROM club_externe ORDER BY actif DESC, region, departement, ville, nom').all();
  if (q238) rows = rows.filter(r => (r.nom + ' ' + r.ville + ' ' + r.cp + ' ' + r.adresse + ' ' + r.departement).toLowerCase().includes(q238));
  res.json({ total: rows.length, vivants: rows.filter(r => r.actif).length, salles: rows.slice(0, 500).map(salleConsole238) });
});
app.post('/api/super/annuaire', requireSuperZone, async (req, res) => { // 238: ajout manuel d'une salle — géocodée auto si lat/lon absents, dédoublonnée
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
app.delete('/api/super/annuaire/:id', requireSuperZone, requireConfirmGlobal, (req, res) => { // 238: suppression (code global re-saisi), auditée
  const row = db.prepare('SELECT * FROM club_externe WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Salle introuvable' });
  db.prepare('DELETE FROM club_externe WHERE id = ?').run(row.id);
  logAuditReq(req, 'annuaire_suppression', 'club_externe #' + row.id + ' — ' + row.nom, { nom: row.nom, ville: row.ville, source: row.source }, null);
  res.json({ ok: true });
});
app.put('/api/super/annuaire/:id', requireSuperZone, async (req, res) => { // 239: édition d'une salle — re-géocode si l'adresse a changé et qu'aucun lat/lon n'est fourni ; actif=0 la rend invisible publiquement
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
app.get('/api/super/clubs', requireSuperZone, handlerListeClubs);
app.post('/api/super/club', requireSuperZone, handlerCreateClub);
app.put('/api/super/club', requireSuperZone, requireConfirmGlobal, handlerSuperModifClub);
app.delete('/api/super/club', requireSuperZone, requireConfirmGlobal, handlerSuppressionClub);
app.get('/api/super/comptes', requireSuperZone, (req, res) => res.json({ comptes: vueComptesTous(), tous: true }));
app.post('/api/super/compte/:id/role', requireSuperZone, handlerRoleGlobal);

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

app.get('/api/super/kpi', requireSuperZone, handlerKpi37);
app.get('/api/super/audit', requireSuperZone, handlerAuditSuper37);
app.post('/api/super/compte/:id/actif', requireSuperZone, requireConfirmGlobal, handlerActifCompte37);
app.get('/api/super/base/export', requireSuperZone, handlerExportBase);
app.post('/api/super/base/import', requireSuperZone, requireConfirmGlobal, handlerImportBase);

// ---------- Multi-club: rôles des comptes sur un club (table compte_club) ----------
// gestion des rôles: code global (super-admin), session admin du club, session admin globale,
// OU le code PIN du club courant (17g: autonomie du club, choix explicite.
// toute personne ayant le code du club peut nommer un admin du club, y compris son propre compte une fois connecté).
// un operateur (session) ne peut toujours pas gérer les rôles.
function requireRoleClub(req, res, next) {
  if (superAdminSoumis(req) || roleClubSession(req) === 'admin') return next();
  if (req.adminViaPin === 'club') return next(); // 17g: le code du club suffit pour gérer les rôles de SON club
  return res.status(403).json({ error: 'Gérer les rôles du club nécessite le code du club, une session admin du club ou le code global' });
}
// rôles du club courant (jamais de hash ni d email en réponse)
app.get('/api/admin/club/comptes', requireAdmin, requireRoleClub, (req, res) => {
  const liens = db.prepare(`
    SELECT cc.compte_id, cc.role, cc.created_at, c.pseudo FROM compte_club cc
    JOIN compte c ON c.id = cc.compte_id
    WHERE cc.club_id = ? ORDER BY cc.id
  `).all(req.club.id);
  res.json({ comptes: liens });
});
// attribuer ou changer le rôle d un compte sur le club courant (idempotent: mise à jour du rôle si déjà lié)
app.put('/api/admin/club/compte', requireAdmin, requireRoleClub, (req, res) => {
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
// retirer le rôle d un compte sur le club courant (destructif: confirmation exigée, sauf session admin)
app.delete('/api/admin/club/compte', requireAdmin, requireRoleClub, requireConfirmPin, (req, res) => {
  const compteId = Number(req.body.compte_id);
  if (!compteId) return res.status(400).json({ error: 'compte_id requis' });
  const info = db.prepare('DELETE FROM compte_club WHERE club_id = ? AND compte_id = ?').run(req.club.id, compteId);
  if (!info.changes) return res.status(404).json({ error: 'Ce compte n a pas de rôle sur ce club' });
  logAuditReq(req, 'club_role_retire', `club ${req.club.slug} : compte ${compteId}`, null, null);
  res.json({ ok: true });
});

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
app.get('/api/admin/base/export', requireAdmin, requireSuperAdmin, handlerExportBase);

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
app.post('/api/admin/base/import', requireAdmin, requireConfirmPin, requireSuperAdmin, handlerImportBase);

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
app.get('/api/admin/base/export-club', requireAdmin, (req, res) => {
  const tables = {}; let lignes = 0;
  for (const [nom, sql] of Object.entries(TABLES_CLUB)) { const rs = db.prepare(sql).all(req.club.id); tables[nom] = rs; lignes += rs.length; }
  const payload = { sauvegarde: 'ebpc-tournoi-billard-club', version: 1, genere_le: new Date().toISOString(),
    club: { id: req.club.id, slug: req.club.slug, nom: req.club.nom }, tables };
  logAuditReq(req, 'export_club', `club ${req.club.slug} : ${Object.keys(tables).length} tables / ${lignes} lignes`, null, { format: 1 });
  res.setHeader('Content-Disposition', `attachment; filename="club-${req.club.slug}-${payload.genere_le.slice(0, 19).replace(/[:T]/g, '-')}.json"`);
  res.json(payload);
});

// Import club: REMPLACE uniquement les données du club courant par une sauvegarde de CE club.
// Jamais les autres clubs, jamais les comptes/sessions de la plateforme. Transaction intégrale, rollback si erreur.
app.post('/api/admin/base/import-club', requireAdmin, requireConfirmPin, (req, res) => {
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

// Rollback point-in-time : restaure le tournoi actif à l'état du snapshot d'un événement d'audit
app.post('/api/admin/tournoi/rollback', requireAdmin, requireConfirmPin, (req, res) => {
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

app.get('/api/admin/tournoi/export', requireAdmin, (req, res) => {
  const t = req.query.id ? tournoiDuClub(req, req.query.id) : tournoiActif(req.club.id); // isolation club
  if (!t) return res.status(404).json({ error: 'Tournoi introuvable (ou aucun tournoi actif)' });
  res.setHeader('Content-Disposition', `attachment; filename="tournoi-${t.id}-${String(t.nom).replace(/[^\w-]+/g, '_')}.json"`);
  res.json(payloadTournoi(t.id));
});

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
app.get('/api/admin/tournoi/usage', requireAdmin, (req, res) => {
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

// Import: recrée un tournoi depuis un export JSON. Si un tournoi est actif -> exige replace=true + confirm_pin.
app.post('/api/admin/tournoi/import', requireAdmin, requireConfirmPin, (req, res) => {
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

// ---------- Diff avant rollback: ce qui va changer si on restaure à cet événement ----------
app.get('/api/admin/tournoi/rollback/diff', requireAdmin, (req, res) => {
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
function vueAmical216() { // exposé dans /api/etat à part
  const t = db.prepare("SELECT * FROM tournoi WHERE club_id IS NULL AND statut = 'amical' ORDER BY id LIMIT 1").get();
  if (!t) return null;
  return { tournoi: { id: t.id, nom: t.nom, statut: t.statut }, matchs: db.prepare('SELECT * FROM match WHERE tournoi_id = ? ORDER BY id DESC').all(t.id).map(vueMatch) };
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
app.post('/api/match/:id/annuler216', (req, res) => { // 217: supprimer un match amical, MEME déjà joué (joueur du match ou admin)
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
// Tirage à la bande: déclare qui casse en premier (joueur du match ou admin)
app.post('/api/match/:id/bande', (req, res, next) => {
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

app.post('/api/match/:id/manche', (req, res) => {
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

app.post('/api/match/:id/runout', (req, res) => {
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

// 200 (ROADMAP 96). Profil public de la fiche joueur : champs opt-in non vides uniquement ; joueur sans compte -> null
app.get('/api/joueur/:id/profil', (req, res) => {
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

app.get('/api/joueur/:id/stats', (req, res) => {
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

app.post('/api/match/:id/retirer', (req, res) => {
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

app.get('/api/joueur/:id/matchs', (req, res) => {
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

app.get('/api/joueur/:id/historique', (req, res) => {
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

comptes.registerCompteRoutes(app, { baseUrl: BASE_URL, tournoiActif, tournoiInscription19c, majEtBroadcast, vueMatch }); // tournoiInscription19c: course d inscription ciblée (19c)
push.registerPushRoutes(app, { vueMatch });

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
