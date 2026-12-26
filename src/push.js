// Web Push (PWA) : VAPID + envoi "à toi de jouer" quand un match d'un joueur abonné est lancé
const webpush = require('web-push');
const express = require('express'); // 306: pushRoutes306 retourne un express.Router()
const crypto = require('crypto');
const { db, getSetting, setSetting } = require('./db');

// 173 (ROADMAP 170). Opt-out push PAR CLUB : clause à ajouter aux requêtes d'abonnés ciblées sur un club —
// un compte en push_mute(compte, club) ne reçoit plus les notifications de CE club (param supplémentaire = club visé).
const MUTE_CLUB_173 = 'AND NOT EXISTS (SELECT 1 FROM push_mute pm WHERE pm.compte_id = s.compte_id AND pm.club_id = ?)';

let vapidKeys = null;
function getVapid() {
  if (vapidKeys) return vapidKeys;
  const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (pub && priv) {
    vapidKeys = { publicKey: pub, privateKey: priv };
  } else {
    // pas de secrets VAPID: paire générée PUIS PERSISTÉE en base (table settings, sur le volume en prod).
    // Sans ça, chaque redémarrage/redéploiement régénère les clés et casse silencieusement
    // tous les abonnements push existants (le service de push refuse les anciennes clés).
    const storedPub = getSetting('vapid_public_key'), storedPriv = getSetting('vapid_private_key');
    if (storedPub && storedPriv) {
      vapidKeys = { publicKey: storedPub, privateKey: storedPriv };
    } else {
      vapidKeys = webpush.generateVAPIDKeys();
      setSetting('vapid_public_key', vapidKeys.publicKey);
      setSetting('vapid_private_key', vapidKeys.privateKey);
      console.log('[PUSH] VAPID générée et persistée en base:', vapidKeys.publicKey, '(les abonnements existants doivent être réactivés une fois)');
    }
  }
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:admin@ebpc-tournoi.fly.dev',
    vapidKeys.publicKey,
    vapidKeys.privateKey
  );
  return vapidKeys;
}

function publicKey() { return getVapid().publicKey; }

// 17s. Étanchéité multi-club PWA : les URLs des notifications portent le club (?club=<slug>).
// 2 apps installées du même site (une par club) partagent un seul service worker : sans club dans l URL,
// un tap sur une notification peut naviguer la fenêtre d un autre club (match introuvable, mauvais contexte).
// Repli silencieux : club introuvable -> URL inchangée.
function slugClub17s(clubId) {
  if (clubId == null) return null;
  const cl = db.prepare('SELECT slug FROM club WHERE id = ?').get(clubId);
  return cl ? cl.slug : null;
}
function urlClub17s(url, clubId) {
  const slug = slugClub17s(clubId);
  if (!slug) return url;
  return String(url || '/') + (String(url || '/').includes('?') ? '&' : '?') + 'club=' + encodeURIComponent(slug);
}
function clubIdDeJoueur17s(joueurId) {
  if (joueurId == null) return null;
  const r = db.prepare('SELECT t.club_id AS club_id FROM joueur j JOIN tournoi t ON t.id = j.tournoi_id WHERE j.id = ?').get(joueurId);
  return r && r.club_id != null ? r.club_id : null;
}
// 17s: payload stringifié avec l URL portant le club de clubId (inchangé si clubId null/absent)
function payloadClub17s(p, clubId) {
  if (!p || p.url == null || slugClub17s(clubId) == null) return JSON.stringify(p);
  return JSON.stringify({ ...p, url: urlClub17s(p.url, clubId) });
}

// 116: icône de la notification push = icône DU CLUB (17o/17t). /icone-<slug>.png ne sert un PNG que si le club a
// une icône raster (champ icone PNG généré par le front, ou logo png/jpeg) ; sinon on met directement l icône
// générique de l app (JAMAIS de 302 ici : le fetch d icône d une notif ne suit pas forcément les redirections).
const ICONE_DATA_RE_116 = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
function urlIconeClub116(clubId) {
  if (clubId == null) return '/icon-192.png';
  const cl116 = db.prepare('SELECT slug, theme_json FROM club WHERE id = ?').get(clubId);
  if (!cl116 || !cl116.slug) return '/icon-192.png';
  let p116 = {}; try { p116 = JSON.parse(cl116.theme_json || '{}') || {}; } catch (e) { p116 = {}; }
  const ic116 = typeof p116.icone === 'string' ? p116.icone : '';
  const lg116 = typeof p116.logo === 'string' ? p116.logo : '';
  if (ICONE_DATA_RE_116.test(ic116) || lg116.startsWith('data:image/png') || lg116.startsWith('data:image/jpeg'))
    return '/icone-' + encodeURIComponent(cl116.slug) + '.png';
  return '/icon-192.png';
}
// 116: ajoute icon+badge au payload (déjà stringifié) ; payload inchangé si JSON illisible
const BASE_URL_274 = String(process.env.TPC_PUBLIC_URL || '').replace(/\/+$/, ''); // 274: base absolue du payload push si définie (certaines plateformes exigent une icône absolue dans les notifs)
function avecIcone116(payloadStr, clubId) {
  const ic116 = urlIconeClub116(clubId);
  const icAbs274 = (BASE_URL_274 && ic116.startsWith('/')) ? BASE_URL_274 + ic116 : ic116; // 274: icon/badge absolus quand TPC_PUBLIC_URL est posé
  try { const p = JSON.parse(payloadStr); p.icon = icAbs274; p.badge = icAbs274; return JSON.stringify(p); } catch (e) { return payloadStr; }
}

function subscribe(compteId, subscription, clubId) {
  if (!subscription || !subscription.endpoint || !subscription.keys) throw new Error('Subscription invalide');
  db.prepare(`INSERT INTO push_subscription (compte_id, club_id, endpoint, keys_json) VALUES (?, ?, ?, ?)
              ON CONFLICT(endpoint) DO UPDATE SET compte_id = excluded.compte_id, club_id = excluded.club_id, keys_json = excluded.keys_json`)
    .run(compteId, clubId != null ? clubId : null, subscription.endpoint, JSON.stringify(subscription.keys));
}

function unsubscribe(compteId, endpoint) {
  db.prepare('DELETE FROM push_subscription WHERE compte_id = ? AND endpoint = ?').run(compteId, endpoint);
}

// Notifie les 2 joueurs d'un match lancé (s'ils ont un compte + une subscription push)
async function notifierMatchLance(m, pseudo1, pseudo2, tableNumero, codeMatch) {
  try {
    getVapid();
    // 173: club du match calculé AVANT les requêtes d'abonnés (filtre d'opt-out push_mute par club)
    const clubIdMatch116 = clubIdDeJoueur17s(m.joueur1_id != null ? m.joueur1_id : m.joueur2_id); // 116: même club pour l'icône de la notif
    const subs = db.prepare(`
      SELECT s.endpoint, s.keys_json, COALESCE(c.lang, 'fr') AS lang FROM push_subscription s
      JOIN joueur j ON j.compte_id = s.compte_id
      JOIN compte c ON c.id = s.compte_id
      WHERE j.id IN (?, ?) AND s.compte_id IS NOT NULL
        ${MUTE_CLUB_173}
    `).all(m.joueur1_id, m.joueur2_id, clubIdMatch116);
    // + les comptes qui ont un des 2 joueurs en ami (par compte, ou par pseudo suivi sans compte)
    // (préférence "notification match d'un ami", désactivable depuis /compte.html)
    // NOT EXISTS (et pas NOT IN): un joueur anonyme a compte_id NULL, qui empoisonnerait le NOT IN
    const subsAmis = db.prepare(`
      SELECT s.endpoint, s.keys_json, COALESCE(rc.lang, 'fr') AS lang FROM push_subscription s
      JOIN ami a ON a.compte_id = s.compte_id
      JOIN compte rc ON rc.id = a.compte_id
      JOIN joueur j ON j.compte_id = a.ami_compte_id
      WHERE j.id IN (?, ?) AND s.compte_id IS NOT NULL
        AND COALESCE(rc.notif_amis_match, 1) = 1
        AND NOT EXISTS (SELECT 1 FROM joueur pj WHERE pj.id IN (?, ?) AND pj.compte_id = s.compte_id)
        ${MUTE_CLUB_173}
      GROUP BY s.endpoint
      UNION
      SELECT s.endpoint, s.keys_json, COALESCE(rc.lang, 'fr') AS lang FROM push_subscription s
      JOIN ami_pseudo ap ON ap.compte_id = s.compte_id
      JOIN compte rc ON rc.id = ap.compte_id
      JOIN joueur j ON j.pseudo = ap.pseudo COLLATE NOCASE
      WHERE j.id IN (?, ?) AND s.compte_id IS NOT NULL
        AND COALESCE(rc.notif_amis_match, 1) = 1
        AND NOT EXISTS (SELECT 1 FROM joueur pj WHERE pj.id IN (?, ?) AND pj.compte_id = s.compte_id)
        ${MUTE_CLUB_173}
      GROUP BY s.endpoint
    `).all(m.joueur1_id, m.joueur2_id, m.joueur1_id, m.joueur2_id, clubIdMatch116, m.joueur1_id, m.joueur2_id, m.joueur1_id, m.joueur2_id, clubIdMatch116);
    // payloads par langue du destinataire (compte.lang, defaut fr) : "Table" est identique fr/en
    // 17s: le club du tournoi (joueur -> tournoi -> club) dans l URL de la card
    // 173: clubIdMatch116 est calculé plus haut, avant les requêtes (filtre push_mute)
    const urlMatch17s = urlClub17s(`/match.html?id=${m.id}${m.code_acces ? '&k=' + encodeURIComponent(m.code_acces) : ''}`, clubIdMatch116); // 259: code d'accès dans le lien push
    const payloadMatch = {
      fr: JSON.stringify({
        title: '🎱 À toi de jouer !',
        body: `${pseudo1} vs ${pseudo2} — Table ${tableNumero}${codeMatch ? ' · ' + codeMatch : ''}`,
        url: urlMatch17s,
        tag: 'match-' + m.id,
      }),
      en: JSON.stringify({
        title: "🎱 You're up!",
        body: `${pseudo1} vs ${pseudo2} — Table ${tableNumero}${codeMatch ? ' · ' + codeMatch : ''}`,
        url: urlMatch17s,
        tag: 'match-' + m.id,
      }),
      es: JSON.stringify({
        title: '🎱 ¡Te toca jugar!',
        body: `${pseudo1} vs ${pseudo2} — Mesa ${tableNumero}${codeMatch ? ' · ' + codeMatch : ''}`,
        url: urlMatch17s,
        tag: 'match-' + m.id,
      }),
      it: JSON.stringify({
        title: '🎱 Tocca a te!',
        body: `${pseudo1} vs ${pseudo2} — Tavolo ${tableNumero}${codeMatch ? ' · ' + codeMatch : ''}`,
        url: urlMatch17s,
        tag: 'match-' + m.id,
      }),
      de: JSON.stringify({
        title: '🎱 Du bist dran!',
        body: `${pseudo1} vs ${pseudo2} — Tisch ${tableNumero}${codeMatch ? ' · ' + codeMatch : ''}`,
        url: urlMatch17s,
        tag: 'match-' + m.id,
      }),
    };
    const payloadAmi = {
      fr: JSON.stringify({
        title: '👥 Match d\'un ami en cours',
        body: `${pseudo1} vs ${pseudo2} — Table ${tableNumero}`,
        url: urlMatch17s,
        tag: 'ami-match-' + m.id,
      }),
      en: JSON.stringify({
        title: "👥 A friend's match is live",
        body: `${pseudo1} vs ${pseudo2} — Table ${tableNumero}`,
        url: urlMatch17s,
        tag: 'ami-match-' + m.id,
      }),
      es: JSON.stringify({
        title: '👥 Partido de un amigo en curso',
        body: `${pseudo1} vs ${pseudo2} — Mesa ${tableNumero}`,
        url: urlMatch17s,
        tag: 'ami-match-' + m.id,
      }),
      it: JSON.stringify({
        title: '👥 Partita di un amico in corso',
        body: `${pseudo1} vs ${pseudo2} — Tavolo ${tableNumero}`,
        url: urlMatch17s,
        tag: 'ami-match-' + m.id,
      }),
      de: JSON.stringify({
        title: '👥 Spiel eines Freundes läuft',
        body: `${pseudo1} vs ${pseudo2} — Tisch ${tableNumero}`,
        url: urlMatch17s,
        tag: 'ami-match-' + m.id,
      }),
    };
    for (const s of subsAmis) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, avecIcone116(payloadAmi[s.lang] || payloadAmi.fr, clubIdMatch116));
      } catch (e) {}
    }
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, avecIcone116(payloadMatch[s.lang] || payloadMatch.fr, clubIdMatch116));
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) {
          db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').run(s.endpoint); // abonnement mort
        } else {
          console.error('[PUSH] erreur envoi:', e.statusCode || e.message);
        }
      }
    }
  } catch (e) { console.error('[PUSH] notifierMatchLance:', e.message); }
}

// 17p: notifie les 2 joueurs d un match aval qui vient de devenir pret (appariement complet)
// quand le match précédent de l un des deux se termine (gagnant, perdant loser bracket, forfait ou correction).
// « ton prochain match arrive » : adversaire connu + code du match, table si déjà attribuée.
async function notifierProchainMatch17p(matchId) {
  try {
    const m = db.prepare('SELECT * FROM match WHERE id = ?').get(matchId);
    if (!m || m.etat !== 'pret' || m.joueur1_id == null || m.joueur2_id == null) return 0;
    const j1 = db.prepare('SELECT pseudo FROM joueur WHERE id = ?').get(m.joueur1_id);
    const j2 = db.prepare('SELECT pseudo FROM joueur WHERE id = ?').get(m.joueur2_id);
    if (!j1 || !j2) return 0;
    getVapid();
    const codeMatch = `${m.bracket ? m.bracket.toLowerCase() : ''}${m.tour}-${String(m.position).padStart(3, '0')}`;
    const tb = m.table_id != null ? db.prepare('SELECT numero FROM table_billard WHERE id = ?').get(m.table_id) : null;
    const tableNum = tb ? tb.numero : null;
    // 173: club du match calculé AVANT la requête d'abonnés (filtre d'opt-out push_mute par club)
    const clubIdProch116 = clubIdDeJoueur17s(m.joueur1_id != null ? m.joueur1_id : m.joueur2_id); // 116: même club pour l'icône de la notif
    const subs = db.prepare(`
      SELECT s.endpoint, s.keys_json, COALESCE(c.lang, 'fr') AS lang, j.id AS joueur_id
      FROM push_subscription s
      JOIN joueur j ON j.compte_id = s.compte_id
      JOIN compte c ON c.id = s.compte_id
      WHERE j.id IN (?, ?) AND s.compte_id IS NOT NULL
        ${MUTE_CLUB_173}
    `).all(m.joueur1_id, m.joueur2_id, clubIdProch116);
    const adversaireDe17p = {};
    adversaireDe17p[m.joueur1_id] = j2.pseudo;
    adversaireDe17p[m.joueur2_id] = j1.pseudo;
    // payloads par langue du destinataire (compte.lang, defaut fr), adversaire propre à chaque joueur
    // 173: clubIdProch116 est calculé plus haut, avant la requête d'abonnés (filtre push_mute)
    const urlProchain17s = urlClub17s(`/match.html?id=${m.id}${m.code_acces ? '&k=' + encodeURIComponent(m.code_acces) : ''}`, clubIdProch116); // 17s + 322: club dans l'URL + code k (comme le lancement) // 17s: le club du tournoi dans l URL
    const titres17p = {
      fr: '🕐 Ton prochain match arrive',
      en: "🕐 Your next match is coming up",
      es: '🕐 Tu próximo partido se acerca',
      it: '🕐 La tua prossima partita si avvicina',
      de: '🕐 Dein nächstes Match steht bevor',
    };
    const corps17p = {
      fr: (a, t) => `Tu joueras contre ${a}${t != null ? ' — Table ' + t : ''} · ${codeMatch}`,
      en: (a, t) => `You'll face ${a}${t != null ? ' — Table ' + t : ''} · ${codeMatch}`,
      es: (a, t) => `Jugarás contra ${a}${t != null ? ' — Mesa ' + t : ''} · ${codeMatch}`,
      it: (a, t) => `Giocherai contro ${a}${t != null ? ' — Tavolo ' + t : ''} · ${codeMatch}`,
      de: (a, t) => `Du spielst gegen ${a}${t != null ? ' — Tisch ' + t : ''} · ${codeMatch}`,
    };
    let n = 0;
    for (const s of subs) {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: JSON.parse(s.keys_json) },
          avecIcone116(JSON.stringify({ title: titres17p[s.lang] || titres17p.fr, body: (corps17p[s.lang] || corps17p.fr)(adversaireDe17p[s.joueur_id], tableNum), url: urlProchain17s, tag: 'prochain-' + m.id }), clubIdProch116)
        );
        n++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').run(s.endpoint); // abonnement mort
      }
    }
    return n;
  } catch (e) { console.error('[PUSH] notifierProchainMatch17p:', e.message); return 0; }
}

// Notifie l'inscription d'un compte à un tournoi aux comptes qui l'ont en ami (par compte)
// OU qui suivent son pseudo (ami_pseudo, sans compte) — compteId null = inscription anonyme par pseudo.
// et qui ont activé la préférence "notification inscription amis" (désactivable depuis /compte.html).
// clubId optionnel : seuls les abonnements du club visé reçoivent le push (multi-club).
async function notifierInscriptionAmi(compteId, pseudoAmi, tournoiNom, clubId) {
  try {
    getVapid();
    const club = clubId != null ? clubId : -1;
    const subsMap = new Map(); // dédoublonné par endpoint (un compte peut être ami ET suiveur du pseudo)
    if (compteId != null) {
      for (const s of db.prepare(`
        SELECT s.endpoint, s.keys_json, COALESCE(c.lang, 'fr') AS lang
        FROM push_subscription s
        JOIN ami a ON a.compte_id = s.compte_id
        JOIN compte c ON c.id = a.compte_id
        WHERE a.ami_compte_id = ?
          AND COALESCE(c.notif_amis_inscription, 1) = 1
          AND s.compte_id IS NOT NULL
          AND (s.club_id IS NULL OR s.club_id = ?)
          ${MUTE_CLUB_173}
      `).all(compteId, club, club)) subsMap.set(s.endpoint, s);
    }
    for (const s of db.prepare(`
      SELECT s.endpoint, s.keys_json, COALESCE(c.lang, 'fr') AS lang
      FROM push_subscription s
      JOIN ami_pseudo ap ON ap.compte_id = s.compte_id
      JOIN compte c ON c.id = ap.compte_id
      WHERE ap.pseudo = ? COLLATE NOCASE
        AND COALESCE(c.notif_amis_inscription, 1) = 1
        AND s.compte_id IS NOT NULL
        AND (s.club_id IS NULL OR s.club_id = ?)
        ${MUTE_CLUB_173}
    `).all(pseudoAmi, club, club)) subsMap.set(s.endpoint, s);
    const subs = [...subsMap.values()];
    const urlTournoi17s = urlClub17s('/tournoi.html', clubId != null ? clubId : null); // 17s: le club visé dans l URL
    // payloads bilingues selon la langue du compte destinataire (compte.lang, defaut fr)
    const payloads = {
      fr: JSON.stringify({
        title: '👥 Un ami s\'est inscrit',
        body: `${pseudoAmi} vient de s'inscrire au tournoi « ${tournoiNom} »`,
        url: urlTournoi17s,
        tag: 'ami-inscription-' + (compteId != null ? compteId : 'p-' + String(pseudoAmi).toLowerCase()),
      }),
      en: JSON.stringify({
        title: '👥 A friend signed up',
        body: `${pseudoAmi} just signed up for the tournament "${tournoiNom}"`,
        url: urlTournoi17s,
        tag: 'ami-inscription-' + (compteId != null ? compteId : 'p-' + String(pseudoAmi).toLowerCase()),
      }),
      es: JSON.stringify({
        title: '👥 Un amigo se ha inscrito',
        body: `${pseudoAmi} acaba de inscribirse en el torneo « ${tournoiNom} »`,
        url: urlTournoi17s,
        tag: 'ami-inscription-' + (compteId != null ? compteId : 'p-' + String(pseudoAmi).toLowerCase()),
      }),
      it: JSON.stringify({
        title: '👥 Un amico si è iscritto',
        body: `${pseudoAmi} si è appena iscritto al torneo « ${tournoiNom} »`,
        url: urlTournoi17s,
        tag: 'ami-inscription-' + (compteId != null ? compteId : 'p-' + String(pseudoAmi).toLowerCase()),
      }),
      de: JSON.stringify({
        title: '👥 Ein Freund hat sich eingeschrieben',
        body: `${pseudoAmi} hat sich gerade für das Turnier « ${tournoiNom} » eingeschrieben`,
        url: urlTournoi17s,
        tag: 'ami-inscription-' + (compteId != null ? compteId : 'p-' + String(pseudoAmi).toLowerCase()),
      }),
    };
    let n = 0;
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, avecIcone116(payloads[s.lang] || payloads.fr, clubId));
        n++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) {
          db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').run(s.endpoint); // abonnement mort
        }
      }
    }
    return n;
  } catch (e) { console.error('[PUSH] notifierInscriptionAmi:', e.message); return 0; }
}

// Notifie les comptes abonnés (ex: nouveau tournoi -> inscriptions ouvertes).
// clubId optionnel: si fourni, seuls les abonnements du club visé reçoivent le push (multi-club).
async function envoyerTous(payloadObj, clubId, autres) {
  try {
    getVapid();
    const subs = clubId != null
      ? db.prepare(`SELECT s.endpoint, s.keys_json, COALESCE(c.lang, ?) AS lang FROM push_subscription s LEFT JOIN compte c ON c.id = s.compte_id WHERE s.compte_id IS NOT NULL AND s.club_id = ? ${MUTE_CLUB_173}`).all('fr', clubId, clubId)
      : db.prepare('SELECT s.endpoint, s.keys_json, COALESCE(c.lang, ?) AS lang FROM push_subscription s LEFT JOIN compte c ON c.id = s.compte_id WHERE s.compte_id IS NOT NULL').all('fr');
    const payload = payloadClub17s(payloadObj, clubId); // 17s: le club visé dans l URL du payload
    // versions traduites par langue du destinataire (compte.lang) ; autres = { en: {...}, es: {...}, ... }
    // (compat: un 3e arg payload simple avec .title = version "en" seule, comme avant)
    const traduits = {};
    if (autres) {
      if (autres.title != null) traduits.en = payloadClub17s(autres, clubId); // 17s: versions traduites aussi
      else for (const l of ['en', 'es', 'it', 'de']) if (autres[l]) traduits[l] = payloadClub17s(autres[l], clubId);
    }
    let n = 0;
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, avecIcone116(traduits[s.lang] || payload, clubId));
        n++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) {
          db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').run(s.endpoint); // abonnement mort
        }
      }
    }
    return n;
  } catch (e) { console.error('[PUSH] envoyerTous:', e.message); return 0; }
}

// 82. Alertes table de marque : push ciblés aux ADMINS d'un club (compte role admin/super_admin,
// ou compte_club role 'admin' sur CE club) ayant un abonnement push sur ce club.
async function envoyerAdminsClub(payloadObj, clubId, autres) {
  try {
    getVapid();
    const subs = clubId != null
      ? db.prepare(`
          SELECT DISTINCT s.endpoint, s.keys_json, COALESCE(c.lang, 'fr') AS lang
          FROM push_subscription s
          JOIN compte c ON c.id = s.compte_id
          WHERE s.compte_id IS NOT NULL AND s.club_id = ?
            AND (c.role IN ('admin', 'super_admin')
                 OR EXISTS (SELECT 1 FROM compte_club cc WHERE cc.compte_id = c.id AND cc.club_id = s.club_id AND cc.role = 'admin'))
            ${MUTE_CLUB_173}
        `).all(clubId, clubId)
      : db.prepare(`
          SELECT DISTINCT s.endpoint, s.keys_json, COALESCE(c.lang, 'fr') AS lang
          FROM push_subscription s
          JOIN compte c ON c.id = s.compte_id
          WHERE s.compte_id IS NOT NULL
            AND (c.role IN ('admin', 'super_admin')
                 OR EXISTS (SELECT 1 FROM compte_club cc WHERE cc.compte_id = c.id AND cc.role = 'admin'))
        `).all();
    const payload = payloadClub17s(payloadObj, clubId);
    const traduits = {};
    if (autres) {
      if (autres.title != null) traduits.en = payloadClub17s(autres, clubId);
      else for (const l of ['en', 'es', 'it', 'de']) if (autres[l]) traduits[l] = payloadClub17s(autres[l], clubId);
    }
    let n = 0;
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, avecIcone116(traduits[s.lang] || payload, clubId));
        n++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) {
          db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').run(s.endpoint);
        }
      }
    }
    return n;
  } catch (e) { console.error('[PUSH] envoyerAdminsClub:', e.message); return 0; }
}

function pushRoutes306({ vueMatch }) { // 306: Router factory (app -> router), chemins complets conservés
  const router = express.Router();
  router.get('/api/push/vapid-public', (req, res) => res.json({ publicKey: publicKey() }));
  router.post('/api/push/subscribe', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    try {
      // 173 (ROADMAP 170): club_id === null explicite = abonnement "TOUS mes clubs" (club_id NULL en base) ;
      // sinon le club courant (rebind de l'endpoint sur ce club, comme avant)
      const clubId173 = req.body && req.body.club_id === null ? null : (req.club ? req.club.id : null);
      subscribe(req.compte.id, req.body.subscription, clubId173);
    } catch (e) { return res.status(400).json({ error: e.message }); }
    res.json({ ok: true });
  });
  router.post('/api/push/unsubscribe', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    unsubscribe(req.compte.id, String(req.body.endpoint || ''));
    res.json({ ok: true });
  });
  return router;
}

// --- tests manuels de push (sans tournoi) ---
async function envoyerTest(compteId, langHint) {
  getVapid();
  const subs = db.prepare('SELECT endpoint, keys_json, club_id FROM push_subscription WHERE compte_id = ?').all(compteId);
  // langue stockee sur le compte prioritaire, repli sur l en-tete X-Lang de la requete
  const c = db.prepare('SELECT COALESCE(lang, ?) AS lang FROM compte WHERE id = ?').get(['en', 'es', 'it', 'de'].includes(langHint) ? langHint : 'fr', compteId);
  const payloadsTest = {
    fr: { title: '🔔 Test de notification', body: 'Si tu vois ça, le push marche !', url: '/parametres.html', tag: 'test-' + Date.now() },
    en: { title: '🔔 Notification test', body: 'If you can see this, push works!', url: '/parametres.html', tag: 'test-' + Date.now() },
    es: { title: '🔔 Notificación de prueba', body: 'Si ves esto, ¡el push funciona!', url: '/parametres.html', tag: 'test-' + Date.now() },
    it: { title: '🔔 Notifica di prova', body: 'Se vedi questo, il push funziona!', url: '/parametres.html', tag: 'test-' + Date.now() },
    de: { title: '🔔 Testbenachrichtigung', body: 'Wenn du das siehst, funktioniert Push!', url: '/parametres.html', tag: 'test-' + Date.now() },
  };
  let n = 0;
  for (const s of subs) { // 17s: URL portant le club de CETTE souscription (inchangée si sans club)
    const p17s = payloadsTest[c.lang] || payloadsTest.fr;
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, avecIcone116(JSON.stringify(s.club_id != null ? { ...p17s, url: urlClub17s(p17s.url, s.club_id) } : p17s), s.club_id)); n++; } catch (e) { if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').run(s.endpoint); } }
  return { envoyes: n, subs: subs.length };
}
// simule le push "match d'un ami" pour un joueur donné (envoie à tous les comptes qui l'ont en ami ou suivent son pseudo)
async function envoyerTestAmi(joueurId) {
  getVapid();
  const j = db.prepare('SELECT id, pseudo FROM joueur WHERE id = ?').get(joueurId);
  if (!j) return { error: 'joueur introuvable' };
  const subs = db.prepare(`
    SELECT s.endpoint, s.keys_json, COALESCE(c.lang, 'fr') AS lang FROM push_subscription s
    JOIN ami a ON a.compte_id = s.compte_id
    JOIN compte c ON c.id = s.compte_id
    JOIN joueur j ON j.compte_id = a.ami_compte_id
    WHERE j.id = ? AND s.compte_id IS NOT NULL
    UNION
    SELECT s.endpoint, s.keys_json, COALESCE(c.lang, 'fr') AS lang FROM push_subscription s
    JOIN ami_pseudo ap ON ap.compte_id = s.compte_id
    JOIN compte c ON c.id = s.compte_id
    JOIN joueur j ON j.pseudo = ap.pseudo COLLATE NOCASE
    WHERE j.id = ? AND s.compte_id IS NOT NULL
  `).all(joueurId, joueurId);
  // payloads bilingues selon la langue du destinataire (compte.lang, defaut fr)
  const clubIdAmiT116 = clubIdDeJoueur17s(joueurId); // 116: même club pour l icône de la notif
  const urlAccueil17s = urlClub17s('/', clubIdAmiT116); // 17s: le club du joueur dans l URL
  const payloadsAmiTest = {
    fr: JSON.stringify({ title: "👥 Match d'un ami en cours (TEST)", body: `${j.pseudo} est en match — ceci est une notification de test`, url: urlAccueil17s, tag: 'test-ami-' + Date.now() }),
    en: JSON.stringify({ title: "👥 A friend's match is live (TEST)", body: `${j.pseudo} is playing — this is a test notification`, url: urlAccueil17s, tag: 'test-ami-' + Date.now() }),
    es: JSON.stringify({ title: "👥 Partido de un amigo en curso (TEST)", body: `${j.pseudo} está jugando — esto es una notificación de prueba`, url: urlAccueil17s, tag: 'test-ami-' + Date.now() }),
    it: JSON.stringify({ title: "👥 Partita di un amico in corso (TEST)", body: `${j.pseudo} sta giocando — questa è una notifica di prova`, url: urlAccueil17s, tag: 'test-ami-' + Date.now() }),
    de: JSON.stringify({ title: "👥 Spiel eines Freundes läuft (TEST)", body: `${j.pseudo} spielt gerade — dies ist eine Testbenachrichtigung`, url: urlAccueil17s, tag: 'test-ami-' + Date.now() }),
  };
  let n = 0;
  for (const s of subs) { try { await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, avecIcone116(payloadsAmiTest[s.lang] || payloadsAmiTest.fr, clubIdAmiT116)); n++; } catch (e) { if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').run(s.endpoint); } }
  return { envoyes: n, ami_de: j.pseudo };
}

// Rappel de paiement : push au compte d'un inscrit NON payé (bouton « Rappel paiement » de la table de marque)
async function notifierRappelPaiement(compteId, tournoiNom, tournoiId, clubId) {
  try {
    getVapid();
    const club = clubId != null ? clubId : -1;
    const subs = db.prepare(`
      SELECT s.endpoint, s.keys_json, COALESCE(c.lang, 'fr') AS lang
      FROM push_subscription s JOIN compte c ON c.id = s.compte_id
      WHERE s.compte_id = ? AND (s.club_id IS NULL OR s.club_id = ?)
      ${MUTE_CLUB_173}
    `).all(compteId, club, club);
    const payloads = {
      fr: JSON.stringify({ title: '🔔 Rappel de paiement', body: `Ton inscription au tournoi « ${tournoiNom} » n'est pas encore payée`, url: '/tournoi.html', tag: 'rappel-paiement-' + tournoiId }),
      en: JSON.stringify({ title: '🔔 Payment reminder', body: `Your entry for the tournament "${tournoiNom}" is not paid yet`, url: '/tournoi.html', tag: 'rappel-paiement-' + tournoiId }),
      es: JSON.stringify({ title: '🔔 Recordatorio de pago', body: `Tu inscripción al torneo « ${tournoiNom} » aún no está pagada`, url: '/tournoi.html', tag: 'rappel-paiement-' + tournoiId }),
      it: JSON.stringify({ title: '🔔 Sollecito di pagamento', body: `La tua iscrizione al torneo « ${tournoiNom} » non è ancora pagata`, url: '/tournoi.html', tag: 'rappel-paiement-' + tournoiId }),
      de: JSON.stringify({ title: '🔔 Zahlungserinnerung', body: `Deine Anmeldung zum Turnier « ${tournoiNom} » ist noch nicht bezahlt`, url: '/tournoi.html', tag: 'rappel-paiement-' + tournoiId }),
    };
    let n = 0;
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, avecIcone116(payloads[s.lang] || payloads.fr, club));
        n++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').run(s.endpoint); // abonnement mort
      }
    }
    return n;
  } catch (e) { console.error('[PUSH] notifierRappelPaiement:', e.message); return 0; }
}

// 190: push à l'auteur d'une annonce « disponible pour jouer » quand quelqu'un accepte
async function notifierDispoPrise(compteId, prisPar, clubId, pseudoAuteur, debut, fin) {
  try {
    getVapid();
    const club = clubId != null ? clubId : -1;
    const subs = db.prepare(`
      SELECT s.endpoint, s.keys_json, COALESCE(c.lang, 'fr') AS lang
      FROM push_subscription s JOIN compte c ON c.id = s.compte_id
      WHERE s.compte_id = ? AND (s.club_id IS NULL OR s.club_id = ?)
      ${MUTE_CLUB_173}
    `).all(compteId, club, club);
    const url190 = urlClub17s('/', club);
    const payloads = {
      fr: JSON.stringify({ title: '🎯 Quelqu’un accepte de jouer avec toi', body: `${prisPar} a accepté ton annonce de ${pseudoAuteur} (${debut} → ${fin})`, url: url190, tag: 'dispo-prise-' + compteId }),
      en: JSON.stringify({ title: '🎯 Someone accepted to play with you', body: `${prisPar} accepted your announcement from ${pseudoAuteur} (${debut} → ${fin})`, url: url190, tag: 'dispo-prise-' + compteId }),
      es: JSON.stringify({ title: '🎯 Alguien acepta jugar contigo', body: `${prisPar} aceptó tu anuncio de ${pseudoAuteur} (${debut} → ${fin})`, url: url190, tag: 'dispo-prise-' + compteId }),
      it: JSON.stringify({ title: '🎯 Qualcuno accetta di giocare con te', body: `${prisPar} ha accettato il tuo annuncio di ${pseudoAuteur} (${debut} → ${fin})`, url: url190, tag: 'dispo-prise-' + compteId }),
      de: JSON.stringify({ title: '🎯 Jemand nimmt dein Spielangebot an', body: `${prisPar} hat deine Anzeige von ${pseudoAuteur} angenommen (${debut} → ${fin})`, url: url190, tag: 'dispo-prise-' + compteId }),
    };
    let n = 0;
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, avecIcone116(payloads[s.lang] || payloads.fr, club));
        n++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').run(s.endpoint);
      }
    }
    return n;
  } catch (e) { console.error('[PUSH] notifierDispoPrise:', e.message); return 0; }
}
// 194: push au joueur encouragé dans le fil du tournoi (« Allez Seb ! 👏 »)
async function notifierEncourage194(compteId, auteur, texte, clubId) {
  try {
    getVapid();
    const club = clubId != null ? clubId : -1;
    const subs = db.prepare(`
      SELECT s.endpoint, s.keys_json, COALESCE(c.lang, 'fr') AS lang
      FROM push_subscription s JOIN compte c ON c.id = s.compte_id
      WHERE s.compte_id = ? AND (s.club_id IS NULL OR s.club_id = ?)
      ${MUTE_CLUB_173}
    `).all(compteId, club, club);
    const url194 = urlClub17s('/', club);
    const payloads = {
      fr: JSON.stringify({ title: '👏 On t’encourage !', body: `${auteur} : « ${texte} »`, url: url194, tag: 'fil-encourage-' + compteId }),
      en: JSON.stringify({ title: '👏 Cheering for you!', body: `${auteur}: "${texte}"`, url: url194, tag: 'fil-encourage-' + compteId }),
      es: JSON.stringify({ title: '👏 ¡Te animan!', body: `${auteur}: « ${texte} »`, url: url194, tag: 'fil-encourage-' + compteId }),
      it: JSON.stringify({ title: '👏 Ti fanno il tifo!', body: `${auteur}: « ${texte} »`, url: url194, tag: 'fil-encourage-' + compteId }),
      de: JSON.stringify({ title: '👏 Man feuert dich an!', body: `${auteur}: „${texte}“`, url: url194, tag: 'fil-encourage-' + compteId }),
    };
    let n = 0;
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, avecIcone116(payloads[s.lang] || payloads.fr, club));
        n++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').run(s.endpoint);
      }
    }
    return n;
  } catch (e) { console.error('[PUSH] notifierEncourage194:', e.message); return 0; }
}
// 203 (ROADMAP 102): push « la veille » aux inscrits (compte + rsvp != 'absent') d'un tournoi à moins de 24 h
async function notifierRsvpVeille203(compteId, tournoiNom, tournoiId, dateH, lieu, clubId) {
  try {
    getVapid();
    const club = clubId != null ? clubId : -1;
    const subs = db.prepare(`
      SELECT s.endpoint, s.keys_json, COALESCE(c.lang, 'fr') AS lang
      FROM push_subscription s JOIN compte c ON c.id = s.compte_id
      WHERE s.compte_id = ? AND (s.club_id IS NULL OR s.club_id = ?)
      ${MUTE_CLUB_173}
    `).all(compteId, club, club);
    const url203 = urlClub17s('/', club);
    const ou203 = lieu ? ` · ${lieu}` : '';
    const payloads = {
      fr: JSON.stringify({ title: `⏰ Demain : ${tournoiNom}`, body: `Le tournoi « ${tournoiNom} » est demain à ${dateH}${ou203}`, url: url203, tag: 'rappel-veille-' + tournoiId }),
      en: JSON.stringify({ title: `⏰ Tomorrow: ${tournoiNom}`, body: `The tournament "${tournoiNom}" is tomorrow at ${dateH}${ou203}`, url: url203, tag: 'rappel-veille-' + tournoiId }),
      es: JSON.stringify({ title: `⏰ Mañana: ${tournoiNom}`, body: `El torneo « ${tournoiNom} » es mañana a las ${dateH}${ou203}`, url: url203, tag: 'rappel-veille-' + tournoiId }),
      it: JSON.stringify({ title: `⏰ Domani: ${tournoiNom}`, body: `Il torneo « ${tournoiNom} » è domani alle ${dateH}${ou203}`, url: url203, tag: 'rappel-veille-' + tournoiId }), // 258: typo torneoId -> tournoiId (trouvé par la série chaos)
      de: JSON.stringify({ title: `⏰ Morgen: ${tournoiNom}`, body: `Das Turnier „${tournoiNom}“ ist morgen um ${dateH}${ou203}`, url: url203, tag: 'rappel-veille-' + tournoiId }),
    };
    let n = 0;
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, avecIcone116(payloads[s.lang] || payloads.fr, club));
        n++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').run(s.endpoint); // abonnement mort
      }
    }
    return n;
  } catch (e) { console.error('[PUSH] notifierRsvpVeille203:', e.message); return 0; }
}

// 204 (ROADMAP #8/#131): push au joueur dont la préinscription est validée ('validee') ou promu de la liste d'attente ('promue')
async function notifierStatutInscription204(compteId, tournoiNom, tournoiId, statut, clubId) {
  try {
    getVapid();
    const club = clubId != null ? clubId : -1;
    const subs = db.prepare(`
      SELECT s.endpoint, s.keys_json, COALESCE(c.lang, 'fr') AS lang
      FROM push_subscription s JOIN compte c ON c.id = s.compte_id
      WHERE s.compte_id = ? AND (s.club_id IS NULL OR s.club_id = ?)
      ${MUTE_CLUB_173}
    `).all(compteId, club, club);
    const url204 = urlClub17s('/', club);
    const promue204 = statut === 'promue';
    const p204 = (title, body) => JSON.stringify({ title, body, url: url204, tag: 'statut-insc-' + tournoiId + '-' + compteId });
    const payloads = {
      fr: p204(promue204 ? `🎉 Place obtenue — ${tournoiNom}` : `✅ Inscription validée — ${tournoiNom}`, promue204 ? `Tu passes de la liste d'attente au tournoi « ${tournoiNom} »` : `Ta préinscription au tournoi « ${tournoiNom} » est validée par le club`),
      en: p204(promue204 ? `🎉 Spot secured — ${tournoiNom}` : `✅ Entry approved — ${tournoiNom}`, promue204 ? `You moved from the waiting list into the tournament "${tournoiNom}"` : `Your pre-entry for the tournament "${tournoiNom}" has been approved by the club`),
      es: p204(promue204 ? `🎉 Plaza conseguida — ${tournoiNom}` : `✅ Inscripción validada — ${tournoiNom}`, promue204 ? `Pasas de la lista de espera al torneo « ${tournoiNom} »` : `Tu preinscripción al torneo « ${tournoiNom} » ha sido validada por el club`),
      it: p204(promue204 ? `🎉 Posto ottenuto — ${tournoiNom}` : `✅ Iscrizione convalidata — ${tournoiNom}`, promue204 ? `Passi dalla lista d'attesa al torneo « ${tournoiNom} »` : `La tua pre-iscrizione al torneo « ${tournoiNom} » è stata convalidata dal club`),
      de: p204(promue204 ? `🎉 Platz erhalten — ${tournoiNom}` : `✅ Anmeldung bestätigt — ${tournoiNom}`, promue204 ? `Du rückst von der Warteliste in das Turnier „${tournoiNom}“ auf` : `Deine Vorabanmeldung für das Turnier „${tournoiNom}“ wurde vom Club bestätigt`),
    };
    let n = 0;
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, avecIcone116(payloads[s.lang] || payloads.fr, club));
        n++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').run(s.endpoint); // abonnement mort
      }
    }
    return n;
  } catch (e) { console.error('[PUSH] notifierStatutInscription204:', e.message); return 0; }
}

// 205 (ROADMAP 135): push à l'auteur d'un signalement quand l'équipe du club l'a traité (résolu / rejeté)
async function notifierSignalementTraite205(compteId, tournoiId, statut, motif, clubId) {
  try {
    getVapid();
    const club = clubId != null ? clubId : -1;
    const subs = db.prepare(`
      SELECT s.endpoint, s.keys_json, COALESCE(c.lang, 'fr') AS lang
      FROM push_subscription s JOIN compte c ON c.id = s.compte_id
      WHERE s.compte_id = ? AND (s.club_id IS NULL OR s.club_id = ?)
      ${MUTE_CLUB_173}
    `).all(compteId, club, club);
    const url205 = urlClub17s('/', club);
    const res205 = statut === 'resolu';
    const p205 = (title, body) => JSON.stringify({ title, body, url: url205, tag: 'signalement-traite-' + tournoiId + '-' + compteId });
    const m205 = (motif || '').slice(0, 80);
    const payloads = {
      fr: p205(res205 ? '✅ Ton signalement a été résolu' : '❌ Ton signalement a été rejeté', m205),
      en: p205(res205 ? '✅ Your report has been resolved' : '❌ Your report was dismissed', m205),
      es: p205(res205 ? '✅ Tu denuncia ha sido resuelta' : '❌ Tu denuncia ha sido descartada', m205),
      it: p205(res205 ? '✅ La tua segnalazione è stata risolta' : '❌ La tua segnalazione è stata respinta', m205),
      de: p205(res205 ? '✅ Deine Meldung wurde bearbeitet' : '❌ Deine Meldung wurde verworfen', m205),
    };
    let n = 0;
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, avecIcone116(payloads[s.lang] || payloads.fr, club));
        n++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').run(s.endpoint); // abonnement mort
      }
    }
    return n;
  } catch (e) { console.error('[PUSH] notifierSignalementTraite205:', e.message); return 0; }
}


// 216: défi reçu (push au joueur défié)
async function notifierDefiRecu216(compteId, createurPseudo, manches, defiId, clubId) {
  try {
    getVapid();
    const club = clubId != null ? clubId : -1;
    const subs = db.prepare(`
      SELECT s.endpoint, s.keys_json, COALESCE(c.lang, 'fr') AS lang
      FROM push_subscription s JOIN compte c ON c.id = s.compte_id
      WHERE s.compte_id = ?
    `).all(compteId); // 217: notification plateforme (toutes les subs du compte)
    const url216 = urlClub17s('/mes-matchs.html', club);
    const p216 = (title, body) => JSON.stringify({ title, body, url: url216, tag: 'defi-recu-216-' + defiId });
    const cp = String(createurPseudo || '?').slice(0, 40);
    const payloads = {
      fr: p216('⚔️ ' + cp + ' te défie !', 'Race to ' + manches + ' — accepte ou refuse dans « Mes matchs ».'),
      en: p216('⚔️ ' + cp + ' challenges you!', 'Race to ' + manches + ' — accept or decline in « My matches ».'),
      es: p216('⚔️ ' + cp + ' te desafía!', 'Race to ' + manches + ' — acepta o rechaza en « Mis partidos ».'),
      it: p216('⚔️ ' + cp + ' ti sfida!', 'Race to ' + manches + ' — accetta o rifiuta in « I miei match ».'),
      de: p216('⚔️ ' + cp + ' fordert dich heraus!', 'Race to ' + manches + ' — annehmen oder ablehnen unter « Meine Matches ».'),
    };
    let n = 0;
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, avecIcone116(payloads[s.lang] || payloads.fr, club));
        n++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').run(s.endpoint);
      }
    }
    return n;
  } catch (e) { console.error('[PUSH] notifierDefiRecu216:', e.message); return 0; }
}

// 216: réponse à un défi (accepte / refuse / annule) -> push au créateur
async function notifierDefiStatut216(compteId, statut, ciblePseudo, manches, defiId, clubId) {
  try {
    getVapid();
    const club = clubId != null ? clubId : -1;
    const subs = db.prepare(`
      SELECT s.endpoint, s.keys_json, COALESCE(c.lang, 'fr') AS lang
      FROM push_subscription s JOIN compte c ON c.id = s.compte_id
      WHERE s.compte_id = ?
    `).all(compteId); // 217: notification plateforme (toutes les subs du compte)
    const url216 = urlClub17s('/mes-matchs.html', club);
    const p216 = (title, body) => JSON.stringify({ title, body, url: url216, tag: 'defi-statut-216-' + defiId + '-' + statut });
    const cp = String(ciblePseudo || '?').slice(0, 40);
    const ok216 = statut === 'accepte';
    const payloads = {
      fr: p216(ok216 ? '✅ Défi accepté par ' + cp : '❌ Défi ' + (statut === 'refuse' ? 'refusé' : 'annulé') + ' par ' + cp, ok216 ? 'Race to ' + manches + ' — le match amical est créé, à la table !' : 'Race to ' + manches + '.'),
      en: p216(ok216 ? '✅ Challenge accepted by ' + cp : '❌ Challenge ' + (statut === 'refuse' ? 'declined' : 'cancelled') + ' by ' + cp, ok216 ? 'Race to ' + manches + ' — friendly match created, to the table!' : 'Race to ' + manches + '.'),
      es: p216(ok216 ? '✅ Desafío aceptado por ' + cp : '❌ Desafío ' + (statut === 'refuse' ? 'rechazado' : 'anulado') + ' por ' + cp, ok216 ? 'Race to ' + manches + ' — partido amistoso creado.' : 'Race to ' + manches + '.'),
      it: p216(ok216 ? '✅ Sfida accettata da ' + cp : '❌ Sfida ' + (statut === 'refuse' ? 'rifiutata' : 'annullata') + ' da ' + cp, ok216 ? 'Race to ' + manches + ' — match amichevole creato.' : 'Race to ' + manches + '.'),
      de: p216(ok216 ? '✅ Herausforderung angenommen von ' + cp : '❌ Herausforderung ' + (statut === 'refuse' ? 'abgelehnt' : 'annulliert') + ' von ' + cp, ok216 ? 'Race to ' + manches + ' — Freundschaftsmatch erstellt.' : 'Race to ' + manches + '.'),
    };
    let n = 0;
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, avecIcone116(payloads[s.lang] || payloads.fr, club));
        n++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').run(s.endpoint);
      }
    }
    return n;
  } catch (e) { console.error('[PUSH] notifierDefiStatut216:', e.message); return 0; }
}

module.exports = { pushRoutes306, notifierMatchLance, notifierProchainMatch17p, notifierInscriptionAmi, publicKey, envoyerTest, envoyerTestAmi, envoyerTous, envoyerAdminsClub, notifierRappelPaiement, notifierDispoPrise, notifierEncourage194, notifierRsvpVeille203, notifierStatutInscription204, notifierSignalementTraite205, notifierDefiRecu216, notifierDefiStatut216 };
