# ARCHITECTURE — EBPC Tournoi Billard / The Pool Corner (specs techniques détaillées)

Dernière mise à jour : ticket 316 (ménage) + 317 (ce doc) + 318 (banque quiz 500+ : `src/quiz-bank/`). Batterie : 1219 checks.

## 1. Stack

- **Node 22 + Express 4**, `better-sqlite3` (WAL) pour la persistance, `web-push` (VAPID) pour les
  notifications, `qrcode` pour les QR SVG. Aucune dépendance lourde côté front.
- **Front 100 % vanilla** : `public/*.html` avec JS inline + `public/common.js` (partagé),
  `admin-common.js`, `compte-vues.js`, `push-client.js`, `sw.js` (service worker). PWA installable
  par club (manifeste dynamique, icônes/splash générés).
- **Multi-club SaaS** : un seul déploiement sert N clubs (`club` en base, résolution par
  `X-Club` / `?club=` / sous-domaine), marque plateforme « The Pool Corner ».
- Cibles de déploiement : **Fly.io** (app de test `ebpc-tournoi-billard-test` auto-déployée sur
  `staging` après CI verte ; prod sur `main` uniquement, voir §11).

## 2. Arborescence des modules (`src/`)

| Fichier | Rôle | ~lignes |
|---|---|---|
| `server.js` | **Assemblage pur** : requires, config, factories, middlewares, montages des routeurs, `/api/health`, 404, handler d'erreur, boot `listen` + arrêt propre | 704 |
| `db.js` | Connexion better-sqlite3 (WAL), **migrations au boot** (ALTER/CREATE idempotents), seed clubs, exports utilitaires (`clubParSlug`, `quotasClub`, `logAudit`, …) | 1014 |
| `matchs.js` | Moteur de matchs : création, bande/manche/runout/retirer, fin de match, sync ELO, `promouvoirListeAttente204`, réparation (`libererTableSiReattribuee258`) | 814 |
| `bracket.js` | Génération des tableaux (simple/double KO + consolante), appariement 1er tour, tirages, byes | 491 |
| `comptes.js` | Comptes plateforme multi-club, sessions, rôles (`compteRoutes304` = routeur Express) | 690 |
| `push.js` | web-push VAPID, abonnements, notificateurs métier (`pushRoutes306` = routeur) | 778 |
| `agent.js` | Agent LLM du club (chatbot admin, tools, quotas, SSE) | 745 |
| `quiz.js` | Quiz du jour (`questionDuJour`, hash déterministe plateforme) + exports `QUESTIONS`/`questionDuJour` ; scoring via `routes/quiz.js` (`quizRoutes301`) | 21 |
| `quiz-bank.js` + `quiz-bank/*.js` | **Banque du quiz (318)** : 12 fichiers concaténés par l’index (`[].concat(require(...))`), 524 questions FR, 16 catégories | 596 + index |
| `i18n.js` | Traductions serveur (`traduireErreur`) | 380 |
| `routes/` | **11 routeurs** (voir §4) | 47–1042 |
| `middleware/auth.js` | Auth : sessions, PIN admin (hash), anti brute-force, rate-limits (`authMiddleware308`, **factory à état : ne JAMAIS l'appeler deux fois**) | 137 |
| `middleware/club.js` | Résolution du club courant (`clubDepuisHote20` + middleware `req.club`) | 31 |
| `services/etat.js` | Noyau « état » : `etatGlobal`, vues tournoi/match, stats, h2h, prévisions de lancement (`createEtatServices310`) | 366 |
| `services/audit.js` | `logAuditReq` (`createAuditServices310`) | 11 |
| `services/index.js` | Compose audit + etat | 7 |
| `lib/helpers.js` | **Helpers métier partagés** extraits de server.js (316) : création/suppression tournoi, thème club, codec PNG maison, géocodage, sauvegardes base/club, alertes, time-clocks, défis, tokens réf, KPI usage (`helpers316` → 88 noms réexportés) | 1005 |
| `public/` | Front vanilla (voir §8) | — |
| `test/` | Batterie + suites (voir §9) | — |

## 3. `server.js` = assemblage — ordre exact et invariants

L'ordre d'enregistrement Express a du sens ; **ne pas le casser** :

1. `require`s + singletons en require direct (`db`, `M`, `bracket`, `push`, `comptes`, `i18n`, node).
2. Config : `MAX_TABLES`, `PORT`, `ADMIN_PIN`, `BASE_URL`.
3. **Factories à état, appelées UNE SEULE FOIS** : `routes/sse` (hub SSE `broadcast`/`clients`),
   `middleware/auth` (16 noms), `middleware/club`, `services` (destructure des 16 noms),
   `lib/helpers` (88 noms). Le cycle services↔helpers est cassé par des **lazy arrows**
   (`verifierTimeClocks298: (...a) => helpers316.verifierTimeClocks298(...a)`) : le bloc services
   est câblé AVANT `lib/helpers`, les flèches ne s'exécutent qu'à l'appel (jamais de TDZ).
4. Middlewares globaux (lignes ~20-230) : headers sécurité, parseurs JSON **25mb/2mb sur chemins
   précis AVANT le 256kb global**, session, injection des `<link> splash` dans les `.html` (115),
   `express.static(public)`, `clubCourant309`, `usageApi31` sur `/api`.
5. **Montages des routeurs** (chemins complets, aucun chevauchement de préfixes) : `pages` (avant
   `express.static` car `public/manifest.webmanifest` existe en statique), `quiz` (`/api/quiz`),
   `tournoi`, `matchs`, `agent` (`/api/agent`), `sse` (`/api/events`), `super`, `comptes`, `push`,
   `public`, `admin` — puis 404 `/api` et handler d'erreur.
6. Boot : `app.listen(0.0.0.0:PORT)` (obligatoire sur Fly), intervalles (purge comptes, alertes 82,
   rappels veille 203), `SIGTERM`/`SIGINT` → arrêt propre (fermeture SSE + DB).

**Règles** : un routeur est monté `app.use(require('./routes/x')(deps))` ; les `app.use` globaux
restent tous avant le premier montage ; `/api/health` et le 404 restent dans `server.js`.

## 4. Routeurs (`src/routes/`) — pattern factory + chemins complets

Chaque routeur = `module.exports = function xxxRoutesNNN(deps) { const router = express.Router(); …; return router; }`,
monté à la racine : **les chemins sont complets** (`router.get('/api/…')`), donc l'ordre de montage
entre routeurs n'a pas d'importance tant que les préfixes ne se chevauchent pas.

| Routeur | Préfixes | Nb routes | Tickets |
|---|---|---|---|
| `pages.js` | `/manifest*`, `/icone-:slug.png`, `/splash/:slug/:dim` | 5 | 315 |
| `quiz.js` | `/api/quiz/*` | ~6 | 301 |
| `tournoi.js` | `/api/tournois*`, `/api/joueur*`, `/api/tirage`, `/api/admin/tournoi*`, `/api/admin/joueur*` | 31 | 312 |
| `matchs.js` | `/api/match/*`, `/api/admin/match/*` | 18 | 311 |
| `sse.js` | `/api/events` (+ retourne `{ router, broadcast, clients }`) | 1 | 307 |
| `agent.js` | `/api/agent/*` (message, exec, sse, usage…) | 6 | 302 |
| `super.js` | `/api/super/*` (clubs, quotas, base, KPI, audit) | 17 | 305 |
| `comptes.js` | `/api/compte/*`, auth, favoris, profil… (délègue à `comptes.js`) | 24 | 304 |
| `push.js` | `/api/push/*` VAPID (délègue à `push.js`) | 3 | 306 |
| `public.js` | `/api/etat`, `/api/usage`, `/api/plateforme*`, `/api/club-*`, `/api/annuaire`, `/api/defis*`, `/api/chat*`, `/api/dispo*`, `/api/fil*`, `/api/pronostics*`, `/api/qrcode.svg`, og, stats… | 42 | 314 |
| `admin.js` | `/api/admin/*` (pronostics, club*, comptes, audit, base, signalements, chat, simuler, actu…) | 46 | 313 |

**Convention de deps** : les modules « singleton » (`../db`, `../matchs`, `../bracket`, `../push`,
`../comptes`, `../i18n`, node) sont requis directement dans le routeur (même instance via le cache
de modules) ; tout le reste (helpers, services, middlewares, config) arrive en **deps explicites**
passées par `server.js`, qui destructure les mêmes noms — les anciens sites d'appel restent
textuellement valides.

## 5. Données (`db.js`)

- SQLite via better-sqlite3, **WAL**, `DB_PATH` (défaut `./data/tournoi.db` ; `/data/tournoi.db` sur Fly).
- **Migrations au boot**, idempotentes (`ADD COLUMN`/`CREATE TABLE IF NOT EXISTS` + vérifs), +
  nettoyages (`'null'`/`'undefined'` → `''`).
- Tables clés : `club`, `compte`, `compte_club`, `tournoi`, `joueur`, `match`, `match_event`,
  `distance_round`, `defi`, `chat_msg`, `chat_ban`, `fil_msg`, `disponibilite`, `signalement`,
  `actu`, `pronostic`, `prono_ajustement`, `audit_log`, `audit_snapshot`, `push_subscription`,
  `agent_msg`, `agent_usage`, `usage_api`, `club_externe`, `favori`…
- Sauvegardes : export/import JSON complet (super-admin, 25mb) et par club (`TABLES_CLUB`).

## 6. Sécurité

- **PIN admin** : hash SHA-256 en base (`ADMIN_PIN`), anti brute-force progressif
  (`PIN_MAX_ESSAIS`/`PIN_FENETRE_MS`/`PIN_BLOCAGE_MS`, `pinBloque`/`pinEchec`/`pinAttempts`),
  `requireAdmin` (session ou `X-Admin-Pin`), `requireConfirmPin` (body `confirm_pin` ou session),
  `requireSuperAdmin` (hash == PIN global), rôles club (`requireRoleClub`, `requireGestionCompte`).
- **Rate limits** : `ratePublic256` sur les routes publiques mutantes (joueur, rsvp, match, dispo,
  fil, chat, defi…), compteurs par IP dédiés (`chatRate206`, `defiRate216`, `dispoRate190`,
  `filRate194`, `sigRate205`, `geocodeRate179`), limites e-mail (`RATE_EMAIL_MAX`, `RATE_REINIT_MAX`).
- **Tokens** : lien arbitre `?ref=` (199, hash en base), tokens hashés pour chat/fil anonyme (259)
  et dispos (265) — jamais de vérification par pseudo seul.
- Headers `X-Content-Type-Options: nosniff` + CSP/DENY ; parseurs à limites explicites (413 au-delà).

## 7. Temps réel & push

- **SSE** : hub dans `routes/sse.js` (`clients`, `broadcast`), `GET /api/events`, exclu du SW.
  L'état est aussi recalculé à chaque lecture (`etatGlobal` → `verifierTimeClocks298`, alertes…).
- **Push** : VAPID persisté en base (`web-push`), subscribe/unsubscribe, notificateurs métier
  (match lancé, rappel paiement/veille, statut inscription, défi, dispo prise, encouragement…),
  test admin. Côté front : `push-client.js`.

## 8. Front (`public/`)

- Pages hub (sans club) vs pages club : `pageSansClub20a()` dans `common.js` (`PAGES_HUB20a` :
  index, leclub, quiz, pronos, classement-pronos, suivi, confidentialite, auth…), l'intercepteur de
  clics ajoute `?club=` sauf exemptions (`?hub=`, pages auth, `/quiz.html`).
- **`api()` dans `common.js` renvoie le JSON parsé et THROW sur !ok** — jamais de `.data` après.
- **i18n** : 4 dictionnaires (fr/en/es/it/de — 4 langues) dans `common.js` uniquement ; une clé
  compte exactement 4 occurrences (`"clé":`).
- **Service worker** `sw.js` : navigations network-first, assets cache-first + revalidation,
  `/api/*` network-first, SSE et `/sw.js` exclus ; versions `tpc-app-v276`/`tpc-api-v276` (actuellement **v274**,, à bumper à chaque livraison front : `tpc-app-vNNN`/`tpc-api-vNNN`) — l'utilisateur doit faire
  **« recharge 2× »** (ou désinscrire le SW) pour vider l'ancien cache.
- Pages : index (hub), leclub, tournoi, tableau, match, admin-*, super-*, compte, pronos,
  classement-pronos, suivi, quiz, tv, dispos, defis, joueurs, confidentialite, splash/manifestes
  dynamiques par club.

## 9. Tests & CI

- **`test/batterie.js`** : ~1219 checks en sections numérotées (statique `includes/match` sur les
  fichiers + live contre le serveur lancé par la CI/local). Helpers : `api/post/put/del`,
  `check(name, cond, detail)`, `sec()`. Les assertions statiques lisent les modules via des globales
  (`RMATCH`, `RTOUR`, `RADM`, `RPUB`, `RPAGES`, `LHELP`, `SVCETAT`, `SVCAUDIT`…) — **à chaque
  extraction, rediriger les littéraux qui quittent `server.js`** (script de fix). Les chaînes
  « N checks » dans `test/batterie.js`, `docs/*.md`, `test/rapport.md`, `README.md` sont bumpées à
  chaque changement de count.
- Suites (chacune démarre son propre serveur frais) : `e2e.js`, `fullrun.js`, `simu-invariants.js`
  (anti-rematch), `simu-chaos.js` (invariants après chaque mutation), `push-unit.js`, `purge-unit.js`,
  `repair-unit.js`, `smoke-hub.js`, `regression.js`.
- **CI** `.github/workflows/tests.yml` : job `tests` (batterie port 4100 + suites, exports
  `DB_PATH`), puis `deploy-test` (déploie `fly.test.toml` sur `staging` après CI verte, 3 check-runs :
  `tests`, `Fly.io`, `App de test (auto après CI verte)`), branche `ci-rapport` avec les rapports.
  `deploy-prod.yml` = **manuel** (confirmation PROD, `FLY_PROD_TOKEN`).
- Local : `DB_PATH=/tmp/b.db PORT=4599 ADMIN_PIN=0000 GEOCODE_PROVIDER=stub LLM_PROVIDER=stub node src/server.js`
  puis `BASE=http://127.0.0.1:4599 ADMIN_PIN=0000 DB_PATH=/tmp/b.db node test/batterie.js`.

## 10. Déploiement & environnements

- **Fly.io** : app de test `ebpc-tournoi-billard-test` (`fly.test.toml`, volume `tournoi_data`,
  `DB_PATH=/data/tournoi.db`), déployée automatiquement sur push `staging` après CI verte.
  Prod sur `main` (intégration Fly) + workflow manuel « Déployer prod » en plan B.
- `main` = PROD, **pinné** (`31d299c7…`, vérifié via `git ls-remote` après chaque push) — jamais de
  push sur `main` sans accord explicite. « Go prod » = PR `staging → main` + `fly volumes snapshot`
  côté utilisateur.
- **Variables d'env** : `PORT`, `DB_PATH`, `BASE_URL`/`TPC_PUBLIC_URL`, `ADMIN_PIN`, `ADMIN_EMAIL`,
  `ADMIN_PASSWORD`, `CLUB_DEFAULT_SLUG`, `CLUB_DEFAULT_NAME`, `GEOCODE_PROVIDER`
  (`gouv`/`nominatim`/`google`/`stub`, `GOOGLE_MAPS_API_KEY`), `LLM_PROVIDER`/`LLM_API_KEY`/
  `LLM_MODEL`/`OLLAMA_BASE` (`stub` en test), `AGENT_QUOTA_MSGS`, `AGENT_RATE_MAX`/`AGENT_RATE_WINDOW_MS`,
  `RESEND_API_KEY`/`MAIL_FROM`, `PIN_*`, `RATE_*`, `VAPID_*` (générées/persistées en base).

## 11. Workflow de livraison (conventions)

- Branches de tâche `vibe/<slug>-2ba2fb`, PR **draft** sur `staging`, description remplie selon le
  template, `Closes #<issue>` si issue tracée. Jamais de nouveau repo, jamais de push main sans accord.
- Commit par unité de travail ; message avec le numéro de ticket en tête (`316 : …`).
- Après chaque push : vérifier `git ls-remote origin main` (pin prod intact), attendre la CI (3
  check-runs), smoke de l'app de test déployée.
- Back-only (pas de changement `public/`) → pas de bump de version SW, pas de « recharge 2× ».

## 12. Conventions de code

- JS serveur : CommonJS, `require` en haut, factories à deps explicites pour tout ce qui a de
  l'état ; chemins complets dans les routeurs ; apostrophes typographiques `’` (U+2019) dans les
  chaînes françaises (jamais d'apostrophe ASCII qui casse les littéraux).
- Pas de `console.log` de secrets ; logs préfixés (`[PUSH]`, `[ADMIN]`, …).
- Front : pas de framework, `el()`/templates simples, i18n via `t('clé')`, état local + SSE.
- Tests : une section batterie par ticket (`NNN-A` statique, `NNN-B` live, `NNN-C` docs), compteur
  « N checks » synchronisé partout.
