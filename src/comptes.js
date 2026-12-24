// Comptes joueurs : pseudo + email + mot de passe (scrypt), sessions cookie, réinit par mail (Resend)
const crypto = require('crypto');
const express = require('express'); // 304: compteRoutes304 retourne un express.Router()
const { db, logAudit, clubParDefaut, quotasClub } = require('./db');
const logAuditC = (req, ...a) => logAudit(...a, req && req.club ? req.club.id : undefined);

const SESSION_COOKIE = 'ebpc_session';
const SESSION_JOURS = 30;
const RESET_VALIDITE_H = 1; // 1h

// ---------- mdp (scrypt natif, pas de dep externe) ----------
function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}
function nouveauSalt() { return crypto.randomBytes(16).toString('hex'); }
function verifierPassword(password, salt, hash) {
  const h = hashPassword(password, salt);
  const a = Buffer.from(h, 'hex'), b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function hashToken(token) { return crypto.createHash('sha256').update(token).digest('hex'); }

// ---------- mail (Resend si RESEND_API_KEY, sinon log) ----------
async function envoyerMail({ to, subject, text, html }) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM || 'Pink City Billard <no-reply@ebpc-tournoi.fly.dev>';
  if (!key) {
    console.log(`[MAIL dev - RESEND_API_KEY absent] to=${to} subject=${subject}\n${text}`);
    return { dev: true };
  }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, text, html }),
  });
  if (!r.ok) throw new Error('Resend: ' + (await r.text()).slice(0, 200));
  return { ok: true };
}

// ---------- rate limit basique en mémoire ----------
const rl = new Map();
// IP réelle derrière un proxy (Fly/Render): x-forwarded-for en premier, sinon req.ip = IP du proxy
// (sinon tous les clients partageraient la même clé de rate-limit)
function ipClient(req) {
  const xf = req.headers['x-forwarded-for'];
  return (xf ? String(xf).split(',')[0].trim() : '') || req.ip || 'local';
}
function rateLimit(cle, max, fenetreMs) {
  const now = Date.now();
  const arr = (rl.get(cle) || []).filter(t => now - t < fenetreMs);
  if (arr.length >= max) return false;
  arr.push(now);
  rl.set(cle, arr);
  return true;
}

// ---------- helpers ----------
function comptePublic(c) { return c ? { id: c.id, pseudo: c.pseudo, email: c.email || null, role: c.role || 'user', elo: typeof c.elo === 'number' ? c.elo : 1200 } : null; } // 201: ELO all-time exposé (classement public)
function parseCookies(req) {
  const out = {};
  const h = req.headers.cookie || '';
  for (const part of h.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function setSessionCookie(res, token, jours) {
  const maxAge = jours * 24 * 3600;
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`);
}
function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

function creerSession(compteId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_JOURS * 24 * 3600 * 1000).toISOString();
  db.prepare('INSERT INTO session (token_hash, compte_id, expires) VALUES (?, ?, ?)').run(hashToken(token), compteId, expires);
  // ménage
  db.prepare(`DELETE FROM session WHERE expires < datetime('now')`).run();
  return token;
}

function compteDepuisReq(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const row = db.prepare(`
    SELECT c.id, c.pseudo, c.email, c.role, c.club_id, c.actif, c.elo, s.expires FROM session s JOIN compte c ON c.id = s.compte_id
    WHERE s.token_hash = ? AND s.expires > datetime('now')
  `).get(hashToken(token));
  if (row && !row.actif) return null; // 37. modération: compte suspendu -> la session ne vaut plus rien
  return row || null;
}

function middlewareSession(req, res, next) {
  req.compte = compteDepuisReq(req);
  next();
}

function validerPseudo(p) {
  return typeof p === 'string' && /^[\p{L}\p{N}_\-]{2,24}$/u.test(p.trim());
}
function validerEmail(e) {
  return typeof e === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim()) && e.length <= 190;
}
function validerPassword(p) {
  return typeof p === 'string' && p.length >= 4 && p.length <= 128;
}

// ---------- routes ----------

// Rattache les joueurs anonymes du tournoi actif au même pseudo -> compte (création de compte ou connexion)
function rattacherJoueursAnonymes(compteId, pseudo, clubId) {
  // rattache les joueurs anonymes de ce pseudo SUR LES TOURNOIS DU CLUB du compte (17f: isolation stricte,
  // un pseudo peut exister comme joueur ou compte dans un autre club sans jamais être touché ici)
  db.prepare(`UPDATE joueur SET compte_id = ? WHERE pseudo = ? COLLATE NOCASE AND compte_id IS NULL
              AND tournoi_id IN (SELECT id FROM tournoi WHERE club_id = ?)`).run(compteId, pseudo, clubId);
}

function compteRoutes304({ baseUrl, tournoiActif, tournoiInscription19c, majEtBroadcast, vueMatch }) {
  const router = express.Router();
  // inscription compte
  router.post('/api/compte/inscription', (req, res) => {
    const ip = ipClient(req);
    if (!rateLimit('insc:' + ip, 5, 10 * 60 * 1000)) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' });
    const pseudo = String(req.body.pseudo || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = req.body.password;
    if (!validerPseudo(pseudo)) return res.status(400).json({ error: 'Pseudo invalide (2-24 caractères : lettres, chiffres, _ -)' });
    if (!validerEmail(email)) return res.status(400).json({ error: 'Email invalide' });
    if (!validerPassword(password)) return res.status(400).json({ error: 'Mot de passe trop court (min 4 caractères)' });
    const clubId = (req.club && req.club.id) || clubParDefaut().id; // 17u: club d ORIGINE du compte (figé à la création : audit, listes de marque, amis)
    const existe = db.prepare('SELECT id FROM compte WHERE pseudo = ? COLLATE NOCASE OR email = ? COLLATE NOCASE').get(pseudo, email); // 17u: unique sur TOUTE la plateforme
    if (existe) return res.status(409).json({ error: 'Pseudo ou email déjà utilisé sur la plateforme' });
    const salt = nouveauSalt();
    const info = db.prepare(`INSERT INTO compte (club_id, pseudo, email, pass_hash, salt, last_login_at) VALUES (?, ?, ?, ?, ?, datetime('now'))`)
      .run(clubId, pseudo, email, hashPassword(password, salt), salt);
    rattacherJoueursAnonymes(info.lastInsertRowid, pseudo, clubId);
    const compte = db.prepare('SELECT id, pseudo, email FROM compte WHERE id = ?').get(info.lastInsertRowid);
    const token = creerSession(compte.id);
    setSessionCookie(res, token, SESSION_JOURS);
    logAuditC(req, 'compte_cree', `compte ${compte.id}`, null, { pseudo: compte.pseudo });
    res.status(201).json({ ok: true, compte: comptePublic(compte) });
  });

  // connexion
  router.post('/api/compte/connexion', (req, res) => {
    const ip = ipClient(req);
    if (!rateLimit('conn:' + ip, 10, 10 * 60 * 1000)) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' });
    const pseudo = String(req.body.pseudo || '').trim();
    const password = req.body.password;
    const c = db.prepare('SELECT * FROM compte WHERE pseudo = ? COLLATE NOCASE').get(pseudo); // 17u: connexion GLOBALE (le compte suit l utilisateur, pas le club)
    if (!c || !verifierPassword(password, c.salt, c.pass_hash)) {
      return res.status(401).json({ error: 'Pseudo ou mot de passe incorrect' });
    }
    if (!c.actif) return res.status(403).json({ error: 'Compte suspendu par la plateforme', suspendu: true }); // 37. modération
    rattacherJoueursAnonymes(c.id, c.pseudo, (req.club && req.club.id) || c.club_id); // 17u: rattache les joueurs anonymes du club OUVERT à la connexion
    db.prepare("UPDATE compte SET last_login_at = datetime('now') WHERE id = ?").run(c.id);
    const token = creerSession(c.id);
    setSessionCookie(res, token, SESSION_JOURS);
    logAuditC(req, 'compte_connexion', `compte ${c.id}`, null, { pseudo: c.pseudo });
    res.json({ ok: true, compte: comptePublic(c) });
  });

  // déconnexion
  router.post('/api/compte/email', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    if (!rateLimit('email:' + ipClient(req), Number(process.env.RATE_EMAIL_MAX) || 5, 10 * 60 * 1000)) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' }); // 256
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^\s@]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Email invalide' });
    const pris = db.prepare('SELECT id FROM compte WHERE email = ? AND id != ?').get(email, req.compte.id);
    if (pris) return res.status(409).json({ error: 'Cet email est déjà utilisé par un autre compte' });
    db.prepare('UPDATE compte SET email = ? WHERE id = ?').run(email, req.compte.id);
    res.json({ ok: true, email });
  });

  // ---- Amis ----
  router.get('/api/compte/amis', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    // amis par compte + suivis de pseudo sans compte, fusionnés
    const rows = db.prepare(`
      SELECT a.id, a.created_at, c.id compte_id, c.pseudo, 0 sans_compte
      FROM ami a JOIN compte c ON c.id = a.ami_compte_id
      WHERE a.compte_id = ?
      UNION ALL
      SELECT p.id, p.created_at, NULL compte_id, p.pseudo, 1 sans_compte
      FROM ami_pseudo p
      WHERE p.compte_id = ?
      ORDER BY pseudo COLLATE NOCASE
    `).all(req.compte.id, req.compte.id);
    // statut de chaque ami dans le tournoi actif
    const t = tournoiActif ? tournoiActif(req.club ? req.club.id : undefined) : null;
    const statuts = {};
    if (t && t.statut !== 'termine') {
      const matchs = db.prepare(`SELECT m.etat, m.table_id, m.score1, m.score2, m.bracket, m.tour, m.position,
        j1.pseudo p1, j2.pseudo p2, m.gagnant_id, m.joueur1_id, m.joueur2_id
        FROM match m JOIN joueur j1 ON j1.id = m.joueur1_id LEFT JOIN joueur j2 ON j2.id = m.joueur2_id
        WHERE m.tournoi_id = ? AND m.joueur1_id IS NOT NULL`).all(t.id);
      for (const a of rows) {
        const js = a.sans_compte
          ? db.prepare('SELECT id FROM joueur WHERE tournoi_id = ? AND pseudo = ? COLLATE NOCASE').all(t.id, a.pseudo)
          : db.prepare('SELECT id FROM joueur WHERE tournoi_id = ? AND compte_id = ?').all(t.id, a.compte_id);
        const jids = js.map(x => x.id);
        const mEnCours = matchs.find(m => (m.etat === 'en_cours') && jids.includes(m.joueur1_id) || (m.etat === 'en_cours') && m.joueur2_id && jids.includes(m.joueur2_id));
        const mPret = matchs.find(m => (m.etat === 'pret') && (jids.includes(m.joueur1_id) || (m.joueur2_id && jids.includes(m.joueur2_id))));
        const inscrit = jids.length > 0;
        statuts[a.sans_compte ? 'p' + a.id : 'c' + a.compte_id] = mEnCours ? { type: 'en_cours', vs: mEnCours.joueur1_id && jids.includes(mEnCours.joueur1_id) ? mEnCours.p2 : mEnCours.p1, score: mEnCours.score1 + '-' + mEnCours.score2, table: mEnCours.table_id }
          : mPret ? { type: 'pret', vs: mPret.joueur1_id && jids.includes(mPret.joueur1_id) ? mPret.p2 : mPret.p1 }
          : inscrit ? { type: 'inscrit' } : { type: 'hors_tournoi' };
      }
    }
    res.json({ amis: rows.map(a => {
      const tid = t ? t.id : -1;
      // fiche joueur: d'abord via compte_id dans le tournoi actif, sinon même pseudo dans le tournoi actif, sinon n'importe quel tournoi du club
      let jid = db.prepare('SELECT id FROM joueur WHERE tournoi_id = ? AND compte_id = ?').get(tid, a.compte_id)?.id
        || db.prepare('SELECT id FROM joueur WHERE tournoi_id = ? AND pseudo = ? COLLATE NOCASE').get(tid, a.pseudo)?.id
        || db.prepare(`SELECT j.id FROM joueur j JOIN tournoi tt ON tt.id = j.tournoi_id
                       WHERE tt.club_id = ? AND (j.compte_id = ? OR j.pseudo = ? COLLATE NOCASE) ORDER BY j.id DESC LIMIT 1`)
             .get(req.club ? req.club.id : null, a.compte_id, a.pseudo)?.id
        || null;
      return { ...a, sans_compte: !!a.sans_compte, joueur_id: jid, statut: statuts[a.sans_compte ? 'p' + a.id : 'c' + a.compte_id] || { type: 'hors_tournoi' } };
    }) });
  });

  router.post('/api/compte/amis', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    const pseudo = String(req.body.pseudo || '').trim();
    const c = db.prepare('SELECT id, pseudo FROM compte WHERE pseudo = ? COLLATE NOCASE AND club_id = ?').get(pseudo, (req.compte && req.compte.club_id) || (req.club && req.club.id)); // 17f: amis uniquement parmi les comptes de mon club
    if (!c) return res.status(404).json({ error: 'Aucun compte avec ce pseudo dans ce club' });
    if (c.id === req.compte.id) return res.status(400).json({ error: 'Tu ne peux pas t\'ajouter toi-même' });
    const existe = db.prepare('SELECT id FROM ami WHERE compte_id = ? AND ami_compte_id = ?').get(req.compte.id, c.id);
    if (existe) return res.status(409).json({ error: 'Déjà dans tes amis' });
    db.prepare('INSERT INTO ami (compte_id, ami_compte_id) VALUES (?, ?)').run(req.compte.id, c.id);
    res.json({ ok: true, ami: { id: c.id, pseudo: c.pseudo } });
  });

  router.delete('/api/compte/amis/:compteId', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    db.prepare('DELETE FROM ami WHERE compte_id = ? AND ami_compte_id = ?').run(req.compte.id, Number(req.params.compteId));
    res.json({ ok: true });
  });

  // suivre un joueur par son pseudo, SANS compte (ex: ami qui ne veut pas créer de compte)
  router.post('/api/compte/amis-pseudo', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    const pseudo = String(req.body.pseudo || '').trim().slice(0, 40);
    if (!pseudo) return res.status(400).json({ error: 'Pseudo requis' });
    if (pseudo.toLowerCase() === req.compte.pseudo.toLowerCase()) return res.status(400).json({ error: 'Tu ne peux pas te suivre toi-même' });
    const c = db.prepare('SELECT id FROM compte WHERE pseudo = ? COLLATE NOCASE AND club_id = ?').get(pseudo, (req.compte && req.compte.club_id) || (req.club && req.club.id)); // 17f: réservé par un compte de CE club uniquement
    if (c) return res.status(409).json({ error: 'Ce pseudo appartient à un compte : ajoute-le comme ami normal', compte: true });
    try {
      const info = db.prepare('INSERT INTO ami_pseudo (compte_id, pseudo) VALUES (?, ?)').run(req.compte.id, pseudo);
      res.json({ ok: true, ami: { id: Number(info.lastInsertRowid), pseudo, sans_compte: true } });
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'Déjà suivi' });
      throw e;
    }
  });

  router.delete('/api/compte/amis-pseudo/:id', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    db.prepare('DELETE FROM ami_pseudo WHERE id = ? AND compte_id = ?').run(Number(req.params.id), req.compte.id);
    res.json({ ok: true });
  });

  // recherche de comptes par pseudo (pseudos publics uniquement)
  router.get('/api/comptes/recherche', (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    if (q.length < 2) return res.json({ comptes: [] });
    const clubRech = ((req.compte && req.compte.club_id) || (req.club && req.club.id) || clubParDefaut().id); // 17f: recherche cloisonnée au club
    const rows = db.prepare('SELECT id, pseudo FROM compte WHERE club_id = ? AND pseudo LIKE ? COLLATE NOCASE ORDER BY pseudo LIMIT 20')
      .all(clubRech, q + '%');
    res.json({ comptes: rows.map(r => ({ id: r.id, pseudo: r.pseudo, moi: req.compte && r.id === req.compte.id })) });
  });

  // RGPD: export de toutes les données du compte (JSON téléchargeable)
  router.get('/api/compte/export', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    const c = req.compte;
    const joueurs = db.prepare(`SELECT tournoi_id, pseudo, statut, tete_de_serie, created_at FROM joueur WHERE compte_id = ?`).all(c.id);
    const matchs = db.prepare(`
      SELECT m.id, m.tournoi_id, m.bracket, m.tour, m.position, m.etat, m.score1, m.score2, m.manches, m.started_at, m.ended_at,
             j1.pseudo joueur1, j2.pseudo joueur2, g.pseudo gagnant
      FROM match m
      LEFT JOIN joueur j1 ON j1.id = m.joueur1_id LEFT JOIN joueur j2 ON j2.id = m.joueur2_id LEFT JOIN joueur g ON g.id = m.gagnant_id
      WHERE m.joueur1_id IN (SELECT id FROM joueur WHERE compte_id = ?) OR m.joueur2_id IN (SELECT id FROM joueur WHERE compte_id = ?)
    `).all(c.id, c.id);
    const events = db.prepare(`SELECT e.type, e.detail, e.created_at, m.tournoi_id FROM match_event e JOIN match m ON m.id = e.match_id WHERE e.joueur_id IN (SELECT id FROM joueur WHERE compte_id = ?)`).all(c.id);
    const amis = db.prepare(`SELECT c2.pseudo ami, a.created_at FROM ami a JOIN compte c2 ON c2.id = a.ami_compte_id WHERE a.compte_id = ?`).all(c.id);
    const mesAmis = db.prepare(`SELECT c2.pseudo ajoute_par, a.created_at FROM ami a JOIN compte c2 ON c2.id = a.compte_id WHERE a.ami_compte_id = ?`).all(c.id);
    res.json({
      export_date: new Date().toISOString(),
      compte: { id: c.id, pseudo: c.pseudo, email: c.email, created_at: c.created_at, last_login_at: c.last_login_at },
      joueurs, matchs, events, amis, ajoutes_par: mesAmis,
    });
  });

  router.post('/api/push/test', async (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    const { envoyerTest } = require('./push');
    // langue du compte prioritaire, repli sur le header X-Lang du client (langue affichée actuellement)
    const r = await envoyerTest(req.compte.id, req.lang);
    res.json({ ok: true, ...r });
  });

  router.post('/api/compte/deconnexion', (req, res) => {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE];
    if (token) db.prepare('DELETE FROM session WHERE token_hash = ?').run(hashToken(token));
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  // moi
  router.get('/api/compte/moi', (req, res) => {
    if (!req.compte) return res.json({ compte: null, joueur_id: null });
    // 17x: joueur_id scopé au club OUVERT (le compte est plateforme 17u mais la fiche vit dans son club) :
    // avant, le plus grand id toutes plateformes confondues faisait pointer « Ma fiche joueur » sur un joueur
    // d un autre club -> page fiche 404 « Joueur introuvable » ici ; tournoi actif du club d abord, sinon son
    // dernier joueur du club, null si le compte n a aucun joueur dans ce club
    const j = db.prepare(`
      SELECT j.id FROM joueur j JOIN tournoi t ON t.id = j.tournoi_id
      WHERE j.compte_id = ? AND t.club_id = ?
      ORDER BY CASE WHEN t.statut IN ('inscription', 'en_cours') THEN 0 ELSE 1 END, j.id DESC
      LIMIT 1`).get(req.compte.id, (req.club && req.club.id) || clubParDefaut().id);
    const pref = db.prepare('SELECT notif_amis_inscription, notif_amis_match FROM compte WHERE id = ?').get(req.compte.id);
    const roleClub = req.club ? db.prepare('SELECT role FROM compte_club WHERE compte_id = ? AND club_id = ?').get(req.compte.id, req.club.id) : null;
    // 173 (ROADMAP 170): mes clubs (rôle club / joueur inscrit / favori 172) + état push (clubs muets, abonnement "tous mes clubs")
    const clubsMoi173 = db.prepare(`
      SELECT DISTINCT c.id, c.slug, c.nom FROM club c
      WHERE c.actif = 1 AND (
        EXISTS (SELECT 1 FROM compte_club cc WHERE cc.compte_id = ? AND cc.club_id = c.id)
        OR EXISTS (SELECT 1 FROM joueur j JOIN tournoi t ON t.id = j.tournoi_id WHERE j.compte_id = ? AND t.club_id = c.id)
        OR EXISTS (SELECT 1 FROM favori f WHERE f.compte_id = ? AND f.club_id = c.id)
      ) ORDER BY c.nom COLLATE NOCASE`).all(req.compte.id, req.compte.id, req.compte.id);
    const pushMutes173 = db.prepare('SELECT club_id FROM push_mute WHERE compte_id = ?').all(req.compte.id).map(r => r.club_id);
    const subsPush173 = db.prepare('SELECT DISTINCT club_id FROM push_subscription WHERE compte_id = ?').all(req.compte.id);
    res.json({
      compte: Object.assign(comptePublic(req.compte), { role_club: roleClub ? roleClub.role : null }), // rôle du compte sur le club courant (multi-club)
      joueur_id: j ? j.id : null,
      prefs: {
        notif_amis_inscription: pref ? !!pref.notif_amis_inscription : true,
        notif_amis_match: pref ? !!pref.notif_amis_match : true,
        push_mutes: pushMutes173, // 173: clubs en opt-out push (filtrés à l'envoi, RGPD)
      },
      clubs: clubsMoi173, // 173: mes clubs (toggles par club dans parametres)
      push_tous_clubs: subsPush173.length > 0 && subsPush173.every(s => s.club_id === null), // 173: abonnement "tous mes clubs"
      profil: parseProfil200(db.prepare('SELECT profil_json FROM compte WHERE id = ?').get(req.compte.id)), // 200 (ROADMAP 96): fiche publique optionnelle {club, pays, cuescore} (la session ne charge pas profil_json)
    });
  });

  // 200 (ROADMAP 96). Fiche publique optionnelle du compte (opt-in RGPD) : profil_json {club, pays, cuescore}
  function parseProfil200(row) {
    try { const p = JSON.parse(row && row.profil_json || '{}'); return { club: String(p.club || ''), pays: String(p.pays || ''), cuescore: String(p.cuescore || '') }; }
    catch { return { club: '', pays: '', cuescore: '' }; }
  }
  router.put('/api/compte/profil', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Compte requis' });
    const club = String(req.body.club || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    const pays = String(req.body.pays || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    let cuescore = String(req.body.cuescore || '').trim().slice(0, 200);
    if (cuescore) {
      let u200;
      try { u200 = new URL(cuescore); } catch { return res.status(400).json({ error: 'Lien CueScore invalide (URL http(s) attendue)' }); }
      if (u200.protocol !== 'https:' && u200.protocol !== 'http:') return res.status(400).json({ error: 'Lien CueScore invalide (http/https uniquement)' });
      cuescore = u200.toString().slice(0, 200);
    }
    db.prepare('UPDATE compte SET profil_json = ? WHERE id = ?').run(JSON.stringify({ club, pays, cuescore }), req.compte.id); // pas d'audit : donnée perso (comme les prefs, RGPD)
    res.json({ ok: true, profil: { club, pays, cuescore } });
  });
  // 181: « Mes matchs » du hub — matchs terminés/forfaits du compte sur TOUTE la plateforme, paginés (10/page par défaut)
  router.get('/api/compte/moi/matchs/historique', (req, res) => { // 182: /historique pour ne PAS masquer la route mes-matchs.html (vueMatch)
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    const page181 = Math.max(1, parseInt(req.query.page, 10) || 1);
    const parPage181 = Math.min(50, Math.max(1, parseInt(req.query.parPage, 10) || 10));
    // 183: mes joueurs = compte_id OU même pseudo (historique anonyme non rattaché), sur TOUTE la plateforme
    const sousSelJoueur181 = `(SELECT id FROM joueur WHERE compte_id = ? OR LOWER(pseudo) = (SELECT LOWER(pseudo) FROM compte WHERE id = ?))`;
    const mesIds181 = db.prepare(`SELECT id FROM joueur WHERE compte_id = ? OR LOWER(pseudo) = (SELECT LOWER(pseudo) FROM compte WHERE id = ?)`).all(req.compte.id, req.compte.id).map(r => r.id);
    if (!mesIds181.length) return res.json({ matchs: [], page: page181, parPage: parPage181, total: 0, pages: 0, stats: { joues: 0, gagnes: 0, perdus: 0, winrate: 0 } }); // 185: stats vides
    const base181 = `FROM match m
      JOIN tournoi t ON t.id = m.tournoi_id
      JOIN club c ON c.id = COALESCE(t.club_id, (SELECT MIN(id) FROM club))
      LEFT JOIN joueur j1 ON j1.id = m.joueur1_id
      LEFT JOIN joueur j2 ON j2.id = m.joueur2_id
      WHERE m.etat IN ('termine', 'forfait') AND m.joueur1_id IS NOT NULL AND m.joueur2_id IS NOT NULL
        AND (m.joueur1_id IN ${sousSelJoueur181}
          OR m.joueur2_id IN ${sousSelJoueur181})`;
    const params181 = [req.compte.id, req.compte.id, req.compte.id, req.compte.id];
    const total181 = db.prepare(`SELECT COUNT(*) c ${base181}`).get(...params181).c;
    const rows181 = db.prepare(`SELECT m.id, m.tournoi_id, m.bracket, m.tour, m.score1, m.score2, m.gagnant_id, m.etat, m.joueur1_id, m.joueur2_id,
        j1.pseudo AS pseudo1, j2.pseudo AS pseudo2, t.nom AS tournoi_nom, t.date_heure, t.categorie,
        c.id AS club_id, c.slug AS club_slug, c.nom AS club_nom
      ${base181} ORDER BY m.id DESC LIMIT ? OFFSET ?`).all(...params181, parPage181, (page181 - 1) * parPage181);
    const setMoi181 = new Set(mesIds181);
    // 185: récap stats sur TOUS les matchs du compte (pas seulement la page courante)
    const tousStats181 = db.prepare(`SELECT m.joueur1_id, m.joueur2_id, m.gagnant_id ${base181}`).all(...params181);
    let gagnes181 = 0;
    for (const r of tousStats181) { const monIdS181 = setMoi181.has(r.joueur1_id) ? r.joueur1_id : r.joueur2_id; if (r.gagnant_id === monIdS181) gagnes181++; }
    const joues181 = tousStats181.length;
    const stats181 = { joues: joues181, gagnes: gagnes181, perdus: joues181 - gagnes181, winrate: joues181 ? Math.round(100 * gagnes181 / joues181) : 0 };
    const matchs = rows181.map(m => {
      const moiEst1 = setMoi181.has(m.joueur1_id);
      const monId = moiEst1 ? m.joueur1_id : m.joueur2_id;
      const adv = moiEst1 ? { id: m.joueur2_id, pseudo: m.pseudo2 } : { id: m.joueur1_id, pseudo: m.pseudo1 };
      const monScore = moiEst1 ? m.score1 : m.score2;
      const advScore = moiEst1 ? m.score2 : m.score1;
      return {
        id: m.id, tournoi_id: m.tournoi_id, tournoi_nom: m.tournoi_nom, categorie: m.categorie || null,
        club_id: m.club_id, club_slug: m.club_slug, club_nom: m.club_nom,
        bracket: m.bracket, tour: m.tour, date_heure: m.date_heure, etat: m.etat,
        adversaire: adv.id ? { id: adv.id, pseudo: adv.pseudo } : null,
        score: monScore + ' - ' + advScore, mon_score: monScore, adv_score: advScore,
        resultat: m.gagnant_id === monId ? 'gagne' : 'perdu',
      };
    });
    res.json({ matchs, page: page181, parPage: parPage181, total: total181, pages: Math.ceil(total181 / parPage181), stats: stats181 }); // 185
  });

  // préférences du compte (notifs amis — désactivables depuis /parametres.html ; langue fr/en/es/it/de des notifications push)
  router.post('/api/compte/preferences', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    const maj = {};
    for (const cle of ['notif_amis_inscription', 'notif_amis_match']) {
      const v = req.body[cle];
      if (v === undefined) continue;
      if (v !== true && v !== false && v !== 0 && v !== 1) return res.status(400).json({ error: 'Valeur invalide' });
      maj[cle] = (v === true || v === 1) ? 1 : 0;
    }
    if (req.body.lang !== undefined) {
      if (!['fr', 'en', 'es', 'it', 'de'].includes(req.body.lang)) return res.status(400).json({ error: 'Langue invalide' });
      maj.lang = req.body.lang;
    }
    // 173 (ROADMAP 170): opt-out push PAR CLUB — { push_mute_club: <club_id>, mute: true|false } (pref perso, pas loggée dans l'audit)
    let clubMute173 = null;
    if (req.body.push_mute_club !== undefined) {
      const cid = Number(req.body.push_mute_club) || 0;
      if (!db.prepare('SELECT id FROM club WHERE id = ? AND actif = 1').get(cid)) return res.status(404).json({ error: 'Club inconnu ou inactif' });
      if (req.body.mute === true || req.body.mute === 1) db.prepare('INSERT OR IGNORE INTO push_mute (compte_id, club_id) VALUES (?, ?)').run(req.compte.id, cid);
      else db.prepare('DELETE FROM push_mute WHERE compte_id = ? AND club_id = ?').run(req.compte.id, cid);
      clubMute173 = cid;
    }
    if (!Object.keys(maj).length && clubMute173 === null) return res.status(400).json({ error: 'Aucune préférence reconnue' });
    // préférences (langue des push + notifs amis) : modifiées par l'utilisateur lui-même, PAS loggées dans l'audit
    // (le journal d'audit trace les actions tournoi/admin ; le pseudo admin y figure via la colonne auteur)
    if (Object.keys(maj).length) { // 173: un body {push_mute_club} seul ne touche pas la table compte (sinon SET vide -> erreur SQL)
      const set = Object.keys(maj).map(c => `${c} = ?`).join(', ');
      db.prepare(`UPDATE compte SET ${set} WHERE id = ?`).run(...Object.values(maj), req.compte.id);
    }
    const repPrefs173 = { ok: true, prefs: Object.fromEntries(Object.entries(maj).map(([c, v]) => [c, !!v])) };
    if (clubMute173 !== null) repPrefs173.push_mutes = db.prepare('SELECT club_id FROM push_mute WHERE compte_id = ?').all(req.compte.id).map(r => r.club_id); // 173
    res.json(repPrefs173);
  });

  // 172 (ROADMAP 169). Favoris clubs du compte — PRIVÉS (jamais dans /api/plateforme, /api/clubs, /api/etat) ; plafond 20 ; anonyme = localStorage côté front
  const listeFavoris172 = (compteId) => db.prepare('SELECT f.club_id, c.slug, c.nom FROM favori f JOIN club c ON c.id = f.club_id WHERE f.compte_id = ? AND c.actif = 1 ORDER BY f.created_at DESC, f.club_id DESC LIMIT 20').all(compteId);
  router.get('/api/compte/favoris', (req, res) => {
    if (!req.compte) return res.json({ favoris: [] });
    res.json({ favoris: listeFavoris172(req.compte.id) });
  });
  router.post('/api/compte/favoris', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    const clubId = Number(req.body && req.body.club_id) || 0;
    if (!db.prepare('SELECT id FROM club WHERE id = ? AND actif = 1').get(clubId)) return res.status(404).json({ error: 'Club inconnu ou inactif' });
    if (db.prepare('SELECT COUNT(*) AS n FROM favori WHERE compte_id = ?').get(req.compte.id).n >= 20) return res.status(409).json({ error: 'Maximum 20 favoris atteints' });
    if (db.prepare('SELECT 1 FROM favori WHERE compte_id = ? AND club_id = ?').get(req.compte.id, clubId)) return res.status(409).json({ error: 'Club déjà en favori' });
    db.prepare('INSERT INTO favori (compte_id, club_id) VALUES (?, ?)').run(req.compte.id, clubId);
    res.json({ ok: true, favoris: listeFavoris172(req.compte.id) });
  });
  router.delete('/api/compte/favoris/:club_id', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    const clubId = Number(req.params.club_id) || 0;
    const r = db.prepare('DELETE FROM favori WHERE compte_id = ? AND club_id = ?').run(req.compte.id, clubId);
    if (!r.changes) return res.status(404).json({ error: 'Club pas en favori' });
    res.json({ ok: true, favoris: listeFavoris172(req.compte.id) });
  });

  // mes matchs (via les joueurs liés à mon compte)
  router.get('/api/compte/moi/matchs', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Non connecté' });
    // 17x+218: mes matchs scopés au club OUVERT : un match d un autre club ne s y ouvre pas (isolation)
    const rows = db.prepare(`
      SELECT m.* FROM match m JOIN joueur j ON (j.id = m.joueur1_id OR j.id = m.joueur2_id)
      JOIN tournoi t ON t.id = m.tournoi_id
      WHERE j.compte_id = ? AND (t.club_id = ? OR t.statut = 'amical')
      ORDER BY m.tournoi_id DESC, m.tour, m.position
    `).all(req.compte.id, (req.club && req.club.id) || clubParDefaut().id);
    res.json({ matchs: rows.map(r => vueMatch(r)) });
  });

  // mot de passe oublié -> mail avec lien de réinit
  router.post('/api/compte/oubli', async (req, res) => {
    const ip = ipClient(req);
    if (!rateLimit('oubli:' + ip, 3, 60 * 60 * 1000)) return res.status(429).json({ error: 'Trop de demandes, réessaie plus tard' });
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!validerEmail(email)) return res.status(400).json({ error: 'Email invalide' });
    const c = db.prepare('SELECT * FROM compte WHERE email = ? COLLATE NOCASE').get(email); // 17u: recherche GLOBALE (le compte est le même dans tous les clubs)
    // réponse identique même si le compte n'existe pas (pas d'énumération)
    let devLink = null;
    if (c) {
      const token = crypto.randomBytes(32).toString('hex');
      const expires = new Date(Date.now() + RESET_VALIDITE_H * 3600 * 1000).toISOString();
      db.prepare('UPDATE compte SET reset_token_hash = ?, reset_expires = ? WHERE id = ?').run(hashToken(token), expires, c.id);
      const origin = process.env.BASE_URL
        || `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers['x-forwarded-host'] || req.get('host')}`;
      const link = `${origin}/reinit.html?token=${token}`;
      await envoyerMail({
        to: c.email,
        subject: 'Réinitialisation de ton mot de passe — Pink City Billard',
        text: `Bonjour ${c.pseudo},\n\nTu as demandé à réinitialiser ton mot de passe. Clique sur ce lien (valable 1h) :\n${link}\n\nSi tu n'es pas à l'origine de la demande, ignore ce mail.`,
        html: `<p>Bonjour <b>${c.pseudo}</b>,</p><p>Tu as demandé à réinitialiser ton mot de passe. Clique sur ce lien (valable 1h) :</p><p><a href="${link}">${link}</a></p><p>Si tu n'es pas à l'origine de la demande, ignore ce mail.</p>`,
      });
      if (!process.env.RESEND_API_KEY) devLink = link; // visible en dev/test uniquement
      logAuditC(req, 'compte_oubli', `compte ${c.id}`, null, { pseudo: c.pseudo });
    }
    res.json({ ok: true, message: 'Si un compte existe pour cet email, un lien de réinitialisation vient d\'être envoyé.', dev_reset_link: devLink });
  });

  // réinitialisation via token
  router.post('/api/compte/reinit', (req, res) => {
    if (!rateLimit('reinit:' + ipClient(req), Number(process.env.RATE_REINIT_MAX) || 10, 10 * 60 * 1000)) { logAuditC(req, 'reinit_429', 'ip ' + ipClient(req), null, { path: '/api/compte/reinit' }); return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 10 min' }); } // 256 + 259: anti bruteforce du token, 429 audité
    const token = String(req.body.token || '');
    const password = req.body.password;
    if (!token || token.length < 32) return res.status(400).json({ error: 'Lien invalide' });
    if (!validerPassword(password)) return res.status(400).json({ error: 'Mot de passe trop court (min 4 caractères)' });
    const c = db.prepare(`SELECT * FROM compte WHERE reset_token_hash = ? AND reset_expires > datetime('now')`).get(hashToken(token));
    if (!c) return res.status(400).json({ error: 'Lien invalide ou expiré (valable 1h)' });
    const salt = nouveauSalt();
    db.prepare('UPDATE compte SET pass_hash = ?, salt = ?, reset_token_hash = NULL, reset_expires = NULL WHERE id = ?')
      .run(hashPassword(password, salt), salt, c.id);
    // invalide les sessions existantes
    db.prepare('DELETE FROM session WHERE compte_id = ?').run(c.id);
    db.prepare("UPDATE compte SET last_login_at = datetime('now') WHERE id = ?").run(c.id);
    const newToken = creerSession(c.id);
    setSessionCookie(res, newToken, SESSION_JOURS);
    logAuditC(req, 'compte_reinit', `compte ${c.id}`, null, { pseudo: c.pseudo });
    res.json({ ok: true, compte: { id: c.id, pseudo: c.pseudo } });
  });

  // self-enrollment au tournoi actif avec le pseudo du compte
  router.post('/api/tournoi/inscrire', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Crée un compte ou connecte-toi d\'abord (pseudo + email + mot de passe)' });
    // 17u: compte plateforme -> la session sert dans TOUS les clubs (l inscription au tournoi n est plus refusée hors du club d origine)
    // 19c: la course d inscription rejoint le tournoi CHOISI (le sélecteur du bandeau l envoie), sinon l unique ouvert aux inscriptions
    const c19c = tournoiInscription19c(req);
    if (c19c.inconnu) return res.status(404).json({ error: 'Tournoi inconnu ou pas actif ici (tournoi_id)' });
    if (!c19c.t && c19c.plusieurs) return res.status(409).json({ error: 'Plusieurs tournois sont ouverts aux inscriptions : précise lequel (tournoi_id)' });
    const t = c19c.t;
    if (!t) return res.status(404).json({ error: 'Aucun tournoi actif' });
    if (t.statut !== 'inscription') return res.status(409).json({ error: 'Les inscriptions sont fermées (tournoi lancé)' });
    if (t.inscriptions_cloturees) return res.status(409).json({ error: 'Les inscriptions sont clôturées — en attente du tirage au sort' }); // 128
    // 204 (#8/#131): validation_requise -> 'demande' (à valider par le club) ; tableau plein -> 'liste_attente' au lieu de 409
    const places204 = db.prepare(`SELECT COUNT(*) c FROM joueur WHERE tournoi_id = ? AND statut NOT IN ('demande','liste_attente')`).get(t.id).c;
    const statutIns204 = t.validation_requise ? 'demande' : (places204 >= t.taille ? 'liste_attente' : 'en_attente');
    const errR202b = require('./matchs').verifRatingMin202(t, req.compte.id); // 202 (ROADMAP 101): tournoi à rating restreint -> ELO min requis
    if (errR202b) return res.status(409).json({ error: errR202b });
    const q37 = quotasClub(req.club); // 37. quota de joueurs du club, tous tournois confondus (0 = illimité)
    if (q37.joueurs > 0 && req.club) {
      const nJ37 = db.prepare('SELECT COUNT(*) c FROM joueur j JOIN tournoi t2 ON t2.id = j.tournoi_id WHERE t2.club_id = ?').get(req.club.id).c;
      if (nJ37 >= q37.joueurs) return res.status(409).json({ error: `Quota de joueurs atteint pour ce club (${q37.joueurs} max)`, quota: 'joueurs', joueurs: nJ37, max: q37.joueurs });
    }
    // déjà inscrit via ce compte ?
    const deja = db.prepare('SELECT j.* FROM joueur j WHERE j.tournoi_id = ? AND j.compte_id = ?').get(t.id, req.compte.id);
    if (deja) return res.status(409).json({ error: `Déjà inscrit en tant que ${deja.pseudo}`, joueur: { id: deja.id, pseudo: deja.pseudo, statut: deja.statut } });
    // push "inscription d'un ami" aux comptes qui m'ont en ami et ont activé la pref (non bloquant)
    const notifierAmis = () => {
      try { require('./push').notifierInscriptionAmi(req.compte.id, req.compte.pseudo, t.nom, req.club ? req.club.id : undefined); }
      catch (e) { console.error('[PUSH] notifierInscriptionAmi:', e.message); }
    };
    // un joueur anonyme avec le même pseudo existe déjà -> on le rattache au compte
    const anon = db.prepare('SELECT * FROM joueur WHERE tournoi_id = ? AND pseudo = ? COLLATE NOCASE').get(t.id, req.compte.pseudo);
    if (anon) {
      db.prepare('UPDATE joueur SET compte_id = ? WHERE id = ?').run(req.compte.id, anon.id);
      logAuditC(req, 'inscription', `joueur ${anon.id}`, null, { compte: req.compte.pseudo, rattache: true });
      notifierAmis();
      majEtBroadcast();
      return res.json({ ok: true, rattache: true, joueur: { id: anon.id, pseudo: anon.pseudo, statut: anon.statut } });
    }
    const info = db.prepare('INSERT INTO joueur (tournoi_id, pseudo, statut, compte_id) VALUES (?, ?, ?, ?)')
      .run(t.id, req.compte.pseudo, statutIns204, req.compte.id); // 204
    logAuditC(req, 'inscription', `joueur ${info.lastInsertRowid}`, null, { compte: req.compte.pseudo });
    notifierAmis();
    majEtBroadcast();
    res.status(201).json({ ok: true, joueur: { id: Number(info.lastInsertRowid), pseudo: req.compte.pseudo, statut: statutIns204 } }); // 204
  });

  // self-désinscription du tournoi actif (uniquement en phase d'inscription, pas encore payé)
  // même garde-fou que la désinscription admin : impossible une fois le tournoi lancé
  // 19c: cible explicite par tournoi_id, sinon résolution DEPUIS LE JOUEUR (le tournoi du compte
  // reste trouvé même lancé, pour refuser avec la vraie cause au lieu d un 404 d absence d ouverte)
  router.delete('/api/tournoi/desinscrire', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Connecte-toi à ton compte pour te désinscrire' });
    const actifs19c = db.prepare(`SELECT * FROM tournoi WHERE club_id = ? AND statut IN ('inscription','en_cours') ORDER BY id`).all(req.club.id);
    let t = null;
    if (req.body && req.body.tournoi_id != null) {
      t = actifs19c.find((x) => x.id === Number(req.body.tournoi_id)) || null;
      if (!t) return res.status(404).json({ error: 'Tournoi inconnu ou pas actif ici (tournoi_id)' }); // cible explicite inconnue ou hors club
    } else if (actifs19c.length === 1) {
      t = actifs19c[0]; // un seul actif : comportement d origine
    } else if (actifs19c.length > 1) {
      const jj19c = db.prepare(`SELECT j.tournoi_id FROM joueur j WHERE j.compte_id = ? AND j.tournoi_id IN (${actifs19c.map(() => '?').join(',')})`).all(req.compte.id, ...actifs19c.map((x) => x.id));
      if (jj19c.length === 1) t = actifs19c.find((x) => x.id === jj19c[0].tournoi_id); // résolu depuis le joueur
      else if (jj19c.length > 1) return res.status(409).json({ error: 'Tu es inscrit à plusieurs tournois actifs : précise lequel (tournoi_id)' });
      else return res.status(404).json({ error: 'Pas d inscription active pour ton compte' });
    }
    if (!t) return res.status(404).json({ error: 'Aucun tournoi actif' });
    if (t.statut !== 'inscription') return res.status(409).json({ error: 'Les inscriptions sont fermées (tournoi lancé)' });
    const j = db.prepare('SELECT * FROM joueur WHERE tournoi_id = ? AND compte_id = ?').get(t.id, req.compte.id);
    if (!j) return res.status(404).json({ error: "Tu n'es pas inscrit à ce tournoi" });
    // déjà payé : la désinscription autonome est refusée (remboursement à gérer par le club)
    if (j.statut === 'paye') return res.status(409).json({ error: 'Tu as déjà payé ton inscription : la désinscription se fait auprès de la table de marque', deja_paye: true });
    db.prepare('DELETE FROM joueur WHERE id = ?').run(j.id);
    require('./matchs').promouvoirListeAttente204(t.id); // 204 (#8): promotion auto de la liste d'attente
    logAuditC(req, 'desinscription', `joueur ${j.id}`, null, { compte: req.compte.pseudo, self: true });
    majEtBroadcast();
    res.json({ ok: true, pseudo: j.pseudo });
  });
  return router;
}


// Supprime un compte: détache les joueurs (historique conservé), supprime sessions/push, puis le compte
function supprimerCompte(id) {
  const c = db.prepare('SELECT id, pseudo FROM compte WHERE id = ?').get(id);
  if (!c) return false;
  db.prepare('UPDATE joueur SET compte_id = NULL WHERE compte_id = ?').run(id);
  db.prepare('DELETE FROM session WHERE compte_id = ?').run(id);
  db.prepare('DELETE FROM push_subscription WHERE compte_id = ?').run(id);
  db.prepare('DELETE FROM compte WHERE id = ?').run(id);
  return c;
}

// Purge des comptes inactifs depuis 18 mois (jamais connecté: 18 mois après création)
function purgerComptesInactifs() {
  const rows = db.prepare(`
    SELECT id, pseudo FROM compte
    WHERE (last_login_at IS NOT NULL AND last_login_at < datetime('now', '-18 months'))
       OR (last_login_at IS NULL AND created_at < datetime('now', '-18 months'))
  `).all();
  for (const r of rows) {
    supprimerCompte(r.id);
    try { db.prepare('INSERT INTO audit_log (action, label, tournoi_id, details) VALUES (?, ?, ?, ?)').run('compte_purge_inactivite', `compte ${r.pseudo} (18 mois inactivité)`, null, JSON.stringify({ id: r.id })); } catch {}
  }
  if (rows.length) console.log(`[PURGE] ${rows.length} compte(s) inactif(s) > 18 mois supprimé(s)`);
  return rows.length;
}


// Admin: définir un nouveau mot de passe pour un compte (et invalider ses sessions)
function setPasswordAdmin(compteId, password) {
  if (!password || String(password).length < 4) throw new Error('Mot de passe trop court (min 4)');
  const salt = nouveauSalt();
  const pass_hash = hashPassword(String(password), salt);
  db.prepare('UPDATE compte SET salt = ?, pass_hash = ?, reset_token_hash = NULL, reset_expires = NULL WHERE id = ?').run(salt, pass_hash, compteId);
  db.prepare('DELETE FROM session WHERE compte_id = ?').run(compteId); // force la reconnexion
  return true;
}


// Admin: renommer le pseudo d'un compte (unicité casse-insensible)
function setPseudoAdmin(compteId, pseudo) {
  const p = String(pseudo || '').trim();
  if (p.length < 2) throw new Error('Pseudo trop court (min 2)');
  const pris = db.prepare('SELECT id FROM compte WHERE pseudo = ? COLLATE NOCASE AND id != ?').get(p, compteId); // 17u: réservé sur TOUTE la plateforme
  if (pris) throw new Error('Ce pseudo est déjà pris sur la plateforme');
  db.prepare('UPDATE compte SET pseudo = ? WHERE id = ?').run(p, compteId);
  return p;
}

// Compte admin de secours/bootstrap via env (ADMIN_EMAIL + ADMIN_PASSWORD) : créé ou promu admin au boot.
// Le PIN admin reste utilisable en fallback ; la session de ce compte suffit pour les routes admin.
function ensureAdminCompte(email, password) {
  if (!email || !password) return null;
  if (!validerEmail(email) || !validerPassword(password)) { console.error('[ADMIN] ADMIN_EMAIL/ADMIN_PASSWORD invalides, ignorés'); return null; }
  const mail = String(email).trim().toLowerCase();
  const existe = db.prepare('SELECT * FROM compte WHERE email = ? COLLATE NOCASE').get(mail); // 17u: recherche GLOBALE, le compte admin vit sur toute la plateforme
  if (existe) {
    if (existe.role !== 'admin') db.prepare("UPDATE compte SET role = 'admin' WHERE id = ?").run(existe.id);
    return existe.id;
  }
  const pseudo = String(mail.split('@')[0]).replace(/[^\p{L}\p{N}_\-]/gu, '').slice(0, 24) || 'admin';
  const salt = nouveauSalt();
  const info = db.prepare(`INSERT INTO compte (club_id, pseudo, email, pass_hash, salt, role, last_login_at) VALUES (?, ?, ?, ?, ?, 'admin', datetime('now'))`)
    .run(clubParDefaut().id, pseudo, mail, hashPassword(String(password), salt), salt);
  console.log(`[ADMIN] compte admin bootstrappé: ${pseudo} <${mail}> (role=admin)`);
  return Number(info.lastInsertRowid);
}

module.exports = { supprimerCompte, purgerComptesInactifs, setPasswordAdmin, setPseudoAdmin, compteRoutes304, middlewareSession, hashToken, ensureAdminCompte, SESSION_COOKIE };
