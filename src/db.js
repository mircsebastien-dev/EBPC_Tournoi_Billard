const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'tournoi.db');
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = FULL'); // durabilité max: aucune perte même en cas de crash OS (coût négligeable ici)
db.pragma('busy_timeout = 5000');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- multi-club: un club = un client (son PIN, son thème, ses tournois). Le 1er club (slug par défaut) reprend tout l'existant.
CREATE TABLE IF NOT EXISTS club (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
  nom TEXT NOT NULL,
  pin_hash TEXT,
  theme_json TEXT,
  actif INTEGER NOT NULL DEFAULT 1,
  demo INTEGER NOT NULL DEFAULT 0, -- 84. mode démo : club bac à sable, données jetables (badge + reset réservé)
  quotas_json TEXT, -- 37. quotas du club (JSON {"tournois_actifs":N,"joueurs":M}, 0 = illimité)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- multi-club: rattachement d'un compte à un club avec un rôle
-- role 'admin' : gestion complète du club par session (confirmations destructives levées)
-- role 'operateur' : ouvre les routes admin du club par session, MAIS confirmations (PIN) et gestion des rôles refusées
CREATE TABLE IF NOT EXISTS compte_club (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  compte_id INTEGER NOT NULL REFERENCES compte(id) ON DELETE CASCADE,
  club_id INTEGER NOT NULL REFERENCES club(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'operateur')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (compte_id, club_id)
);
CREATE INDEX IF NOT EXISTS idx_compte_club_club ON compte_club(club_id);

CREATE TABLE IF NOT EXISTS tournoi (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER REFERENCES club(id),
  nom TEXT NOT NULL,
  regle TEXT NOT NULL CHECK (regle IN ('blackball', 'ultimate')),
  taille INTEGER NOT NULL CHECK (taille IN (4, 8, 16, 32, 64, 128)),
  format TEXT NOT NULL CHECK (format IN ('simple', 'double')),
  dko_tours INTEGER NOT NULL DEFAULT 0 CHECK (dko_tours BETWEEN 0 AND 3),
  tetes_de_serie INTEGER NOT NULL DEFAULT 0,
  nb_tables INTEGER NOT NULL DEFAULT 4,
  ajustement_auto INTEGER NOT NULL DEFAULT 1,
  seuil_distance TEXT NOT NULL DEFAULT 'jamais' CHECK (seuil_distance IN ('jamais', 'quarts', 'demis', 'finale')),
  distance_speciale INTEGER NOT NULL DEFAULT 3 CHECK (distance_speciale IN (2, 3, 4, 5, 6, 7, 8)),
  date_heure TEXT,
  lieu TEXT,
  zone_tables TEXT,
  statut TEXT NOT NULL DEFAULT 'inscription' CHECK (statut IN ('inscription', 'en_cours', 'termine', 'amical')),
  champion_id INTEGER REFERENCES joueur(id),
  consolante_tours INTEGER NOT NULL DEFAULT 0 CHECK (consolante_tours BETWEEN 0 AND 3), -- 81. nb de tours du tournoi principal dont les perdants alimentent la consolante (0 = off)
  consolante_id INTEGER, -- 81. tournoi consolante auto-créée au tirage (PAS de FK: lien inter-tournois, vidé si cible absente à l'import)
  est_consolante INTEGER NOT NULL DEFAULT 0, -- 81. 1 = CE tournoi est la consolante d'un principal (exclu du tournoi actif par défaut)
  evenement TEXT NOT NULL DEFAULT '', -- 176 (ROADMAP 138): label de l'événement multi-catégories (vide = tournoi autonome)
  categorie TEXT NOT NULL DEFAULT '', -- 176: catégorie dans l'événement (U23, Vétéran, Féminin, Débutant… ; vide = sans catégorie)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS distance_round (
  tournoi_id INTEGER NOT NULL REFERENCES tournoi(id),
  round TEXT NOT NULL,
  manches INTEGER NOT NULL CHECK (manches IN (2, 3, 4, 5, 6, 7, 8)),
  PRIMARY KEY (tournoi_id, round)
);

CREATE TABLE IF NOT EXISTS joueur (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournoi_id INTEGER NOT NULL REFERENCES tournoi(id),
  pseudo TEXT NOT NULL,
  tete_de_serie INTEGER,
  statut TEXT NOT NULL DEFAULT 'en_attente' CHECK (statut IN ('en_attente', 'paye')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tournoi_id, pseudo)
);

-- multi-club (17u): le compte est un compte PLATEFORME (un compte pour tous les clubs) :
-- pseudo et email uniques sur TOUTE la plateforme ; club_id = club d ORIGINE (figé à la création, portée des listes de marque, de l audit et des amis).
CREATE TABLE IF NOT EXISTS compte (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER NOT NULL REFERENCES club(id),
  pseudo TEXT NOT NULL COLLATE NOCASE,
  email TEXT NOT NULL COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  reset_token_hash TEXT,
  reset_expires TEXT,
  last_login_at TEXT,
  notif_amis_inscription INTEGER NOT NULL DEFAULT 1, -- pref "notification inscription amis" (désactivable depuis la page Compte)
  notif_amis_match INTEGER NOT NULL DEFAULT 1, -- pref "notification match d'un ami" (désactivable depuis la page Compte)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ami (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  compte_id INTEGER NOT NULL REFERENCES compte(id) ON DELETE CASCADE,
  ami_compte_id INTEGER NOT NULL REFERENCES compte(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(compte_id, ami_compte_id)
);

-- suivi d'un pseudo SANS compte (ami "anonyme"): notifs et statut live par pseudo
CREATE TABLE IF NOT EXISTS ami_pseudo (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  compte_id INTEGER NOT NULL REFERENCES compte(id) ON DELETE CASCADE,
  pseudo TEXT NOT NULL COLLATE NOCASE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(compte_id, pseudo)
);

CREATE TABLE IF NOT EXISTS session (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  compte_id INTEGER NOT NULL REFERENCES compte(id),
  expires TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_session_compte ON session(compte_id);

CREATE TABLE IF NOT EXISTS push_subscription (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  compte_id INTEGER NOT NULL REFERENCES compte(id),
  club_id INTEGER REFERENCES club(id),
  endpoint TEXT NOT NULL UNIQUE,
  keys_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 172 (ROADMAP 169). Favoris clubs d'un compte plateforme — donnée PRIVÉE (jamais servie publiquement ; seul un compteur agrégé est exposé au club)
CREATE TABLE IF NOT EXISTS favori (
  compte_id INTEGER NOT NULL REFERENCES compte(id),
  club_id INTEGER NOT NULL REFERENCES club(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (compte_id, club_id)
);

-- 173 (ROADMAP 170). Opt-out push PAR CLUB (RGPD) : push_mute(compte_id, club_id) = ce compte ne veut plus recevoir les push de CE club
CREATE TABLE IF NOT EXISTS push_mute (
  compte_id INTEGER NOT NULL REFERENCES compte(id),
  club_id INTEGER NOT NULL REFERENCES club(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (compte_id, club_id)
);

-- 175 (ROADMAP 29+154). Idempotence des écritures rejouées hors ligne : X-HL-Id déjà vu -> 409 {deja:true} sans réappliquer
CREATE TABLE IF NOT EXISTS hl_op (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS table_billard (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournoi_id INTEGER NOT NULL REFERENCES tournoi(id),
  numero INTEGER NOT NULL,
  UNIQUE (tournoi_id, numero)
);

CREATE TABLE IF NOT EXISTS match (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournoi_id INTEGER NOT NULL REFERENCES tournoi(id),
  bracket TEXT NOT NULL CHECK (bracket IN ('WB', 'LB', 'F')),
  tour INTEGER NOT NULL,
  position INTEGER NOT NULL,
  joueur1_id INTEGER REFERENCES joueur(id),
  joueur2_id INTEGER REFERENCES joueur(id),
  score1 INTEGER NOT NULL DEFAULT 0,
  score2 INTEGER NOT NULL DEFAULT 0,
  manches INTEGER NOT NULL DEFAULT 3,
  gagnant_id INTEGER REFERENCES joueur(id),
  etat TEXT NOT NULL DEFAULT 'prevu' CHECK (etat IN ('prevu', 'pret', 'en_cours', 'termine', 'forfait')),
  table_id INTEGER REFERENCES table_billard(id),
  suivant_id INTEGER REFERENCES match(id),
  suivant_slot INTEGER,
  perdant_id INTEGER REFERENCES match(id),
  perdant_slot INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tournoi_id, bracket, tour, position)
);

CREATE INDEX IF NOT EXISTS idx_match_suivant ON match (suivant_id);
CREATE INDEX IF NOT EXISTS idx_match_perdant ON match (perdant_id);

CREATE TABLE IF NOT EXISTS match_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id INTEGER NOT NULL REFERENCES match(id),
  joueur_id INTEGER REFERENCES joueur(id),
  type TEXT NOT NULL CHECK (type IN ('manche', 'runout', 'correction', 'forfait', 'lancement', 'bye', 'tirage', 'bande', 'time_clock')),
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER REFERENCES club(id),
  action TEXT NOT NULL,
  cible TEXT,
  avant TEXT,
  apres TEXT,
  auteur TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- snapshots du tournoi actif, un par événement d'audit (rollback point-in-time)
CREATE TABLE IF NOT EXISTS audit_snapshot (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  audit_id INTEGER NOT NULL REFERENCES audit_log(id) ON DELETE CASCADE,
  tournoi_id INTEGER NOT NULL,
  club_id INTEGER REFERENCES club(id),
  taken_at TEXT NOT NULL DEFAULT (datetime('now')),
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_snapshot_audit ON audit_snapshot(audit_id);
CREATE INDEX IF NOT EXISTS idx_audit_snapshot_tournoi ON audit_snapshot(tournoi_id);

-- 31. KPI d usage par tournoi : mesure SERVEUR agrégée, sans cookie ni tracker.
-- usage_page = un relevé par chargement de page (beacon POST /api/usage, club + tournoi actif
-- repérés côté serveur, compte seulement si une session existe déjà, NULL sinon = anonyme).
-- usage_api = santé des API (route normalisée, code réponse, latence ms ; échantillon 1 sur 10
-- des réponses normales + TOUTES les erreurs, jamais le flux SSE).
-- AUCUNE clé étrangère volontairement : un tournoi supprimé ou un club supprimé ne peut JAMAIS
-- être bloqué par ses relevés d usage ; la purge 90 jours (comme audit_log) nettoie tout.
CREATE TABLE IF NOT EXISTS usage_page (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER NOT NULL,
  tournoi_id INTEGER,
  page TEXT NOT NULL,
  compte_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_usage_page_tournoi ON usage_page(tournoi_id);
CREATE INDEX IF NOT EXISTS idx_usage_page_club ON usage_page(club_id);

CREATE TABLE IF NOT EXISTS usage_api (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER,
  tournoi_id INTEGER,
  route TEXT NOT NULL,
  code INTEGER NOT NULL,
  ms INTEGER,
  echantillon INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_usage_api_tournoi ON usage_api(tournoi_id);
CREATE INDEX IF NOT EXISTS idx_usage_api_club ON usage_api(club_id);

CREATE TABLE IF NOT EXISTS actu (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER NOT NULL,
  texte TEXT NOT NULL,
  epingle INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_actu_club ON actu(club_id);
`);

// migration : colonne auteur du journal d'audit (pseudo du compte admin à l'origine de l'action ;
// null pour les actions au code PIN ou automatiques). Inoffensive si la colonne existe déjà.
try {
  const auditCols = db.prepare('PRAGMA table_info(audit_log)').all().map(c => c.name);
  if (auditCols.length > 0 && !auditCols.includes('auteur')) db.exec('ALTER TABLE audit_log ADD COLUMN auteur TEXT');
} catch (e) { console.error('migration audit_log.auteur:', e.message); }

// purge auto du journal d'audit > 90 jours (après création du schéma) + snapshots idem
try {
  db.prepare("DELETE FROM audit_log WHERE created_at < datetime('now', '-90 days')").run();
  db.prepare("DELETE FROM audit_snapshot WHERE taken_at < datetime('now', '-90 days')").run();
} catch (e) { console.error('purge audit:', e.message); }

// 31. purge des relevés d usage (pages vues + santé API) > 90 jours, même fenêtre que le journal d audit
try {
  db.prepare("DELETE FROM usage_page WHERE created_at < datetime('now', '-90 days')").run();
  db.prepare("DELETE FROM usage_api WHERE created_at < datetime('now', '-90 days')").run();
} catch (e) { console.error('purge usage:', e.message); }

const joueurCols = db.prepare('PRAGMA table_info(joueur)').all().map(c => c.name);
if (!joueurCols.includes('statut')) {
  db.exec("ALTER TABLE joueur ADD COLUMN statut TEXT NOT NULL DEFAULT 'en_attente'");
}
const tournoiCols = db.prepare('PRAGMA table_info(tournoi)').all().map(c => c.name);
const tournoiPkCheck = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tournoi'`).get();
const idFixe = tournoiPkCheck && /CHECK\s*\(\s*id\s*=\s*1\s*\)/i.test(tournoiPkCheck.sql || '');
const manquantes = ['tetes_de_serie', 'nb_tables', 'ajustement_auto', 'seuil_distance', 'distance_speciale', 'champion_id', 'date_heure', 'lieu']
  .filter(c => !tournoiCols.includes(c));
if (tournoiCols.length > 0 && (manquantes.length > 0 || idFixe)) {
  db.pragma('foreign_keys = OFF');
  db.exec('BEGIN');
  db.exec([
    "CREATE TABLE tournoi_mig (",
    "  id INTEGER PRIMARY KEY AUTOINCREMENT",
    "  nom TEXT NOT NULL,",
    "  regle TEXT NOT NULL CHECK (regle IN ('blackball', 'ultimate')),",
    "  taille INTEGER NOT NULL CHECK (taille IN (4, 8, 16, 32, 64, 128)),",
    "  format TEXT NOT NULL CHECK (format IN ('simple', 'double')),",
    "  dko_tours INTEGER NOT NULL DEFAULT 0 CHECK (dko_tours BETWEEN 0 AND 3),",
    "  tetes_de_serie INTEGER NOT NULL DEFAULT 0,",
    "  nb_tables INTEGER NOT NULL DEFAULT 4,",
    "  ajustement_auto INTEGER NOT NULL DEFAULT 1,",
    "  seuil_distance TEXT NOT NULL DEFAULT 'jamais' CHECK (seuil_distance IN ('jamais', 'quarts', 'demis', 'finale')),",
    "  distance_speciale INTEGER NOT NULL DEFAULT 3 CHECK (distance_speciale IN (2, 3, 5, 7)),",
    "  date_heure TEXT,",
    "  lieu TEXT,",
    "  statut TEXT NOT NULL DEFAULT 'inscription' CHECK (statut IN ('inscription', 'en_cours', 'termine', 'amical')),",
    "  inscriptions_cloturees INTEGER NOT NULL DEFAULT 0,", // 128
    "  champion_id INTEGER,",
    "  created_at TEXT NOT NULL DEFAULT (datetime('now'))",
    ");"
  ].join('\n'));
  const aColonne = (n) => tournoiCols.includes(n);
  const selectCols = ['id', 'nom', 'regle', 'taille', 'format', 'dko_tours',
    aColonne('tetes_de_serie') ? 'tetes_de_serie' : '0',
    aColonne('nb_tables') ? 'nb_tables' : '4',
    aColonne('ajustement_auto') ? 'ajustement_auto' : '1',
    aColonne('seuil_distance') ? 'seuil_distance' : "'jamais'",
    aColonne('distance_speciale') ? 'distance_speciale' : '3',
      aColonne('date_heure') ? 'date_heure' : 'NULL',
      aColonne('lieu') ? 'lieu' : 'NULL',
    'statut',
    aColonne('champion_id') ? 'champion_id' : 'NULL',
    'created_at'].join(', ');
  db.exec('INSERT INTO tournoi_mig SELECT ' + selectCols + ' FROM tournoi');
  db.exec('DROP TABLE tournoi');
  db.exec('ALTER TABLE tournoi_mig RENAME TO tournoi');
  db.exec('COMMIT');
  db.pragma('foreign_keys = ON');
}
// 128. clôture explicite des inscriptions avant le tirage : colonne ADDITIVE (l ancien code la relit sans broncher)
{
  const colsTournoi128 = db.prepare('PRAGMA table_info(tournoi)').all().map(c => c.name);
  if (colsTournoi128.length > 0 && !colsTournoi128.includes('inscriptions_cloturees')) db.exec('ALTER TABLE tournoi ADD COLUMN inscriptions_cloturees INTEGER NOT NULL DEFAULT 0');
}

const matchCols = db.prepare('PRAGMA table_info(match)').all().map(c => c.name);
if (matchCols.length > 0) {
  if (!matchCols.includes('started_at')) db.exec('ALTER TABLE match ADD COLUMN started_at TEXT');
  if (!matchCols.includes('ended_at')) db.exec('ALTER TABLE match ADD COLUMN ended_at TEXT');
  const joueurCols = db.prepare("PRAGMA table_info(joueur)").all().map(c => c.name);
  if (!joueurCols.includes('compte_id')) db.exec('ALTER TABLE joueur ADD COLUMN compte_id INTEGER REFERENCES compte(id)');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_joueur_tournoi_pseudo_nocase ON joueur(tournoi_id, pseudo COLLATE NOCASE)');
  // migration match_event: ajouter 'bande' à la CHECK (SQLite -> recréer la table)
  const evSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='match_event'").get();
  if (evSql && (!evSql.sql.includes("'bande'") || !evSql.sql.includes("'time_clock'"))) {
    db.exec(`
      CREATE TABLE match_event_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id INTEGER NOT NULL REFERENCES match(id),
        joueur_id INTEGER REFERENCES joueur(id),
        type TEXT NOT NULL CHECK (type IN ('manche', 'runout', 'correction', 'forfait', 'lancement', 'bye', 'tirage', 'bande', 'time_clock')),
        detail TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO match_event_new SELECT * FROM match_event;
      DROP TABLE match_event;
      ALTER TABLE match_event_new RENAME TO match_event;
    `);
  }
  // migration: renommer l'ancienne colonne fautive 'casseur_id' si présente
  if (db.prepare("PRAGMA table_info(match)").all().some(c => c.name === 'casseur_id')) {
    try { db.exec('ALTER TABLE match RENAME COLUMN casseur_id TO casseur_id'); } catch (e) { console.error('migration casseur:', e.message); }
  }
  if (!db.prepare("PRAGMA table_info(compte)").all().some(c => c.name === 'last_login_at'))
    db.exec('ALTER TABLE compte ADD COLUMN last_login_at TEXT');
  if (!db.prepare("PRAGMA table_info(compte)").all().some(c => c.name === 'role'))
    db.exec("ALTER TABLE compte ADD COLUMN role TEXT NOT NULL DEFAULT 'user'"); // 'user' | 'admin' — session admin acceptée par requireAdmin (le PIN reste le fallback)
  if (!db.prepare("PRAGMA table_info(compte)").all().some(c => c.name === 'notif_amis_inscription'))
    db.exec('ALTER TABLE compte ADD COLUMN notif_amis_inscription INTEGER NOT NULL DEFAULT 1'); // pref "notification inscription amis"
  if (!db.prepare("PRAGMA table_info(compte)").all().some(c => c.name === 'notif_amis_match'))
    db.exec('ALTER TABLE compte ADD COLUMN notif_amis_match INTEGER NOT NULL DEFAULT 1'); // pref "notification match d'un ami"
  if (!db.prepare("PRAGMA table_info(compte)").all().some(c => c.name === 'lang'))
    db.exec('ALTER TABLE compte ADD COLUMN lang TEXT'); // langue des notifications push (null = fr), persistée par le sélecteur du bandeau
// migration 17f: comptes cloisonnés par club. Les comptes existants sont rattachés au club par défaut.
// Reconstruction de la table (l unicité pseudo/email globale laisse place à l unicité PAR club), FK coupées le temps de l'opération.
try {
  const compteCols17f = db.prepare('PRAGMA table_info(compte)').all().map(c => c.name);
  if (compteCols17f.length > 0 && !compteCols17f.includes('club_id')) {
    const hasLang17f = compteCols17f.includes('lang');
    db.pragma('foreign_keys = OFF');
    db.exec('DROP TABLE IF EXISTS compte_17f');
    db.exec(`
      CREATE TABLE compte_17f (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        club_id INTEGER NOT NULL REFERENCES club(id),
        pseudo TEXT NOT NULL COLLATE NOCASE,
        email TEXT NOT NULL COLLATE NOCASE,
        pass_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        reset_token_hash TEXT,
        reset_expires TEXT,
        last_login_at TEXT,
        notif_amis_inscription INTEGER NOT NULL DEFAULT 1,
        notif_amis_match INTEGER NOT NULL DEFAULT 1,
        ${hasLang17f ? 'lang TEXT,' : ''}
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (club_id, pseudo),
        UNIQUE (club_id, email)
      )`);
    db.prepare(`INSERT INTO compte_17f (id, club_id, pseudo, email, pass_hash, salt, reset_token_hash, reset_expires, last_login_at, notif_amis_inscription, notif_amis_match${hasLang17f ? ', lang' : ''}, created_at)
                SELECT id, (SELECT MIN(id) FROM club), pseudo, email, pass_hash, salt, reset_token_hash, reset_expires, last_login_at, notif_amis_inscription, notif_amis_match${hasLang17f ? ', lang' : ''}, created_at FROM compte`).run();
    db.exec('DROP TABLE compte');
    db.exec('ALTER TABLE compte_17f RENAME TO compte');
    db.pragma('foreign_keys = ON');
    console.log('[MIGRATION] comptes cloisonnés par club (club_id sur chaque compte, unicité pseudo/email PAR club)');
  }
} catch (e) { console.error('migration compte.club_id:', e.message); }
  if (!db.prepare("PRAGMA table_info(match)").all().some(c => c.name === 'casseur_id'))
    db.exec('ALTER TABLE match ADD COLUMN casseur_id INTEGER REFERENCES joueur(id)');
}

// ---------- multi-club: migrations club_id + club par défaut + backfill ----------
const CLUB_DEFAULT_SLUG = String(process.env.CLUB_DEFAULT_SLUG || 'ebpc').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30) || 'ebpc';
const CLUB_DEFAULT_NAME = String(process.env.CLUB_DEFAULT_NAME || 'EBPC — Pink City Billard').slice(0, 80);
function clubParDefaut() {
  let c = db.prepare('SELECT * FROM club ORDER BY id LIMIT 1').get();
  if (!c) {
    const info = db.prepare('INSERT INTO club (slug, nom) VALUES (?, ?)').run(CLUB_DEFAULT_SLUG, CLUB_DEFAULT_NAME);
    c = db.prepare('SELECT * FROM club WHERE id = ?').get(Number(info.lastInsertRowid));
  }
  return c;
}
function clubParSlug(slug) {
  // club inactif = hors résolution publique (X-Club/?club= -> 404) ; réactivation admin par slug direct
  return db.prepare('SELECT * FROM club WHERE slug = ? COLLATE NOCASE AND actif = 1').get(String(slug || '').trim().toLowerCase()) || null;
}
if (!db.prepare("PRAGMA table_info(tournoi)").all().some(c => c.name === 'club_id'))
  db.exec('ALTER TABLE tournoi ADD COLUMN club_id INTEGER REFERENCES club(id)');
// 19d. Zone de tables du tournoi : numéros de billards du club réservés à CE tournoi
// (ex: l Open sur 1-4, la consolande sur 5-8), NULL = toutes les tables comme avant
if (!db.prepare("PRAGMA table_info(tournoi)").all().some(c => c.name === 'zone_tables'))
  db.exec('ALTER TABLE tournoi ADD COLUMN zone_tables TEXT');
// 81. Tournoi consolante automatique : consolante_tours = nb de tours du tournoi principal dont
// les perdants alimentent la consolante (0 = off) ; consolante_id = tournoi consolante auto-crée au
// tirage (PAS de FK: lien inter-tournois, vidé si la cible n'existe plus, ex. après un import)
if (!db.prepare("PRAGMA table_info(tournoi)").all().some(c => c.name === 'consolante_tours'))
  db.exec('ALTER TABLE tournoi ADD COLUMN consolante_tours INTEGER NOT NULL DEFAULT 0');
if (!db.prepare("PRAGMA table_info(tournoi)").all().some(c => c.name === 'consolante_id'))
  db.exec('ALTER TABLE tournoi ADD COLUMN consolante_id INTEGER');
if (!db.prepare("PRAGMA table_info(tournoi)").all().some(c => c.name === 'time_clock_minutes'))
  db.exec('ALTER TABLE tournoi ADD COLUMN time_clock_minutes INTEGER NOT NULL DEFAULT 0'); // 298 (#7): 0 = OFF (défaut, inactif à la création), sinon durée max du match en minutes (UI défaut 60 = 1h), modifiable même tournoi lancé
if (!db.prepare("PRAGMA table_info(match)").all().some(c => c.name === 'mort_subite'))
  db.exec('ALTER TABLE match ADD COLUMN mort_subite INTEGER NOT NULL DEFAULT 0'); // 298: 1 = time clock atteint à égalité -> la prochaine manche déclarée termine le match (mort subite)
if (!db.prepare("PRAGMA table_info(tournoi)").all().some(c => c.name === 'est_consolante'))
  db.exec('ALTER TABLE tournoi ADD COLUMN est_consolante INTEGER NOT NULL DEFAULT 0');
if (!db.prepare("PRAGMA table_info(tournoi)").all().some(c => c.name === 'evenement'))
  db.exec("ALTER TABLE tournoi ADD COLUMN evenement TEXT NOT NULL DEFAULT ''"); // 176 (ROADMAP 138)
if (!db.prepare("PRAGMA table_info(tournoi)").all().some(c => c.name === 'categorie'))
  db.exec("ALTER TABLE tournoi ADD COLUMN categorie TEXT NOT NULL DEFAULT ''"); // 176 (ROADMAP 138)
// 187: nettoyage au boot — jamais de chaîne littérale "null"/"undefined" (sinon « nullnull » affiché à côté du nom du tournoi sur le hub)
db.exec("UPDATE tournoi SET categorie = '' WHERE categorie IN ('null','undefined')");
db.exec("UPDATE tournoi SET evenement = '' WHERE evenement IN ('null','undefined')");

// 202 (ROADMAP 101): ELO optionnel par tournoi — rating_officiel = 0 -> tournoi amical (aucun ELO),
// rating_min > 0 -> inscription restreinte (compte requis + ELO >= min)
if (!db.prepare("PRAGMA table_info(tournoi)").all().some(c => c.name === 'rating_officiel'))
  db.exec('ALTER TABLE tournoi ADD COLUMN rating_officiel INTEGER NOT NULL DEFAULT 1');
if (!db.prepare("PRAGMA table_info(tournoi)").all().some(c => c.name === 'rating_min'))
  db.exec('ALTER TABLE tournoi ADD COLUMN rating_min INTEGER NOT NULL DEFAULT 0');

// 203 (ROADMAP 102): RSVP « je participe / absent » du joueur + flag one-shot du rappel push « la veille »
if (!db.prepare("PRAGMA table_info(joueur)").all().some(c => c.name === 'rsvp'))
  db.exec("ALTER TABLE joueur ADD COLUMN rsvp TEXT"); // NULL | 'participe' | 'absent'
if (!db.prepare("PRAGMA table_info(tournoi)").all().some(c => c.name === 'rappel_veille_envoye'))
  db.exec('ALTER TABLE tournoi ADD COLUMN rappel_veille_envoye INTEGER NOT NULL DEFAULT 0');

// 204 (ROADMAP #8 + #131): préinscription à valider par le club (par tournoi) + statuts 'demande' / 'liste_attente'
if (!db.prepare("PRAGMA table_info(tournoi)").all().some(c => c.name === 'validation_requise'))
  db.exec('ALTER TABLE tournoi ADD COLUMN validation_requise INTEGER NOT NULL DEFAULT 0');
// 216 (défis / matchs amicaux): le CHECK de tournoi.statut gagne 'amical' — rebuild pour les BDD existantes
{
  const sqlT216 = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tournoi'").get();
  if (sqlT216 && !sqlT216.sql.includes("'amical'")) {
    const cols216 = ['id', 'club_id', 'nom', 'regle', 'taille', 'format', 'dko_tours', 'tetes_de_serie', 'nb_tables', 'ajustement_auto', 'seuil_distance', 'distance_speciale', 'date_heure', 'lieu', 'zone_tables', 'statut', 'champion_id', 'consolante_tours', 'consolante_id', 'est_consolante', 'evenement', 'categorie', 'inscriptions_cloturees', 'rating_officiel', 'rating_min', 'rappel_veille_envoye', 'validation_requise', 'created_at'];
    db.pragma('foreign_keys = OFF');
    db.exec('BEGIN');
    db.exec(`CREATE TABLE tournoi_mig_216 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER REFERENCES club(id),
  nom TEXT NOT NULL,
  regle TEXT NOT NULL CHECK (regle IN ('blackball', 'ultimate')),
  taille INTEGER NOT NULL CHECK (taille IN (4, 8, 16, 32, 64, 128)),
  format TEXT NOT NULL CHECK (format IN ('simple', 'double')),
  dko_tours INTEGER NOT NULL DEFAULT 0 CHECK (dko_tours BETWEEN 0 AND 3),
  tetes_de_serie INTEGER NOT NULL DEFAULT 0,
  nb_tables INTEGER NOT NULL DEFAULT 4,
  ajustement_auto INTEGER NOT NULL DEFAULT 1,
  seuil_distance TEXT NOT NULL DEFAULT 'jamais' CHECK (seuil_distance IN ('jamais', 'quarts', 'demis', 'finale')),
  distance_speciale INTEGER NOT NULL DEFAULT 3 CHECK (distance_speciale IN (2, 3, 5, 7)),
  date_heure TEXT,
  lieu TEXT,
  zone_tables TEXT,
  statut TEXT NOT NULL DEFAULT 'inscription' CHECK (statut IN ('inscription', 'en_cours', 'termine', 'amical')),
  champion_id INTEGER REFERENCES joueur(id),
  consolante_tours INTEGER NOT NULL DEFAULT 0 CHECK (consolante_tours BETWEEN 0 AND 3),
  consolante_id INTEGER,
  est_consolante INTEGER NOT NULL DEFAULT 0,
  evenement TEXT NOT NULL DEFAULT '',
  categorie TEXT NOT NULL DEFAULT '',
  inscriptions_cloturees INTEGER NOT NULL DEFAULT 0,
  rating_officiel INTEGER NOT NULL DEFAULT 1,
  rating_min INTEGER NOT NULL DEFAULT 0,
  rappel_veille_envoye INTEGER NOT NULL DEFAULT 0,
  validation_requise INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
    db.exec('INSERT INTO tournoi_mig_216 (' + cols216.join(', ') + ') SELECT ' + cols216.join(', ') + ' FROM tournoi');
    db.exec('DROP TABLE tournoi');
    db.exec('ALTER TABLE tournoi_mig_216 RENAME TO tournoi');
    db.exec('COMMIT');
    db.pragma('foreign_keys = ON');
  }
}
// élargissement du CHECK de joueur.statut : rebuild de la table (pattern tournoi_mig) — 'demande' + 'liste_attente' (+ 'inscrit'/'absent' tolérés)
{
  const sqlJ204 = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'joueur'`).get();
  if (sqlJ204 && /CHECK\s*\(\s*statut\s+IN\s*\('en_attente',\s*'paye'\)/i.test(sqlJ204.sql || '')) {
    db.pragma('foreign_keys = OFF');
    db.exec('BEGIN');
    db.exec(`CREATE TABLE joueur_mig_204 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournoi_id INTEGER NOT NULL REFERENCES tournoi(id),
  pseudo TEXT NOT NULL,
  tete_de_serie INTEGER,
  statut TEXT NOT NULL DEFAULT 'en_attente' CHECK (statut IN ('en_attente', 'paye', 'inscrit', 'absent', 'demande', 'liste_attente')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  compte_id INTEGER REFERENCES compte(id),
  rsvp TEXT,
  UNIQUE (tournoi_id, pseudo)
)`);
    db.exec(`INSERT INTO joueur_mig_204 (id, tournoi_id, pseudo, tete_de_serie, statut, created_at, compte_id, rsvp) SELECT id, tournoi_id, pseudo, tete_de_serie, statut, created_at, compte_id, rsvp FROM joueur`);
    db.exec('DROP TABLE joueur');
    db.exec('ALTER TABLE joueur_mig_204 RENAME TO joueur');
    db.exec('COMMIT');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_joueur_tournoi_pseudo_nocase ON joueur(tournoi_id, pseudo COLLATE NOCASE)');
    db.pragma('foreign_keys = ON');
  }
}

// 190. « Disponible pour jouer » : annonce one-shot d'un joueur dans un club (créneau début/fin en UTC naive + message),
// visible UNIQUEMENT jusqu'à la fin du créneau (expire_at = fin) — jamais de périodicité ; purge au boot et au GET.
db.exec(`CREATE TABLE IF NOT EXISTS disponibilite (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER NOT NULL,
  compte_id INTEGER,
  pseudo TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  debut TEXT NOT NULL,
  fin TEXT NOT NULL,
  expire_at TEXT NOT NULL,
  statut TEXT NOT NULL DEFAULT 'ouverte',
  pris_par TEXT,
  pris_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_disponibilite_190 ON disponibilite (club_id, statut, expire_at)');
db.exec("DELETE FROM disponibilite WHERE expire_at <= datetime('now')"); // 190: purge des annonces expirées au boot

// 194/196. Encouragements des spectateurs dans le fil du tournoi (« Allez Seb ! 👏 ») — archivés AVEC le tournoi (196 : plus de purge à 7 jours, purge des orphelins uniquement)
db.exec(`CREATE TABLE IF NOT EXISTS fil_msg (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER NOT NULL,
  tournoi_id INTEGER NOT NULL,
  auteur_pseudo TEXT NOT NULL,
  compte_id INTEGER,
  cible_pseudo TEXT NOT NULL,
  texte TEXT NOT NULL,
  reply_to TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_fil_msg_194 ON fil_msg (tournoi_id, created_at)');
if (!db.prepare("PRAGMA table_info(fil_msg)").all().some(c => c.name === 'reply_to'))
  db.exec('ALTER TABLE fil_msg ADD COLUMN reply_to TEXT'); // 196: réponse à une ligne du fil (clé client, pas de FK)
db.exec('DELETE FROM fil_msg WHERE tournoi_id NOT IN (SELECT id FROM tournoi)'); // 196: le fil est archivé avec son tournoi — purge des orphelins uniquement (plus de purge à 7 jours)

// 205 (ROADMAP 135): signalements joueur/match -> file examinée par l'équipe du club (résoudre/rejeter + commentaire)
db.exec(`CREATE TABLE IF NOT EXISTS signalement (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER NOT NULL,
  tournoi_id INTEGER,
  match_id INTEGER,
  joueur_id INTEGER,
  auteur_pseudo TEXT NOT NULL,
  auteur_compte_id INTEGER,
  motif TEXT NOT NULL,
  statut TEXT NOT NULL DEFAULT 'ouvert' CHECK (statut IN ('ouvert', 'resolu', 'rejete')),
  commentaire TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  traite_at TEXT,
  traite_par TEXT
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_signalement_club_205 ON signalement(club_id, statut)');
db.exec('DELETE FROM signalement WHERE tournoi_id IS NOT NULL AND tournoi_id NOT IN (SELECT id FROM tournoi)'); // archivé avec le tournoi, purge des orphelins

// 216 (défis / matchs amicaux, ROADMAP « défier depuis la recherche joueur »): table defi
db.exec(`CREATE TABLE IF NOT EXISTS defi (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER REFERENCES club(id),
  createur_compte_id INTEGER REFERENCES compte(id),
  createur_joueur_id INTEGER NOT NULL REFERENCES joueur(id),
  createur_pseudo TEXT NOT NULL,
  cible_joueur_id INTEGER NOT NULL REFERENCES joueur(id),
  manches INTEGER NOT NULL DEFAULT 3 CHECK (manches IN (3, 4, 5, 6, 7, 8)),
  statut TEXT NOT NULL DEFAULT 'en_attente' CHECK (statut IN ('en_attente', 'accepte', 'refuse', 'annule')),
  match_id INTEGER REFERENCES match(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  repondu_at TEXT
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_defi_club_216 ON defi(club_id, statut)');
db.exec('DELETE FROM defi WHERE club_id NOT IN (SELECT id FROM club) OR createur_joueur_id NOT IN (SELECT id FROM joueur) OR cible_joueur_id NOT IN (SELECT id FROM joueur)'); // purge des orphelins

// 217 (matchs amicaux au niveau plateforme): defi.club_id devient nullable, défis existants passés en club_id NULL ; tournoi amical en club_id NULL
{
  const sqlD217 = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'defi'").get();
  if (sqlD217 && sqlD217.sql.includes('club_id INTEGER NOT NULL')) {
    db.pragma('foreign_keys = OFF');
    db.exec('BEGIN');
    db.exec(`CREATE TABLE defi_mig_217 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER REFERENCES club(id),
  createur_compte_id INTEGER REFERENCES compte(id),
  createur_joueur_id INTEGER NOT NULL REFERENCES joueur(id),
  createur_pseudo TEXT NOT NULL,
  cible_joueur_id INTEGER NOT NULL REFERENCES joueur(id),
  manches INTEGER NOT NULL DEFAULT 3 CHECK (manches IN (3, 5, 7)),
  statut TEXT NOT NULL DEFAULT 'en_attente' CHECK (statut IN ('en_attente', 'accepte', 'refuse', 'annule')),
  match_id INTEGER REFERENCES match(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  repondu_at TEXT
)`);
    db.exec('INSERT INTO defi_mig_217 (id, club_id, createur_compte_id, createur_joueur_id, createur_pseudo, cible_joueur_id, manches, statut, match_id, created_at, repondu_at) SELECT id, NULL, createur_compte_id, createur_joueur_id, createur_pseudo, cible_joueur_id, manches, statut, match_id, created_at, repondu_at FROM defi');
    db.exec('DROP TABLE defi');
    db.exec('ALTER TABLE defi_mig_217 RENAME TO defi');
    db.exec('COMMIT');
    db.pragma('foreign_keys = ON');
    db.exec('CREATE INDEX IF NOT EXISTS idx_defi_club_216 ON defi(club_id, statut)');
  }
}
db.exec("UPDATE tournoi SET club_id = NULL WHERE statut = 'amical' AND club_id IS NOT NULL"); // 217: le tournoi amical est plateforme (club_id NULL)

// 206 (ROADMAP 35): chat live modéré du tournoi (SSE via etat.chat_msgs) + bannissements temporaires du club
db.exec(`CREATE TABLE IF NOT EXISTS chat_msg (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER NOT NULL,
  tournoi_id INTEGER NOT NULL,
  auteur_pseudo TEXT NOT NULL,
  compte_id INTEGER,
  texte TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_chat_msg_tournoi_206 ON chat_msg(tournoi_id, id)');
db.exec('DELETE FROM chat_msg WHERE tournoi_id NOT IN (SELECT id FROM tournoi)'); // archivé avec le tournoi, purge des orphelins
db.exec(`CREATE TABLE IF NOT EXISTS chat_ban (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER NOT NULL,
  compte_id INTEGER,
  pseudo TEXT,
  jusqua TEXT NOT NULL,
  raison TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_chat_ban_club_206 ON chat_ban(club_id)');
// 260. Usage LLM de l'agent par club et par mois (quota mensuel AGENT_QUOTA_MSGS / quotas_json.agent_msgs)
db.exec(`CREATE TABLE IF NOT EXISTS agent_usage (
  club_id INTEGER NOT NULL,
  mois TEXT NOT NULL,
  msgs INTEGER NOT NULL DEFAULT 0,
  tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (club_id, mois)
)`);
db.exec("DELETE FROM chat_ban WHERE jusqua <= datetime('now')"); // purge des bannissements expirés au boot

// 199. Lien arbitre du match (ROADMAP 6) : token secret par match, jamais exposé dans les payloads publics
if (!db.prepare("PRAGMA table_info(match)").all().some(c => c.name === 'ref_token'))
  db.exec('ALTER TABLE match ADD COLUMN ref_token TEXT');
// 259. Code d'accès par match (saisie des scores protégée) + protection par tournoi + token anti-spoof des messages anonymes
if (!db.prepare("PRAGMA table_info(match)").all().some(c => c.name === 'code_acces'))
  db.exec('ALTER TABLE match ADD COLUMN code_acces TEXT');
{
  const crypto259 = require('crypto');
  const alpha259 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans 0/O/1/I (lisible à voix haute)
  const manquants259 = db.prepare("SELECT id FROM match WHERE code_acces IS NULL OR code_acces = ''").all();
  const upd259 = db.prepare('UPDATE match SET code_acces = ? WHERE id = ?');
  for (const r of manquants259) {
    const b259 = crypto259.randomBytes(6);
    upd259.run(Array.from(b259).map(x => alpha259[x % alpha259.length]).join(''), r.id);
  }
}
if (!db.prepare("PRAGMA table_info(tournoi)").all().some(c => c.name === 'score_protege'))
  db.exec('ALTER TABLE tournoi ADD COLUMN score_protege INTEGER NOT NULL DEFAULT 0'); // 259: 0 = ouvert (historique, défaut API), 1 = code requis ; case cochée par défaut dans le formulaire admin
if (!db.prepare("PRAGMA table_info(chat_msg)").all().some(c => c.name === 'token_hash'))
  db.exec('ALTER TABLE chat_msg ADD COLUMN token_hash TEXT'); // 259: hash sha256 du token remis une fois à l'auteur
if (!db.prepare("PRAGMA table_info(fil_msg)").all().some(c => c.name === 'token_hash'))
  db.exec('ALTER TABLE fil_msg ADD COLUMN token_hash TEXT');
if (!db.prepare("PRAGMA table_info(disponibilite)").all().some(c => c.name === 'token_hash'))
  db.exec('ALTER TABLE disponibilite ADD COLUMN token_hash TEXT'); // 265: hash sha256 du token remis une fois à l’auteur (anti-spoof DELETE, comme chat_msg/fil_msg 259)
if (!db.prepare("PRAGMA table_info(compte)").all().some(c => c.name === 'elo'))
  db.exec('ALTER TABLE compte ADD COLUMN elo INTEGER NOT NULL DEFAULT 1200'); // 201 (ROADMAP 9): ELO all-time par compte (base 1200, K=32)
if (!db.prepare("PRAGMA table_info(match)").all().some(c => c.name === 'elo_json'))
  db.exec('ALTER TABLE match ADD COLUMN elo_json TEXT'); // 201: trace de l'ELO appliquée au match (revert sur rouvrir/correction)
// 84. Mode démo du club : bac à sable dont les données sont jetables (reset réservé admin/super-admin)
if (!db.prepare("PRAGMA table_info(club)").all().some(c => c.name === 'demo'))
  db.exec('ALTER TABLE club ADD COLUMN demo INTEGER NOT NULL DEFAULT 0');
if (!db.prepare("PRAGMA table_info(club)").all().some(c => c.name === 'quotas_json'))
  db.exec('ALTER TABLE club ADD COLUMN quotas_json TEXT'); // 37. quotas du club (JSON, null = quotas par défaut = illimité)
if (!db.prepare("PRAGMA table_info(compte)").all().some(c => c.name === 'actif'))
  db.exec('ALTER TABLE compte ADD COLUMN actif INTEGER NOT NULL DEFAULT 1'); // 37. modération plateforme : 0 = suspendu (sessions invalidées, connexion refusée)
if (!db.prepare("PRAGMA table_info(compte)").all().some(c => c.name === 'profil_json'))
  db.exec('ALTER TABLE compte ADD COLUMN profil_json TEXT'); // 200 (ROADMAP 96): fiche publique optionnelle {club, pays, cuescore}, opt-in RGPD
if (!db.prepare("PRAGMA table_info(audit_log)").all().some(c => c.name === 'club_id'))
  db.exec('ALTER TABLE audit_log ADD COLUMN club_id INTEGER REFERENCES club(id)');
if (!db.prepare("PRAGMA table_info(audit_snapshot)").all().some(c => c.name === 'club_id'))
  db.exec('ALTER TABLE audit_snapshot ADD COLUMN club_id INTEGER REFERENCES club(id)');
if (!db.prepare("PRAGMA table_info(push_subscription)").all().some(c => c.name === 'club_id'))
  db.exec('ALTER TABLE push_subscription ADD COLUMN club_id INTEGER REFERENCES club(id)');
{
  const defId = clubParDefaut().id;
  db.prepare("UPDATE tournoi SET club_id = ? WHERE club_id IS NULL AND statut <> 'amical'").run(defId); // 217: le tournoi amical (statut 'amical') reste plateforme (club_id NULL)
  db.prepare('UPDATE audit_log SET club_id = ? WHERE club_id IS NULL').run(defId);
  db.prepare('UPDATE audit_snapshot SET club_id = COALESCE((SELECT t.club_id FROM tournoi t WHERE t.id = audit_snapshot.tournoi_id), ?) WHERE club_id IS NULL').run(defId);
  db.prepare('UPDATE push_subscription SET club_id = ? WHERE club_id IS NULL').run(defId);
}
// rattrapage des comptes créés avant le rattachement étendu aux tournois passés:
// rattache au boot chaque joueur anonyme au compte portant le même pseudo (idempotent)
db.exec(`
  UPDATE joueur SET compte_id = (SELECT c.id FROM compte c WHERE c.pseudo = joueur.pseudo COLLATE NOCASE LIMIT 1)
  WHERE compte_id IS NULL
    AND EXISTS (SELECT 1 FROM compte c WHERE c.pseudo = joueur.pseudo COLLATE NOCASE)
`);

// ---------- 17u. Compte plateforme : fusion des comptes jumeaux + unicité pseudo/email sur TOUTE la plateforme ----------
// Le cloisonnement 17f laissait le même pseudo ou le même email exister dans plusieurs clubs.
// reparerComptes17u (idempotent, appelé au boot et après un import complet de base) :
//   1) fusion des comptes jumeaux (MÊME email) : le plus ancien garde tout (sessions, push, amis des deux côtés, rôles club, joueurs) ;
//   2) renommage des doublons de pseudo restants en « pseudo-slug-du-club » (admin puis connexion la plus récente gagnent le pseudo nu) ;
//   3) deux index uniques plateforme (idx17u_pseudo, idx17u_email) verrouillent l unicité pour tous les clubs.
function reparerComptes17u() {
  const res17u = { fusionnes: 0, renommes: 0 };
  try {
    // 1) fusion des jumeaux par email : le plus petit id gagne, l autre disparaît
    const jumeaux17u = db.prepare('SELECT c1.id garde_id, c2.id perdant_id FROM compte c1 JOIN compte c2 ON c2.email = c1.email COLLATE NOCASE AND c2.id > c1.id ORDER BY c1.id, c2.id').all();
    for (const j of jumeaux17u) {
      if (!db.prepare('SELECT id FROM compte WHERE id = ?').get(j.perdant_id)) continue; // déjà fusionné (jumeaux en chaîne)
      db.prepare('UPDATE OR IGNORE session SET compte_id = ? WHERE compte_id = ?').run(j.garde_id, j.perdant_id);
      db.prepare('UPDATE OR IGNORE push_subscription SET compte_id = ? WHERE compte_id = ?').run(j.garde_id, j.perdant_id);
      db.prepare('INSERT OR IGNORE INTO ami (compte_id, ami_compte_id, created_at) SELECT ?, ami_compte_id, created_at FROM ami WHERE compte_id = ?').run(j.garde_id, j.perdant_id);
      db.prepare('INSERT OR IGNORE INTO ami (compte_id, ami_compte_id, created_at) SELECT compte_id, ?, created_at FROM ami WHERE ami_compte_id = ?').run(j.garde_id, j.perdant_id);
      db.prepare('DELETE FROM ami WHERE compte_id = ? OR ami_compte_id = ? OR compte_id = ami_compte_id').run(j.perdant_id, j.perdant_id);
      db.prepare('UPDATE OR IGNORE ami_pseudo SET compte_id = ? WHERE compte_id = ?').run(j.garde_id, j.perdant_id);
      db.prepare('INSERT OR IGNORE INTO compte_club (compte_id, club_id, role, created_at) SELECT ?, club_id, role, created_at FROM compte_club WHERE compte_id = ?').run(j.garde_id, j.perdant_id);
      db.prepare('DELETE FROM compte_club WHERE compte_id = ?').run(j.perdant_id);
      db.prepare('UPDATE OR IGNORE joueur SET compte_id = ? WHERE compte_id = ?').run(j.garde_id, j.perdant_id);
      db.prepare('DELETE FROM session WHERE compte_id = ?').run(j.perdant_id);
      db.prepare('DELETE FROM push_subscription WHERE compte_id = ?').run(j.perdant_id);
      db.prepare('DELETE FROM compte WHERE id = ?').run(j.perdant_id);
      res17u.fusionnes++;
    }
    // 2) doublons de pseudo restants : le gagnant garde le pseudo nu, les autres prennent pseudo-slug-du-club
    const groupes17u = {};
    for (const c of db.prepare('SELECT id, pseudo, club_id, role, last_login_at FROM compte').all()) {
      const cle17u = String(c.pseudo).toLowerCase();
      if (!groupes17u[cle17u]) groupes17u[cle17u] = [];
      groupes17u[cle17u].push(c);
    }
    for (const cle17u of Object.keys(groupes17u)) {
      if (groupes17u[cle17u].length < 2) continue;
      groupes17u[cle17u].sort((a, b) =>
        ((b.role === 'admin') - (a.role === 'admin')) ||
        String(b.last_login_at || '').localeCompare(String(a.last_login_at || '')) ||
        (a.id - b.id));
      for (const c of groupes17u[cle17u].slice(1)) {
        const slug17u = String((db.prepare('SELECT slug FROM club WHERE id = ?').get(c.club_id) || {}).slug || 'club').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30) || 'club';
        let nouveau17u = String(c.pseudo).slice(0, 24) + '-' + slug17u;
        if (db.prepare('SELECT id FROM compte WHERE pseudo = ? COLLATE NOCASE').get(nouveau17u)) {
          let n17u = 2;
          while (db.prepare('SELECT id FROM compte WHERE pseudo = ? COLLATE NOCASE').get(nouveau17u + '-' + n17u)) n17u++;
          nouveau17u = nouveau17u + '-' + n17u;
        }
        db.prepare('UPDATE compte SET pseudo = ? WHERE id = ?').run(nouveau17u, c.id);
        res17u.renommes++;
      }
    }
    // 3) verrou plateforme : unicité pseudo/email sur TOUTE la plateforme
    db.exec('DROP INDEX IF EXISTS idx17u_pseudo');
    db.exec('DROP INDEX IF EXISTS idx17u_email');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx17u_pseudo ON compte(pseudo)');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx17u_email ON compte(email)');
  } catch (e) { console.error('[MIGRATION] compte plateforme (17u):', e.message); }
  return res17u;
}

try {
  const res17u = reparerComptes17u();
  if (res17u.fusionnes || res17u.renommes) console.log('[MIGRATION] compte plateforme (17u): ' + res17u.fusionnes + ' fusion(s) email, ' + res17u.renommes + ' renommage(s) pseudo');
} catch (e) { console.error('boot reparerComptes17u:', e.message); }

function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}
function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}
function delSetting(key) {
  db.prepare('DELETE FROM settings WHERE key = ?').run(key);
}

// snapshot de l'état complet du tournoi actif, indexé sur l'événement d'audit
function snapshotTournoiActif(auditId, clubId) {
  try {
    const t = clubId != null
      ? db.prepare("SELECT * FROM tournoi WHERE club_id = ? AND statut IN ('inscription', 'en_cours') AND COALESCE(est_consolante, 0) = 0 ORDER BY id DESC LIMIT 1").get(clubId)
      : db.prepare("SELECT * FROM tournoi WHERE statut IN ('inscription', 'en_cours') AND COALESCE(est_consolante, 0) = 0 ORDER BY id DESC LIMIT 1").get();
    if (!t) return;
    const payload = JSON.stringify({
      tournoi: t,
      joueurs: db.prepare('SELECT * FROM joueur WHERE tournoi_id = ? ORDER BY id').all(t.id),
      matchs: db.prepare('SELECT * FROM match WHERE tournoi_id = ? ORDER BY id').all(t.id),
      events: db.prepare('SELECT * FROM match_event WHERE match_id IN (SELECT id FROM match WHERE tournoi_id = ?) ORDER BY id').all(t.id),
      distances: db.prepare('SELECT * FROM distance_round WHERE tournoi_id = ? ORDER BY round').all(t.id),
      tables: db.prepare('SELECT * FROM table_billard WHERE tournoi_id = ? ORDER BY numero').all(t.id),
    });
    db.prepare('INSERT INTO audit_snapshot (audit_id, tournoi_id, club_id, payload) VALUES (?, ?, ?, ?)').run(auditId, t.id, t.club_id != null ? t.club_id : clubParDefaut().id, payload);
    // on garde seulement les 200 derniers snapshots du tournoi (évite que la BDD grossisse sans fin)
    db.prepare('DELETE FROM audit_snapshot WHERE tournoi_id = ? AND id NOT IN (SELECT id FROM audit_snapshot WHERE tournoi_id = ? ORDER BY id DESC LIMIT 200)').run(t.id, t.id);
  } catch (e) { console.error('snapshot:', e.message); }
}

function logAudit(action, cible, avant, apres, clubId, auteur) {
  if (clubId == null) clubId = clubParDefaut().id;
  const info = db.prepare('INSERT INTO audit_log (action, cible, avant, apres, club_id, auteur) VALUES (?, ?, ?, ?, ?, ?)')
    .run(action, cible != null ? String(cible) : null,
      avant != null ? JSON.stringify(avant) : null,
      apres != null ? JSON.stringify(apres) : null,
      clubId,
      auteur != null ? String(auteur) : null);
  snapshotTournoiActif(Number(info.lastInsertRowid), clubId);
}

// ---------- 37. quotas d un club (colonne club.quotas_json) ----------
// JSON {"tournois_actifs": N, "joueurs": M} ; 0 (ou absent) = illimité, défaut sûr pour ne rien casser.
const QUOTAS_DEFAUT_37 = { tournois_actifs: 0, joueurs: 0 };
function quotasClub(club) {
  let q = {};
  try { q = club && club.quotas_json ? JSON.parse(club.quotas_json) : {}; } catch { q = {}; }
  if (!q || typeof q !== 'object' || Array.isArray(q)) q = {};
  const borne = (v, max) => (Number.isInteger(v) && v >= 0 && v <= max) ? v : 0;
  return { tournois_actifs: borne(q.tournois_actifs, 50), joueurs: borne(q.joueurs, 100000), agent_msgs: borne(q.agent_msgs, 1000000) }; // 265: agent_msgs exposé (quota LLM mensuel, 260)
}
// null si valide, sinon le message d erreur (400)
function validerQuotas37(q) {
  if (!q || typeof q !== 'object' || Array.isArray(q)) return 'quotas invalide (objet {tournois_actifs, joueurs} attendu)';
  if (!Number.isInteger(q.tournois_actifs) || q.tournois_actifs < 0 || q.tournois_actifs > 50) return 'quotas.tournois_actifs invalide (entier 0-50, 0 = illimité)';
  if (!Number.isInteger(q.joueurs) || q.joueurs < 0 || q.joueurs > 100000) return 'quotas.joueurs invalide (entier 0-100000, 0 = illimité)';
  if (q.agent_msgs !== undefined && (!Number.isInteger(q.agent_msgs) || q.agent_msgs < 0 || q.agent_msgs > 1000000)) return 'quotas.agent_msgs invalide (entier 0-1000000, 0 = illimité)'; // 260: quota LLM mensuel de l'agent
  return null;
}

// 222: distances élargies (4, 6, 8 en plus de 2/3/5/7) pour tournois, événements et défis.
// SQLite ne permet pas d ALTER un CHECK : rebuild de la table avec le CHECK élargi, index conservés.
function elargirCheck222(table, fragOld, fragNew) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  if (!row || !row.sql || !row.sql.includes(fragOld)) return;
  const idx = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL").all(table).map(r => r.sql);
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  db.pragma('foreign_keys = OFF');
  db.exec('BEGIN');
  db.exec(row.sql.replace(new RegExp('CREATE TABLE (IF NOT EXISTS )?"?' + table + '"? \\(', 'i'), `CREATE TABLE ${table}_mig_222 (`).replace(fragOld, fragNew));
  db.exec(`INSERT INTO ${table}_mig_222 (${cols.join(', ')}) SELECT ${cols.join(', ')} FROM ${table}`);
  db.exec(`DROP TABLE ${table}`);
  db.exec(`ALTER TABLE ${table}_mig_222 RENAME TO ${table}`);
  db.exec('COMMIT');
  db.pragma('foreign_keys = ON');
  for (const s of idx) { try { db.exec(s); } catch (e) {} }
}
elargirCheck222('tournoi', 'distance_speciale IN (2, 3, 5, 7)', 'distance_speciale IN (2, 3, 4, 5, 6, 7, 8)');
elargirCheck222('distance_round', 'manches IN (2, 3, 5, 7)', 'manches IN (2, 3, 4, 5, 6, 7, 8)');
elargirCheck222('defi', 'manches IN (3, 5, 7)', 'manches IN (3, 4, 5, 6, 7, 8)');

// ---------- 237. Annuaire public des salles de billard (source billard-passion.fr, géocodé API Adresse) ----------
// Données publiques embarquées dans data/annuaire.json (voir scripts/annuaire-import.js) ; les salles
// "plus en activité / définitivement fermées" sont importées avec actif = 0 et ne sont JAMAIS servies.
db.exec(`CREATE TABLE IF NOT EXISTS club_externe (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nom TEXT NOT NULL,
  adresse TEXT NOT NULL DEFAULT '',
  ville TEXT NOT NULL DEFAULT '',
  cp TEXT NOT NULL DEFAULT '',
  departement TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  tel TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  lat REAL,
  lon REAL,
  ffb INTEGER NOT NULL DEFAULT 0,
  salle_commerciale INTEGER NOT NULL DEFAULT 0,
  type_lieu TEXT NOT NULL DEFAULT '',
  disciplines_json TEXT NOT NULL DEFAULT '{}',
  actif INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'billard-passion.fr',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_club_externe_actif ON club_externe(actif)');
db.exec('CREATE INDEX IF NOT EXISTS idx_club_externe_geo ON club_externe(lat, lon)');
function lireAnnuaireJson237() {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'annuaire.json'), 'utf8')); // 237: embarqué dans src/ (jamais exclu du build Docker, contrairement à data/)
    return (data && Array.isArray(data.clubs)) ? data.clubs : [];
  } catch (e) { return []; }
}
function insererAnnuaire237(rows) {
  if (!rows.length) return 0;
  const ins = db.prepare('INSERT INTO club_externe (nom, adresse, ville, cp, departement, region, tel, email, lat, lon, ffb, salle_commerciale, type_lieu, disciplines_json, actif, source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const tx = db.transaction((rs) => {
    for (const r of rs) ins.run(
      String(r.nom || '').slice(0, 120), String(r.adresse || '').slice(0, 200), String(r.ville || '').slice(0, 80),
      String(r.cp || '').slice(0, 10), String(r.departement || '').slice(0, 60), String(r.region || '').slice(0, 60),
      String(r.tel || '').slice(0, 30), String(r.email || '').slice(0, 120),
      r.lat != null && !Number.isNaN(Number(r.lat)) ? Number(r.lat) : null,
      r.lon != null && !Number.isNaN(Number(r.lon)) ? Number(r.lon) : null,
      r.ffb ? 1 : 0, r.salle_commerciale ? 1 : 0, String(r.type_lieu || '').slice(0, 120),
      JSON.stringify(r.disciplines || {}), r.actif === 0 ? 0 : 1, String(r.source || 'billard-passion.fr').slice(0, 60));
  });
  tx(rows);
  return rows.length;
}
function seedAnnuaire237() { // seed au boot UNIQUEMENT si la table est vide (ne jamais écraser un refresh manuel)
  const nb = db.prepare('SELECT COUNT(*) c FROM club_externe').get().c;
  if (nb > 0) return 0;
  return insererAnnuaire237(lireAnnuaireJson237());
}
seedAnnuaire237();
function reloadAnnuaire237() { // 238: recharge l'annuaire importé depuis src/annuaire.json — PRÉSERVE les salles ajoutées à la main (source='manuel')
  db.prepare("DELETE FROM club_externe WHERE source = 'billard-passion.fr'").run();
  return insererAnnuaire237(lireAnnuaireJson237());
}

// ---------- 240. Agent LLM du club : historique des messages (user = compte, assistant = agent) ----------
db.exec(`CREATE TABLE IF NOT EXISTS agent_msg (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER NOT NULL REFERENCES club(id) ON DELETE CASCADE,
  compte_id INTEGER REFERENCES compte(id) ON DELETE SET NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','assistant')),
  contenu TEXT NOT NULL DEFAULT '',
  props_json TEXT NOT NULL DEFAULT '[]', -- propositions cliquables de l'agent [{label, tool, args, danger, fait}]
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_agent_msg_club ON agent_msg(club_id, id)');

// ---------- 275. Pronostics gratuits (points, jamais d'argent) : champion (avant tirage) + gagnant d'un match (avant lancement) ----------
db.exec(`CREATE TABLE IF NOT EXISTS pronostic (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER NOT NULL REFERENCES club(id) ON DELETE CASCADE,
  tournoi_id INTEGER NOT NULL REFERENCES tournoi(id) ON DELETE CASCADE,
  compte_id INTEGER NOT NULL REFERENCES compte(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('champion','match')),
  cible_id INTEGER NOT NULL, -- tournoi_id (champion) ou match_id (match)
  valeur INTEGER NOT NULL,  -- joueur_id prédit (champion du tournoi ou gagnant du match)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (compte_id, tournoi_id, type, cible_id) -- un prono modifiable tant que le résultat n'est pas connu
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_pronostic_tournoi ON pronostic(tournoi_id)');

// ---------- 284. Pronos « tournoi dans le tournoi » : ajustements manuels admin + barème de points par club ----------
db.exec(`CREATE TABLE IF NOT EXISTS prono_ajustement (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER NOT NULL REFERENCES club(id) ON DELETE CASCADE,
  compte_id INTEGER NOT NULL REFERENCES compte(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL,          -- points ajoutes (ou retires si negatif)
  motif TEXT NOT NULL DEFAULT '',
  par_compte_id INTEGER REFERENCES compte(id) ON DELETE SET NULL, -- admin auteur
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_prono_ajust_club ON prono_ajustement(club_id, created_at)');

// ---------- 290. Quiz du jour (éducatif, SANS classement) : une réponse unique par (compte, club, jour UTC) ----------
db.exec(`CREATE TABLE IF NOT EXISTS quiz_reponse (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER NOT NULL REFERENCES club(id) ON DELETE CASCADE, -- club d'où la réponse a été faite (info seulement)
  compte_id INTEGER NOT NULL REFERENCES compte(id) ON DELETE CASCADE,
  jour TEXT NOT NULL, -- YYYY-MM-DD (UTC)
  reponse INTEGER NOT NULL,   -- index de l'option choisie
  bonne INTEGER NOT NULL,    -- 1 si reponse == bonne réponse
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
// 292: quiz au niveau PLATEFORME -> une seule réponse par (compte, jour), quel que soit le club (index nommé pour détecter la migration)
if (!db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_quiz_compte_jour'").get()) {
  if (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='quiz_reponse'").get()) {
    // ancienne table 290 avec UNIQUE(compte_id, club_id, jour) : on recrée proprement en gardant la 1re réponse de chaque (compte, jour)
    db.exec(`CREATE TABLE quiz_reponse_mig292 (id INTEGER PRIMARY KEY AUTOINCREMENT, club_id INTEGER NOT NULL, compte_id INTEGER NOT NULL, jour TEXT NOT NULL, reponse INTEGER NOT NULL, bonne INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
    db.exec(`INSERT OR IGNORE INTO quiz_reponse_mig292 (club_id, compte_id, jour, reponse, bonne, created_at) SELECT club_id, compte_id, jour, reponse, bonne, created_at FROM quiz_reponse`);
    db.exec('DROP TABLE quiz_reponse');
    db.exec('ALTER TABLE quiz_reponse_mig292 RENAME TO quiz_reponse');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_quiz_compte_jour ON quiz_reponse(compte_id, jour)');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_quiz_reponse_compte ON quiz_reponse(compte_id, jour)');

if (!db.prepare("PRAGMA table_info(club)").all().some(c => c.name === 'prono_pts_champion'))
  db.exec('ALTER TABLE club ADD COLUMN prono_pts_champion INTEGER NOT NULL DEFAULT 10'); // 284. points du prono champion (defaut 10)
if (!db.prepare("PRAGMA table_info(club)").all().some(c => c.name === 'prono_pts_match'))
  db.exec('ALTER TABLE club ADD COLUMN prono_pts_match INTEGER NOT NULL DEFAULT 2'); // 284. points par bon prono de match (defaut 2)


module.exports = { db, setSetting, getSetting, delSetting, logAudit, clubParDefaut, clubParSlug, reparerComptes17u, quotasClub, validerQuotas37, QUOTAS_DEFAUT_37, seedAnnuaire237, reloadAnnuaire237 };
