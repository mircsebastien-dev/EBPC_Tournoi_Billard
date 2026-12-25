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
// 309. Résolution du club courant (req.club) extraite dans src/middleware/club.js — mêmes noms exposés
const { clubDepuisHote20, middleware: clubCourant309 } = require('./middleware/club')({ clubParSlug, clubParDefaut });
// 310. Services métier (audit + noyau « état ») extraits dans src/services/ — factory à deps explicites ;
// les mêmes noms sont destructurés ici : routes, middlewares et monteurs de server.js inchangés.
const services310 = require('./services')({ broadcast, verifierAlertes82: (...a) => helpers316.verifierAlertes82(...a), pointsParTournoi: (...a) => helpers316.pointsParTournoi(...a), themeDuClub: (...a) => helpers316.themeDuClub(...a), alertes82Seui: (...a) => helpers316.alertes82Seui(...a), verifierTimeClocks298: (...a) => helpers316.verifierTimeClocks298(...a), auteurAdmin });
const { logAuditReq, etatGlobal, vueTournoiListe, vueTournoiComplet, tournoiActif, tournoisActifs19c, tournoiInscription19c, vueMatch, h2hPourMatchs, distancesMap, previsionsLancement299, calculerStats, vueAmical216, notifierAutoLances, majEtBroadcast, codeMatchRow, codesLances } = services310;

// 316. Helpers métier extraits dans src/lib/helpers.js (factory à deps) — mêmes noms destructurés ici,
// le reste de server.js (middlewares, montages de routeurs, health, 404, boot) est inchangé.
const helpers316 = require('./lib/helpers')({ MAX_TABLES, auteurAdmin, etatGlobal, codeMatchRow, estAdminSession, logAuditReq, majEtBroadcast, requireAdmin, roleClubSession, superAdminSoumis, tournoisActifs19c, verifierPinAdmin });
const { ACCENT_PLATEFORME_226, CRC_TABLE_17q, EMOJIS_FIL_194, ICONE_DATA_RE, ICONE_TAILLE_MAX, LOGOS_PRESETS, LOGO_DATA_RE, LOGO_MODES, LOGO_TAILLE_MAX, PHOTO_DATA_RE, PHOTO_TAILLE_MAX, PNG_SIG_17q, POLICES_DISPLAY_235, PSEUDO_190, TABLES_CLUB, accesMatch259, alertes82Seui, anneeDebutSaison26b, chatRate206, classementSaison, cleanPseudo, clubIdOf, compteAvecPseudo, comptePresentClub, compterClub, couperTournoiNet, crc32_17q, crcTable17q, createurJoueur216, decoderPng17q, defiParId217, defiRate216, dispoRate190, distanceKmServeur192, encoderPng17q, filRate194, geocodeRate165, geocodeRate179, geocoder165, handlerCreateClub, handlerExportBase, handlerImportBase, handlerListeClubs, handlerRoleGlobal, handlerSuppressionClub, httpError, iconeClub17o, iconeClubValide17o, idsMemeJoueur, insererTournoi176, joueurDuClub, logAlerte82, logoClubValide, logoModeValide, manifestePlateforme226, matchDuClub, mediane31, normDate190, normTxt187, parseGoogle165, parseGouv189, parseNominatim165, payloadTournoi, photoClubValide, plateformeIcone226, pointsParTournoi, providerGeocode165, refTokenMatch199, reglesProno284, requireAdminOuRef199, requireGestionCompte, saisonDebutValide26b, servirImageClub17n, sigRate205, supprimerTournoiComplet, tablesBase, themeDuClub, tokenRef199, tournoiAmical216, tournoiCibleOuErreur19c, tournoiDuClub, tramePng17q, ts31, usageBeacons31, verifierAlertes82, verifierRappelsVeille203, verifierTimeClocks298, zlib17q } = helpers316;









 // 17i: comptes plateforme (super_admin dedie ou admin legacy), DISTINCTS des admins de club (compte_club)







app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});


// 315. Routes pages/assets (5 routes hors /api/ : manifest*, icone-:slug, splash/:slug) extraites dans src/routes/pages.js
// (factory à deps explicites ; montage à la place de la 1re route page, AVANT le middleware 115 et express.static ;
//  la factory club 309 est remontée plus haut pour que clubDepuisHote20 soit déclarée avant le montage)
app.use(require('./routes/pages')({ ACCENT_PLATEFORME_226, clubDepuisHote20, decoderPng17q, encoderPng17q, iconeClub17o, manifestePlateforme226, plateformeIcone226, themeDuClub }));


// 17t. Manifeste par CHEMIN : Safari/iOS RETIRE la query string des liens d installation (manifeste, icône, splash)
// et ne considère que le PREMIER manifeste posé sur la page : le lien manifeste du front pointe ici, sans query.
// Même contenu que /manifest.webmanifest?club= ; slug inconnu -> club par défaut (jamais 404, l installabilité est préservée).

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







 // 17i: en zone super (/api/super/*), l audit n est rattache a aucun club





















setInterval(() => { try { verifierTimeClocks298(); } catch (e) { console.error('[TIMECLOCK]', e.message); } }, 5000); // 298





// 19a: ?tournoi_id= cible un tournoi ACTIF du club courant (sélecteur du bandeau) ; un tournoi d un autre club
// ou terminé -> repli silencieux sur le tournoi actif du club dans etatGlobal (données publiques de toute façon)




// liste publique des clubs actifs (slug pour ?club= / X-Club)
// 201 (ROADMAP 9). Classement ELO all-time de la plateforme (comptes actifs), base 1200 / K=32 — public




// 237: annuaire public des salles de billard (billard-passion.fr, géocodé) — lecture seule, salles VIVANTES uniquement
// ?q= (nom/ville/CP/dépt/région/adresse) &discipline=blackball|americain|snooker|carambole &ffb=1 &commercial=1
// &lat=&lon=&rayon= (km, défaut 50, max 500) -> distance_km + tri distance ; sinon tri région/dépt/ville ; limit défaut 100 (max 200)


// 20a. Hub plateforme : la page d accueil globale n appartient à AUCUN club ; elle présente les clubs actifs
// et TOUS les tournois en cours / inscriptions ouvertes, toutes clubs confondus (données déjà publiques par
// club ; aucune authentification, le hub ne fait que lister, jamais de compte ni d email).






// 20a. Recherche PUBLIQUE de joueurs sur toute la plateforme (page joueur globale) : un pseudo -> les clubs
// où il a joué et un lien direct vers sa fiche dans le contexte du club. Moins de 2 caractères -> vide (pas
// d annuaire complet), pas de donnée privée (pseudo public déjà sur les pages des clubs).


// 17j. personnalisation publique : l accent de l interface du club résolu (léger, sans authentification, pour TOUS les visiteurs)


// 27a. Portail du club : les news rédigées par le club (page dédiée de la table de marque) et le calendrier
// de ses tournois (à venir + passés avec champion), deux routes PUBLIQUES de la page « Le club ».



 // 17n: bannière du club
 // 17n: photo de fond de l écran TV



// 17t. Icône du club par CHEMIN : /icone-<slug>.png = /api/club-icone?club=<slug> (Safari/iOS retire la query
// des liens d installation : le manifeste et apple-touch-icon pointent ici) ; slug inconnu -> club par défaut
// -> 302 vers l icône générique (même repli que la route à query).


// 17q. Écran de lancement (splash) du club : PNG généré à la demande, SANS dépendance (codec maison ci-dessus).
// Fond de la couleur d accent + icône 17o (PNG) centrée à 45 % de la largeur (fusion alpha), repli fond uni.
// Android compose son écran depuis le manifeste (background_color accent), iOS consomme ces images via
// <link rel=apple-touch-startup-image> posés par taille d écran (voir common.js), une seule requête par appareil.



// 266: images Open Graph / partage social — redirection vers le rendu PNG 17q (fond accent + logo) : 1200x630 (OG) et 1080x1920 (Story, dans les bornes 320-3000 x 480-3500 du codec)


 // visuel du club ; og:title/description portent le score



// 17t. Splash par CHEMIN : /splash/<slug>/<w>x<h>.png = /api/club-splash?club=&w=&h= (Safari/iOS retire la query
// des liens d installation : apple-touch-startup-image du front pointe ici) ; mêmes bornes 400 hors bornes, même
// rendu (fond accent + icône 17o centrée), slug inconnu -> club par défaut (jamais 404).




// 275. Pronostics gratuits : GET = mes pronos + classement du tournoi (points calculés à la volée) ; POST = poser/modifier un prono



// 284. Pronos « tournoi dans le tournoi » : classement de la SAISON (année civile, tous les tournois du club) + gestion admin des points










// 290/292. Quiz du jour (éducatif, niveau plateforme) — 301 : routes extraites dans src/routes/quiz.js
// (factory à dépendances explicites, montage à la même place : mêmes URL/réponses, aucun changement fonctionnel)
app.use('/api/quiz', require('./routes/quiz')({ db, logAuditReq }));



// 312. Routes tournoi/joueurs/tirage (31 routes) extraites dans src/routes/tournoi.js
// (factory à deps explicites, montage à la place de la 1re route tournoi — aucun chevauchement de chemins, ordre effectif conservé)
app.use(require('./routes/tournoi')({ MAX_TABLES, cleanPseudo, clubIdOf, compteAvecPseudo, idsMemeJoueur, joueurDuClub, mediane31, normTxt187, payloadTournoi, supprimerTournoiComplet, themeDuClub, tournoiCibleOuErreur19c, tournoiDuClub, ts31, distancesMap, etatGlobal, h2hPourMatchs, logAuditReq, majEtBroadcast, tournoiActif, vueMatch, vueTournoiComplet, vueTournoiListe, ipClient, ratePublic256, requireAdmin, requireConfirmPin, verifierRappelsVeille203 }));




// 234 (ROADMAP 156): stats du club — agrégats sur match/tournoi/joueur (données déjà publiques ailleurs)


// 234 (ROADMAP 156): stats détaillées d'un match, calculées depuis match_event (immuable)
// 311. Routes matchs (/api/match/* + /api/admin/match/*, 18 routes) extraites dans src/routes/matchs.js
// (factory à deps explicites, montage à la place de la 1re route match — ordre relatif conservé, aucun changement fonctionnel)
app.use(require('./routes/matchs')({ matchDuClub, accesMatch259, tokenRef199, refTokenMatch199, requireAdminOuRef199, requireAdmin, requireConfirmPin, auteurAdmin, estAdminSession, roleClubSession, ipClient, ratePublic256, codeMatchRow, logAuditReq, majEtBroadcast, vueMatch }));







app.use(sseRouter307); // 307: GET /api/events, monté à la même place — hub (clients/broadcast) dans src/routes/sse.js








// 82. Réglages des alertes table de marque (push aux admins du club) : activation + seuils en minutes






// 177 (ROADMAP 138 v2): création d'un ÉVÉNEMENT multi-catégories en UN coup — chaque catégorie cochée
// crée un tournoi (même label `evenement`, nom « <événement> · <catégorie> »), le tout en transaction.

























// 23a: remplacer un joueur APRÈS le tirage (le remplaçant prend la place, bracket et matchs inchangés)


// 128. Clôture EXPLICITE des inscriptions avant le tirage (la liste est figée, plus aucun ajout n est accepté ;
// le tirage reste possible ensuite et clôt de toute façon au moment du tirage). Paiement et désinscription restent possibles.


// 148. Réouverture EXPLICITE des inscriptions (inverse de 128) : possible uniquement en phase inscriptions
// (tirage pas encore lancé) ; la liste redevient modifiable, les routes d ajout bloquées en 128 redeviennent OK.




















// 23b: suspendre un match lancé à 0 manche jouée (repasse pret, table libérée, relançable plus tard)









// Rappel push « inscriptions ouvertes » : réservé aux admins, uniquement tant que le tournoi actif est en phase inscription


// Rappel de PAIEMENT : push aux inscrits du tournoi actif NON payés (statut != 'paye') ayant un compte abonné


// 203 (ROADMAP 102). RSVP « je participe / absent » : l'inscrit répond à la convocation (phase inscriptions uniquement)


// 203: la table de marque fixe / modifie le RSVP d'un joueur (bilan des dispos)


// 204 (#131): la table de marque valide une préinscription ('demande' -> 'en_attente', ou 'liste_attente' si tableau plein)


// 205 (ROADMAP 135). Signalement joueur/match -> file examinée par l'équipe du club (anti-flood 3/10 min/IP, push aux admins)



// 279: purge DÉFINITIVE des signalements + messages du fil des tournois TERMINÉS du club (confirm_pin ou session admin)



// 205: l'équipe du club traite un signalement (résoudre / rejeter + commentaire) — notif push à l'auteur si compte


// ---------- 240. Agent LLM du club (chatbot admin) : messages scopés au club, compte requis ; actions = propositions cliquables exécutées après clic admin ----------
// 240/246/260. Agent LLM du club — 302 : routes + helpers (agentPeutAgir240, rate-limit, quota LLM, SSE) extraits dans src/routes/agent.js
// (factory à dépendances explicites, montage à la même place : mêmes URL/réponses, aucun changement fonctionnel)
app.use('/api/agent', require('./routes/agent')({ db, logAudit, logAuditReq, auteurAdmin, majEtBroadcast, estAdminSession, roleClubSession, verifierPinAdmin }));









// 203: déclenche le scan « la veille » maintenant (le scan auto tourne aussi toutes les 5 min)





// 17h: la table de marque est TOUJOURS scopée au club du contexte, MÊME pour le super-admin
// (le tenant principal ne voit plus les comptes des autres clubs). La vue « tous les clubs »
// est explicite: GET ?tous=1, réservée au super-admin (page Clubs, interface plateforme).


















// le front s'en sert pour ne proposer le menu Clubs qu aux super-admins (jamais aux comptes de club)







// PUT /api/admin/club : modifie le club courant ; body.slug = modifie un autre club (super-admin uniquement)


// 84. Reset du bac à sable : réservé aux clubs demo=1, confirm_pin exigé (destructif).
// Purge les tournois du club (avec cascade consolante 81 + état alertes 82), actus, relevés
// d'usage et journal d'audit du club ; les COMPTES plateforme et abonnements push sont conservés.


// 17j. Personnalisation du club : accent de l interface + défauts de tournoi (nom, jour récurrent, heure)
// GET/PUT de SON club : PIN du club ou session admin (geste NON sensible, aucun confirm_pin)
// ?slug (GET) / body.slug (PUT) = un autre club : super-admin uniquement (code global ou compte admin), comme PUT club



















// 27a. News du club (page dédiée /admin-actu.html de la table de marque) : geste non sensible, PIN de l espace
// admin requis mais aucun confirm_pin (pas de suppression de données historiques) ; texte de 1 à 500 caractères,
// épinglable en tête de la page « Le club » ; CRUD isolé par club (une actu d un autre club -> 404, jamais éditable).







// 17i/37/238/239. Zone super-admin (/api/super/*, console plateforme) — 305 : extraite dans src/routes/super.js
// (factory à dépendances explicites, montage à la même place : mêmes URL/réponses, aucun changement fonctionnel)
app.use(require('./routes/super')({ db, logAuditReq, clubParDefaut, quotasClub, validerQuotas37, reloadAnnuaire237, geocoder165, providerGeocode165, handlerListeClubs, handlerCreateClub, handlerSuppressionClub, handlerRoleGlobal, handlerExportBase, handlerImportBase, estAdminSession, ipClient, pinBloque, pinEchec, pinAttempts, hashPin, getSetting }));


// rôles du club courant (jamais de hash ni d email en réponse)

// attribuer ou changer le rôle d un compte sur le club courant (idempotent: mise à jour du rôle si déjà lié)

// retirer le rôle d un compte sur le club courant (destructif: confirmation exigée, sauf session admin)








// Export club: les données DU club courant (8 tables périmètre club), ids exacts -> fichier JSON téléchargeable.
// Ouvert à TOUS les admins du club (code de club accepté): le club sauvegarde SES données, pas celles des autres.


// Import club: REMPLACE uniquement les données du club courant par une sauvegarde de CE club.
// Jamais les autres clubs, jamais les comptes/sessions de la plateforme. Transaction intégrale, rollback si erreur.


// Rollback point-in-time : restaure le tournoi actif à l'état du snapshot d'un événement d'audit







// Import: recrée un tournoi depuis un export JSON. Si un tournoi est actif -> exige replace=true + confirm_pin.


// ---------- Diff avant rollback: ce qui va changer si on restaure à cet événement ----------










// Tirage à la bande: déclare qui casse en premier (joueur du match ou admin)






// 200 (ROADMAP 96). Profil public de la fiche joueur : champs opt-in non vides uniquement ; joueur sans compte -> null










app.use(require('./routes/comptes')({ baseUrl: BASE_URL, tournoiActif, tournoiInscription19c, majEtBroadcast, vueMatch })); // 304: routeur comptes via src/routes/comptes.js (Router, chemins complets conservés, même position) — tournoiInscription19c: course d inscription ciblée (19c)
app.use(require('./routes/push')({ vueMatch })); // 306: routeur push via src/routes/push.js (Router, chemins complets conservés, même position)



// health check (monitoring Fly/Render): vérifie que la BDD répond
// 314. Routes publiques restantes (42 routes /api/* hors /api/health) extraites dans src/routes/public.js
// (factory à deps explicites ; montage avant /api/health, après toutes les const de server.js ; aucun chevauchement de chemins)
app.use(require('./routes/public')({ ACCENT_PLATEFORME_226, BASE_URL, EMOJIS_FIL_194, PSEUDO_190, anneeDebutSaison26b, chatRate206, classementSaison, cleanPseudo, createurJoueur216, decoderPng17q, defiParId217, defiRate216, dispoRate190, distanceKmServeur192, encoderPng17q, etatGlobal, filRate194, geocodeRate179, geocoder165, iconeClub17o, ipClient, joueurDuClub, logAuditReq, majEtBroadcast, matchDuClub, normDate190, plateformeIcone226, pointsParTournoi, providerGeocode165, ratePublic256, reglesProno284, servirImageClub17n, sigRate205, themeDuClub, tournoiActif, tournoiAmical216, usageBeacons31, vueMatch }));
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
