// 308. Middlewares d'authentification extraits de server.js — AUCUN changement fonctionnel.
// session compte (admin/super_admin), rôles de club (compte_club), PIN global/club + anti brute-force,
// rate-limit public 256. server.js instancie la factory et destructure les mêmes noms :
//   const { ... } = require('./middleware/auth')({ db, getSetting });
const crypto = require('crypto');

module.exports = function authMiddleware308({ db, getSetting }) {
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
  function estAdminSession(req) { return !!(req.compte && (req.compte.role === 'admin' || req.compte.role === 'super_admin')); }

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

  // audit toujours rattaché au club de la requête
  // pseudo du compte admin à l'origine d'une action (session admin), null si auth par code PIN ou action auto
  function auteurAdmin(req) { return (req && req.compte && (estAdminSession(req) || roleClubSession(req))) ? req.compte.pseudo : null; }

  // ---------- Multi-club: gestion des clubs (réservé admin global/super-admin pour l'instant) ----------
  // super-admin uniquement (code global OU session admin globale): liste complète et création des clubs.
  // un compte de club (admin comme operateur) ou le seul PIN d'un club ne doivent pas gérer les clubs.
  function requireSuperAdmin(req, res, next) {
    if (superAdminSoumis(req)) return next();
    return res.status(403).json({ error: 'Gestion des clubs réservée au super-admin (code global ou compte admin global)' });
  }

  function hashPin(p) { return crypto.createHash('sha256').update(String(p)).digest('hex'); }

  // le PIN global (settings) ou une session admin = niveau super-admin ; le seul PIN d'un club ne l'est pas
  function superAdminSoumis(req) {
    const gh = getSetting('admin_pin_hash');
    return estAdminSession(req) || [req.headers['x-admin-pin'], req.body && req.body.pin, req.body && req.body.confirm_pin]
      .some(x => x != null && hashPin(x) === gh);
  }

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

  return { pinAttempts, publicRate256, ipClient, ratePublic256, pinBloque, pinEchec, verifierPinAdmin, estAdminSession, roleClubSession, requireAdmin, requireConfirmPin, auteurAdmin, requireSuperAdmin, hashPin, superAdminSoumis, requireRoleClub };
};
