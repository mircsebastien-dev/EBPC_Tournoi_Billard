# PITCH — The Pool Corner (support de présentation)

Deck projetable : **`/pitch.html`** (12 slides, nav ← → / clic / Échap, hash `#n`, impression = PDF).
Ce document = **script de parole slide par slide** + sources + chiffres à jour + FAQ.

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
- Push « ton prochain match », suivi de joueurs favoris, PWA installable, **fonctionne hors-ligne**.

## Slide 4 — La communauté (le différenciateur)
- Pronostics « tournoi dans le tournoi » : saisie pendant le tournoi + **classement de saison** (podium 🥇🥈🥉, barème de points réglable par club, ajustements admin audités).
- **Quiz du jour** niveau plateforme : 101 questions vérifiées (règles blackball FFB/WEPF, ultimate FBEP/IEPF, 8-ball WPA, snooker, matériel, histoire, joueurs pros, compétitions), explication pédagogique à chaque réponse, série 🔥.
- Partage social natif + cartes PNG générées (score du match 1200×630, affiche Story 1080×1920).

## Slide 5 — Multi-club SaaS
- Un compte joueur = tous les clubs (hub plateforme). Chaque club a sa marque : logo, couleurs, bannière, page « Le club », PWA dédiée (icône écran d'accueil).
- Console super-admin : clubs, comptes, quotas, KPI, sauvegardes, journal d'audit. Recherche de clubs par géolocalisation.

## Slide 6 — Assistant IA
- Chat en langage naturel (« crée un tournoi 32 joueurs samedi », « saisis la manche de Seb »).
- Propositions **cliquables** exécutées en un clic après confirmation ; dictée vocale ; quotas mensuels par club ; audit de chaque action.

## Slide 7 — Confiance & sécurité
- Code d'accès par match, score protégé (anti-triche), anti-spoof, modération, sauvegardes complètes/par club, page confidentialité RGPD, hébergement Europe (Fly.io), 5 langues.

## Slide 8 — Concurrence (veille fin 2025 / 2026)
| Solution | Prix | Force | Limite |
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

## Slide 9 — Différenciation
- France d'abord : blackball **et ultimate (FBEP/IEPF)**, 5 langues, prix en €.
- Tournoi + communauté (pronos, quiz, partage) : personne ne combine les deux.
- Multi-club SaaS + PWA hors-ligne + TV + push.
- Pont CueScore/AllScores prévu (roadmap) : on importe les données, on ne ferme pas la porte.

## Slide 10 — Modèle économique
- Freemium : **0 € pour démarrer** (quotas), **~10 €/club/mois** ensuite (Stripe, roadmap #106) : tout inclus (tournois, communauté, TV, push).
- Revenu récurrent mensuel par club ; infra Fly.io à quelques € par app → marge saine dès quelques dizaines de clubs.

## Slide 11 — Roadmap
- 💳 Paiement en ligne (Stripe #106) + landing publique (#159b) + géo-recherche des clubs.
- 🔌 Pont CueScore/AllScores (#107/#136). ⏱️ shot-clock (#7), poules/Suisse (#17/#105), handicap (#18), export PDF (#24), mails (#25), API publique (#26).
- 🎥 Vidéo live (#133/#34), multi-sport (#108). 🚀 Go prod : PR staging→main + `fly volumes snapshot`.

## Slide 12 — Démo & contact
- App de test : **https://ebpc-tournoi-billard-test.fly.dev** (déploiement auto après chaque CI verte sur `staging`).
- PWA installable iOS/Android. Repo : github.com/mircsebastien-dev/EBPC_Tournoi_Billard.

## Chiffres à jour (à citer)
- Batterie de tests : **1147 checks OK / 0 échec** + suites e2e / fullrun / simu invariants / chaos / push / purge / repair / smoke / regression (CI GitHub 3/3).
- Quiz : **101 questions**. SW : v270. Staging en avance de ~20+ commits sur `main` (prod) — go prod à la demande.
- Clubs de test : ebpc, dmo, dmo2.

## FAQ (questions probables)
- **Pourquoi pas CueScore ?** → CueScore = découverte d'événements + scores + classements fédéraux, gratuit/Pro. Nous = le club autonome (multi-club, marque propre, communauté), avec un pont prévu pour échanger les données.
- **Les données ?** → SQLite par club sur volume Fly, sauvegardes export/import (complète ou par club), page confidentialité, hébergement UE.
- **Sans internet dans la salle ?** → PWA hors-ligne : le tournoi continue, synchro à la reconnexion.
- **Le prix ?** → freemium ~10 €/club/mois, tout inclus ; gratuit pour démarrer.
- **Multi-sport ?** → prévu (roadmap #108) après le pool.
