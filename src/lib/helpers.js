// 316. Helpers métier restants de server.js (création/suppression tournoi, thème club, images,
// géocodage, sauvegardes, alertes, time-clocks, défis, tokens réf, KPI usage…) extraits dans ce module.
// AUCUN changement fonctionnel : factory à deps explicites, mêmes noms réexportés ; server.js destructure.
// Singletons en require direct (../db, ../matchs, ../bracket, ../push, ../comptes, ../i18n, node) ;
// l'état partagé (auth, services, SSE broadcast) arrive en deps par server.js (mêmes instances).
//   const helpers316 = require('./lib/helpers')({ MAX_TABLES, auteurAdmin, etatGlobal, codeMatchRow, estAdminSession, logAuditReq, majEtBroadcast, requireAdmin, roleClubSession, superAdminSoumis, tournoisActifs19c, verifierPinAdmin });
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib17q = require('zlib');
const { db, setSetting, getSetting, delSetting, logAudit, clubParDefaut, clubParSlug, reparerComptes17u, quotasClub, validerQuotas37, reloadAnnuaire237 } = require('../db');
const M = require('../matchs');
const bracket = require('../bracket');
const push = require('../push');
const comptes = require('../comptes');
const { traduireErreur } = require('../i18n');

module.exports = function helpers316({ MAX_TABLES, auteurAdmin, etatGlobal, codeMatchRow, estAdminSession, logAuditReq, majEtBroadcast, requireAdmin, roleClubSession, superAdminSoumis, tournoisActifs19c, verifierPinAdmin }) {
// nettoie un pseudo: retire les caractères de contrôle, trim, tronque
function cleanPseudo(v, max = 40) {
  return String(v || '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max);
}

// pseudo d'un compte = réservé: aucune inscription anonyme ne peut le prendre (anti-usurpation d'identité)
function compteAvecPseudo(pseudo) { // 17u: réservation de pseudo sur TOUTE la plateforme (les comptes ne sont plus cloisonnés par club)
  return db.prepare('SELECT id, pseudo FROM compte WHERE pseudo = ? COLLATE NOCASE').get(String(pseudo || '')) || null;
}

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
  const now298 = Date.now(); // 323: started_at peut être posé dès le tirage à la bande (setBande) — l’attente de table compte dans le clock ; le filtre reste sur etat='en_cours' (à la deadline d’un match lancé, le leader gagne / égalité = mort subite)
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

// 31. Beacon public d usage : le front envoie le nom de sa page une fois par chargement (fire-and-forget,
// réponse 204 sans corps). Le serveur repère le club, le tournoi actif du club et la session éventuelle :
// SANS cookie ni tracker, aucune donnée individuelle n est collectée au-delà de ce qui existe déjà.
// Anti-flood en mémoire : même page du même émetteur ignorée pendant 30 s (repli silencieux).
const usageBeacons31 = new Map();

// 191: disponibilités « jouer maintenant » de TOUTE la plateforme (panneau hub + page joueurs) — annonces non expirées des clubs actifs
// 192: mode géo optionnel ?lat=&lon=&rayon= (km, clamp 1-200, défaut 50) — seules les dispos des clubs avec partage_position opt-in (165)
function distanceKmServeur192(a, b) { // 192: haversine serveur (miroir de distanceKm165 côté client), R = 6371 km
  if (!a || !b || typeof a.lat !== 'number' || typeof a.lon !== 'number' || typeof b.lat !== 'number' || typeof b.lon !== 'number') return null;
  const R = 6371, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// 179: géocodage PUBLIC d'une ville saisie sur le hub (« Rechercher un club ») — mêmes providers que 165b
// (GEOCODE_PROVIDER, aucune clé exposée), rate-limit 10 recherches / 10 min / IP ; la position géocodée
// n'est renvoyée qu'au client qui la demande (jamais stockée côté serveur).
const geocodeRate179 = new Map(); // ip -> [timestamps]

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

// 284. Barème de points des pronos du club (colonnes club.prono_pts_*, défaut 10/2, modifiable par l'admin)
function reglesProno284(club) {
  return {
    champion: Number.isInteger(club.prono_pts_champion) ? club.prono_pts_champion : 10,
    match: Number.isInteger(club.prono_pts_match) ? club.prono_pts_match : 2,
  };
}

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

// 206 (ROADMAP 35). Chat live du tournoi, visible par tous (SSE via etat.chat_msgs) — anti-flood 10/10 min/IP + bannissements temporaires
const chatRate206 = new Map(); // ip -> [timestamps]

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

// ---------- 194. Encouragements dans le fil du tournoi (« Allez Seb ! 👏 ») ----------
const sigRate205 = new Map(); // 205: ip -> [timestamps], 3 signalements / 10 min / IP (anti-flood, sujet sensible)

const filRate194 = new Map(); // ip -> [timestamps], 10 messages / 10 min / IP

const EMOJIS_FIL_194 = ['👏', '🔥', '💪', '🎉', '🏆', '😄', '❤️'];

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

  return { ACCENT_PLATEFORME_226, CRC_TABLE_17q, EMOJIS_FIL_194, ICONE_DATA_RE, ICONE_TAILLE_MAX, LOGOS_PRESETS, LOGO_DATA_RE, LOGO_MODES, LOGO_TAILLE_MAX, PHOTO_DATA_RE, PHOTO_TAILLE_MAX, PNG_SIG_17q, POLICES_DISPLAY_235, PSEUDO_190, TABLES_CLUB, accesMatch259, alertes82Seui, anneeDebutSaison26b, chatRate206, classementSaison, cleanPseudo, clubIdOf, compteAvecPseudo, comptePresentClub, compterClub, couperTournoiNet, crc32_17q, crcTable17q, createurJoueur216, decoderPng17q, defiParId217, defiRate216, dispoRate190, distanceKmServeur192, encoderPng17q, filRate194, geocodeRate165, geocodeRate179, geocoder165, handlerCreateClub, handlerExportBase, handlerImportBase, handlerListeClubs, handlerRoleGlobal, handlerSuppressionClub, httpError, iconeClub17o, iconeClubValide17o, idsMemeJoueur, insererTournoi176, joueurDuClub, logAlerte82, logoClubValide, logoModeValide, manifestePlateforme226, matchDuClub, mediane31, normDate190, normTxt187, parseGoogle165, parseGouv189, parseNominatim165, payloadTournoi, photoClubValide, plateformeIcone226, pointsParTournoi, providerGeocode165, refTokenMatch199, reglesProno284, requireAdminOuRef199, requireGestionCompte, saisonDebutValide26b, servirImageClub17n, sigRate205, supprimerTournoiComplet, tablesBase, themeDuClub, tokenRef199, tournoiAmical216, tournoiCibleOuErreur19c, tournoiDuClub, tramePng17q, ts31, usageBeacons31, verifierAlertes82, verifierRappelsVeille203, verifierTimeClocks298, zlib17q };
};
