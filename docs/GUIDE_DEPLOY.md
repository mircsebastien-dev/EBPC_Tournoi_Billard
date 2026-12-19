# 🚀 Guide de déploiement : flux à deux branches (staging → test, main → prod)

Deux environnements Fly.io (région `cdg`), chacun avec **sa propre base SQLite sur son volume, jamais partagée** :

| Environnement | App Fly | URL | Suit | Déclenchement |
|---|---|---|---|---|
| **Test** | `ebpc-tournoi-billard-test` | https://ebpc-tournoi-billard-test.fly.dev | branche **`staging`** | automatique : push sur `staging` avec CI verte (job `deploy-test`) |
| **Prod** | `ebpc-tournoi-billard` | https://ebpc-tournoi-billard.fly.dev | branche **`main`** | automatique : intégration GitHub de Fly, déployée dès le push |

**Le flux au quotidien** :
1. tu travailles et tu pousses sur `staging` → CI complète (batterie 871 checks, e2e, fullrun, simu, unitaires) → l'app de **test** se déploie automatiquement,
2. tu valides sur https://ebpc-tournoi-billard-test.fly.dev (tournois de répétition, données de test, vrais usages),
3. quand c'est stable et livrable : **fusion `staging` → `main`** (PR ou push direct) → la **prod** se déploie automatiquement via l'intégration GitHub de Fly.

Plan B : l'action manuelle **« Déployer prod »** (onglet Actions, confirmation `PROD`, secret `FLY_PROD_TOKEN`) déploie le HEAD de `main` à la demande, utile si l'intégration GitHub devait avoir un coup dans l'aile.

⚠️ **Nuance à connaître** : l'intégration GitHub de Fly déploie la prod dès le push sur `main`, elle n'attend pas la CI. La batterie rattrape toujours (ci-rapport + run rouge), mais par réflexe, valide sur `staging` et ne fusione vers `main` qu'une fois la CI verte du commit concerné.

## Mise en place (faite ✅)

- App de test créée avec son volume (`fly apps create` / `fly volumes create tournoi_data`), secrets posés, app déployée et saine : https://ebpc-tournoi-billard-test.fly.dev
- Secret GitHub `FLY_TEST_TOKEN` (token de déploiement limité à l'app de test) : le job `deploy-test` tourne sur chaque push `staging`
- Secret GitHub `FLY_PROD_TOKEN` (token de déploiement limité à l'app prod) : pour le plan B manuel uniquement
- **Intégration GitHub de Fly laissée en place sur la prod** : c'est elle qui déploie automatiquement à chaque push `main` ; ne pas la retirer, c'est le mécanisme voulu
- Branche `staging` créée depuis `main` ; les deux branches existent côte à côte, `main` reste la branche de production

Si l'app de test doit être recréée un jour : `fly apps create ebpc-tournoi-billard-test`, `fly volumes create tournoi_data --app ebpc-tournoi-billard-test --region cdg --size 1`, `fly secrets set ADMIN_PIN=<code> --app ebpc-tournoi-billard-test`, recopier à la main les secrets utiles (mails Resend, VAPID push ; Fly ne lit jamais les secrets d'une autre app ; jamais de secret `BASE_URL`), puis `fly tokens create deploy -a ebpc-tournoi-billard-test` → secret GitHub `FLY_TEST_TOKEN`.

## Sous-domaines par club (20c)

Chaque club peut avoir **son propre sous-domaine** : `dmo.tournoi.example.fr` ouvre directement le club `dmo` (1er label de l'hôte = slug du club, résolution serveur + front après validation ; `X-Club`/`?club=` restent prioritaires, sous-domaine inconnu = club par défaut). Mise en place sur l'app Fly concernée :

- DNS : enregistrement **wildcard** `*.tournoi.example.fr` (CNAME/ALIAS vers l'app Fly, ex. `ebpc-tournoi-billard.fly.dev`),
- domaine wildcard + certificat : `fly domains add '*.tournoi.example.fr' -a <app>` puis `fly certs add '*.tournoi.example.fr' -a <app>` (certificat wildcard automatique),
- créer le club de slug `dmo` dans la console super-admin : https://<app>.fly.dev/console.html → `dmo.tournoi.example.fr` est opérationnel.

Note : les sous-domaines de `*.fly.dev` ne sont PAS routables (Fly ne sert que `<app>.fly.dev`), d'où le domaine personnalisé wildcard. Sans domaine wildcard, `?club=<slug>` dans l'URL (ou le sélecteur de club du hub) reste le mécanisme nominal.

## Variables d’environnement (référence)

Secrets Fly : `fly secrets set -a <app> NOM=valeur` (test : `-a ebpc-tournoi-billard-test`, prod : `-a ebpc-tournoi-billard`). Aucune n’est obligatoire sauf mention.

| Env | Rôle | Défaut |
|---|---|---|
| `ADMIN_PIN` | code PIN admin global (console super-admin) | — (obligatoire en prod) |
| `RESEND_API_KEY` + `MAIL_FROM` | envoi des mails (lien de réinitialisation du mot de passe) | sans → mails désactivés (lien visible en dev/test uniquement) |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | notifications push | sans → push désactivé |
| `GEOCODE_PROVIDER` | géocodage des adresses de clubs (`gouv` = API Adresse officielle, `google`, `nominatim`, `stub` = sans réseau) | `gouv` |
| `LLM_PROVIDER` / `LLM_API_KEY` / `LLM_MODEL` | agent IA du club (240) — procédure complète dans `docs/GUIDE_LLM.md` | `mistral` / 503 « Clé LLM absente » sans clé |
| `AGENT_RATE_MAX` / `AGENT_RATE_WINDOW_MS` | rate limit de l’agent : messages max par compte et par fenêtre (429 au-delà) — 250 | `10` / `600000` (10 min) |
| `RATE_JOUEUR_MAX`, `RATE_RSVP_MAX`, `RATE_MATCHOP_MAX`, `RATE_DISPO_ACCEPT_MAX`, `RATE_FIL_DEL_MAX`, `RATE_CHAT_DEL_MAX`, `RATE_DEFI_MAX` | seuils des rate limits 10 min/IP des routes publiques mutantes (256, `ratePublic256` dans `src/server.js`) | 60 / 30 / 60 (par match+IP) / 20 / 10 / 10 / 30 |
| `RATE_REINIT_MAX`, `RATE_EMAIL_MAX` | rate limits compte (`rateLimit` dans `src/comptes.js`) : réinitialisation mdp (anti bruteforce du token) et changement d’email — 256 | 10 / 5 |
| `DB_PATH` / `PORT` | base SQLite et port d’écoute | `tournoi.db` à la racine / `3000` (8080 imposé par Fly.io ; `DB_PATH=/data/tournoi.db` dans les toml) |
| `BASE_URL` | **ne JAMAIS la définir** (l’URL publique est déduite de chaque requête) | — |

- **Réparation automatique au boot (253)** : au démarrage, `reparerMatchsIncoherents253()` (`src/matchs.js`) rouvre en `prevu` tout match `termine`/`forfait` dont le `gagnant_id` n’est plus l’un de ses 2 joueurs (possible après une correction/inversion en amont — 251) et journalise chaque réparation (audit `reparation_boot_253`, log `[boot 253] …`). Aucun réglage, aucune action manuelle.


## Routines

- **Faire vivre l'app de test** : pousse n'importe quel commit sur `staging` → job `deploy-test` dans l'onglet Actions → l'app se met à jour en ~5 minutes après la CI.
- **Passer en prod** : avant le merge, **snapshot du volume prod** (`fly volumes snapshots create -a ebpc-tournoi-billard`) ; puis fusionne `staging` → `main` (PR recommandée pour relecture + CI verte obligatoire, jamais de push direct sur `main`) → la prod se redéploie toute seule. Ou, en plan B : onglet Actions → « Déployer prod » → Run workflow → champ confirmation : `PROD`.
- **Après chaque livraison front** : le nom de cache du service worker est bumpé (`tpc-app-vXXX` dans `public/sw.js`) → côté utilisateurs, **recharger la page 2×** (ou vider le cache) pour récupérer le nouveau shell.
- **Garder les branches propres** : après chaque fusion, rebase ou mets à jour `staging` depuis `main` pour éviter les divergences longues (l'app de test doit refléter le futur proche de la prod, pas un ancêtre éloigné).
- **Suivre un déploiement** : `fly releases -a ebpc-tournoi-billard-test` / `fly logs -a ebpc-tournoi-billard-test` (idem prod).
- **Réinitialiser la base de test** : `fly ssh console -a ebpc-tournoi-billard-test` puis `rm /data/tournoi.db*` et redémarrage de la machine ; ou détruire puis recréer le volume.
- **Charger une copie des données prod sur le test** (jamais l'inverse) : `fly volumes snapshots list tournoi_data -a ebpc-tournoi-billard` pour lister les snapshots, puis créer le volume test depuis un snapshot (`fly volumes create tournoi_data --app ebpc-tournoi-billard-test --region cdg --size 1 --snapshot-id <id>`, voir `fly volumes create --help`), et recopier à la main les secrets nécessaires.
- **Tant que `FLY_TEST_TOKEN` est absent** : le job `deploy-test` reste vert avec une notice « déploiement sauté », tout reste visible dans l'onglet Actions.
- **Artefacts CI** : chaque run de la CI pousse les sorties des suites sur la branche **`ci-rapport`** : rapport de la batterie, `regression-out.txt` (suite de non-régression exécutée en local **et** post-déploiement contre l’URL Fly de test), `repair-unit-out.txt`, etc. — à consulter en cas de doute après un déploiement.

## Sécurité

- Les secrets GitHub ne contiennent que des tokens de déploiement à portée unique app ; GitHub n'a jamais les secrets Fly (PIN, VAPID, Resend). Un token ne peut pas créer/supprimer une app ni lire les secrets.
- Le mot de confirmation `PROD` du workflow manuel protège contre un déclenchement par erreur.
- L'intégration GitHub de Fly a accès au repo en écriture (c'est son rôle) ; c'est le seul canal qui déploie la prod automatiquement, et il est auditable dans l'historique des releases (`fly releases -a ebpc-tournoi-billard`).
- L'app de test est publique : utilise un PIN admin différent de la prod, et souviens-toi que ce qui s'y joue n'est pas critique (c'est son rôle).
- **Anti-flood (256)** : toutes les routes publiques mutantes ont un rate limit 10 min/IP (`ratePublic256` dans `src/server.js`, seuils `RATE_*_MAX` ci-dessus) ; les routes compte (inscription / connexion / mot de passe oublié / réinitialisation / email) aussi (`rateLimit` dans `src/comptes.js`) ; le PIN admin a un **blocage progressif** (`pinBloque`). Headers de sécurité systématiques : `X-Content-Type-Options: nosniff`, CSP `default-src 'self'`, `X-Frame-Options: DENY` ; body JSON plafonné à 256 ko (413 au-delà — 25 Mo uniquement sur les routes d’import/export de base).
- **Agent LLM (240-252)** : 401 sans compte, 403 sans droit admin/PIN ; rate limit `AGENT_RATE_MAX` / `AGENT_RATE_WINDOW_MS` ; chaque action exécutée via une proposition est **auditée** (`agent_action`) — configuration dans `docs/GUIDE_LLM.md`.
- **Audit anti-flood (259)** : les 429 sur `/api/compte/reinit` (bruteforce du token de réinitialisation) sont journalisés dans l'audit (`reinit_429`, cible = IP).

## Migration d'une prod existante (zéro perte de données) — checklist

Contexte : la prod tourne aujourd'hui avec 1 club et des données réelles. La migration = déployer le code de `staging` (multi-club) sur l'app de prod. Tout ci-dessous est **lecture seule ou réversible** ; ne rien faire d'autre sur la prod avant le jour J.

### Avant (à faire maintenant, sans toucher aux données)
- [ ] Snapshot du volume prod : `fly volumes snapshots create -a ebpc-tournoi-billard` + téléchargement d'une copie de la DB hors plateforme (`fly sftp` / export).
- [ ] Export JSON/CSV complet via la fonction d'export de l'app (lecture seule) → stocké avec la copie DB.
- [ ] Tag de la prod actuelle : `git tag prod-<sha> 28648bd` (rollback image connu).
- [ ] Dry-run : restaurer la COPIE de la DB prod dans un env jetable (local `DB_PATH=...` ou app de test dédiée), booter le code de `staging` dessus, lancer `test/batterie.js` + e2e, comparer les compteurs avant/après (clubs, comptes, joueurs, matchs, audit, abonnements push). Les migrations sont des `ALTER TABLE` additifs : ils s'appliquent seuls, l'ancien code sait relire la DB après rollback.
- [ ] DNS : ajouter le domaine perso à l'app Fly + wildcard `*.domaine` vers l'app. Aujourd'hui un sous-domaine inconnu retombe sur le club par défaut (jamais de 404, 20c) → aucun impact visuel avant le jour J.
- [ ] Parité des secrets : vérifier que prod a les mêmes noms de variables d'env que staging (VAPID, session, etc.). Ne rien changer ni rotater maintenant.
- [ ] Géocodage auto de l’adresse du club (165b) : **API Adresse data.gouv.fr par défaut** (`GEOCODE_PROVIDER=gouv`, gratuit, sans clé, CP français exacts — 189 ; `GEOCODE_PROVIDER=nominatim` possible, `countrycodes=fr`). Pour Google Maps : `fly secrets set GOOGLE_MAPS_API_KEY=<clé> -a <app>` puis `fly secrets set GEOCODE_PROVIDER=google -a <app>` — la clé reste côté serveur, jamais servie au navigateur (`GEOCODE_PROVIDER=off` désactive, `stub` = tests CI sans réseau).
- [ ] Monitoring externe : check uptime sur `GET /api/health` (lecture seule) + alerte sur logs/erreurs Fly.
- [ ] Garde-fous à vérifier sur staging : quotas par défaut illimités (37) → le club existant n'est pas limité ; panneaux simulation/demo masqués hors club démo (90) ; purge auto à 18 mois (ne touche pas aux données récentes) ; login PIN admin inchangé ; auth compte en plus, pas à la place.
- [ ] Process : merge staging→main via **PR avec CI verte obligatoire** (ne plus pousser directement sur main) ; fenêtre de maintenance communiquée au club ; déploiement en heures creuses.

### Jour J (dans l'ordre)
- [ ] Snapshot du volume prod juste avant le déploiement.
- [ ] Merge de la PR staging→main (déploiement auto par l'intégration GitHub-Fly).
- [ ] Smoke contre la prod : login PIN admin OK, tournoi existant visible, TV OK, push OK, /api/health OK, compteurs = dry-run.
- [ ] Rollback si échec : redeploy de l'image taguée (`fly releases` / redeploy `prod-<sha>`) — la DB reste lisible par l'ancien code (migrations additives).

### Interdit avant/après le jour J sur la prod
- Pas de modification de schéma manuelle, pas d'édition de données, pas de rotation de secrets, pas de changement DNS effectif, pas de features démo/simulation.
