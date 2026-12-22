# PITCH — The Pool Corner (support de présentation)

Deck projetable : **`/pitch.html`** (14 slides, nav ← → / boutons ◀ ▶ / glisser / clic, `#n` dans l'URL éditable en direct, impression = PDF).
Ce document = **script de parole slide par slide** + sources + chiffres à jour + FAQ.
**Règle éditoriale : on ne publie PAS nos propres tarifs dans le deck** (slide modèle éco sans montants) — seuls les prix indicatifs des concurrents figurent (slide concurrence).

## Slide 1 — Titre
« The Pool Corner, chaque club vit sa vie. On a pris le tournoi de billard du samedi soir — papier, WhatsApp, tableur — et on en a fait une plateforme clé en main, avec la communauté par-dessus. »

## Slide 2 — Le problème
- Tournoi interne = feuilles volantes, groupe WhatsApp, disputes de score.
- Le public dans la salle ne voit rien ; le club n'existe pas en ligne.
- Chaque club réinvente sa feuille chaque saison. Coût réel : du temps de bénévole et des joueurs perdus.

## Slide 3 — La solution (tournoi clé en main)
- 16 à 128 joueurs, élimination directe **ou** double KO + consolante, tirage à la bande, tables attribuées, liste d'attente.
- Saisie du score en direct par manches (casse comprise), propagation instantanée (SSE).
- Écran TV dans la salle qui s'adapte à la résolution, page publique du tableau.
- Push « ton prochain match », suivi de joueurs favoris, PWA installable, **hors-ligne**.

## Slide 4 — Le produit en images
- 3 visuels servis depuis `public/pitch/` : `accueil.png` (capture réelle de l'accueil — liste des tournois du club), `splash.png` (écran de lancement PWA, marque plateforme 1280×720), `partage.png` (carte de partage générée 1200×630).
- **Remplaçables à volonté** : déposer de nouvelles captures (écran TV, tableau en direct, page pronos, classement) dans `public/pitch/` sous les mêmes noms (ou ajouter des `<figure>` dans le deck).

## Slide 5 — L'écran TV dans la salle
- Maquette CSS du scoreboard TV : noms, score 2–1, manches ● ● ○, table, tour.
- Dire : « dans la salle, tout le monde voit le match en cours, en temps réel, sans appli à installer ».

## Slide 6 — La communauté (le différenciateur)
- Pronostics « tournoi dans le tournoi » + **classement de saison** (podium 🥇🥈🥉, barème par club, ajustements audités).
- **Quiz du jour** niveau plateforme : 101 questions vérifiées (blackball FFB/WEPF, ultimate FBEP/IEPF, 8-ball WPA, snooker, matériel, histoire, joueurs pros), explication pédagogique, série 🔥.
- Partage social natif + cartes PNG (match 1200×630, affiche Story 1080×1920).

## Slide 7 — Multi-club SaaS
- Un compte joueur = tous les clubs (hub plateforme). Marque par club : logo, couleurs, bannière, page « Le club », PWA dédiée (icône écran d'accueil).
- Console super-admin : clubs, comptes, quotas, KPI, sauvegardes, audit. Recherche géo des clubs.

## Slide 8 — Assistant IA
- Chat en langage naturel (« crée un tournoi 32 joueurs samedi », « saisis la manche de Seb »).
- Propositions **cliquables** exécutées en un clic après confirmation ; dictée vocale ; quotas mensuels ; audit.

## Slide 9 — Confiance & sécurité
- Code d'accès match, score protégé (anti-triche), anti-spoof, modération, sauvegardes complètes/par club, confidentialité RGPD, hébergement Europe (Fly.io), 5 langues.

## Slide 10 — Concurrence (veille fin 2025 / 2026)
| Solution | Prix indicatif | Force | Limite |
|---|---|---|---|
| CueScore (BE, fédé norvégienne) | gratuit + Pro | écosystème EU, livescores, classements, livestream | pas de gestion de club, pas de multi-club |
| Scoreholio (US) | $0 Social → $4,99/$9,99/$19,99 par mois (+ joueur $2,99) | dashboard TV, saisie téléphone, FargoRate | US/USD, pas de règles FR |
| RackerTracker (US) | ~$199,99/an ou $4,99/événement | TV Roku/Fire TV/Google TV, QR check-in | scène bar US |
| DigitalPool (app iOS) | freemium | push match, rebuys in-app, salles | US/Fargo |
| CompuSport | par joueur inscrit | ligues officielles US/CA | logiciel daté, tarif au joueur |
| Challonge / Toornament | gratuit (pub) → ~$6,99–12/mois | tableaux génériques rapides | aucun spécifique billard |
| TournamentApp.de (DE) | 25 €/mois après 1 mois offert | saisie tablettes + TV | allemand, mono-club |
| Score Billard (CH) | ~€2,10–3,40/membre actif | ligues, jusqu'à 19 tables | suisse, au membre |
| CompetHub / ProTournoi (FR) | gratuit pour démarrer | FR, poules+tableaux auto | pas de spécifique billard ni communauté |
| Outils FFB (FFBaD, IcBad, apps.ffbillard.com) | licenciés | compétitions officielles | pas la vie interne du club |

Sources : cuescore.com (+ /pro), scoreholio.com (+ docs subscriptions), racker-tracker.com/compare/best-pool-tournament-apps-2026.html, apps.apple.com DigitalPool, challonge.com/pricing, tournamentapp.de/sale.php, score-billard.fr, compethub.com/logiciel-tournoi-billard, protournoi.fr, apps.apple.com FFBaD, ffbillard.com.

## Slide 11 — Différenciation
- France d'abord : blackball **et ultimate (FBEP/IEPF)**, 5 langues, ancré en Europe.
- Tournoi + communauté (pronos, quiz, partage) : personne ne combine les deux.
- Multi-club SaaS + PWA hors-ligne + TV + push.
- Pont CueScore/AllScores prévu : on importe les données, on ne ferme pas la porte.

## Slide 12 — Modèle économique (SANS nos montants)
- Freemium par club : gratuit pour démarrer (quotas), puis abonnement mensuel récurrent. **Les montants ne sont pas publiés dans ce deck** — communiqués à l'inscription.
- Tout inclus : tournois, communauté, TV, push, assistant IA, multi-club.
- Infra légère (Fly.io) → marge saine dès quelques dizaines de clubs. Paiement en ligne (Stripe) en roadmap.

## Slide 13 — Roadmap
- 💳 Paiement en ligne (Stripe #106) + landing publique (#159b) + géo-recherche des clubs.
- 🔌 Pont CueScore/AllScores (#107/#136). ⏱️ shot-clock (#7), poules/Suisse (#17/#105), handicap (#18), export PDF (#24), mails (#25), API publique (#26).
- 🎥 Vidéo live (#133/#34), multi-sport (#108). 🚀 Go prod : PR staging→main + `fly volumes snapshot`.

## Slide 14 — Démo & contact
- App de test : **https://ebpc-tournoi-billard-test.fly.dev** (déploiement auto après chaque CI verte sur `staging`).
- PWA installable iOS/Android. Repo : github.com/mircsebastien-dev/EBPC_Tournoi_Billard.

## Chiffres à jour (à citer)
- Batterie de tests : **1150 checks OK / 0 échec** + suites e2e / fullrun / simu invariants / chaos / push / purge / repair / smoke / regression (CI GitHub 3/3).
- Quiz : **101 questions**. SW : v270. Staging en avance de 20+ commits sur `main` (prod) — go prod à la demande.
- Clubs de test : ebpc, dmo, dmo2.

## FAQ (questions probables)
- **Pourquoi pas CueScore ?** → CueScore = découverte d'événements + scores + classements fédéraux, gratuit/Pro. Nous = le club autonome (multi-club, marque propre, communauté), avec un pont prévu pour échanger les données.
- **Les données ?** → SQLite par club sur volume Fly, sauvegardes export/import (complète ou par club), page confidentialité, hébergement UE.
- **Sans internet dans la salle ?** → PWA hors-ligne : le tournoi continue, synchro à la reconnexion.
- **Le prix ?** → freemium par club ; les montants sont communiqués à l'inscription, volontairement pas dans le deck.
- **Multi-sport ?** → prévu (roadmap #108) après le pool.
