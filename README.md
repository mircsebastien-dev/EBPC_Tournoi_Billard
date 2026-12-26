# The Pool Corner — tournois de billard multi-clubs (EBPC « Eight Ball Pink City »)

Plateforme multi-clubs **« The Pool Corner »** — gestion de tournois de billard (règles **blackball** ou **ultimate**), chaque club vit sa vie (données, PIN, comptes, thème, PWA dédiée) : inscription, tirage au sort, tableaux en **élimination directe** ou **double KO partiel** (paramètre 1/2/3 tours) puis tableau final, matchs en direct avec saisie des scores par les joueurs, gestion des tables, écran TV castable. 100 % open source (MIT), stack Node.js + Express + SQLite + SSE.

Design **« Eight Ball Pink City »** : thème sombre noir profond avec accents néon rose, gros boutons tactiles, parcours simplifiés (mobile-first).

## Fonctionnalités

- Tournois jusqu'à **16 / 32 / 64 / 128** joueurs ; par défaut la **taille du tableau s'ajuste automatiquement au nombre de joueurs payés** au moment du tirage (ex. 5 payés → tableau de 8), désactivable pour forcer la taille max avec byes
- **3 manches gagnantes par défaut pour tous les matchs** (race to 3). La table de marque peut :
  - régler une **distance spéciale (3/4/5/6/7/8) à partir d'un seuil** (quarts / demis / finale) dans les paramètres,
  - **modifier les distances à tout moment**, même en cours de tournoi (appliqué aux matchs non joués)
- **Clôture manuelle** : la table de marque peut terminer le tournoi à tout moment (champion = dernier gagnant ou choix manuel)
- **Historique multi-tournois** : chaque tournoi terminé est archivé automatiquement et reste consultable (tableau complet, stats, classement) via `/historique.html` et `/tournoi.html?id=…` ; la table de marque peut **supprimer des tournois de l'historique** (bouton 🗑, `DELETE /api/admin/tournoi/:id`)
- **Stats joueurs all-time** (`/stats.html`, `GET /api/stats-joueurs`) : par pseudo sur tous les tournois — matchs joués/gagnés/perdus, % victoires, nombre de tournois, 🏆 titres
- **Statistiques live** : heure de début/fin et durée de chaque match (affichées sur les cartes), panneau stats (matchs joués/restants, durée moyenne, match le plus rapide/long, dernier vainqueur) et **classement des joueurs** (joués, gagnés, perdus, % victoires, série en cours) sur l'accueil et la TV
- **Fil du tournoi (accueil)** : chronique dérivée de l'état à chaque rendu SSE (aucun stockage → toujours cohérente avec les tableaux, rollback et corrections inclus) — victoires (`Marc bat Paul 3-2 · table 4`), forfaits, champion, **la belle** en direct (manche décisive), élimination définitive mentionnée uniquement en double KO et fusionnée dans la ligne ; **3 dernières lignes + « Voir tout »**, horodatage relatif, et sans tournoi actif le fil du dernier tournoi terminé reste consultable ; phrases à variantes (5 par type, hachage déterministe, jamais de saut au re-render), durées des matchs finis (`· durée 42 min`) et **lignes revanche** en direct pour les paires déjà croisées (bilan de tout l'historique du club via `actif.h2h`, underdog « une revanche à prendre », « X mène 2-1 ») ; phrases traduites dans les 5 langues
- **Menu principal épuré** : liens Tableau / TV / « Mon tournoi » masqués tant qu'aucun tournoi n'est actif (ré-évalué à chaque ouverture) ; suivi `/suivi.html` renommé « Mon tournoi » (ex-« Joueur »), traduit dans les 5 langues ; burger **Compte** sans emojis (Connexion, Créer un compte, Paramètres, Amis, Mes matchs, Ma fiche joueur, Table de marque, Se déconnecter), libellés traduits
- **Droit d'inscription** : les joueurs s'inscrivent eux-mêmes (statut « en attente »), la table de marque valide le paiement (« 💰 payé ») ; **seuls les joueurs payés entrent dans le tirage** ; un compte connecté peut aussi **se désinscrire lui-même** (bouton « Me désinscrire » sur l'accueil et /compte.html) tant que les inscriptions sont ouvertes et qu'il n'a pas payé
- **Mode simulation** (table de marque) :
  - phase inscriptions : `POST /api/admin/joueurs/simulation {count, prefix}` inscrit des joueurs fictifs en masse (`Bot01…`), directement **payés** ;
  - tournoi en cours : bouton **▶ Simuler tout le tournoi** (`POST /api/admin/simuler`) joue automatiquement tous les matchs restants (scores aléatoires) jusqu'au champion, qui est archivé dans l'historique avec les stats all-time mises à jour
- **Inscriptions strictement liées à un tournoi** : on ne peut s'inscrire (public ou admin) qu'à un tournoi en statut « inscription » ; tant qu'un tournoi est « en cours » ou « terminé » sans successeur, l'inscription renvoie 409/404 explicite, et un nouveau tournoi ne peut être créé que lorsque le précédent est « terminé »
- **Élimination directe** ou **double KO partiel** (N = 1/2/3 tours) : les perdants des N premiers tours passent en loser bracket, puis **tableau final à élimination directe** entre tous les survivants, finale en 1 match
- **Consolante automatique** : case à la création du tournoi (1 à 3 tours) — les perdants du loser bracket jouent un **tournoi lié avec leur propre champion**, supprimé en cascade avec le tournoi principal
- **Saisie des scores protégée par code** (259) : case à la création (par défaut) — chaque match a un code de 6 caractères (badge card, lien, push, QR) exigé par l'API de saisie ; chat/fil : token anti-spoof sur la suppression des messages anonymes
- **Distances paramétrables par round** : 3, 5 ou 7 manches gagnantes (défaut : 3 / 5 / 7 vers la fin)
- **Tirage aléatoire** ou avec **têtes de série**
- **Saisie live** des manches par les 2 joueurs (écran dédié par match), validation serveur (race to N)
- **Table de marque** (code PIN **ou** compte avec rôle `admin`) : lancer les matchs, assigner une **table libre automatiquement** ou manuellement, corriger les scores, déclarer un forfait — chaque action est journalisée (audit)
- **Journal d'audit avec auteur** : colonne « Par » = pseudo du compte admin à l'origine de chaque modification (vide si code PIN ou action automatique) ; les préférences du compte (langue des notifs, notifs amis) ne sont pas loggées
- **Export / import JSON du tournoi** (boutons 💾 table de marque) + **diff affiché avant chaque rollback** + **filtres du journal d'audit** (texte + action)
- **Rollback point-in-time** : chaque action admin prend un **snapshot** du tournoi actif (table `audit_snapshot`, 200 max par tournoi, purge auto > 90 j) → dans le **journal d'audit**, « ⏪ Restaurer à ce point » restaure le tournoi actif à l'état exact de l'événement (transaction atomique, fonctionne même avec des matchs en cours : scores remis à 0, tables libérées)
- **Confirmation par code re-saisi** (`confirm_pin`) obligatoire pour **toute action admin destructive** (suppression tournoi / compte / événement de match, vidage du journal, rollback) via une modale à mot de passe masqué — seule la désinscription d'un joueur en est exempte
- **Notif push « 🎱 Nouveau tournoi — inscriptions ouvertes »** envoyée à tous les abonnés à la création d'un tournoi (switch sur le formulaire de création, **actif par défaut**) + **bouton 🔔 « Rappel inscriptions ouvertes »** sur la table de marque pendant la phase d'inscription (push à tous les abonnés du club, le rappel remplace la notif précédente)
- **Slots explicites** dans les tableaux : tant que les joueurs d'un match ne sont pas connus, les cartes affichent « gagnant wb1-001 » / « perdant lb2-003 » / « blanc » (une ligne par slot)
- **Byes exclus du classement** : un match contre blanc ne compte ni gagné ni perdu dans les stats
- **Email masqué** sur la page compte du joueur
- **Spectateurs** : accueil public + **page TV** (`/tv.html`) rafraîchie en temps réel (SSE), castable sur TV + overlays embarquables OBS (`/embed.html#live/#bracket/#scoreboard…`)
- **Partage social (266/267)** : meta Open Graph/Twitter sur toutes les pages publiques + images `/api/og/*.png` (rendu PNG maison), boutons **Partager** natifs (Web Share) sur match/tournoi/club, carte match et affiche Story téléchargeables en PNG, liens UTM mesurés dans le rapport d’usage
- **Hub plateforme** (accueil sans `?club=`) : clubs, tournois en cours/à venir de tous les clubs, recherche de joueur (`/joueurs.html`), actus des clubs, géolocalisation des clubs ayant partagé leur position
- **« Disponible pour jouer »** : page dédiée **`/dispos.html`** (lien 🎯 depuis la page Compte, 🙋 « Je suis dispo aussi » depuis la recherche de joueur) — publie un créneau + message, vois toutes les dispos de la plateforme, accepte en un clic, « près de chez toi » (géoloc), 🗑 pour supprimer ta propre annonce (190–193, 210, 212)
- **Chat live du tournoi** sur l'accueil (280 car, anti-flood, 🗑 ses messages, modération par le club : bannissements temporaires depuis la table de marque) — 206 (ROADMAP #35)
- **RSVP « je participe / absent »** sur la carte du tournoi + **rappel push la veille** pour les inscrits avec compte — 203 (ROADMAP #102)
- **Préinscription à valider par le club** (case à la création) et **liste d'attente avec promotion automatique** quand une place se libère — 204 (ROADMAP #8 + #131)
- **Signalements** 🚩 match/joueur (motif) → file examinée par le club dans la table de marque (résoudre/rejeter + commentaire, notif push à l'auteur) — 205 (ROADMAP #135)
- **ELO all-time** par compte (base 1200, K=32, zero-sum, idempotent) sur `/classement.html`, la fiche joueur et le compte ; **ELO optionnel par tournoi** (case « rating officiel » + « ELO min » à la création, seeding auto par ELO au tirage) — 201/202 (ROADMAP #9 + #101)
- **Encouragements dans le fil** 👏 (réponses inline sous chaque ligne du fil du tournoi, emoji whitelist) — 194/195
- **Lien arbitre secret par match** (`?ref=`) : panneau de gestion de CE match sans le PIN du club — 199 (ROADMAP #6)
- **Admin aussi joueur** : depuis l'accueil, la page tournoi, le suivi et « Mes matchs », un clic sur une card de match mène à la page publique du match ; la modale d'édition ⚙️ n'apparaît que depuis la table de marque et le tableau — 209
- **Plusieurs tournois actifs en même temps par club** (sélecteur de tournoi dans le bandeau, actions ciblées par `tournoi_id`) et **plusieurs clubs sur une même instance** (multi-tenant : sous-domaine par club ou `?club=`, hub plateforme à l'accueil sans club, console super-admin, icône/splash PWA par club)

## Prérequis

- Node.js >= 18 (20+ recommandé)
- Aucune base de données externe : SQLite embarqué (`tournoi.db`)

## Lancer en local

```bash
npm install
npm start          # http://localhost:3000
```

Variables d'environnement :

| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `3000` | Port d'écoute |
| `ADMIN_PIN` | `0000` | Code PIN de la table de marque (**à changer en production**) — fallback si aucun compte admin connecté |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | — | Optionnel : bootstrap au démarrage d'un compte avec `role=admin` (premier compte admin du produit) |
| `CLUB_DEFAULT_SLUG` / `CLUB_DEFAULT_NAME` | `ebpc` / `EBPC — Pink City Billard` | Club par défaut créé/backfillé au boot (multi-club, étape 1) |
| `GEOCODE_PROVIDER` | `gouv` | Géocodage des adresses : API Adresse data.gouv.fr (CP FR exacts, sans clé) ; `nominatim` (countrycodes=fr), `google` (clé serveur), `off`, `stub` (tests) |
| `DB_PATH` | `./tournoi.db` | Chemin du fichier SQLite |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | générées à la volée en dev | Clés web-push (**secrets en prod**, sinon les notifs ne marchent pas d'un déploiement à l'autre) |
| `VAPID_SUBJECT` | `mailto:admin@…` | Sujet VAPID (contact) |
| `RESEND_API_KEY` / `MAIL_FROM` | — | Envoi des emails (réinit mot de passe) ; en dev le lien est juste loggé |
| `PIN_MAX_ESSAIS` | `10` | Anti brute-force : nb max d'échecs PIN admin par IP dans la fenêtre avant lockout |
| `PIN_FENETRE_MS` | `600000` (10 min) | Fenêtre glissante de comptage des échecs PIN |
| `PIN_BLOCAGE_MS` | `600000` (10 min) | Durée du lockout (même le bon code est refusé, HTTP 429) |

Pages :

| URL | Rôle |
|---|---|
| `/` | Accueil public + affiche auto-générée du prochain tournoi (phase inscription) + inscription + tableau live + stats |
| `/tv.html` | Écran TV (plein écran, auto-refresh, stats, **taille des éléments adaptée à la résolution de l’écran** — 264) |
| `/tableau.html` | **Bracket visuel** (colonnes par round, liens SVG, surlignage live) |
| `/suivi.html` | « Mon tournoi » (ex-Suivi joueur : sélection du pseudo, ses matchs) |
| `/match.html?id=<id>&joueur=<id>` | Écran de saisie live d'un match |
| `/historique.html` | Liste des tournois terminés (consultation + suppression admin) |
| `/tournoi.html?id=<id>` | Détail d'un tournoi archivé (tableau, stats, classement) |
| `/stats.html` | Statistiques joueurs all-time (tous tournois) |
| `/joueur.html?id=<id>` | Fiche joueur (stats + face-à-face contre chaque adversaire + historique de ses matchs) |
| `/joueurs.html?q=…` | Recherche de joueur sur toute la plateforme + dispos filtrables |
| `/dispos.html` | Page « disponibles pour jouer » : publier, liste plateforme, géo, accepter/supprimer |
| `/classement.html` | Classement saison du club + ELO all-time de la plateforme |
| `/mes-matchs.html` | Tes matchs (compte) |
| `/defis.html` | Page « ⚔️ Défis » (plateforme) : rechercher un joueur à défier, accepter/refuser, lancer le match, historique |
| `/agent.html` | 🤖 Assistant du club (agent LLM) : chat (texte ou **dictée vocale** 🎤) avec propositions d'actions cliquables — créer un tournoi, tirage, lancer/corriger/rouvrir un match, **saisie live** (bande/manche/runout/retirer), gestion joueurs (statut/désinscrire/remplacer/renommer) — exécutées après validation admin et auditées |
| `/pronos.html`, `/classement-pronos.html` | 🎯 **Pronos « tournoi dans le tournoi »** : page de saisie dédiée (champion, gagnants des matchs à venir, résultats ✅❌) + classement de la saison avec podium 🥇🥈🥉, barème de points par club et ajustements manuels admin (audités) |
| `/quiz.html` | 🎓 **Quiz du jour** (éducatif, sans classement) : 1 question/jour pour tout le club (banque de 101 questions : blackball, ultimate (FBEP) et différences, 8-ball, snooker, matériel, histoire, joueurs, compétitions), réponse unique par compte, explication + stats perso (réponses, % réussite, série 🔥) ; widget aussi sur l'accueil |
| `/annuaire.html` | Annuaire des salles de billard (plateforme) : recherche texte, géoloc « autour de moi », filtres discipline (blackball/américain/snooker/carambole) + flags FFB / salle commerciale, salles vivantes uniquement, lien Google Maps |
| `/leclub.html` | Page publique du club (bannière, présentation, actus, calendrier) |
| `/clubs.html` | Gestion des clubs (super-admin) |
| `/embed.html#…` | Overlays embarquables OBS/Wirecast (`#live`, `#next`, `#bracket`, `#scoreboard`, `#flash`) |
| `/console.html`, `/super-clubs.html`, `/super-comptes.html`, `/super-base.html`, `/super-kpi.html`, `/super-journal.html` | Console super-admin plateforme |
| `/connexion.html`, `/inscription.html`, `/oubli.html`, `/reinit.html` | Connexion / création de compte / mot de passe oublié |
| `/parametres.html` | Préférences (thème, langue, notifications push) |
| `/amis.html` | Amis (suivi de joueurs) |
| `/admin-apparence.html` | Apparence du club (logo, bannière, icône, couleurs, adresse) |
| `/admin-actu.html` | News du club (rédaction, épinglage) |
| `/aide.html` | Aide contextuelle plateforme/club (inscription, push, défis ⚔️, saisie des scores…) |
| `/compte.html` | Compte joueur (email masqué, amis, notifs, export RGPD) |
| `/confidentialite.html` | Confidentialité / RGPD |
| `/admin.html` | Table de marque (PIN **ou** session compte admin) + gestion de l'historique |
| `/admin-tournoi.html` | Création/config du tournoi, inscriptions, tirage, tables, distances |
| `/admin-journal.html` | Journal d'audit (500 entrées, colonne « Par » = auteur) + **rollback point-in-time** |
| `/admin-comptes.html` / `/admin-data.html` / `/admin-historique.html` | Comptes, données (matchs/joueurs/events), historique |
| `/admin-aide.html` | Guide admin in-app |

## Tests

```bash
PORT=4100 DB_PATH=/tmp/t.db ADMIN_PIN=0000 node src/server.js &   # serveur frais
BASE=http://127.0.0.1:4100 ADMIN_PIN=0000 node test/batterie.js    # 1228 checks → test/rapport.md
BASE=http://127.0.0.1:4100 node test/e2e.js                        # structure DKO, SSE…
BASE=http://127.0.0.1:4100 node test/fullrun.js                    # simulations complètes 16/32 joueurs
node test/push-unit.js                                             # push (web-push mocké), sans serveur
node test/purge-unit.js                                            # purge audit/snapshots > 90 j au boot, sans serveur
node test/repair-unit.js                                           # réparation auto au boot 253 (matchs incohérents), sans serveur
BASE=http://127.0.0.1:4100 node test/simu-invariants.js           # simus randomisées 32j DKO k=2… + invariant anti-rematch après chaque mutation
BASE=http://127.0.0.1:4100 node test/regression.js               # non-régression read-only (API + pages + SW) ; aussi contre l'app déployée : BASE=https://ebpc-tournoi-billard-test.fly.dev node test/regression.js
BASE=http://127.0.0.1:4100 CHAOS_TOURNOIS=8 node test/simu-chaos.js        # série chaos 258 : toutes les actions, invariants à chaque étape (0 erreur 500)
```

## Déploiement sur un VPS (recommandé, ~5 €/mois)

Hetzner CX22 / OVH VPS-1 / équiv. Ubuntu 24.04 :

```bash
# 1. Installer Node.js 22 + Caddy
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash -
sudo apt-get install -y nodejs caddy

# 2. Cloner et installer l'app
sudo mkdir -p /srv/tournoi && sudo chown $USER /srv/tournoi
cd /srv/tournoi
git clone https://github.com/mircsebastien-dev/EBPC_Tournoi_Billard.git .
npm install --omit=dev

# 3. Service systemd (démarrage auto + redémarrage)
sudo tee /etc/systemd/system/tournoi.service > /dev/null <<'EOF'
[Unit]
Description=EBPC Tournoi Billard
After=network.target
[Service]
Type=simple
WorkingDirectory=/srv/tournoi
Environment=PORT=3000
Environment=ADMIN_PIN=CHANGEZ_MOI
ExecStart=/usr/bin/node src/server.js
Restart=always
User=www-data
[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now tournoi

# 4. Caddy en frontal (HTTPS Let's Encrypt automatique)
sudo tee /etc/caddy/Caddyfile > /dev/null <<'EOF'
votre-domaine.example
reverse_proxy localhost:3000
EOF
sudo systemctl reload caddy

# 5. Sauvegarde quotidienne de la base (cron)
( crontab -l 2>/dev/null; echo "0 3 * * * cp /srv/tournoi/tournoi.db /srv/tournoi/backups/tournoi-\$(date +\%F).db" ) | crontab -
mkdir -p /srv/tournoi/backups
```

Mise à jour : `cd /srv/tournoi && git pull && npm install --omit=dev && sudo systemctl restart tournoi`

## Déploiement gratuit recommandé : Fly.io — 100 % navigateur (sans CLI locale)

Le dépôt contient `fly.toml` (app `ebpc-tournoi-billard`, région Paris `cdg`, `DB_PATH=/data/tournoi.db`, volume `tournoi_data` sur `/data`, machine jamais éteinte, 256 Mo). Fly.io construit **depuis GitHub**, aucune commande locale nécessaire (utile si un administrateur bloque les exécutables) :

1. Va sur [fly.io](https://fly.io) → **Sign up with GitHub** → autorise Fly à lire `mircsebastien-dev/EBPC_Tournoi_Billard`
2. Dashboard Fly → **Launch an App** → onglet **Deploy from GitHub** → choisis le dépôt + branche `main` → Fly détecte `fly.toml` automatiquement
3. **Create app** → choisis le nom `ebpc-tournoi-billard` (ou un autre dispo) et la région **Paris (cdg)**
4. Va dans l'app créée → **Volumes** → **Create volume** : nom `tournoi_data`, size **3 Go**, région `cdg` (gratuit, inclus)
5. **Secrets** (ou Variables) → ajoute `ADMIN_PIN` = ton code PIN table de marque
6. **Deploy** (ou laisse le déploiement auto depuis GitHub à chaque push sur `main`)
7. L'URL publique : **Overview** → `https://ebpc-tournoi-billard.fly.dev` (ou le nom choisi)

Le plan gratuit Fly.io inclut 3 VM shared-cpu-1x + 3 Go de volume + 160 Go de bande passante/mois : largement suffisant pour 128 joueurs, **pas de cold start**, base persistante sur le volume.

Variante CLI (si un jour tu as un PC libre) : voir ancienne procédure (`fly auth login`, `fly launch --no-deploy`, `fly volumes create tournoi_data --region cdg --size 3`, `fly secrets set ADMIN_PIN=...`, `fly deploy`).

## Alternative : Railway (volume payant mais crédits gratuits)

```bash
# Railway : New Project → Deploy from GitHub → dépôt + branche main
# Variables : ADMIN_PIN=..., DB_PATH=/data/tournoi.db
# Puis : Add Volume (1 Go) monté sur /data
```
Le dépôt contient `railway.json` (build/start). ~500 h/mois de crédit gratuit ; au-delà, le volume devient payant.

## Render (gratuit mais SANS persistance)

⚠️ Le plan gratuit Render **n'autorise pas les disques** : `tournoi.db` serait perdu à chaque redéploiement/sleep. Le `render.yaml` du dépôt reste présent pour un **test rapide** (ajoute juste `ADMIN_PIN` dans les variables d'env). Pour de la production gratuite, préfère Fly.io.

Dans tous les cas : `PORT` est fourni automatiquement par la plateforme, ne le fixe pas.

## Architecture

```
public/          pages (accueil, TV, tableau, suivi, match, admin, aide) + common.js
src/
  db.js          schéma SQLite : club, tournoi, joueur, match, match_event, audit_log, audit_snapshot, distance_round, table_billard, disponibilite, fil_msg, chat_msg, chat_ban, signalement, compte, compte_club, push_subscription, setting, usage_page/api, hl_op (purge > 90 j au boot)
  bracket.js     génération des tableaux (simple / double KO partiel / final)
  matchs.js      logique métier : manches, byes, propagation, forfaits, corrections
  comptes.js     auth, sessions, amis, RGPD
  push.js        VAPID + web-push (à toi de jouer, prochain match, ami, inscriptions ouvertes, RSVP veille, validation inscription, dispo prise, signalement traité, rappel…), 5 langues
  server.js      API REST + SSE + PIN admin (+ confirm_pin sur actions destructives + rollback)
```

- Le score d'un match est dérivé de la table `match_event` (événements immuables) : chaque manche déclarée est un événement, les corrections admin aussi.
- Temps réel : **SSE** (`GET /api/events`), un seul flux pour tous les clients.
- Sécurité : PIN admin en header `X-Admin-Pin` uniquement (jamais en query string, hash SHA-256 côté serveur) + **re-saisie du code (`confirm_pin`) pour toute action destructive** + **anti brute-force** (après `PIN_MAX_ESSAIS` échecs par IP → lockout `PIN_BLOCAGE_MS`, HTTP 429 même pour le bon code ; compteur remis à zéro en cas de succès) ; joueurs et spectateurs sans authentification, saisie validée serveur (joueur bien dans le match, match en cours, race to N).
- **Rôles compte** (`compte.role` = `user`/`admin`) : une session de compte `admin` **suffit** pour toutes les routes `/api/admin/*` **et** exempte de `confirm_pin` sur les actions destructives ; sinon le **PIN reste le fallback** (bootstrap du 1er admin via `ADMIN_EMAIL`/`ADMIN_PASSWORD`, promotion via `POST /api/admin/compte/:id/role`) — les pages admin s'ouvrent sans PIN si la session admin est active.
- **Multi-club (étapes 1-2, sans impact mono-club)** : table `club` (slug, nom, `pin_hash` par club), `club_id` backfillé sur `tournoi`/`audit_log`/`audit_snapshot`/`push_subscription` au boot ; le club courant est résolu par header `X-Club` ou `?club=<slug>` (404 si slug inconnu, club par défaut sinon, propagé automatiquement par le front) ; toutes les routes (etat, tournois, stats, matchs, joueurs, admin, audit, export/import, rollback) sont scopées `club_id` avec isolation cross-club (404) ; `GET /api/clubs` + `POST /api/admin/club` ; push « inscriptions ouvertes » envoyé au seul club concerné.
- **Session table de marque limitée à 8 h** : le PIN mémorisé expire (re-saisie obligatoire) + bouton **🔒 Verrouiller** dans le menu admin pour l'effacer ; rate-limit des comptes keyé sur `x-forwarded-for` (IP réelle derrière le proxy Fly).
- **Robustesse** : middleware d'erreur global 100 % JSON (400 JSON malformé, 413 body > 256 ko, 404 JSON sur `/api/*`), `/api/health` (check BDD pour le monitoring), `unhandledRejection`/`uncaughtException` logués sans crash, arrêt propre SIGTERM/SIGINT (SSE fermés + `db.close()`), SQLite `synchronous=FULL` + WAL + `busy_timeout`, entrées nettoyées (pseudo tronqué à 40 caractères sans caractères de contrôle, toutes les requêtes paramétrées), XSS impossible côté front (`createTextNode` partout).
- **Architecture technique détaillée** (stack, arborescence `src/`, assemblage de `server.js`, routeurs, sécurité, tests/CI, déploiement, conventions) : `docs/ARCHITECTURE.md`
- Feuille de route produit (idées multi-club, poules, ELO…) : `docs/ROADMAP.md`
- Agent LLM du club (providers, tiers gratuits, secrets Fly, dépannage 402/429) : `docs/GUIDE_LLM.md`

## Licence

MIT
