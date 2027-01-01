# Rapport de batterie de tests — EBPC Tournoi Billard

- Date : 2027-01-01T12:54:09.004Z
- Base : http://127.0.0.1:4582
- Résultat : **1276 OK / 0 ÉCHEC** (13.0s)

| Statut | Test | Détail |
|---|---|---|

## 1. Sécurité admin (PIN)

| ✅ | sans PIN -> 401 |  |
| ✅ | mauvais PIN -> 401 |  |
| ✅ | bon PIN -> 200 |  |

## 2. Création / validation tournoi

| ✅ | règle invalide -> 400 |  |
| ✅ | taille 8 refusée (min 16) -> 400 |  |
| ✅ | création OK |  |
| ✅ | 2e tournoi actif désormais permis (19c) -> 200 |  |
| ✅ | rappel inscriptions sans PIN -> 401 |  |
| ✅ | rappel inscriptions en phase inscription -> 200 + envoyes=0 (aucun abonné en CI) |  |
| ✅ | /api/etat OK + tables = 4 |  |
| ✅ | /api/etat expose auto/table_pref/compte |  |
| ✅ | bracket virtuel avant tirage : 15 matchs (16j simple) |  |
| ✅ | virtuel : wb1-001 -> wb2-001 slot 1 |  |
| ✅ | virtuel : aucun joueur, tout prevu, ids v*, pas de perdant (simple) |  |

## 3. Inscriptions joueurs

| ✅ | ajout Alice |  |
| ✅ | doublon pseudo (casse) -> 409 |  |
| ✅ | simulation 15 joueurs |  |
| ✅ | 16 inscrits au total |  |
| ✅ | paiement Alice |  |
| ✅ | annulation paiement |  |
| ✅ | suppression joueur |  |

## 4. Comptes joueurs (auth, réinit, enroll)

| ✅ | inscription compte 201 + cookie |  |
| ✅ | GET moi -> Seb |  |
| ✅ | doublon pseudo -> 409 |  |
| ✅ | email invalide -> 400 |  |
| ✅ | mdp trop court -> 400 |  |
| ✅ | mauvais mdp -> 401 |  |
| ✅ | connexion OK + cookie |  |
| ✅ | self-enroll tournoi -> 201 (Seb) |  |
| ✅ | double enroll -> 409 |  |
| ✅ | self-désinscription sans compte -> 401 |  |
| ✅ | Seb marqué payé (setup) |  |
| ✅ | self-désinscription déjà payé -> 409 (deja_paye) |  |
| ✅ | paiement Seb annulé (setup) |  |
| ✅ | self-désinscription -> 200 (Seb) |  |
| ✅ | désinscrit : Seb absent du tournoi |  |
| ✅ | double désinscription -> 404 |  |
| ✅ | ré-inscription après désinscription -> 201 |  |
| ✅ | inscription anonyme avec compte connecté -> 409 (compte_connecte) |  |
| ✅ | enroll sans compte -> 401 |  |
| ✅ | oubli mdp -> 200 + message générique |  |
| ✅ | dev_reset_link présent (pas de RESEND_API_KEY) |  |
| ✅ | oubli email inconnu -> même réponse (anti-énumération) |  |
| ✅ | reinit avec token -> 200 + reconnecté |  |
| ✅ | token réutilisé -> 400 |  |
| ✅ | connexion avec nouveau mdp -> 200 |  |
| ✅ | déconnexion |  |

## 5. Tirage simple, blancs (bye), aléatoire crypto

| ✅ | tirage OK |  |
| ✅ | 8 matchs WB1 |  |
| ✅ | byes/vides auto-terminés : 6 blancs répartis, byes avec gagnant, vides sans gagnant |  |
| ✅ | gagnants byes propagés au tour 2 |  |
| ✅ | 2 tirages -> appariements différents (crypto) |  |

## 6. Matchs (lancer/scores/runout/forfait/sécurité)

| ✅ | lancer sur table 1 |  |
| ✅ | manche par externe -> 403 |  |
| ✅ | +1 manche J1 |  |
| ✅ | −1 manche J1 |  |
| ✅ | runout reprise ferme J2 (+1) |  |
| ✅ | forfait J2 -> match terminé, gagnant J1 |  |
| ✅ | forfait joueur hors match -> 400 (pas de 500 FK) |  |
| ✅ | forfait sans joueur_id -> 400 |  |
| ✅ | stats J2: runouts=1, reprise=1, casse=0 |  |
| ✅ | historique J2: 1 ligne, défaite, score présent |  |

## 7. Mode auto + préférence de tables

| ✅ | auto ON + table_pref enregistrés |  |
| ✅ | etat.auto=true persistant + table_pref |  |
| ✅ | 8 matchs lancés auto sur 8 tables |  |
| ✅ | tour 2 lancé sur T3,T4,T5,T6 (ordre pref 3,4,5,6...) |  |
| ✅ | manche provoquant un auto-lancement -> 200 (régression req is not defined) |  |
| ✅ | auto_lancement bien logué (avec club_id) |  |
| ✅ | auto OFF persistant |  |

## 8. Tables modifiables en cours

| ✅ | 8 -> 10 tables en cours |  |
| ✅ | 10 -> 2 avec tables occupées -> 409 |  |
| ✅ | après libérations, réduction à 4 OK |  |
| ✅ | nom verrouillé en cours |  |

## 9. Double KO: liens, croisement LB, anti-re-match

| ✅ | virtuel DKO32: 55 matchs, tous virtuels prevu sans joueur |  |
| ✅ | virtuel DKO32: lb2-001 -> f1-005 slot 2 (croisement demi-moitié) |  |
| ✅ | virtuel DKO32: perdant wb1-001 -> lb1-001 slot 1 |  |
| ✅ | DKO32: WB1=16, WB2=8, LB1=8, LB2=8, F=15 (8+4+2+1) |  |
| ✅ | DKO32: 32 joueurs inscrits |  |
| ✅ | tournoi DKO terminé |  |
| ✅ | 0 re-match hors finale (croisement LB OK) |  |
| ✅ | champion renseigné |  |
| ✅ | DKO32: max points = 6 (finale F4, k=2) |  |
| ✅ | DKO32: 2 finalistes à 6 pts (ex-aequo) |  |

## 10. Stats globales, QR code, audit

| ✅ | stats-joueurs 200 + joueurs avec id/manches/runouts |  |
| ✅ | titres = 1 par tournoi gagné (pas par match) |  |
| ✅ | fiche joueur: h2h par adversaire (joues = victoires + defaites, dernier renseigné) |  |
| ✅ | fiche joueur: totaux h2h = totaux historique (matchs decides et victoires) |  |
| ✅ | QR svg 200 + svg valide |  |
| ✅ | journal audit lisible |  |

## 11. Rollback point-in-time, confirm_pin sur suppressions, snapshots audit

| ✅ | création tournoi RB (notif_push=false accepté) |  |
| ✅ | tirage RB |  |
| ✅ | rappel inscriptions après tirage -> 404, plus d inscriptions ouvertes (19c) |  |
| ✅ | slots exposés dans /api/etat (suivant_slot/perdant_slot) |  |
| ✅ | classement: byes exclus (joues=0 juste après tirage) |  |
| ✅ | match joué 3-0 avant rollback |  |
| ✅ | changer joueurs vers paire déjà jouée -> 409 rematch (hors finale) |  |
| ✅ | changer joueurs vers paire inédite -> 200 |  |
| ✅ | audit: événement tirage a un snapshot (has_snapshot) |  |
| ✅ | audit: lancement lisible (code match + "vs") |  |
| ✅ | DELETE tournoi sans confirm_pin -> 401 |  |
| ✅ | DELETE tournoi mauvais code -> 401 |  |
| ✅ | rollback sans confirm_pin -> 401 |  |
| ✅ | rollback audit_id inconnu -> 404 |  |
| ✅ | rollback avec bon code -> 200 |  |
| ✅ | après rollback: match revenu à pret 0-0 |  |
| ✅ | rollback logué dans l'audit |  |
| ✅ | match en cours 1-0 sur table avant rollback |  |
| ✅ | rollback avec match en cours -> 200 |  |
| ✅ | après rollback (match en cours): pret 0-0, table libérée |  |
| ✅ | DELETE tournoi avec bon code -> 200 |  |
| ✅ | désinscription joueur SANS confirm_pin -> 200 (exempté) |  |

## 13. Robustesse: health, 404/400/413 JSON, validation entrées, concurrence manches

| ✅ | création tournoi Robust |  |
| ✅ | /api/health -> 200 ok + db ok |  |
| ✅ | route API inconnue -> 404 JSON |  |
| ✅ | JSON malformé -> 400 JSON (pas HTML) |  |
| ✅ | id non numérique -> pas de 500 |  |
| ✅ | pseudo 500 chars -> tronqué à 40 |  |
| ✅ | pseudo injection SQL -> 200 (paramétré), pas d'erreur |  |
| ✅ | table joueur intacte après tentative d'injection |  |
| ✅ | pseudo avec caractères de contrôle -> nettoyé |  |
| ✅ | body > 256ko -> 413 JSON |  |
| ✅ | 20 manches en parallèle -> aucune 500 |  |
| ✅ | concurrence: score == nb events manche (pas de double comptage) |  |
| ✅ | concurrence: match terminé proprement à la distance |  |

## 14. Rate-limit comptes keyé sur X-Forwarded-For + session admin 8h (front)

| ✅ | 10 mauvaises connexions XFF 9.9.9.9 -> 401, la 11e -> 429 |  |
| ✅ | sans XFF (IP réelle 127.0.0.1) -> pas locké par le bucket 9.9.9.9 (401) |  |
| ✅ | front: expiration session admin 8h (ADMIN_SESSION_MS + ebpc_admin_pin_since) |  |
| ✅ | front: bouton Verrouiller + effacement du PIN mémorisé |  |

## 15. Export/import JSON tournoi, diff avant rollback, filtre du journal

| ✅ | création tournoi ExpImp |  |
| ✅ | tirage ExpImp |  |
| ✅ | export -> 200, payload complet (tournoi+16 joueurs+matchs+events) |  |
| ✅ | diff rollback -> 200 avec resume |  |
| ✅ | diff: le match joué apparaît modifié |  |
| ✅ | audit?action=tirage -> uniquement des tirages |  |
| ✅ | audit?q=ExpImp -> au moins la création, tout filtré côté serveur |  |
| ✅ | import sans confirm_pin -> 401 |  |
| ✅ | import mauvais confirm_pin -> 401 |  |
| ✅ | import JSON invalide -> 400 |  |
| ✅ | import valide -> 200, tournoi recréé (FK remappées, validées au COMMIT) |  |
| ✅ | import: 16 joueurs et tous les matchs présents |  |
| ✅ | import: match en cours conservé (score 1-0) |  |
| ✅ | import: lien suivant_id valide |  |
| ✅ | import avec actif sans replace -> 409 |  |
| ✅ | export?id= -> 200 |  |

## Amis, admin-data, règles, points, clôture

| ✅ | création Batterie2 |  |
| ✅ | simulation 15 joueurs |  |
| ✅ | inscription anonyme avec pseudo libre -> 200 |  |
| ✅ | suppression du joueur anonyme InviteBT |  |
| ✅ | inscription anonyme avec pseudo d'un compte -> 409 (réservé) |  |
| ✅ | ajout admin pseudo d'un compte sans confirmation -> 409 |  |
| ✅ | ajout admin avec confirmation -> 200 |  |
| ✅ | 16 joueurs inscrits |  |
| ✅ | 16 joueurs payés |  |
| ✅ | inscription AliceBT |  |
| ✅ | recherche compte par pseudo |  |
| ✅ | ajout ami |  |
| ✅ | ami doublon -> 409 |  |
| ✅ | ami inconnu -> 404 |  |
| ✅ | s'ajouter soi-même -> 400 |  |
| ✅ | tirage OK |  |
| ✅ | self-désinscription tournoi lancé -> 409 |  |
| ✅ | liste amis = 1 (Seb) |  |
| ✅ | ami a un statut de tournoi |  |
| ✅ | ami inscrit expose joueur_id (lien fiche joueur) |  |
| ✅ | front: panneau amis page tournoi -> clic nom renvoie /joueur.html?id= |  |
| ✅ | joueur Seb rattaché au compte |  |
| ✅ | retrait ami |  |
| ✅ | suivi pseudo sans compte -> 200 |  |
| ✅ | suivi pseudo doublon (casse ignorée) -> 409 |  |
| ✅ | suivi du pseudo d'un compte -> 409 |  |
| ✅ | suivre son propre pseudo -> 400 |  |
| ✅ | suivi pseudo vide -> 400 |  |
| ✅ | liste amis = 1 suivi pseudo (Ghost) |  |
| ✅ | suivi pseudo jamais inscrit -> hors_tournoi + joueur_id null |  |
| ✅ | re-ajout ami Seb (pour test admin) |  |
| ✅ | push: abonnement enregistré (session compte) |  |
| ✅ | admin comptes: amis_comptes (Seb) + amis_pseudos (Ghost) exposés |  |
| ✅ | admin comptes: push_abonnements exposé (1 appareil pour le compte abonné) |  |
| ✅ | front: colonne Amis dans admin-comptes (comptes + sans compte) |  |
| ✅ | front: colonne Push (abonnements notifs) + total notifiables dans admin-comptes |  |
| ✅ | front: bouton « Me désinscrire » (accueil + page mes matchs) |  |
| ✅ | front: self-désinscription masquée si déjà payé |  |
| ✅ | front: panneau Face-à-face (h2h) sur la fiche joueur, tableau plié à 5 + bouton Tout voir, adversaire cliquable + historique des matchs REPLIÉ aux 5 derniers (17m) puis paginé par pages de 20 en mode déplié (Tout voir (N) / Réduire, Précédent / Suivant, Page X / Y, bornes boutons désactivés) |  |
| ✅ | front: bouton Rappel inscriptions ouvertes (admin-tournoi, phase inscription) |  |
| ✅ | front: affiche tournoi à venir (poster) : eyebrow + jauge inscrits, sans QR ni emojis |  |
| ✅ | front: SSE re-sync au retour sur la page (visibilitychange) et à la reconnexion (open) + 19a sélecteur de tournoi du bandeau (urlEtat19a, bouton si plusieurs actifs) |  |
| ✅ | front: styles poster accueil (or/sombre + boule 8 filigrane) |  |
| ✅ | retrait suivi pseudo |  |
| ✅ | saisie bloquée sans tirage à la bande |  |
| ✅ | bande -> casseau = gagnant |  |
| ✅ | casseur fait reprise -> 403 |  |
| ✅ | non-casseur fait casse -> 403 |  |
| ✅ | alternance après manche (casseur a changé) |  |
| ✅ | retirer une manche -> ⚪ casseur revient à l'état précédent |  |
| ✅ | changer table -> 200 |  |
| ✅ | table inconnue -> 400 |  |
| ✅ | rouvrir avec aval propagé -> 409 |  |
| ✅ | changer joueur1 -> 200 |  |
| ✅ | même joueur x2 -> 400 |  |
| ✅ | points présents dans le classement |  |
| ✅ | joueurs avec points >= 1 |  |
| ✅ | stats globales ont points |  |
| ✅ | PUT joueur pseudo -> 200 |  |
| ✅ | PUT joueur pseudo pris -> 409 |  |
| ✅ | PUT pseudo d'un compte (sans joueur homonyme) -> 409 (réservé) |  |
| ✅ | delete event recalcule le score (diminue) |  |
| ✅ | delete event sans PIN -> 401 |  |
| ✅ | clôture -> 200 |  |
| ✅ | clôture coupe net -> champion null |  |

## 16. Rôles: compte admin = session suffit (requireAdmin + confirm_pin), PIN sinon

| ✅ | login Seb (user) -> 200 + cookie |  |
| ✅ | session user sans PIN -> 401 sur /api/admin/* |  |
| ✅ | compte AliceBT retrouvé (role=user) |  |
| ✅ | session AliceBT (role=user) -> 401 |  |
| ✅ | POST role=admin (PIN) -> 200 |  |
| ✅ | role invalide -> 400 |  |
| ✅ | session AliceBT (role=admin) sans PIN -> 200 |  |
| ✅ | création RoleT (PIN) |  |
| ✅ | DELETE tournoi avec session admin, SANS confirm_pin -> 200 |  |
| ✅ | DELETE tournoi avec PIN seul (pas de confirm_pin, pas de session admin) -> 401 |  |
| ✅ | session user + confirm_pin sans PIN -> 401 (PIN ou session admin requis) |  |
| ✅ | DELETE tournoi avec PIN + confirm_pin correct -> 200 |  |
| ✅ | front: modale confirmation par mot court (SUPPRIMER) pour session admin sur actions destructives |  |

## 17. Multi-club: club par défaut, création club, isolation par X-Club/?club=

| ✅ | GET /api/clubs -> club par défaut ebpc |  |
| ✅ | etat expose le club courant |  |
| ✅ | création tournoi ClubA (club défaut) |  |
| ✅ | tournoi ClubA rattaché au club par défaut (club_id=1) |  |
| ✅ | POST /api/admin/club clubb -> 200 |  |
| ✅ | club slug doublon -> 409 |  |
| ✅ | club slug invalide -> 400 |  |
| ✅ | club inconnu (X-Club) -> 404 |  |
| ✅ | club inconnu (?club=) -> 404 |  |
| ✅ | création tournoi ClubB-T dans clubb (X-Club) |  |
| ✅ | etat clubb: actif = ClubB-T, club.slug=clubb |  |
| ✅ | etat club défaut: actif reste ClubA (pas ClubB-T) |  |
| ✅ | tournoi du club A invisible depuis clubb -> 404 |  |
| ✅ | suppression tournoi club A depuis clubb -> 404 |  |
| ✅ | tournoi A existe toujours après la tentative cross-club |  |
| ✅ | tirage ClubA |  |
| ✅ | events match A depuis club défaut -> 200 |  |
| ✅ | events match A depuis clubb -> 404 (isolation) |  |
| ✅ | saisie manche match A depuis clubb -> 404 (isolation) |  |
| ✅ | homonyme du joueur A inscrit dans clubb (ClubB-T) -> 200 (+id) |  |
| ✅ | fiche de l homonyme vue depuis clubb: 0 match joué (le club par défaut ne fuit pas) |  |
| ✅ | matchs de l homonyme depuis clubb: aucune ligne du club par défaut |  |
| ✅ | historique de l homonyme depuis clubb: vide, face-à-face vide aussi |  |
| ✅ | fiche du joueur du club par défaut: son match ClubA reste compté (1 joué / 1 gagné) |  |
| ✅ | audit clubb: toutes les entrées appartiennent à clubb |  |
| ✅ | audit club défaut: toutes les entrées club_id=1 |  |

## 17b. Multi-club: PIN par club + réglages du club + garde super-admin

| ✅ | clubc créé avec son PIN propre -> 200 |  |
| ✅ | tournoi ClubC-T créé dans clubc via son PIN seul, club bien clubc |  |
| ✅ | PIN de clubc refusé sur le club par défaut -> 401 |  |
| ✅ | PIN global ouvre les routes admin de clubc (super-admin) -> 200 |  |
| ✅ | PUT club: renommage par l admin du club, sans re-confirmation -> 200 |  |
| ✅ | PUT club: pin trop court -> 400 |  |
| ✅ | PUT club: nouveau PIN sans confirm_pin -> 401 |  |
| ✅ | PUT club: nouveau PIN confirmé par le code actuel -> 200 + pin_propre |  |
| ✅ | le nouveau PIN de clubc ouvre les routes admin -> 200 |  |
| ✅ | ancien PIN de clubc révoqué -> 401 |  |
| ✅ | admin de clubc ne peut pas modifier le club par défaut -> 403 |  |
| ✅ | super-admin (code global): change le PIN et désactive clubc à distance -> 200 |  |
| ✅ | club désactivé absent de la liste publique des clubs actifs |  |
| ✅ | club désactivé -> 404 à la résolution (X-Club) |  |
| ✅ | réactivation de clubc à distance par le super-admin -> 200 |  |
| ✅ | clubc de retour dans la liste publique des clubs actifs |  |
| ✅ | GET /api/admin/clubs: clubc pin_propre+actif, défaut pin_propre=false |  |
| ✅ | le club par défaut ne peut pas être désactivé -> 400 |  |
| ✅ | PUT club slug inconnu -> 404 |  |
| ✅ | audit (club défaut): club_cree et club_modifie journalisés |  |

## 17c. Multi-club: rôles des comptes par club (admin de club / operateur)

| ✅ | login Seb (17c): session fraîche -> 200 + cookie |  |
| ✅ | attribution du rôle admin de clubc à Seb par le code global -> 200 |  |
| ✅ | rôle inconnu (chef) -> 400 |  |
| ✅ | GET rôles du club: Seb listé admin (pseudo + role, jamais de hash) |  |
| ✅ | session Seb (admin de clubc) ouvre les routes admin de clubc sans PIN -> 200 |  |
| ✅ | session Seb sans rôle sur le club par défaut -> 401 |  |
| ✅ | Seb crée un tournoi dans clubc par sa session (session_club) -> 200 |  |
| ✅ | Seb renomme clubc par session, sans confirm_pin -> 200 |  |
| ✅ | Seb (admin de club) change le PIN de clubc sans confirm_pin -> 200 |  |
| ✅ | Seb ne peut pas modifier le club par défaut (garde super-admin) -> 403 |  |
| ✅ | admin de club: liste des comptes limitée à son club (Seb présent, AliceBT absente) |  |
| ✅ | admin de club: promotion au rôle GLOBAL refusée (super-admin uniquement) -> 403 |  |
| ✅ | admin de club: renommage d un compte hors de son club -> 404 |  |
| ✅ | admin de club: reset du mot de passe d un compte hors de son club -> 404 |  |
| ✅ | admin de club: suppression d un compte hors de son club -> 404 |  |
| ✅ | super-admin dans le club par défaut: SES comptes visibles (AliceBT et Seb), la liste reste scopée au club du contexte (17h) |  |
| ✅ | admin de club: liste des clubs interdite (super-admin uniquement) -> 403 |  |
| ✅ | admin de club: création d un club interdite -> 403 |  |
| ✅ | GET /api/admin/super: session de club -> super_admin false (menu Clubs masqué) |  |
| ✅ | GET /api/admin/super: code global -> super_admin true |  |
| ✅ | GET /api/admin/super: code PIN du club -> super_admin false |  |
| ✅ | downgrade de Seb en operateur de clubc -> 200 |  |
| ✅ | session operateur ouvre toujours les routes admin de clubc -> 200 |  |
| ✅ | operateur: suppression du tournoi refusée sans code (confirm non levée) -> 401 |  |
| ✅ | operateur: gestion des rôles du club interdite -> 403 |  |
| ✅ | retrait du rôle de Seb (super-admin + confirm_pin) -> 200 |  |
| ✅ | session Seb révoquée: plus aucune route admin de clubc -> 401 |  |
| ✅ | (admin) liste des clubs: nb_comptes retombe à 0 pour clubc après le retrait |  |
| ✅ | audit de clubc: club_role et club_role_retire journalisés |  |
| ✅ | front: pages dédiées de la console (17i v3): /super-clubs.html (création, réglages club par slug cible, X-Club par appel, table-wrap, rôles admin/operateur) + hub console vers les pages + lien Console depuis l accueil admin (17i) |  |
| ✅ | front: menu Console réservé au super-admin (/api/admin/super conditionne le bouton, console affiche un message si 403) |  |
| ✅ | front: bouton 👑 (rôle global) masqué aux sessions de club sur la page Comptes joueurs |  |
| ✅ | suppression clubc refusée: un tournoi est encore rattaché -> 409 |  |
| ✅ | suppression clubc sans confirm_pin -> 401 |  |
| ✅ | le club par défaut ne peut pas être supprimé -> 400 |  |
| ✅ | suppression d un club inconnu -> 404 |  |
| ✅ | suppression du clubc par le super-admin (confirm_pin) -> 200 |  |
| ✅ | clubc absent de la liste des clubs après suppression |  |
| ✅ | rôle admin de Seb sur clubb (la suppression du club devra purger ce rattachement) |  |
| ✅ | suppression de clubb avec un compte rattaché -> 200 (rôles purgés) |  |
| ✅ | clubb absent de la liste des clubs après suppression |  |
| ✅ | audit: club_supprime journalisé (clubc et clubb) |  |
| ✅ | front: bouton Supprimer sur chaque ligne sauf le club par défaut (confirmation destructive, routes super 17i) |  |

## 17d. Sauvegarde complète de la base (export/import JSON, réservé au code global)

| ✅ | export base: 200 + format complet (marqueur ebpc-tournoi-billard, genere_le, tables) |  |
| ✅ | export base: toutes les tables du schéma présentes (16, compte_club inclus) |  |
| ✅ | export base: téléchargeable (Content-Disposition attachment) |  |
| ✅ | export base: contenu non vide (clubs, tournois, joueurs, audit) |  |
| ✅ | export base: fk_violations expose les orphelins hérités (clubs supprimés en 17c -> journal orphelin déclaré, clé fk_violations) |  |
| ✅ | vidage du journal du club défaut (confirm_pin) -> 200, supprimées >= 1 |  |
| ✅ | journal vidé: il ne reste que le log du vidage (audit_purge) |  |
| ✅ | import base: 200 + ok (base restaurée) + sauvegarde ANCIENNE (avant 17f, comptes sans club_id) acceptée pareil |  |
| ✅ | import base: chaque table retrouve exactement ses lignes (identique à l export) |  |
| ✅ | import base: les ids sont préservés (club ebpc garde son id) |  |
| ✅ | import base: journal du club défaut restauré (entrées de retour) |  |
| ✅ | export base avec un code de club -> 403 (réservé au super-admin) |  |
| ✅ | import base avec un code de club -> 403 (aucune écriture) |  |
| ✅ | import base: payload sans marqueur de sauvegarde -> 400 (aucune écriture) |  |
| ✅ | import base: table inconnue -> 400 (aucune écriture) |  |
| ✅ | import base: référence cassée NON déclarée -> 400 (falsification refusée, aucun écriture) |  |
| ✅ | front: 💾 sauvegarde base dans la page dédiée /super-base.html (17i v3: export téléchargeant, import fichier avec confirmation destructible, 17i) + lien depuis le hub console |  |
| ✅ | doc: SPEC 17d + GUIDE_ADMIN dédié + serveur (requireSuperAdmin sur export/import, limite 25mb sur l import UNIQUEMENT) + compat sauvegardes anciennes pre-17f |  |

## 17e. Sauvegarde des données du club (export/import ciblés, code de club)

| ✅ | export club: 200 + format club (marqueur ebpc-tournoi-billard-club, club ebpc, genere_le, tables) |  |
| ✅ | export club: périmètre club uniquement (8 tables de données, JAMAIS compte/session/email/club) |  |
| ✅ | export club: téléchargeable (Content-Disposition attachment, nom club-ebpc…) |  |
| ✅ | export club: contenu du club uniquement (tournois/joueurs/matchs du club, aucune ligne d un autre club) |  |
| ✅ | export club avec un code de club -> 200 (le club sauvegarde SES données: club clubsb vide) |  |
| ✅ | export club sans code admin -> 401 |  |
| ✅ | vidage du journal du club (confirm_pin) -> 200, supprimées >= 1 |  |
| ✅ | import club: 200 + ok (données du club restaurées) |  |
| ✅ | import club: chaque table du club retrouve exactement ses lignes (identique à l export) |  |
| ✅ | import club: ids préservés (le 1er tournoi du club garde son id) |  |
| ✅ | import club: journal du club restauré (entrées de retour) |  |
| ✅ | import club: état du club cohérent après restauration (actif null ou tableau de matchs) |  |
| ✅ | import club sans confirm_pin (code de club) -> 401 (confirmation destructive exigée) |  |
| ✅ | import club: sauvegarde d un AUTRE club -> 400 (clubsb ne peut pas importer le fichier d ebpc) |  |
| ✅ | import club: marqueur de sauvegarde absent -> 400 (aucune écriture) |  |
| ✅ | import club: table hors périmètre club (compte) -> 400 (emails/mots de passe jamais importables par un club) |  |
| ✅ | import club: ligne d un autre club (tournoi club_id 999) -> 400 (aucune écriture) |  |
| ✅ | import club: référence interne cassée (match_event.match_id 999999) -> 400 (falsification refusée) |  |
| ✅ | front: panneau 💾 données du club dans admin-data.html (export club téléchargeant + import fichier avec confirmation destructible) |  |
| ✅ | doc: SPEC 17e + GUIDE_ADMIN club + serveur (export-club/import-club SANS requireSuperAdmin: un code de club sauvegarde/restaure SON club, limite 25mb) |  |

## 17f/17u. Compte plateforme (pseudo et email uniques TOUTE la plateforme, club d origine conservé, le compte sert dans tous les clubs)

| ✅ | clubvm créé avec son PIN (2e club avec PIN pour tester le compte plateforme) |  |
| ✅ | compte créé DEPUIS le contexte du club clubsb -> 201 (club d origine figé a la creation) |  |
| ✅ | le compte est VISIBLE dans la liste des comptes de SON club d origine (table de marque, code PIN du club) |  |
| ✅ | le compte reste INVISIBLE dans la liste d un autre club (club d origine conservé, aucune liaison implicite) |  |
| ✅ | super-admin (code global): vue tous clubs EXPLICITE (?tous=1) -> MembreSb (clubsb) visible |  |
| ✅ | inscription du même pseudo depuis un AUTRE club -> 409 « déjà utilisé sur la plateforme » (pseudo réservé TOUTE la plateforme) |  |
| ✅ | inscription avec l email d un compte d un autre club -> 409 (email réservé TOUTE la plateforme) |  |
| ✅ | inscription depuis clubvm avec pseudo + email inedits -> 201 (nouveau compte, club d origine = clubvm) |  |
| ✅ | connexion depuis SON club d origine -> 200 + session |  |
| ✅ | connexion du MÊME compte depuis un AUTRE club -> 200 + session distincte (compte plateforme, plus de jumeaux par club) |  |
| ✅ | oubli DEPUIS un autre club que le club d origine -> compte trouvé (recherche GLOBALE via email, dev_reset_link en dev) |  |
| ✅ | oubli pour un email SANS compte -> réponse générique sans lien (anti-énumération conservée) |  |
| ✅ | connexion d un compte du club défaut depuis clubvm -> 200 (compte plateforme utilisable depuis tous les clubs) |  |
| ✅ | aucune liaison implicite: Seb reste absent de la marque de clubvm (club d origine inchangé) |  |
| ✅ | tournoi ClubVM-T créé dans clubvm (pour l inscription cross-club au tournoi) |  |
| ✅ | inscription au tournoi d un AUTRE club avec sa session (MembreSb, origine clubsb) -> 201 (compte plateforme, plus de refus club d origine) + 17x joueur_id de moi scopé au club OUVERT (clubvm -> le joueur inscrit au tournoi ClubVM-T, clubsb sans joueur du compte -> null, plus de joueur d un autre club pointé) + 19b: le club organisateur voit son inscrit (table de marque clubvm) et lui accorde un rôle local (promotion opérateur par le code du club puis retrait 200) + session d un compte admin GLOBAL (AliceBT, club d origine défaut) sur les routes admin de clubvm -> 401 (privilèges scopés au club) |  |
| ✅ | pseudo MembreSb réservé en anonyme depuis clubvm -> 409 compte_pseudo (réservation GLOBALE) |  |
| ✅ | pseudo AutreSb (compte d origine clubvm) réservé en anonyme depuis clubsb -> 409 compte_pseudo (réservation GLOBALE, plus d anonyme cross-club) + 19a /api/etat?tournoi_id= scopé au club OUVERT (tournoi de clubsb ciblé depuis clubvm -> repli sur le tournoi actif de clubvm, actifs du club seul, aucune fuite d un autre club) |  |
| ✅ | doc: SPEC 17u (bullet compte plateforme + entrée tests 17f/17u) + GUIDE_ADMIN 9.1 + GUIDE UTILISATEUR + ROADMAP (un seul compte partout) |  |
| ✅ | doc: db compte plateforme (index uniques pseudo/email sur TOUTE la plateforme + fusion automatique des jumeaux) |  |
| ✅ | doc: serveur + comptes plateforme (compteAvecPseudo global, inscription/connexion/oubli globaux, inscription tournoi cross-club) |  |

## 17g. Promotion admin du club depuis la table de marque (le PIN du club suffit)

| ✅ | compte ChefVm créé dans clubvm (future cible de la promotion) -> 201 |  |
| ✅ | LE PIN DU CLUB promeut ChefVm en admin de clubvm -> 200 (autonomie du club: plus besoin du code global) |  |
| ✅ | table de marque clubvm (PIN du club): ChefVm listé avec role_club admin + peut_gerer_roles true + club.slug (sélecteur du front) |  |
| ✅ | rôle inconnu (chef) refusé via le PIN du club -> 400 |  |
| ✅ | GET rôles du club ouvert au PIN du club: ChefVm listé admin |  |
| ✅ | isolation 17f étendue: le PIN de clubvm ne promeut qu un compte DU club (MembreSb est d origine clubsb, pas clubvm) -> 404 introuvable dans ce club |  |
| ✅ | compte DeuxVm créé dans clubvm -> 201 |  |
| ✅ | connexion de ChefVm depuis SON club -> 200 + session |  |
| ✅ | la SESSION de ChefVm (admin de clubvm, sans aucun PIN) promeut DeuxVm -> 200 |  |
| ✅ | changement de rôle: DeuxVm passé en OPERATEUR via le PIN du club -> 200 |  |
| ✅ | connexion de DeuxVm (operateur) -> 200 + session |  |
| ✅ | session OPERATEUR: gestion des rôles toujours interdite -> 403 |  |
| ✅ | retrait du rôle par une session ADMIN du club, sans confirm_pin (exemption confirm) -> 200 |  |
| ✅ | re-promotion de DeuxVm en admin via le PIN du club -> 200 (pour tester le retrait par code) |  |
| ✅ | retrait du rôle DEPUIS le PIN du club avec confirm_pin = le code du club -> 200 |  |
| ✅ | table de marque clubvm: DeuxVm sans rôle club, ChefVm toujours admin |  |
| ✅ | super-admin: attachement cross-club conservé (Seb, compte du club par défaut, promu admin de clubvm) -> 200 |  |
| ✅ | retrait du rôle cross-club par le super-admin + confirm_pin global -> 200 (nettoyage) |  |
| ✅ | nettoyage: retrait du rôle de ChefVm par le super-admin -> 200 |  |
| ✅ | clubvm sans aucun rôle résiduel -> liste vide (état propre pour les sections suivantes) |  |
| ✅ | doc: SPEC 17g + GUIDE_ADMIN + serveur (PIN du club suffit: adminViaPin club, cible DU club, peut_gerer_roles) + front (chips + sélecteur rôle club + 19b: badge plateforme explicite, sélecteur étendu aux comptes présents) |  |

## 17h. Tenant principal cloisonné: la table de marque ne montre jamais les comptes des autres clubs, même au super-admin

| ✅ | 17h: super-admin (code global) dans le tenant principal -> MembreSb (compte de clubsb) ABSENT |  |
| ✅ | 17h: ChefVm et DeuxVm (comptes de clubvm) absents du tenant principal |  |
| ✅ | 17h: le tenant principal garde SES comptes (Seb, club par défaut, visible) |  |
| ✅ | 17h: réponse avec tous=false (vue cloisonnée par défaut) |  |
| ✅ | ?tous=1 (super-admin): restriction levée -> MembreSb (clubsb), ChefVm (clubvm) ET Seb visibles |  |
| ✅ | ?tous=1: club_slug dévoile le club d origine de chaque compte (MembreSb -> clubsb) |  |
| ✅ | ?tous=1: compte sans aucun rôle club -> roles_clubs vide |  |
| ✅ | setup: Seb staff admin de clubvm (cross-club par le super-admin) -> 200 |  |
| ✅ | ?tous=1: rôles club agrégés -> Seb porte « clubvm:admin » dans roles_clubs |  |
| ✅ | nettoyage: retrait du rôle staff de Seb sur clubvm -> 200 |  |
| ✅ | un code de club NE PEUT PAS forcer la vue tous-clubs (?tous=1 ignoré): liste = clubvm uniquement (DeuxVm présent, AliceBT (club par défaut) absente) |  |
| ✅ | doc: SPEC 17h + serveur (scoping inconditionnel + ?tous=1 super-admin) + front (panneau tous comptes de la plateforme dans la console, 17i + page dédiée /super-comptes.html 17i v2 : filtres club d attachement / rôle / recherche + fiche complète) |  |

## 17i. Console super-admin décorrelée: zone /api/super/* + rôle super_admin dédié (aucun club)

| ✅ | 17i: GET /api/super/scan avec le code global -> 200, super_admin via global |  |
| ✅ | 17i: le PIN de clubvm sur /api/super/scan -> 401 (un code de club n ouvre JAMAIS la zone super) |  |
| ✅ | 17i: la SESSION admin du club (ChefVm, sans PIN) sur /api/super/scan -> 403 |  |
| ✅ | 17i: GET /api/super/clubs (code global) -> 200, tous les clubs (ebpc, clubvm, clubsb) sans contexte de club |  |
| ✅ | 17i: GET /api/super/comptes -> 200, vue plateforme: MembreSb (clubsb) ET ChefVm (clubvm) d origines distinctes + Seb, tous=true |  |
| ✅ | 17i: GET /api/super/base/export (code global) -> 200, payload complet (table club + comptes multi-clubs) |  |
| ✅ | 17i: POST /api/super/club crée clubsi depuis la zone super -> 200 |  |
| ✅ | 17i: PUT /api/super/club désactive clubsi avec confirm_pin (code global) -> 200 actif=false |  |
| ✅ | 17i: PUT /api/super/club SANS confirm_pin -> 401 (geste sensible: code global exigé) |  |
| ✅ | 17i: DELETE /api/super/club supprime clubsi (confirm_pin global) -> 200 |  |
| ✅ | 17i: clubsi bien absent de la liste après suppression (état propre) |  |
| ✅ | 17i: setup AliceBT retrouvée dans la vue plateforme (rôle admin hérité) |  |
| ✅ | 17i: promotion du rôle plateforme super_admin via /api/super (code global) -> 200 |  |
| ✅ | 17i: la SESSION du compte super_admin ouvre la zone super (via session) -> 200 |  |
| ✅ | 17i: accès support conservé: la session super_admin ouvre l admin D un autre club (X-Club clubvm -> comptes de clubvm, DeuxVm visible, tous=false) |  |
| ✅ | 17i: démotion en user -> 200 puis la même session est immédiatement refusée (scan 403) |  |
| ✅ | 17i: le PIN de club ne promeut ni ne rétrograde en zone super -> 401 |  |
| ✅ | doc: SPEC 17i + serveur (zone /api/super/* sans club, rôle super_admin) + console.html (panneaux clubs/comptes/base) + clubs.html redirigé + menus (Console) + admin-data épuré (base partie dans la console) + GUIDE |  |

## 17j. Personnalisation du club: accent visible par tous + défauts tournoi (nom/jour/heure), panneau admin + console

| ✅ | 17j: GET /api/admin/club/prefs (PIN du club) -> 200, réglages par défaut jamais configurés |  |
| ✅ | 17j: PUT prefs couleur non hexadécimale -> 400 (format #rrggbb exigé) |  |
| ✅ | 17j: PUT prefs jour/heure hors bornes -> 400 (jour 7, heure 25:00, jamais écrits) |  |
| ✅ | 17j: PUT prefs SANS confirm_pin (geste non sensible) -> 200: accent + nom + jour + heure enregistrés |  |
| ✅ | 17j: GET /api/club-theme public (visiteur sans aucun code) -> 200, accent du club servi à tous |  |
| ✅ | 17j: /api/etat expose club.accent (publique, contexte club résolu sans code) |  |
| ✅ | 17j: isolation: le tenant principal garde l accent d origine (clubvm ne fuit pas sur ebpc) |  |
| ✅ | 17j: le PIN de clubvm ne peut pas modifier la personnalisation d un AUTRE club (body.slug clubsb) -> 403 |  |
| ✅ | 17j: le super-admin règle la personnalisation d un autre club à distance (body.slug, code global) -> 200 |  |
| ✅ | 17j: GET /api/club-theme clubsb -> accent personnalisé servi publiquement (chaque club a le sien) |  |
| ✅ | 17j: la SESSION admin du club (ChefVm, sans PIN) lit la personnalisation -> 200 (panneau Apparence de l accueil admin) |  |
| ✅ | 17j: PUT prefs par la SESSION admin du club -> 200 (accent changé sans code, défauts conservés) |  |
| ✅ | 17j: réinitialisation clubvm -> 200, /api/club-theme redescendu au rose d origine (état propre) |  |
| ✅ | 17j: réinitialisation clubsb par le super-admin -> 200 + retrait du rôle de ChefVm (nettoyage) |  |
| ✅ | 17j: front — common.js applique l accent du club aux variables CSS (--pink/-fort/soft/glow, --pink-soft recalculée en HSL LISIBLE quel que soit l accent et le thème, --pink-fort (fonds de boutons à texte blanc) plafonnée à 45 % de luminosité sinon un accent blanc rend les libellés invisibles: scores/liens/boutons jamais invisibles), cache anti-flash ebpc_accent_club, rafraîchi par /api/club-theme APPELÉ après const LANG (régression TDZ: LANG inaccessible sinon), page TV incluse en 101 (accent+logo sur la TV) |  |
| ✅ | 17j/17l: front — 🎨 Apparence du club dans SA PAGE DÉDIÉE /admin-apparence.html (color picker + nom + jour + heure + adresse, adminApi sans confirmation, même écran de code que les pages admin), bouton d accès conservé sur l accueil admin |  |
| ✅ | 17j: front — création de tournoi prérenseignée par les réglages du club (nom/jour/heure via /api/admin/club/prefs, replis d origine) |  |
| ✅ | 17j: front — page dédiée 🏛️ Clubs de la plateforme (17i v3): panneau 🎨 Personnalisation avec sélecteur de club (réglage à distance body.slug) |  |
| ✅ | 17j: i18n — panneau Apparence et jours traduits dans les 4 langues (EN/ES/IT/DE) |  |
| ✅ | doc: SPEC 17j + GUIDE_ADMIN (Apparence du club + prérenseignement de tournoi) + ROADMAP #44 |  |

## 17k. Logo du club: prédéfini (whitelist /logos) ou importé (data:image png/jpeg/svg), filigrane discret + en-tête, toutes pages hors TV

| ✅ | 17k: PUT prefs logo prédéfini (whitelist) -> 200 et /api/club-theme sert le logo à TOUS les visiteurs |  |
| ✅ | 17k: bibliothèque statique publique /logos/bille-8.svg -> 200 image/svg+xml (prédéfinis servis à tous) |  |
| ✅ | 17k: PUT prefs logo importé data:image/png;base64 -> 200 (petit logo accepté, stocké dans theme_json) |  |
| ✅ | 17k: PUT prefs logo importé data:image/svg+xml;base64 -> 200 (logo vectoriel accepté) |  |
| ✅ | 17k: PUT logo hors whitelist (/logos/intrus.svg), data:text/html et https:// -> 400 (seuls prédéfinis + data:image png/jpeg/svg) |  |
| ✅ | 17k: PUT logo data:image trop volumineux (> 200 000 caractères) -> 400 (garde-fou stockage) |  |
| ✅ | 17k: super-admin règle le logo d un autre club (body.slug) -> 200, PIN du club refusé (403), isolation par club |  |
| ✅ | 17k: PUT prefs logo_mode invalide -> 400 (switch: entete / filigrane / les-deux) |  |
| ✅ | 17k: PUT prefs logo_mode filigrane -> 200 (switch logo d en-tête / filigrane / les deux) et /api/club-theme sert le mode |  |
| ✅ | 17k: réinitialisation (logo vide, mode les-deux -> défaut, état propre) + front (filigrane filigrane-logo AU-DESSUS du contenu + logo d en-tête + switch logo_mode entete/filigrane/les-deux + cache ebpc_logo_club + galerie page dédiée /admin-apparence.html (17l) + import tolérant 17k v4 (8 Mo, HEIC iPhone et MIME absent acceptés, repli JPEG si PNG trop lourd) + refus explicite 17k v5 (fichier reçu vs attendu + cause probable, cause réelle dans le 400 serveur) + CSP img-src blob: 17k v6 corrigeant le refus de TOUT import via URL.createObjectURL + aperçu 17k v7 du logo retenu avant Enregistrer + vignette importée sélectionnable 17k v8 dans la galerie + repli api() sur club par défaut 17h v2 si le club mémorisé a disparu (404 Club inconnu effacé et appel rejoué, ex: restauration d une base) + regex front base64 corrigée 17k v9 (le + manquait : un logo importé en contenant un n apparaissait ni en filigrane ni en en-tête) + adresse par défaut du club 17j v2 (prérenseigne le lieu de création de tournoi) + console) + docs (SPEC 17k, GUIDE, ROADMAP #45 + #46 page dédiée 17l, 1276 checks) + identité visuelle 17n (favicon de l onglet = logo du club, bannière de l accueil (1600 px) + page publique « Le club » (description 500/contact 200, lien du menu), photo de fond TV (1280 px) assombrie, images décodées servies par /api/club-banniere|/api/club-tv-fond avec ?club= (jamais dans le payload club-theme), plafond photo 400 000 caractères, répondants 204 sans image, isolation PIN autre club 403) + icône du club sur l écran du téléphone 17o (manifeste dynamique GET /manifest.webmanifest?club= : nom du club, couleur d accent, start_url conservant le club, Content-Type application/manifest+json ; GET /api/club-icone?club= : préférence au champ icone, repli logo raster, sinon redirection 302 vers /icon-192.png ; champ pref icone png/jpeg base64 plafonné 200 000 caractères, SVG refusé (Android n affiche pas le vectoriel), refus 400 cause réelle, isolation 403 autre club ; conversion AUTOMATIQUE du logo en PNG 192 px côté front à l Enregistrement (canvas, fond couleur d accent, échec -> repli) ; liens manifest et apple-touch-icon + meta theme-color par club côté front) + notification du prochain match 17p (push aux 2 joueurs d un match devenu pret : adversaire + code du match + table si attribuée, 5 langues serveur, fire-and-forget jamais bloquant) + splash screen 17q (manifeste background_color accent pour Android + route /api/club-splash?club=&w=&h= : PNG maison codec serveur sans dépendance, fond accent + icône centrée, 400 dimensions hors bornes + apple-touch-startup-image par taille d écran iPhone côté front) + étanchéité 17r du contexte du club (bannière « Club inconnu ici, tu regardes le club par défaut » sur repli club par défaut : plus jamais de bascule silencieuse, front public ET pages admin, i18n 4 langues + badge du club courant dans le bandeau hors TV/console) + urls du club 17s (payloads push avec ?club=<slug> : match, prochain match, ami, tournoi, rappel, test, repli silencieux si club introuvable ; service worker ne navigue QUE la fenêtre du club du payload, jamais celle d un autre club en multi-PWA ; tous les liens internes portent le club dans l URL (interception au clic, matchUrl comprise) ; sélecteur de la console explicite /admin.html?club=) + chemins du club 17t (Safari/iOS RETIRE la query string des liens d installation et ne lit que le PREMIER manifeste posé sur la page : manifeste, icône et splash servis par CHEMIN par club, /manifest-<slug>.webmanifest, /icone-<slug>.png et /splash/<slug>/<w>x<h>.png, mêmes contenus et mêmes replis que les routes ?club= conservées, slug inconnu -> club par défaut) + accueil multi-clubs 17v (sélecteur discret du club dans le bandeau si PLUSIEURS clubs actifs : nom du club courant, menu des clubs actifs, sélection mémorisée puis rechargement dans le contexte du club, masqués en mono-club et sur la console ; cartes de suggestion des clubs au premier écran de l accueil pour un visiteur sans club mémorisé, masquées en mono-club ; page compte : un seul compte pour toute la plateforme) + tournois en parallèle 17w (création et tirage simultanés un club chacun : les matchs des DEUX clubs sont pret et lançables en MÊME temps, le passage prevu -> pret ne se limite plus à un seul tournoi global au plus grand id) + hub plateforme 20a (accueil global sans ?club= : clubs + tournois en cours/à venir tous clubs + recherche joueur plateforme + pages neutres + manifestes toujours /?club=<slug>, même le club par défaut) + retour au hub 20b (bouton « 🏠 Plateforme » du bandeau des pages de club vers /?hub=1, lien jamais retouché par l intercepteur 17s, hub prioritaire sur le club mémorisé + ouvrir un club retire le retour hub (20b v2: ouvrirClub17v supprime ?hub de l URL, jamais de ?hub=1&club= coincé sur le hub) + TV adaptative 21a (jusqu à 12 matchs par page, cartes redimensionnées selon leur nombre, 10 s entre chaque défilement (119) + 21a v2: textes réellement agrandis et centrés dans les grandes cartes, plus de gros vide à droite) + bandeau allégé 22a (sélecteur de club retiré du bandeau : le hub liste les clubs et le badge du club courant suffit ; gros bouton « Plateforme » remplacé par un petit logo bille 8 en haut à gauche du bandeau vers /?hub=1, visible partout sauf console super-admin ; sélecteur de tournoi 19a inchangé) + swap player post-tirage 23a (remplacement d un joueur après le tirage : le remplaçant prend la place dans le tableau, paiement et tête de série conservés, refus si match réel joué (byes exclus), isolation club 404, pseudo d un compte avec confirmation, fiche joueur et panneau Joueurs affichés pendant le tournoi dans admin-tournoi) + suspension de match 23b (un match lancé à 0 manche jouée repasse pret, table libérée, relançable plus tard, et le remplacement du joueur absent redevient possible) + matchs par modale 24a (les boutons de gestion des matchs quittent les panneaux de la table de marque : un seul bouton ⚙️ Gérer par match ouvre la modale d actions, table et Lancer pour un prêt, Corriger, Suspendre et forfaits pour un en cours) + bouton 🔗 Partager copiant le lien public du match /match.html?id=..&club=.. consultable par tout le monde sans session ni compte, vérifié par un état du club lu en anonyme (header X-Club seul, 24b) + bandeau club côte à côte 24b (titre du bandeau restauré : le dégradé linear-gradient(90deg, var(--pink), var(--pink-soft)) peint par background-clip: text avait été perdu dans la réécriture cosmétique du 13/11, texte color: transparent sans fond et titre invisible sur toutes les pages + badge du club courant (17r) posé DANS le titre en fin de ligne, côte à côte du logo (icône à gauche, nom du club à droite), jamais empilé dessous en colonne mobile, ellipse si trop long) + club à la place de la marque 24c (les pages au titre générique « Pink City Billard » affichent le NOM DU CLUB comme titre du bandeau, icône en haut à gauche et nom du club sur la même ligne, badge retiré car il ne doublerait que le titre, logo du club conservé dans le titre ; pages au titre descriptif, hub de la plateforme et console super-admin inchangés + rapport d usage du tournoi 31 (beacon public POST /api/usage envoyé par le front à chaque chargement de page, sans cookie ni tracker, anti-flood 30 s en mémoire ; relevé serveur agrégé par tournoi dans usage_page et usage_api SANS clés étrangères : un tournoi supprimé n est jamais bloqué, purge 90 jours au boot ; rapport admin GET /api/admin/tournoi/usage (?tournoi_id= isolé au club sinon 404, 401 sans PIN) : adoption des inscrits (comptes ayant consulté), répartition des pages consultées (top 10), persistance après élimination (dernier match perdu), réactivité post-saisie (délai médian manche -> prochaine consultation), santé des API (échantillon 1/10 + toutes les erreurs, latence médiane ms), panneau illustré en tête du journal d audit + classement saison du club 26a (page publique /classement.html au menu après Stats, route GET /api/classement-saison : points de profondeur cumulés sur les tournois TERMINÉS du club, identité par compte sinon pseudo, ?annee= et liste des années disponibles, rang par points puis titres puis tournois, podium, lien vers la fiche joueur, i18n 4 langues) + saisons du club paramétrables 26b (le classement saison ne découpe plus à l année civile : préf admin saison_debut MM-JJ, défaut 09-01, 01-01 = année civile ; la saison 2026-2027 court du 1er septembre 2026 au 31 août 2027, les tournois de juillet et d août comptent dans la saison d avant ; réponse /api/classement-saison avec saisons {annee, label} et sélecteur « Saison 2026-2027 ») + portail du club 27a (news du club rédigées depuis la page dédiée /admin-actu.html de la table de marque + calendrier des tournois à venir et passés avec champion, routes publiques GET /api/club-actu et GET /api/club-calendrier, isolation par club, actualité de 1 à 500 caractères épinglable en tête) + écriture multi-tournois 19c (création permise pendant un tournoi actif via le bouton ➕ Nouveau tournoi de la table de marque, actions de la table de marque ciblées par tournoi_id via le sélecteur du bandeau, sans cible 409 explicite jamais le plus grand id par accident, désinscription paiement et remplacement résolus depuis le joueur, tables partagées, un numéro occupé par un autre tournoi du club n est jamais réattribué, auto-lancement sur tous les tournois actifs du club, suppression ciblée avec confirm_pin, courses d inscription des comptes ciblées + zone de tables par tournoi 19d (champ 🎯 Zone de tables à la création, dans la modale ➕ Nouveau tournoi et dans le panneau des infos du tournoi, ex 1-4 pour l Open et 5-8 pour la consolande : attribution automatique ET choix manuel ne proposant QUE les tables de la zone, refus 400 explicite hors zone, zone normalisée 1,2,3,4 à l enregistrement, vide = toutes les tables + saisie rapide des scores 28a (champ UNIQUE prérempli 3-2 et distance dans la modale 24a remplaçant les prompts de score et de distance, ENTRÉE ou ✔ Valider, motif conservé, i18n 4 langues + statuts du sélecteur de tournoi 28b (Inscriptions ou En cours traduits à côté du nom de chaque tournoi actif du menu 19a) + wiring accessibilité 28c (labels cliquables via for=, Échap ferme les 3 modales, autofocus sur le premier champ, la langue de la page suit la langue choisie)))) |  |

## 18. Rattachement compte <-> anciens joueurs anonymes (même pseudo, tournois passés)

| ✅ | création tournoi Retro1 |  |
| ✅ | tirage Retro1 |  |
| ✅ | Retro1 terminé automatiquement (Legende champion), plus de tournoi actif |  |
| ✅ | compte Legende créé après le tournoi (sans tournoi actif) |  |
| ✅ | joueur anonyme du tournoi archivé rattaché au compte (joueurs=1) |  |
| ✅ | fiche joueur: stats du tournoi passé comptées via le compte (1 joué, 1 gagné) |  |
| ✅ | classement: Legende garde ses stats après rattachement (1 joué, 1 titre) |  |

## 19. Front: card match avec retour contextuel (?retour=/referrer) + menu nav

| ✅ | match.html: lien retour dynamique (?retour= > referrer > /suivi.html) + menu nav() |  |
| ✅ | common.js: matchUrl propage ?retour= depuis les cards |  |
| ✅ | common.js: garde-fou onglet dans drawBracketLinks (fix lignes parasites du bracket complet apres resize) |  |
| ✅ | style.css: theme clair (variables + header + liens bracket) + gros score lisible des 2 themes (17j v4: degrade ancre sur var(--text), JAMAIS d override shorthand background: seul sur .scoreboard .s: il reset background-clip -> zone bleue sans chiffres en theme clair) |  |
| ✅ | parametres: interrupteurs 0-1 alignes dans le panneau Parametres (page dediee parametres.html + vue partagee compte-vues.js, basculerTheme + .pref-row + sous-sections, sans texte d aide) |  |
| ✅ | script anti-flash theme present sur toutes les pages sauf TV |  |
| ✅ | i18n: erreur API traduite avec X-Lang: en (Route inconnue -> Unknown route) |  |
| ✅ | i18n: sans X-Lang, erreur API en francais (defaut inchange) |  |
| ✅ | i18n: erreurs API traduites avec X-Lang es/it/de (Route inconnue -> Ruta desconocida / Percorso sconosciuto / Unbekannte Route) |  |
| ✅ | i18n: serveur traduit les erreurs (src/i18n.js + middleware X-Lang dans server.js) |  |
| ✅ | i18n: front traduit (LANG + t() + X-Lang + dictionnaire common.js, selecteur de langue FR/EN dans le bandeau) |  |
| ✅ | front: selecteur de langue dans le bandeau (liste deroulante FR/EN avec drapeaux via menuDeroulant, entree active marquee, bouton = langue courante, ancienne rangee Langue retiree du panneau Parametres) |  |
| ✅ | front: selecteur langue colle a l extremite droite du bandeau (burgers groupes a gauche: #nav flex, justify-content flex-start, margin-left auto) + entree menu principal Tournoi renommee Accueil (traduite Home en EN) |  |
| ✅ | front: selecteur langue detache au bord droit de l ecran aussi sur mobile (<=560px: #nav pleine largeur en colonne, sinon le bouton reste colle au burger Compte) + liste deroulante alignee sur le bord droit du bouton (largeur reelle mesuree via offsetWidth) |  |
| ✅ | push: notifications traduites par destinataire (compte.lang persiste par le selecteur, payloads fr/en: match lance, ami, inscription, test, creation/rappel tournoi; repli hint X-Lang pour le test manuel; position du selecteur a l extremite opposee du menu principal) |  |
| ✅ | i18n: push etendus es/it/de + dictionnaires 5 langues (payloads Te toca jugar / Notifica di prova / Testbenachrichtigung / Spiel eines Freundes läuft, creation tournoi traduite, STATIQUES_ES serveur, I18N_ES front, test unitaire i18n etendu) |  |
| ✅ | front: selecteur de langue 5 entrees dans le bandeau (FR/EN/ES/IT/DE data-driven via LANGUES, drapeaux + libelles natifs, bouton = code langue courante) |  |
| ✅ | i18n: couverture complete (~490 entrees + regles dynamiques dans common.js) |  |
| ✅ | i18n: appels admin traduits aussi (X-Lang dans adminHeaders de admin-common.js + adminCall) |  |
| ✅ | front: burger compte a entrees dynamiques vers des pages dediees (login/register/parametres hors connexion, parametres/amis/mes matchs/ma fiche/deconnexion connecte, table de marque seule si role admin) + checkboxes toggle-mini + append filtre null |  |
| ✅ | front: pages dediees parametres/amis/mes matchs (vues partagees compte-vues.js, garde connexion vers compte.html#connexion sur amis et mes matchs, push-client sur parametres, titres traduits) |  |

## 20. Fil du tournoi (accueil: faits + belle + champion, 3 lignes + étendre, i18n 5 langues)

| ✅ | fil: création tournoi FilT |  |
| ✅ | fil: /api/tournois/:id public expose gagnant + perdant + scores + table + ended_at (contrat du fil) |  |
| ✅ | fil: forfait exposé (etat forfait + gagnant + ended_at pour la ligne dédiée) |  |
| ✅ | fil: front accueil (lignesFil + panneauFil + 3 lignes + Voir tout/Replier + chargerFilDernier) |  |
| ✅ | fil: phrases des lignes (victoire + table + forfait + champion + belle) |  |
| ✅ | fil: élimination définitive uniquement en double KO (LB/F), fusionnée dans la ligne de victoire |  |
| ✅ | fil: horodatage relatif (à l'instant / il y a N min/h/j) + tri par ended_at décroissant |  |
| ✅ | fil: sans tournoi actif, fil du dernier tournoi terminé via /api/tournois/:id (public, champion visible) |  |
| ✅ | fil: i18n EN — règles dyn du fil dans I18N_DYN (beats / table / tournament over / forfeits / wins the tournament / one frame from victory / ago) |  |
| ✅ | fil: i18n ES/IT/DE — remplacements du fil présents (vence/batte/schlägt + champion + hace/fa/vor) |  |
| ✅ | fil: i18n — 4 tableaux dynamiques alignés (I18N_DYN = REPS_DYN_ES = REPS_DYN_IT = REPS_DYN_DE) |  |
| ✅ | fil: i18n — clés statiques du fil dans les 4 dictionnaires (Fil du tournoi + Replier + en direct) |  |
| ✅ | fil: styles du panneau (.fil-ligne, live en rose, colonne sur mobile) |  |

## 21. Fil : variantes de phrases + durées des matchs finis + revanche (confrontations passées, i18n 5 langues)

| ✅ | revanche: création RevA (2 joueurs, duel garanti dans le tableau) |  |
| ✅ | revanche: /api/etat expose actif.h2h pour les matchs pas terminés (première rencontre: n=0, v1=v2=0, dernier null) |  |
| ✅ | revanche: duel de RevA archivé avec sa durée (gagnant + duree_s numérique dans /api/tournois/:id) + h2h du duel FINI exposé dans le payload (première rencontre du club : n=0, v1=v2=0, le match lui-même exclu) |  |
| ✅ | revanche: création RevB (mêmes pseudos, autre tournoi du même club) |  |
| ✅ | revanche: RevB retrouve la paire dans l historique du club (n=1, victoire du bon côté, dernier = gagnant + score + tournoi RevA) |  |
| ✅ | fil: variantes déterministes (filHash/filPick) - victoires, forfaits, champion, belles avec table/sans table 7/4, revanches underdog 7, égalités 6 (complément : +2 par catégorie) |  |
| ✅ | fil: durées des matchs finis composées dans les lignes (dureeFil + duree_s du payload) |  |
| ✅ | fil: lignes revanche (déjà rencontrés via actif.h2h, underdog « une revanche à prendre », égalité, mène X-Y, pas de double si à la belle) |  |
| ✅ | fil: i18n EN - les 43 règles du fil (variantes victoire/forfait/champion/belle, revanche, mène, durée) |  |
| ✅ | fil: i18n ES/IT/DE - variantes et revanche traduites (se impone/ha la meglio/setzt sich durch, domine/tira la toalla/getta la spugna/wirft das Handtuch, revanche adoucie, durées, conduce/führt) |  |
| ✅ | fil: i18n - 4 tableaux toujours alignés après les 47 règles du fil (dont 4 séries 83) + règle Reçu du refus logo 17k v5 (cDyn = 140, 127: +15 formulations) |  |
| ✅ | fil: traces après fin : h2h aussi pour les matchs terminés/forfaits (rencontres STRICTEMENT antérieures, jamais le match lui-même ni un duel postérieur) + h2h servi sur le payload public /api/tournois/:id (fil du dernier tournoi terminé) + suffixes « · après la belle » (score manches-(manches-1)) et « · revanche prise ! » / « · revanche manquée » selon le vainqueur (h2h avant le match), traduits dans les 4 langues |  |

## 22. Menu principal : liens Tableau/TV/« Mon tournoi » masqués sans tournoi ouvert

| ✅ | menu: liens Tableau/TV/Mon tournoi marqués « tournoi seul », retirés du burger tant qu aucun tournoi actif (ré-évalué à chaque ouverture, affichés par défaut avant réponse) |  |
| ✅ | menu: lien suivi.html renommé « Mon tournoi » (ex-« Joueur ») et traduit dans les 4 langues cibles (« Joueur » conservé pour l en-tête stats) |  |

## 23. Journal d'audit : auteur (pseudo admin des modifications), préférences du compte non loggées, burger Compte sans emojis

| ✅ | audit: création du compte de test JRNaudit (201) |  |
| ✅ | audit: JRNaudit promu admin (PIN) |  |
| ✅ | audit: connexion JRNaudit (session admin) |  |
| ✅ | audit: création du tournoi JourA en session admin -> 200 |  |
| ✅ | audit: auteur = JRNaudit dans le journal (colonne auteur sur creation_tournoi en session admin) |  |
| ✅ | audit: création du tournoi JourB via code PIN -> 200 |  |
| ✅ | audit: auteur null quand l action vient du code PIN (aucun pseudo) |  |
| ✅ | audit: préférences du compte modifiables (lang + notif amis -> 200) |  |
| ✅ | audit: les modifications de préférences du compte ne sont plus loggées (0 entrée) |  |
| ✅ | audit: sources cohérentes (colonne « Par » dans admin-journal.html, auteurAdmin(req) sur les routes et corrections/forfaits, colonne auteur en base, aucune trace compte_preferences, burger Compte sans emojis traduit) |  |

## 24. Tableaux responsive : enveloppe .table-wrap, bordures du panneau complètes sur petit écran

| ✅ | tableaux: règle .table-wrap dans style.css (overflow-x: auto, défilement fluide mobile) + table des stats enveloppée |  |
| ✅ | tableaux: fiche joueur (face-à-face + historique), journal d'audit, classement du compte et comptes admin tous enveloppés .table-wrap |  |

## 25. i18n compléments : menu Confidentialité, en-têtes stats, boutons admin, prompts (4 langues)

| ✅ | i18n: menu principal — label « Confidentialitè » corrigé en « Confidentialité » et les nouveaux clés ☰ Menu / Menu traduites dans les 4 langues |  |
| ✅ | i18n: en-têtes des stats traduits (Perdus, % victoires, 🏆 Titres, ⭐ Pts, 💥 Run-outs ×4) + table de marque (Guide admin, Historique public, 🔗 Liens publics ×4, bouton Historique (N) segmenté) |  |
| ✅ | i18n: tournoi admin (Sauvegarde, 📍 Lieu, historique dédié, Inscrire, Corriger, Jamais (3 partout), Tableau final, Tour, Mode auto ACTIF/inactif ×4) + segmentations + window.prompt patché (Distance, Motif, correction table de marque) |  |
| ✅ | i18n: boutons « 🗑 Supprimer » segmentés (historique public, historique de la table de marque, comptes admin) pour matcher la clé « Supprimer » ×4 langues + alerte du journal « 🗑 N entrées supprimées » traduite via t() |  |

## 81. Consolante automatique (case a la creation, N tours, tirage auto, perdants cables LB, fin propre, suppression en cascade)

| ✅ | 81: consolante refusee en double KO -> 400 |  |
| ✅ | 81: consolante_tours hors 1..3 -> 400 |  |
| ✅ | 81: creation avec consolante 2 tours -> 200, consolante_tours=2 stocke |  |
| ✅ | 81: PUT consolante_tours=1 en phase inscription -> 200 |  |
| ✅ | 81: PUT consolante_tours=7 -> 400 |  |
| ✅ | 81: tirage du principal -> 200 |  |
| ✅ | 81: actif par defaut = principal (est_consolante=0), consolante liee |  |
| ✅ | 81: 2 tournois actifs listes (principal + consolante) |  |
| ✅ | 81: consolante creee au tirage (en_cours, est_consolante=1, LB+F sans WB) |  |
| ✅ | 81: perdants WB1 du principal cables vers la consolante (perdant_id renseigne) |  |
| ✅ | 81: perdant du WB1 propage dans un slot LB1 de la consolante |  |
| ✅ | 81: principal et consolante termines, chacun avec son champion |  |
| ✅ | 81: suppression du principal -> consolante supprimee aussi (cascade) |  |
| ✅ | 81: front (case consolante + champ tours dans les 2 formulaires + chip liee) + serveur (validation 400, tirage auto, cascade) + bracket (structureConsolante LB+F redimensionne) |  |

## 82. Alertes table de marque (seuils regles, alerte match long + table libre, une fois, audit sans snapshot, 401 sans PIN)

| ✅ | 82: POST /api/admin/alertes sans PIN -> 401 |  |
| ✅ | 82: etat expose alertes par defaut (on, 60/30) |  |
| ✅ | 82: on invalide -> 400 |  |
| ✅ | 82: match_min > 240 -> 400 |  |
| ✅ | 82: POST alertes {on:true, 0, 0} -> 200 + etat relu + audit alerte_modifiee |  |
| ✅ | 82: match en cours + seuil 0 -> alerte_match_long auditee (cible wb1, match_id, SANS snapshot) |  |
| ✅ | 82: pas de doublon alerte_match_long apres plusieurs broadcasts (une fois par match) |  |
| ✅ | 82: table libre avec match en attente -> alerte_table_libre (table 2, en_attente >= 1) |  |
| ✅ | 82: seuils revenus a 60/30 -> aucune nouvelle alerte malgre match en cours + table libre |  |
| ✅ | 82: serveur (route alertes 400/200, verifierAlertes82 hook majEtBroadcast + interval 60s, etat.alertes, audit sans snapshot, nettoyage a la terminaison) + push (envoyerAdminsClub cible admins du club) + front (panneau al-on/al-match/al-table) |  |

## 83. Séries en cours sur le fil (streak >= 2 victoires consecutives, lignes live i18n 5 langues)

| ✅ | 83: tournoi joué -> au moins un joueur en série >= 2 (contrat du fil: matchs finis avec gagnant/ended_at) |  |
| ✅ | 83: front lignesFil calcule les séries (serie83, dernier83, n >= 2, ligne live filPick s83) |  |
| ✅ | 83: i18n — 4 variantes de ligne série dans I18N_DYN + REPS_DYN_ES/IT/DE (cDyn 140 alignés, 127: +15) |  |

## 84. Mode démo par club (flag super-admin 400/403, demo exposé, reset 401/409/200 avec confirm_pin, comptes conservés, badge front)

| ✅ | 84: /api/clubs expose demo (defaut false) |  |
| ✅ | 84: PUT demo invalide -> 400 |  |
| ✅ | 84: PUT demo=1 (code global = super-admin) -> 200 + club.demo=true |  |
| ✅ | 84: demo exposé partout (/api/clubs, /api/club-theme, etat.club) |  |
| ✅ | 84: reset sans confirm_pin -> 401 |  |
| ✅ | 84: reset demo (confirm_pin) -> 200, tournoi parti, aucun actif, historique vide |  |
| ✅ | 84: reset audité (demo_reset, club vidé puis relogué) et comptes plateforme conservés |  |
| ✅ | 84: le club démo reste listé après le reset |  |
| ✅ | 84: demo remis à 0 -> reset refusé 409 (réservé aux clubs démo) |  |
| ✅ | 84 v2: apres reset demo + nouveau tournoi : tournoi_id perime -> 404 « pas actif ici » (contrat 19c conserve), id actif -> 200, sans cible -> 200 (unique ouvert aux inscriptions) |  |
| ✅ | 84: serveur (PUT demo 400 + super-admin, POST demo/reset 401/409/200, demo exposé clubs/theme/etat) + front (badge demo-badge-84 + i18n 4 langues, toggle+reset super-clubs, bannière admin.html, 🧪 hub) |  |
| ✅ | 84 v2: front — choix de tournoi périmé oublié (actifsIds19a, validation dans tournoiChoisi19a, nettoyage même en mono-tournoi) + apiTournoi19c réessaie sans cible sur 404 tournoi_id ; index.html inscrire/désinscrire passent par apiTournoi19c |  |

## 86. TV breaking news : fil du tournoi en bandeau rouge en bas des cards, aligne avec le QR code

| ✅ | 86: helpers du fil partages dans common.js (lignesFil/filHash/filPick/dureeFil) et plus redefinis dans index.html |  |
| ✅ | 86: TV — markup tv-flash + CSS fond rouge #c1121f / texte blanc color: #fff, positionne en bas (bottom: 44px) a cote du QR (right: 352px), label ⚡ FLASH, piste defilante @keyframes tvflash, classe .on si lignes ; render() alimente via lignesFil(state.actif) + t() |  |

## 20c. Sous-domaines: 1er label de l hôte (>= 3 labels, pas www) = club ; X-Club/?club= prioritaires ; sous-domaine inconnu -> club par défaut ; slug explicite inconnu -> 404 (contrat historique)

| ✅ | 20: setup club20 créé depuis la zone super -> 200 |  |
| ✅ | 20: Host club20.example.test -> /api/etat résout le club club20 |  |
| ✅ | 20: sous-domaine INCONNU -> club par défaut, jamais 404 (le domaine racine de l instance a aussi 3 labels) |  |
| ✅ | 20: www exclu -> club par défaut |  |
| ✅ | 20: host à 2 labels -> club par défaut |  |
| ✅ | 20: Host 127.0.0.1 (1er label = nombre, pas un club) -> défaut, mono-club inchangé |  |
| ✅ | 20: X-Club prioritaire sur l hôte |  |
| ✅ | 20: ?club= prioritaire sur l hôte (host club20 + ?club=clubvm -> clubvm) |  |
| ✅ | 20: X-Club EXPLICITE inconnu -> 404 « Club inconnu » (contrat historique conservé) |  |
| ✅ | 20: manifeste PWA résolu par sous-domaine sans ?club= (name du club20, start_url ?club=club20) |  |
| ✅ | 20: serveur (clubDepuisHote20 + repli host dans le middleware de résolution ET le manifeste) + front (hoteSousDomaine20/clubCourant20, clubHeaders/qsClub17n/clubParam17s/sélecteur 19a sur clubCourant20, pageSansClub20a exclut un sous-domaine de club valide) |  |

## 37. Super-admin plateforme : quotas club (tournois_actifs/joueurs : 400 invalide, 403 PIN club, 409 atteint), KPI /api/super/kpi, journal /api/super/audit tous clubs, modération compte (suspendre/réactiver, sessions invalidées, 403 connexion, gardes super_admin/soi-même)

| ✅ | 37: quotas invalides (tournois_actifs -1) -> 400 |  |
| ✅ | 37: quotas.joueurs non entier -> 400 |  |
| ✅ | 37: PUT /api/super/club quotas valides + confirm_pin global -> 200, quotas relus dans la réponse |  |
| ✅ | 37: PUT /api/admin/club quotas avec le SEUL PIN du club -> 403 (réservé au super-admin) |  |
| ✅ | 37: GET /api/super/clubs expose les quotas du club |  |
| ✅ | 37: quota tournois_actifs=1 : 1er tournoi actif du club20 -> 200 |  |
| ✅ | 37: 2e tournoi actif du club20 -> 409 quota « tournois_actifs » (actifs=1, max=1) |  |
| ✅ | 37: quota joueurs=1 : 1er joueur inscrit du club20 -> 200 |  |
| ✅ | 37: 2e joueur du club20 (tous tournois confondus) -> 409 quota « joueurs » |  |
| ✅ | 37: GET /api/super/kpi (code global) -> 200, blocs clubs/comptes(suspendus)/tournois/matchs/joueurs/push/usage_page/usage_api(taux_erreur, ms_p50)/audit/par_club avec quotas |  |
| ✅ | 37: /api/super/kpi avec le SEUL PIN de club -> 401 (la zone super n accepte jamais un code de club) |  |
| ✅ | 37: GET /api/super/audit (code global) -> 200, total + entrées avec club_slug, contient la création de club20 |  |
| ✅ | 37: filtres ?club= + ?action= -> toutes les entrées portent club_slug=club20 (création du tournoi quota) |  |
| ✅ | 37: /api/super/audit avec le seul PIN de club -> 401 |  |
| ✅ | 37: setup compte Suspend37 créé -> 201 + cookie session |  |
| ✅ | 37: session Suspend37 valide AVANT suspension (/api/compte/moi -> 200) |  |
| ✅ | 37: suspendre avec le code global mais SANS confirm_pin -> 401 (geste sensible, code global re-saisi) |  |
| ✅ | 37: suspendre avec confirm_pin (code global) -> 200 actif=false |  |
| ✅ | 37: l ancienne session est invalidée immédiatement (/api/compte/moi -> 200 compte=null, plus de session) |  |
| ✅ | 37: connexion d un compte suspendu -> 403 suspendu=true |  |
| ✅ | 37: /api/super/comptes expose actif (Suspend37 -> 0) |  |
| ✅ | 37: suspendre un compte super_admin -> 403 (garde plateforme) |  |
| ✅ | 37: se suspendre SOI-MÊME (session super_admin) -> 403 (garde) |  |
| ✅ | 37: réactiver Suspend37 -> 200 actif=true |  |
| ✅ | 37: connexion après réactivation -> 200 |  |
| ✅ | 37: le journal plateforme trace compte_suspendu (cible Suspend37) |  |
| ✅ | 37: serveur (routes /api/super/kpi + /api/super/audit + /api/super/compte/:id/actif, quotas sur PUT club x2 + création, enforcement quota tournoi + joueur x2) + db (quotas_json, compte.actif, quotasClub/validerQuotas37) + comptes.js (session suspendu invalidée, connexion 403, quota inscrire) + front (hub console KPI/journal, super-kpi, super-journal, quotas super-clubs, modération super-comptes) |  |
| ✅ | 37: cleanup club20 supprimé (tournoi déjà parti) -> 200 |  |

## 87. Swipe retour (bord gauche -> droite, history.back()) dans common.js, actif sur toutes les pages

| ✅ | 87: common.js embarque le geste retour swipe : touchstart/touchmove/touchend, bord gauche <= 32 px, seuil dx > 70 px horizontal franc (|dx| > 1,5 |dy|), history.back() si history.length > 1, preventDefault anti double-geste, skip champs/[contenteditable]/.table-wrap |  |
| ✅ | 87: toutes les pages principales chargent /common.js -> le geste retour est actif partout (menus inclus) |  |

## 88. datetime-local ne déborde plus des panneaux (Nouveau tournoi) : min-width: 0 sur les champs date/heure

| ✅ | 88 v4: champs date/heure en font-size 16px (seuil exact anti-zoom iOS) + padding 8px + min-width 0/max-width 100%, conteneur .champ-date 260px min et pleine ligne <= 760px avec overflow-x hidden (garantie anti-debordement iPhone Safari) |  |
| ✅ | 88: le formulaire Nouveau tournoi (création id=dateheure + édition id=edit-dateheure) utilise bien datetime-local, cible du fix |  |

## 89. Creation de tournoi : nom par defaut = « Tournoi <nom du club> » (repli serveur + pre-remplissage front x2 formulaires), defaut_nom 17j prioritaire

| ✅ | 89: POST /api/admin/tournoi sans nom -> nom = « Tournoi EBPC — Pink City Billard » (repli serveur « Tournoi » + club.nom) |  |
| ✅ | 89: front admin-tournoi.html pre-remplit via nomDefautTournoi89() (2 formulaires value:) + repli dans le callback prefs, et serveur nom || ("Tournoi " + req.club.nom) |  |
| ✅ | 89: cleanup tournoi 89 supprime -> 200 |  |

## 90. Simuler tout le tournoi envoie le tournoi_id choisi (plus de 409 « plusieurs actifs »), panneaux simulation affiches UNIQUEMENT en mode demo

| ✅ | 90: 2 tournois actifs + POST /api/admin/simuler SANS tournoi_id -> 409 « plusieurs » (contrat serveur inchange) |  |
| ✅ | 90: POST /api/admin/simuler AVEC tournoi_id=A -> 200, simulation complete de A (termine + champion), B intact |  |
| ✅ | 90: front — simulerTout envoie avecTournoiCible19c({ tournoi_id: tn.id }) (épinglé 150 : la page cible le tournoi affiché, plus de 409 « plusieurs actifs » sans cible) + demoClub90() masque les 2 panneaux simulation hors mode demo (club.demo 84) |  |
| ✅ | 90: cleanup A et B supprimes -> plus aucun tournoi actif |  |
| ✅ | 90 v3: le panneau « Clôturer le tournoi » (arrêter net) reste un main.append INCONDITIONNEL, jamais derrière demoClub90() — disponible dans tous les modes |  |

## 91. /api/admin/simuler : reprend un match lance a la main (en_cours), manches restantes, et si plus rien de jouable -> fin forcee coupe nette (termine + champion), consolante cascade ; couperTournoiNet partage avec /api/admin/terminer

| ✅ | 91: simuler avec un match en_cours 0-0 lance a la main -> 200, matchs_joues >= 1, statut termine, champion renseigne (avant: 0 joues / en_cours bloques) |  |
| ✅ | 91: audit trace simulation_tournoi + fin du tournoi (naturelle tournoi_termine ou forcee tournoi_termine_simulation) |  |
| ✅ | 91: /api/admin/terminer fonctionne toujours via couperTournoiNet (200 + audit tournoi_termine_manuellement conserve) + serveur: boucle simuler avec en_cours + reste91, fin forcee couperTournoiNet(..., tournoi_termine_simulation) |  |

## 92. Menus plateforme neutres : sur une page sans club (hub), le burger ne montre plus les entrees liees au club

| ✅ | 92: nav() calcule sansClub92 = pageSansClub20a() et n affiche sur le hub que Accueil + Joueurs (plateforme) + Aide + Confidentialite ; Tableau/TV/Mon tournoi/Stats/Classement/Historique/Le club dans le bloc conditionnel club ; 100: Table de marque RESERVE admin (hors liste statique, voir section 100) |  |
| ✅ | 92: selecteur de tournoi 19a masque sur le hub (|| sansClub92) + burger compte: Mes matchs / Ma fiche joueur / Table de marque gates par if (!sansClub92) ; i18n Joueurs present x4 langues |  |

## 93. Menu Accueil : sur une page plateforme (hub), Accueil -> /?hub=1 (jamais ?club= via l intercepteur 17s)

| ✅ | 93: nav() — sur page sans club, le lien Accueil vaut /?hub=1 (hub plateforme) ; sur page de club, / (l intercepteur 17s y ajoute ?club=) |  |
| ✅ | 93: l intercepteur de clic 17s ne retouche JAMAIS un lien ?hub= (jamais de ?club= ajoute) + pageSansClub20a force le hub avec ?hub=1 meme club memorise |  |

## 100. Menu burger : /admin.html n est plus un lien statique public — ajouté à chaque ouverture du menu seulement si le compte connecté est admin ou super_admin (jamais sur le hub)

| ✅ | 100: nav() — /admin.html absent de la liste statique links ; ajout conditionnel dans le callback menuDeroulant (!sansClub92 && compteNav && (role admin/super_admin OU role_club, 338)), compteNav chargé via /api/compte/moi ; entrée 17i du burger compte conservée |  |
| ✅ | 100: aucun lien vers /admin.html dans les pages HTML PUBLIQUES (hors pages admin-*.html protégées PIN et console super) ; le menu nav() ne l affiche que pour un compte admin |  |

## 101. La page TV applique l accent et le logo du club (gardes tv.html supprimees dans accentDepuisCache/rafraichirThemeClub/logoDepuisCache) ; le bandeau .tv-flash garde ses couleurs codees en dur rouge #c1121f / blanc #fff, jamais var(--pink)

| ✅ | 101: common.js — plus aucune garde startsWith tv.html (accent + logo + favicon du club appliques sur la TV comme sur les autres pages club) |  |
| ✅ | 101: tv.html — le bandeau breaking news (.tv-flash*) reste ROUGE #c1121f et BLANC #fff, code en dur, sans var(--pink) : la personnalisation du club ne touche jamais le flash |  |

## 102. Regression 101 fixee : le bloc badge/titre de rafraichirThemeClub exclut /tv.html (son h1 contient <span id=titre>, un textContent= le detruit et render() plantait -> plus de QR) ; render() de la TV garde #titre contre null

| ✅ | 102: common.js — le bloc badge/titre 17r-24c exclut desormais /tv.html (accent+logo 101 toujours appliques, mais jamais de textContent= sur le h1 de la TV) |  |
| ✅ | 102: tv.html — render() lit #titre via une variable gardee (if (tEl102)), le h1 de la TV contient <span id="titre"> : la TV ne peut plus etre blanchie par un render() qui plante |  |

## 103. Liste d inscription (admin-tournoi.html) : bouton rapide 💶 dans chaque puce joueur — stopPropagation + POST /api/admin/joueur/:id/paiement (paye <-> en_attente) en un clic, la modale (openFicheJoueur) reste pour le reste

| ✅ | 103+107: la puce joueur de la phase d inscription a UN SEUL element paiement : le badge cliquable (role=button + class paiement-ok/paiement-attente) avec stopPropagation et toggle paye/en_attente via adminApi paiement — plus d emoji billet ; le clic sur la puce ouvre toujours openFicheJoueur (modale intacte) |  |
| ✅ | 103: la modale fiche joueur conserve ses boutons paiement explicites (marquer payé / payé annuler) — le clic rapide est un raccourci en plus, pas un remplacement |  |

## 104+106. openGestion24a : boutons -/+ par joueur -> POST correction clampé à 0 ; la modale ne se ferme que si la distance (manches) est atteinte (106) ; - désactivé à 0 ; zone saisie texte 28a supprimée

| ✅ | 104: front — ajuster() défini dans la modale (correction score clampé à 0, motif, manches conservées) ; 4 boutons +/- (ajuster(m,-1,0),(m,1,0),(m,0,-1),(m,0,1)), − désactivé à 0 ; 106: plus de champ texte score 28a, fermeture seulement si distance atteinte |  |
| ✅ | 104: serveur — POST /api/admin/match/:id/correction protégé (sans PIN -> 401/403) et isolé club (id inconnu -> 404) ; la modale reste sur la route éprouvée |  |

## 105. Puce joueur (admin-tournoi.html) : badge .paiement-attente (rouge #c1121f) ou .paiement-ok (vert) avec libellés « attente paiement » / « inscription payée » ; classes définies dans style.css (fond plein, texte blanc)

| ✅ | 105+107: la puce joueur porte la classe paiement-ok/paiement-attente selon j.statut avec les libellés « inscription payée » / « attente paiement », cliquable (role=button) et SANS emoji billet (107) |  |
| ✅ | 105: style.css — .paiement-ok fond VERT plein texte blanc, .paiement-attente fond ROUGE #c1121f plein texte blanc (rectangles opaques, lisibles sur les 2 thèmes) |  |

## 106. openGestion24a remaniée : la zone « Correction du score » (champ 3-2 + distance + Valider, fonction corriger) est supprimée — seul le score rapide +/- reste ; ajuster() valide mais ne ferme la modale que si la distance (manches) est atteinte, sinon elle reste ouverte (le correcteur ferme via « Fermer »)

| ✅ | 106: front — plus de label/champ correction dans la modale (id score-, distance-, bouton Valider, fonction corriger) ; suspendre/forfait, partager et Fermer toujours présents ; autofocus uniquement sur le select table hors match en cours |  |
| ✅ | 106: front — ajuster() : correction clampée à 0 puis fermeture CONDITIONNELLE (s1 >= manches || s2 >= manches) ; tant que la distance n est pas atteinte, la modale reste ouverte après chaque clic +/- |  |

## 107. Le rectangle de statut paiement (105) est lui-meme le bouton : clic dessus = toggle paye/en_attente en 1 clic sans modale (stopPropagation), l emoji billet est supprime

| ✅ | 107: le badge paiement a role=button + onclick toggle (e107.stopPropagation, nv107 = paye<->en_attente, POST /api/admin/joueur/:id/paiement) + cursor:pointer ; AUCUN emoji 💶 dans admin-tournoi.html ; le clic puce ouvre toujours la fiche (openFicheJoueur) |  |
| ✅ | 107: les rectangles restent definis dans style.css (.paiement-ok vert #1e8e5a / .paiement-attente rouge #c1121f, texte blanc) — le badge cliquable garde son apparence rectangle plein |  |

## 108. openGestion24a : plus de label « Score rapide » ; ajuster() mute mm.score1/score2 apres chaque clic (le clic suivant repart du nouveau score) et met a jour lblS1/lblS2/lblHdr + disabled des boutons -

| ✅ | 108: front — plus de label « Score rapide » dans la modale ; ajuster() fait mm.score1 = s1 / mm.score2 = s2 puis met a jour lblS1/lblS2/lblHdr et btnM1.disabled/btnM2.disabled ; boutons et labels assignes (btnM1 = el, lblS1 = el, lblHdr = el) |  |
| ✅ | 108: fonctionnel — corrections successives sur un match reel : +1 -> 1-0, +1 -> 2-0, -1 -> 1-0 (le score suit chaque clic, plus de score fige) |  |

## 109. matchCard (common.js) : si hasAdminPin(), le clic ouvre openMatchEditor AVANT onClick/navigation -> l admin gere lancer/score/rouvrir/forfait depuis accueil, tableau, table de marque et suivi ; l editeur gagne un lien « Voir la page match » (matchUrl) pour garder la navigation publique

| ✅ | 109+110: dans matchCard, openMatchEditor(m, ...) vient AVANT if (opts.onClick) et location.href=matchUrl : un admin (PIN ou compte) ouvre l editeur depuis toutes les pages, un non-admin garde la navigation |  |
| ✅ | 109: l editeur de match (openMatchEditor) a un bouton « Voir la page match » (location.href = matchUrl(m)) a cote de Fermer : la navigation publique n est jamais perdue pour l admin |  |

## 110. estAdmin110() (common.js) = hasAdminPin() OU compte /api/compte/moi avec role admin/super_admin (promise mise en cache compteMoi110) ; le clic de matchCard est async et teste await estAdmin110() AVANT onClick/navigation — un admin connecte par compte ouvre l editeur depuis l accueil aussi (plus de « consultation seule » au clic)

| ✅ | 110: estAdmin110 defini (hasAdminPin OU role admin/super_admin via compteMoi110 -> /api/compte/moi en cache) et le handler de clic de matchCard fait « await estAdmin110() » AVANT « if (opts.onClick) » |  |
| ✅ | 110: le title de la card passe aussi a « éditer (admin) » pour un compte admin (compteMoi110().then role admin/super_admin), en plus du PIN |  |

## 111. admin-tournoi.html (vue tournoi en cours) : le panneau « En cours » est rendu AVANT « Prêts à lancer » (matchs en cours en haut de page) ; les panneaux Joueurs et Distances deviennent des <details> repliés (el details x2) avec la liste joueurs en classe compacte « liste-joueurs compact »

| ✅ | 111: front — ordre des panneaux : « En cours » avant « Prêts à lancer » (matchs en cours en haut de page, juste après l en-tête tournoi) ; 2 panneaux passés en <details> repliés (Joueurs + Distances) ; liste joueurs en « liste-joueurs compact » |  |
| ✅ | 111: style.css — puces compactes (.liste-joueurs.compact .chip 12px) et summary de details.panel cliquable |  |

## 112. /connexion.html et /inscription.html sont des pages dediees (plus de panneau combine dans compte.html) ; compte.html redirige vers /connexion.html si non connecte ; tous les liens (menu burger y compris hub, oubli, admin-common, compte-vues, index) pointent vers les pages dediees

| ✅ | 112: pages dediees servies (200) et coherentes — connexion.html: POST /api/compte/connexion + lien /inscription.html + redirect /compte.html si deja connecte ; inscription.html: POST /api/compte/inscription + lien /connexion.html ; compte.html: plus de panelConnexion/#creer, redirect location.replace(/connexion.html) si non connecte |  |
| ✅ | 112: syntaxe — tous les public/*.js et blocs inline public/*.html parszent (new Function), 0 KO (sinon pages vides type compte-vues.js) |  |
| ✅ | 112: tous les liens mis a jour — menu burger (nav, donc aussi hub plateforme): /connexion.html + /inscription.html, plus de compte.html#connexion/#creer ; compte-vues x2, oubli.html, admin-common.js, index.html (creer un compte -> /inscription.html) |  |

## 113. Le compte est global (17u) et la session non liee au club, MAIS l intercepteur 17s ajoutait ?club= aux liens /connexion.html depuis le hub -> contexte club + redirect vers le club. Fix : l intercepteur ignore /connexion.html et /inscription.html ; le menu hub pointe vers ?hub=1 ; apres login/creation on revient a /?hub=1 si hub

| ✅ | 113: front — intercepteur 17s ignore /connexion.html et /inscription.html (jamais de ?club= ajouté) ; menu hub (sansClub92) -> /connexion.html?hub=1 et /inscription.html?hub=1 ; apres login/creation, redirect /?hub=1 si hub présent ; compte.html conserve ?hub=1 dans son redirect |  |
| ✅ | 113: serveur — la connexion est VRAIMENT globale : lookup compte par pseudo sans filtre club (17u), creerSession(compteId) sans club, cookie de session non lié au club ; req.club sert uniquement au rattachement des joueurs anonymes du club ouvert |  |

## 114. pageSansClub20a : /connexion.html, /inscription.html, /oubli.html TOUJOURS neutres (meme sur sous-domaine club) ; /compte.html, /parametres.html, /amis.html, /mes-matchs.html, /aide.html, /confidentialite.html neutres des que ?hub=1 (avant: /compte.html?hub=1 retombait en mode club -> menu club + ?club= rajoute aux liens -> « compte pas bon » depuis le hub)

| ✅ | 114: pageSansClub20a — pages auth (/connexion.html, /inscription.html, /oubli.html) toujours true ; liste PAGES_HUB20a inclut /compte.html, /parametres.html, /amis.html, /mes-matchs.html, /aide.html, /confidentialite.html avec ?hub=1 -> true |  |
| ✅ | 114: intercepteur 17s — depuis une page plateforme (pageSansClub20a() true: hub, /compte.html?hub=1, /parametres.html, /amis.html, auth...), AUCUN ?club= n est ajoute aux liens internes ; les pages auth sont ignorees meme depuis une page club (113) |  |
| ✅ | 114: le bouton Compte du hub garde ?hub=1 et les pages auth ne recoivent jamais ?club= de l intercepteur 17s (113) — parcours hub -> Compte -> Connexion -> login -> hub, sans retomber en club |  |

## 115. Le splash iOS ne marchait jamais car les <link apple-touch-startup-image> n etaient poses qu en JS apres chargement (iOS ne les lit qu au parse du <head>) ; desormais le serveur sert les pages .html avec les 10 liens splash du club résolu (host/?club=) en dur dans le <head>, chemins /splash/<slug>/<w>x<h>.png (17t) ; le PNG /api/club-splash reste valide (signature + IDAT)

| ✅ | 115: serveur — GET /index.html (X-Club: ebpc) renvoie du HTML avec 10 <link apple-touch-startup-image> dans le <head>, hrefs /splash/ebpc/<w>x<h>.png (chemins par club 17t) ; injection middleware presente avant express.static |  |
| ✅ | 115: le PNG splash reste valide — GET /splash/ebpc/1125x2436.png -> 200 image/png, signature PNG 89504e47, IHDR 1125x2436 |  |

## 116. sw.js posait icon/badge en dur sur /icon-192.png (image EBPC pour tous les clubs, démo compris). Désormais chaque payload push porte icon+badge = /icone-<slug>.png (17t) quand le club a une icône raster (champ icone PNG ou logo png/jpeg), sinon /icon-192.png directement (jamais de 302 dans une notif) ; avecIcone116 enveloppe tous les webpush.sendNotification ; sw.js lit data.icon/data.badge avec repli générique

| ✅ | 116: push.js — urlIconeClub116 + avecIcone116 présents, et CHAQUE webpush.sendNotification enveloppé par avecIcone116 (nbSend = nbAvec - 1 déf, 16 envois dont notifierRappelPaiement 161 + notifierDispoPrise 190 + notifierEncourage194 194 + notifierRsvpVeille203 203 + notifierStatutInscription204 204 + notifierSignalementTraite205 205) |  |
| ✅ | 116: sw.js lit data.icon/data.badge (repli /icon-192.png) + route serveur /icone-:slug17t.png présente |  |

## 117. Tirage manuel : POST /api/admin/tirage avec slots=[[j1,j2],...] (id payé ou null=blanc) — validations (taille/2 paires, ids payés du tournoi, pas de doublon, >=2 réels), appliqué dans genererBracket via slotsFixes, audit mode=manuel ; sans slots le tirage aléatoire reste le défaut ; front admin-tournoi.html : modale de saisie (selects tm117-j1/j2 dynamiques, option blanc)

| ✅ | 117: mauvaise longueur de slots -> 400 (8 matchs attendus, taille 16) |  |
| ✅ | 117: même joueur placé 2 fois -> 400 |  |
| ✅ | 117: id inconnu -> 400 |  |
| ✅ | 117: joueur non payé -> 400 |  |
| ✅ | 117: que des blancs (< 2 réels) -> 400 |  |
| ✅ | 117: tirage manuel accepté -> 200 + statut en_cours |  |
| ✅ | 117: slots respectés — WB1-1 = a vs b, WB1-2 = c vs blanc, WB1-3 = d vs blanc |  |
| ✅ | 117: audit — la ligne tirage porte mode=manuel |  |
| ✅ | 117: sans slots -> tirage aléatoire par défaut (3 joueurs placés, ids distincts) |  |
| ✅ | 117: front + bracket — modale saisie manuelle (ouvrirTirageManuel117, selects tm117-j1/j2, option blanc, POST slots) + genererBracket(slotsFixes) + route valide slotsManuel117 |  |

## 118. Le nb de tables était plafonné à 20 (clamp silencieux Math.min(20) en édition + max:20 sur les inputs). Plafond relevé à MAX_TABLES=64 : 400 explicite au-delà en création ET édition (plus de clamp silencieux), max:64 sur les 3 inputs front (création x2 + édition)

| ✅ | 118: création avec 40 tables -> 200, 40 tables créées |  |
| ✅ | 118: création au-delà du plafond (65 > 64) -> 400 explicite |  |
| ✅ | 118: édition (PUT) vers 64 tables -> 200, 64 tables |  |
| ✅ | 118: édition au-delà du plafond (999) -> 400 explicite (plus de clamp à 20) |  |
| ✅ | 118: front + serveur — 5 inputs tables en max:64 (3 + modale 177 + ligne catégorie 178), plus de max:20, MAX_TABLES=64 appliqué en création et édition |  |

## 119. TV avec 40 matchs en parallèle : pagination conservee a 12 matchs/page (LIVE_PAR_PAGE=12, 21a) mais delai ramené à 10 s (SLIDE_MS=10000, 40 matchs = 4 pages, cycle 40 s) + animation "aéroport" split-flap au changement de page (classe flap posee UNIQUEMENT quand slideIdx change, pas à chaque rendu SSE ; @keyframes tvflap rotateX + delais en cascade nth-child 1..12) + bas de l ecran sanctuarisé : body.tv main reserve 184px en bas (124px <=900px) = .tv-bottom bottom:44px + QR 130px, les cards ne passent plus sous le QR/le flash

| ✅ | 119: pagination TV — LIVE_PAR_PAGE = 12 conservé + SLIDE_MS = 15000 (127: 15 s entre pages, une page seule ne tourne pas) |  |
| ✅ | 119: animation aéroport au changement de page — prevSlideIdx119/pageChangee119 (flap seulement si la page a change) + classe flap sur le slide actif + @keyframes tvflap (rotateX) + perspective + 12 delais nth-child en cascade |  |
| ✅ | 119: bas sanctuarisé — body.tv main padding-bottom 184px (124px <=900px) couvrant .tv-bottom (bottom:44px + QR 130px + flash 52px) : plus de chevauchement cards/QR/flash |  |

## 120. Le plafond de 12 matchs existait sur la TV (LIVE_PAR_PAGE=12, pagination 10 s, 119) mais PAS sur l accueil : le panneau « En direct (N) » affichait TOUTES les cards (40 matchs = 40 cards). Désormais slice(0, 12) + lien « +N autres matchs en direct — voir l écran TV », le compteur garde le vrai total ; check vm : slidesList() réel extrait de tv.html exécuté avec 40 matchs en cours -> 4 pages de max 12

| ✅ | 120: accueil — panneau En direct plafonné à 12 (MAX_DIRECT_120=12 + slice) + lien +N vers /tv.html, total réel conservé dans le titre |  |
| ✅ | 120: TV — slidesList() réel de tv.html exécuté en vm : 40 matchs en cours -> 4 pages (12,12,12,4), jamais plus de 12 par page |  |

## 121. La TV paginait à 12 (21a/119/120) en cachant les autres slides par CSS display:none — si ce CSS ne jouait pas, les 40 cards saffichaient. Désormais render() n insère dans le DOM QUE le slide actif (les autres pages n existent que comme dots) + indicateur « Page X/Y » fixe en haut à gauche ; checks vm exécutant le vrai render() de tv.html avec 40 matchs

| ✅ | 121: render() n insère que le slide actif (return si i !== slideIdx, dots pour toutes les pages) + #tv-page dans HTML/CSS + render pose « Page X/Y » + repli .slide{display:none} conservé |  |
| ✅ | 121: vm — le vrai render() de tv.html avec 40 matchs en cours ne met JAMAIS plus de 1 slide / 12 cells dans le DOM sur les 4 pages (dots=4, Page 1/4) |  |
| ✅ | 121: vm — 5 matchs -> 1 slide de 5 cells, indicateur Page masqué (une seule page ne tourne pas) |  |

## 122. Le bandeau flash TV n affichait que la dernière ligne du fil (86). Désormais rotation sur les 3 DERNIERS messages (msgsFlash122 = slice(0,3), 8 s chacun via FLASH_ROT_MS_122) avec effet « aéroport » au changement : chaque caractère en span .flapchar, keyframes tvflapchar rotateX en cascade (animationDelay i*12ms) ; le défilement horizontal lent (86 v2, .scroll) reste pour les textes trop longs ; pas de replay de l anim si le texte ne change pas (flashTxt122) ; nouveau message en tête -> rotation repart à 0 (flashCle122) ; checks vm exécutant les vrais msgsFlash122/majFlash122

| ✅ | 122: statique — slice(0,3) + FLASH_ROT_MS_122=12000 + intervalle de rotation + majFlash122(msgsFlash122()) dans render() + CSS flapchar/tvflapchar/perspective + repli scroll conservé |  |
| ✅ | 122: vm — msgsFlash122 garde les 3 derniers messages et majFlash122 fait défiler la rotation (msg1 -> msg2 -> msg3), flash .on posé |  |
| ✅ | 122: vm — effet aéroport : 1 span .flapchar par caractère avec délai en cascade (i*12ms), pas de replay si le texte est inchangé |  |

## 123. Retours TV : le texte du flash était trop petit (28px max) et le flip-flap « n était pas là » car la perspective était sur .tv-flash-viewport (qui ne 3Difie que son enfant direct la piste, pas les spans .flapchar) -> rotateX plat. Corrections : font-size 44px fixe (124) sur .tv-flash-track, perspective: 500px SUR LA PISTE, .flapchar avec dégradé split à 50% (ligne de partage façon split-flap), bandeau 64px (52px <=900px), label FLASH plus gros ; la réserve du bas (184px/124px) couvre toujours QR 130px > flash 64px

| ✅ | 123: texte du flash bien plus gros + perspective sur la PISTE (parent des spans) + viewport sans perspective + flapchar avec ligne de partage 50% |  |
| ✅ | 123: bandeau plus haut (64px, 52px <=900px) + label FLASH plus gros + bas sanctuarisé inchangé (184px/124px couvrent toujours QR 130px > flash 64px) |  |

## 124. Retours TV : emojis du fil cassés dans le flash (parcours txt[i] par unité UTF-16 -> paires de substitution découpées en demi-succès) et texte en vw (taille dépendait de la largeur de la fenêtre = ~1/3 du bandeau). Corrections : Array.from(txt) (points de code, emojis intacts), font-size FIXE 44px dans le bandeau FIXE 64px (30px/52px et label 24px/18px <=900px, plus de vw dans le flash), flip renforcé : départ rotateX(-90°) (rabat qui tombe du haut), anim 0.5s, délai i*10ms cap 900ms, transform-origin 50% 0 ; check vm : message avec emojis -> 1 span par point de code, emoji en 1 span de longueur UTF-16 2

| ✅ | 124: taille fixe (44px piste / 24px label, 30px/18px <=900px, plus de 4.5vw dans tv.html) + perspective 500px sur la piste + flip rotateX(-90°) anim 0.5s + Array.from(txt) + délai i*10ms cap 900 |  |
| ✅ | 124: vm — emojis intacts : 1 span .flapchar par POINT DE CODE (Array.from), l emoji tient en UN span de longueur UTF-16 2 (paire de substitution intacte, plus de demi-succès) |  |
| ✅ | 124: vm — délais en cascade i*10ms (0,10,20,...) sur les spans flapchar |  |

## 125. Retour TV « le texte n a pas changé, il est encapsulé dans une frame » : 2 vrais bugs trouvés — (a) commentaires // INSIDE des règles CSS .tv-flash/.tv-flash-label (invalide en CSS, la règle avalait des déclarations) corrigés + lint batterie sur tous les public/*.html ; (b) la taille du texte suit désormais LA FRAME : .tv-flash en container-type:size (64px fixe) et .tv-flash-track en font-size 44px (repli) puis 68cqh = 68% de la hauteur du bandeau, label 24px/37cqh, media 30px/65cqh ; + badge discret v125 en bas à droite pour vérifier que la TV a rechargé la bonne version

| ✅ | 125: lint CSS — AUCUNE règle de <style> dans public/*.html ne contient de // à l intérieur (invalide en CSS, ça avalait des déclarations) |  |
| ✅ | 125: le texte du flash se taille PAR RAPPORT AU BANDEAU (la frame) : .tv-flash container-type:size (64px) + piste font-size 44px repli puis 68cqh + label 24px/37cqh + media 30px/65cqh |  |
| ✅ | 125: badge version discret en bas à droite de la TV (id=tv-ver + CSS #tv-ver, version courante v126 après le fix 126) pour confirmer visuellement que la page servie est la bonne |  |

## 126. Vrai bug trouvé grâce au retour TV (« texte petit, pas d effet ») : les commentaires // placés APRÈS une règle CSS (top level) deviennent partie du prelude de la règle suivante -> sélecteur invalide -> règle supprimée par le navigateur. Conséquence : .tv-flash-track { font-size: 44px/68cqh } était mort (texte en taille héritée ~16px = ~1/3 du bandeau) et @keyframes tvflapchar mort (plus d anim). Correction : les 12 // de tv.html convertis en /* */ (state machine strings/url(/commentaires bloc), + lint strict batterie sur tous les <style> de public/*.html et public/*.css + parser-sim qui vérifie qu aucune règle n a un prelude contenant // et que .tv-flash-track/@keyframes tvflapchar sont des règles top-level propres ; badge v126

| ✅ | 126: lint strict — 0 commentaire // ligne dans tout le CSS (public/*.css + <style> de public/*.html) : un // en top-level CSS tue la règle suivante (prelude invalide) |  |
| ✅ | 126: parser-sim façon navigateur — 0 règle avec un prelude contenant //, .tv-flash-track = règle top-level PROPRE avec 51cqh, @keyframes tvflapchar = règle top-level propre (l anim flip rejouera) |  |
| ✅ | 126: badge version v126 sur la TV (pour confirmer visuellement que la correction CSS est servie) |  |

## 127. Ajustements demandés après retour TV : texte du flash un chouilla trop grand -> -25% (piste 33px/51cqh au lieu de 44px/68cqh, label 18px/28cqh, media 22px/49cqh ; bandeau inchangé 64px/52px) ; SLIDE_MS 10 s -> 15 s entre pages (40 matchs = 4 pages = cycle 60 s) ; FLASH_ROT_MS_122 8 s -> 12 s par message ; + 15 nouvelles formulations du fil (soft mais impactantes) ajoutées aux filPick de lignesFil, traductions EN/ES/IT/DE ajoutées EN FIN de I18N_DYN et REPS_DYN_ES/IT/DE (alignement par index préservé)

| ✅ | 127: TV — SLIDE_MS = 15000 (15 s entre pages, cycle 60 s pour 4 pages) + FLASH_ROT_MS_122 = 12000 (12 s par message flash), plus aucune trace de 10000/8000 |  |
| ✅ | 127: texte du flash réduit de 25% — piste 33px/51cqh (plus de 44px ni 68cqh), label 18px/28cqh, media 22px/49cqh ; bandeau inchangé 64px/52px container-type:size |  |
| ✅ | 127: 15 nouvelles formulations du fil dans lignesFil (chacune présente 2x : variante + regex i18n) + I18N_DYN/REPS_DYN_ES/IT/DE même longueur (alignement par index) + chaque échantillon FR matche exactement 1 regex |  |

## 128. (a) POST /api/admin/tournoi/cloturer : clôture explicite AVANT le tirage — colonne additive inscriptions_cloturees (ALTER, relisible par l ancien code), 401 sans PIN, 200 puis 409 si déjà clôturé, 409 si tournoi lancé, audit inscriptions_cloturees ; une fois clôturé AUCUN ajout (admin joueur, /api/joueur, simulation, inscrire compte) -> 409 « clôturées », mais paiement et désinscription restent possibles ; le tirage fonctionne après clôture ET clôt automatiquement sinon (audit « auto au tirage ») ; (b) accueil club : si plusieurs tournois actifs et aucun choisi -> simple liste de liens /?tournoi_id=N avec badge de statut (statutTournoi128 : 📝 ouvertes / ⏳ en attente du tirage / 🔴 live), ?tournoi_id= dans l URL supporté par tournoiChoisi19a ; (c) home table de marque (admin.html) : bouton ➕ Nouveau tournoi (?creer=1) + liste des actifs avec statut ; admin-tournoi.html : bouton 🔒 Clôturer les inscriptions + champs grisés + ?creer=1 ouvre la modale ; i18n 4 langues des nouveaux labels

| ✅ | 128: API clôture — 401 sans PIN, 200 puis 409 (déjà clôturé), blocage des ajouts (admin/joueur, /api/joueur, simulation) 409 « clôturées », paiement toujours 200, etat expose inscriptions_cloturees (actif + liste actifs), tirage OK après clôture puis 404/409 clôture sur tournoi lancé, audit inscriptions_cloturees |  |
| ✅ | 128: tirage SANS clôture préalable -> 200 et auto-clôture tracée (inscriptions_cloturees=1 dans etat + audit « auto au tirage ») : comportement d origine conservé |  |
| ✅ | 128: front — index.html liste compacte multi-actifs (liens /?tournoi_id= + statutTournoi128 + badge), common.js helper statutTournoi128 + ?tournoi_id= dans tournoiChoisi19a + sélecteur 19a avec label 128 + 4 labels i18n x4 langues, style.css badges .cloture/.inscription, admin.html bouton ?creer=1 + liste actifs, admin-tournoi.html bouton cloturer128 + route /api/admin/tournoi/cloturer + ?creer=1 + champs désactivés si clôturé, server route + blocages 409, db.js colonne additive, /api/tournois expose inscriptions_cloturees |  |
| ✅ | 128: vm — statutTournoi128 (vrai code de common.js) : ouvert=inscription/📝, clôturé=cloture/⏳, live=en_cours/🔴, terminé=termine/🏁 |  |
| ✅ | 128 fix: vm — le VRAI render() de index.html avec 2 actifs et aucun choix ne plante PAS (bug t masqué) et rend la liste de 2 liens /?tournoi_id=N avec badges de statut |  |

## 129. Bouton « Accueil » = toujours la page qui liste les tournois ouverts du club (128), même si un tournoi a été sélectionné avant : le lien Accueil du menu (contexte club) et celui des Liens publics admin effacent le choix mémorisé (accueilSansChoix129 -> localStorage.removeItem(TOURNOI_SEL_KEY_19a())) au clic ; un ?tournoi_id= explicite (lien direct) continue de gagner ; les autres pages/liens gardent le contexte du tournoi choisi via urlEtat19a()/avecTournoiCible19c() (inchangé)

| ✅ | 129: front — helper accueilSansChoix129 (removeItem TOURNOI_SEL_KEY_19a) + boucle nav : lien home (contexte club) avec onclick, PAS sur le hub (sansClub92) ; admin.html « Liens publics > Accueil » idem ; les autres liens du menu inchangés (tableau/tv/suivi... sans onclick de vidage) |  |
| ✅ | 129: vm — tournoiChoisi19a avec choix mémorisé 2 -> 2 ; après accueilSansChoix129() (clic Accueil) -> null (vue liste 128) ; lien direct ?tournoi_id=5 -> 5 (contexte explicite conservé) |  |
| ✅ | 129: docs — SPEC 129 + ROADMAP 129 présents, 1276 checks |  |

## 130. Analyse concurrentielle rackndish.com documentée : ROADMAP 130 (synthèse, déjà acquis vs à prendre) + 131-138 (préinscription validée par le club + liste d attente, fiche joueur cross-tournois + revendication, lien vidéo par match, chronomètres à permissions club, signalement joueur, pont AllScores, QR de table, event multi-catégories), SPEC 130

| ✅ | 130: docs — SPEC 130 (analyse rackndish, déjà acquis vs ROADMAP 131-138) + ROADMAP lignes 130 à 138 présentes avec rackndish cité, 1276 checks |  |

## 139. Analyse design/UX rackndish.com documentée : ROADMAP 139 (synthèse design : thème feutre vert, pool-table CSS, score-board, typo Big Shoulders/Instrument Sans/Geist Mono OFL partagée web+TV, cards arrondies, skip-link, breakpoints) + 140-145 (display font TV/scores, arrondis produit, preset feutre vert, table CSS dans le hero, scoreboard match, a11y + onboarding), SPEC 139

| ✅ | 139: docs — SPEC 139 (analyse design/UX rackndish, notre design actuel, ROADMAP 140-145) + ROADMAP lignes 139 à 145 présentes (Big Shoulders, pool-table, score-board, feutre, arrondis, a11y), 1276 checks |  |

## 146. Les 6 chantiers design/UX 140-145 sont implémentés : 140 police Big Shoulders (OFL) auto-hébergée public/fonts/bigshoulders-latin.woff2 + @font-face + --font-display, appliquée aux chiffres TV (tv.html) et au score /match.html ; 141 --radius 12px + boutons pill 999px !important (TV inchangée) ; 142 presets accent (feutre vert #2f9e63, saumon #ff9987...) + aperçu live bandeau/TV dans admin-apparence (majApercuAccent146) ; 143 .pool-table en pur CSS (poster accueil + chip table match) ; 144 bouton ⛶ plein écran sur le scoreboard match + :fullscreen ; 145 skip-link injecté (common.js, main#main partout), :focus-visible, coach mark 1ère visite (ebpc_coach_146), checklist146 sur admin-tournoi ; ROADMAP 140-145 passés ✅ fait (146)

| ✅ | 146: 140 — police Big Shoulders auto-hébergée (public/fonts/bigshoulders-latin.woff2 > 10 Ko, woff2) + @font-face + --font-display dans style.css + règle display sur tv.html (.tv-vs .s, .cell-score, #tv-page, #tv-clock, .tv-flash-track) + .scoreboard .s en var(--font-display) sur match |  |
| ✅ | 146: 141 — arrondis produit (revu par 147 : quasi rectangulaire) : --radius: 2px, boutons var(--radius) !important (toggles pill exceptés), plus aucun radius 1px global ; la TV garde ses propres rayons (tv.html sans var(--radius)) |  |
| ✅ | 146: 142 + 143 + 144 — presets accent + aperçu live (ACCENT_PRESETS_146, #2f9e63, #ff9987, majApercuAccent146, apercu-accent-146 avec ap-bandeau/ap-tv) dans admin-apparence ; .pool-table CSS + pool-table dans le poster index.html + chip 🎱 table dans match.html ; bouton ⛶ plein écran (requestFullscreen) + .scoreboard:fullscreen dans style.css |  |
| ✅ | 146: 145 — a11y + onboarding : skip-link injecté par common.js (querySelector main -> id=main, .skip-link « Aller au contenu »), clubs.html a id="main", .skip-link:focus + :focus-visible dans style.css, coach mark 1ère visite (ebpc_coach_146, .coach-146), checklist146 dans admin-tournoi.html (créé/payés/clôturées 128/tirage) |  |
| ✅ | 146: docs — ROADMAP 140-145 passés ✅ fait (146), SPEC 146 présent, 1276 checks |  |

## 147. Retour partiel sur 141 : les éléments de l’interface redeviennent quasi rectangulaires. --radius 12px -> 2px, la règle boutons !important passe de 999px à var(--radius), et tous les rayons UI de style.css passent sur var(--radius) (nav a, button, inputs, .badge, .paiement, .table-badge, .chip, joueur-btn, .msg, .table-info, .code-match, .nav-burger/.nav-lang/.nav-dropdown/.nav-login, logo-plateforme, .poster-bar, .skip-link, :focus-visible, .coach-146, aperçu accent 146) ; styles inline aussi (common.js badges 99px + chip 6px, index.html vignettes + lien tournoi 128, admin.html lien tournoi, admin-apparence + super-clubs vignettes, .node tournoi.html/tableau.html). Exceptions conservées : interrupteurs .toggle-mini (pill, règle !important dédiée 147), cercles décoratifs (bille 8 du poster 50%, pastilles preset 50%), .pool-table (illustration 16px), et TOUTE la TV (tv.html : 8 rayons fixes, aucun var(--radius) ; .tv-live-cell 12px et .tv-qr 14px inchangés dans style.css). ROADMAP 147 + SPEC 147

| ✅ | 147: style.css quasi rectangulaire — --radius: 2px (12px supprimé), règle boutons en var(--radius) !important, exception toggle-mini pill !important, et exactement 3 border-radius 999px restants (2 règles .toggle-mini + exception 147) |  |
| ✅ | 147: la TV reste inchangée — tv.html garde ses 8 border-radius fixes (999px pour #tv-page et .tv-live-badge, 12px pour .tv-flash...) et aucun var(--radius) ; dans style.css les classes TV .tv-live-cell (12px) et .tv-qr (14px) sont conservées telles quelles |  |
| ✅ | 147: styles inline passés en var(--radius) (common.js sans 99px ni 6px, index.html sans 8px ni 10px, admin.html lien tournoi, .node tournoi/tableau) + docs — ROADMAP 147 + SPEC 147 présents, 1276 checks |  |

## 148. POST /api/admin/tournoi/rouvrir : inverse de la clôture 128 — 401 sans PIN, 409 si inscriptions déjà ouvertes, 404/409 si tirage lancé, sinon 200 (inscriptions_cloturees repasse à 0, audit « inscriptions_rouvrires ») et les ajouts redeviennent possibles (409 -> 200, admin + public) ; bouton « Réouvrir les inscriptions » (rouvrir148) dans la branche clôturée de admin-tournoi.html + libellés i18n 4 langues. 149. la modale « Tirage manuel » (117) oubliait overlay.append(box) : overlay sombre accroché au body mais panneau détaché du DOM (« overlay mais vide ») — fix + vm exécutant la vraie fonction

| ✅ | 148: API rouvrir — 401 sans PIN, 409 si déjà ouvertes, clôture 200 puis ajout 409 « clôturées », réouverture 200 (inscriptions_cloturees=0 dans la réponse ET dans /api/etat) puis ajouts de nouveau 200 (admin + public), audit inscriptions_rouvrires |  |
| ✅ | 148: rouvrir IMPOSSIBLE une fois le tirage lancé (404 : la cible phase-inscription exclut le tournoi en cours, ou 409) — le tirage, lui, reste possible après clôture/réouverture |  |
| ✅ | 148: front + serveur + i18n — route POST /api/admin/tournoi/rouvrir (requireAdmin, UPDATE inscriptions_cloturees = 0, audit inscriptions_rouvrires, 409 déjà ouvertes / tirage lancé), bouton rouvrir148 + « Réouvrir les inscriptions » dans la branche clôturée de admin-tournoi.html, et les 2 libellés présents 4 fois chacun dans common.js (I18N EN + ES + IT + DE) |  |
| ✅ | 148: docs — SPEC 148 (rouvrir, 409/404, audit, bouton, i18n) + ROADMAP 148 présents, 1276 checks |  |

## 149. La modale « Tirage manuel » créait l overlay (fond sombre, accroché au body) mais oubliait overlay.append(box) : le panneau .panel (titre + selects tm117-j1/j2-N + boutons) restait détaché du DOM — « impression d overlay mais vide ». Fix : overlay.append(box) ; check vm exécutant le VRAI ouvrirTirageManuel117 avec un DOM stub : l overlay accroché au body a exactement 1 enfant (la box), 16 selects tm117-j* enregistrés (taille 16 -> 8 matchs x 2), chacun peuplé de 5 options (« — blanc — » + 4 payés) par majOptions117

| ✅ | 149: fix présent dans admin-tournoi.html — ouvrirTirageManuel117 contient overlay.append(box) AVANT document.body.append(overlay) |  |
| ✅ | 149: vm — le VRAI ouvrirTirageManuel117 accroche la box à l overlay : l overlay est ajouté au body, overlay.children.length === 1 (la box), 16 selects tm117-j1/j2-1..8 enregistrés, chacun avec 5 options après majOptions117 (blanc + 4 payés) |  |
| ✅ | 149: docs — SPEC 149 (overlay.append(box) + vm) + ROADMAP 149 présents, 1276 checks |  |

## 150. Plusieurs tournois actifs + aucun choix mémorisé (le bouton Accueil 129 vide le choix) : la page admin-tournoi affichait le tournoi actif par défaut de /api/etat, mais ses actions (tirage manuel 117, tirage, cloturer 128, rouvrir 148, ajouter, simulation...) partaient SANS tournoi_id -> 409 « Plusieurs tournois actifs : précise lequel (tournoi_id) ». Fix : avecTournoiCible19c (common.js) ne remplace plus un tournoi_id explicite, et admin-tournoi.html épingle tournoi_id: tn.id sur ses 15 appels avecTournoiCible19c ; API : tirage sans cible -> 409, tirage manuel slots AVEC tournoi_id -> 200 ; vm des vraies fonctions common.js

| ✅ | 150: API — tirage manuel SANS tournoi_id -> 409 « Plusieurs tournois actifs : précise lequel (tournoi_id) » (bug reproduit), et AVEC tournoi_id explicite -> 200 (slots 117 appliqués sur le bon tournoi) |  |
| ✅ | 150: vm (vraies fonctions common.js) — sans choix : aucun tournoi_id ajouté ; mémorisé 5 -> tournoi_id 5 ; URL ?tournoi_id=9 -> 9 ; et un tournoi_id EXPLICITE 9 gagne sur le mémorisé 5 (fix 150) |  |
| ✅ | 150: front — admin-tournoi.html épingle tournoi_id: tn.id sur les 15 appels avecTournoiCible19c (14 littéraux + 1 body via Object.assign), plus aucun appel nu ({} ou body) dans ce fichier : toutes les actions de la page ciblent le tournoi AFFICHÉ |  |
| ✅ | 150: docs — SPEC 150 (avecTournoiCible19c explicite-gagne + épinglage tn.id, 409 reproduit puis 200) + ROADMAP 150 présents, 1276 checks |  |

## 151. Analyse concurrentielle elitebilliardscorer.com documentée : ROADMAP 151 (synthèse : déjà acquis vs à reprendre) + 152-159 ⬜ (composants embarquables hash #/scoreboard/#/referee/#/waitlist/#/sponsors pour OBS, variantes de jeu, offline+sync localStorage 2 mois, abonnements à périodes, stats club/match, langue ar, auth JWT/refresh/XSRF, galerie polices scoreboard + landing compteurs/partenaires), SPEC 151

| ✅ | 151: docs — SPEC 151 (analyse elitebilliardscorer.com : SPA Angular, API :8443, variantes basicPool/elitePool/nineball/upPool/snooker, hash embarquables OBS/referee/waitlist/sponsors, offline 2 mois, abonnements, ar) + ROADMAP lignes 151 à 159 présentes avec elitebilliardscorer cité, 1276 checks |  |

## 160. ROADMAP 152 livré : composants embarquables par hash façon elitebilliardscorer — nouvelle page publique /embed.html SANS chrome, composant choisi par le hash : #live (matchs en cours en grille), #next (prêts), #flash (fil), #inscrits, #scoreboard?id=N (gros score police display + code + table + état), #bracket (redirige vers /tableau.html?bare=1 car X-Frame-Options DENY interdit l iframe) ; &bg=transparent (query ou hash) pour un fond transparent OBS/Wirecast ; refresh SSE connecterSSE + poll 10 s sur /api/etat public ; style.css : body.bare masque header/skip-link, html.bg-transparent fond transparent ; tableau.html accepte ?bare=1&bg=transparent ; panneau « Overlays embarquables (OBS) » dans la table de marque (URLs copiables ?club=slug&tournoi_id=, #scoreboard?id= par match prêt/en cours, navigator.clipboard) ; i18n 9 libellés x4 langues ; ROADMAP 152 passé en ✅ fait (160)

| ✅ | 160: embed.html — parseEmbedHash (vm, vraie fonction) : #scoreboard?id=12&bg=transparent -> comp scoreboard + params id/bg ; #Bracket -> bracket ; hash vide -> live (défaut) ; composants scoreboard/live/next/flash/inscrits/bracket présents, /common.js chargé, api(urlEtat19a()) + connecterSSE + poll 10 s, #bracket redirige vers /tableau.html avec bare=1, classe bg-transparent |  |
| ✅ | 160: mode bare — style.css : body.bare masque header.top et .skip-link, main pleine largeur, html.bg-transparent fond transparent ; tableau.html accepte ?bare=1 (body.bare) et ?bg=transparent (html.bg-transparent) |  |
| ✅ | 160: panneau admin « Overlays embarquables (OBS) » (renderOverlays160 appelé dans render, URLs /embed.html#... + /tableau.html?bare=1, query ?club=slug&tournoi_id=, #scoreboard?id= par match prêt/en cours, copie navigator.clipboard.writeText, boutons Copier/Copié) + i18n 9 libellés x4 langues dans common.js + docs : ROADMAP 152 passé ✅ fait (160), SPEC 160 présent, 1276 checks |  |

## 161 (prod). Bouton « Rappel paiement » de la table de marque : POST /api/admin/tournoi/rappel-paiement (requireAdmin, tournoiActif, phase inscription uniquement -> 409 après tirage, 404 sans tournoi) — push notifierRappelPaiement CIBLÉ par compte (5 langues compte.lang, tag rappel-paiement-<id>, url /tournoi.html, cleanup 410/404), uniquement les joueurs statut != paye avec compte_id, réponse { ok, non_payes, envoyes }, audit rappel_paiement ; front : bouton + fonction rappelPaiement (confirm) dans admin-tournoi.html ; i18n 3 libellés x4 langues

| ✅ | 161 (prod): API rappel-paiement — 401 sans PIN, 200 { ok, non_payes: 1 (C161 seul non payé), envoyes: 0 (aucun abonné en CI) }, audit rappel_paiement avec avant non_payes |  |
| ✅ | 161 (prod): tirage OK (2 payés) puis rappel-paiement -> 409 (phase inscriptions terminée) |  |
| ✅ | 161 (prod): front + serveur + push + i18n + docs — route /api/admin/tournoi/rappel-paiement (tournoiActif, statut inscription, joueur statut != paye + compte_id, audit rappel_paiement), push.notifierRappelPaiement exporté (5 langues, tag rappel-paiement-), bouton Rappel paiement + fonction rappelPaiement (confirm globalThis.t) dans admin-tournoi.html, libellé x4 dicts, SPEC 161 + 340 checks |  |

## FIX prod 162+163 (bracket). 162 : les vrais joueurs d abord (1 par match puis 2 par match), les blancs ne restent que dans les matchs incomplets. 163 : remplissage d ABORD des matchs IMPAIRS (1 par match impair, puis 2 par match impair, puis les matchs pairs) -> les blancs ne tombent que dans des matchs pairs ; comme les matchs WB1 2p-1 et 2p alimentent le meme match WB2#p, deux matchs adjacents n ont jamais tous deux un blanc : aucun match du tour 2 ne recoit deux blancs (meme en taille forcée), aucun joueur n enchaine deux passes directs, et personne ne se qualifie pour le tableau final après un seul match joué pendant que d autres en jouent trois (wb, lb1, lb2). Si nbJoueurs >= nbMatchs (ajustement auto), chaque paire WB1 a au moins un vrai joueur. Tests vm (vraies fonctions bracket.js, rng seedé) : invariants tailles 8-64 x nb 2..taille + scénario 8/5 + têtes de série ; API : tirage 8 places / 5 payés -> 4 matchs WB tour 1, 5 joueurs placés, chaque paire WB1 a au moins 1 joueur

| ✅ | FIX prod bracket 163 (vm, vraies fonctions, rng seedé) : tailles 8/16/32/64 x nb 2..taille -> tous les joueurs placés, matchs impairs remplis d abord (aucun match pair rempli tant qu un match impair est vide/incomplet), et si nb >= nbMatchs chaque paire WB1 (2p,2p+1) a au moins un joueur donc AUCUN blanc-vs-blanc au tour 2 ; scénario 8 places / 5 joueurs -> matchs 1 et 3 complets, 1 passe direct (match 2), 1 match vide (match 4), chaque paire a un joueur ; 2 têtes de série bien placées |  |
| ✅ | FIX prod bracket 163 (API) : tirage 16->auto 8 places / 5 payés -> 200, taille effective 8, 4 matchs WB tour 1, 5 joueurs placés, chaque paire WB1 (2p,2p+1) a au moins 1 joueur -> aucun blanc-vs-blanc au tour 2 |  |
| ✅ | FIX prod bracket : docs — SPEC fix présent, 340 checks |  |

## 165. ROADMAP 100 « autour de moi » : prefs club lat/lon (saisie manuelle admin-apparence, bornes -90..90 / -180..180 -> 400, vide efface) + opt-in partager_position (0 par défaut) avec round-trip themeDuClub ; /api/clubs et /api/plateforme exposent adresse + lat/lon UNIQUEMENT si opt-in (champs whitelistés) ; hub index.html : panneau geo (bouton Me localiser = navigator.geolocation opt-in timeout 10 s, position en variable locale JAMAIS envoyée/stockée, select rayon-165 10/25/50/100 défaut 50, haversine distanceKm165 côté client, tri par distance, badge km, lien /?club=slug&tournoi_id=) ; admin-apparence champs pref-lat/pref-lon + case pref-pos + aide Google Maps ; RGPD confidentialite.html ; i18n 11 libellés x4 langues ; ROADMAP 100 -> fait (165)

| ✅ | 165 API : PUT /api/admin/club/prefs lat/lon/adresse/partager_position -> 200, round-trip GET prefs via themeDuClub (lat 43.6047, lon 1.4442, partager_position 1) ; /api/clubs et /api/plateforme PUBLICS (sans PIN) exposent adresse + lat/lon quand opt-in ON, et le tournoi créé apparaît dans /api/plateforme avec club_slug/club_nom/inscrits ; opt-in OFF -> lat/lon masquées (adresse conservée) ; lat 999 -> 400, lon -200 -> 400 ; lat/lon vides -> 200 et effacées (null) |  |
| ✅ | 165 vm : distanceKm165 (vraie fonction de common.js) — haversine R=6371 : Toulouse(43.6047,1.4442)->Paris(48.8566,2.3522) ~590 km (±10), même point -> 0, coordonnées manquantes -> null |  |
| ✅ | 165 front + docs : hub index.html panneau geo (pJ20a supprimé en 185) (rayon-165, navigator.geolocation, timeout 10000, distanceKm165, tri par distance, lien club + tournoi_id, position jamais envoyée) + admin-apparence (pref-lat/pref-lon/pref-pos/partager_position + aide Google Maps) + confidentialite.html (RGPD géoloc JAMAIS envoyée + opt-in club) + i18n 11 libellés x4 dicts (Tournois autour de moi x4, Partager la position x4) + ROADMAP ligne 100 -> fait (165) + SPEC 165 + 1276 checks |  |

## 165b. Géocodage auto lat/lon depuis l’adresse : POST /api/admin/club/geocode (PIN, 400 vide, 429 rate-limit 1,1 s/club, 503 si off, audit club_geocode, N’écrit JAMAIS les prefs — renvoie {ok, provider, lat, lon, label} pour préremplir le front) ; parsers parseNominatim165 / parseGoogle165 (lng) ; bouton « Géocoder l’adresse » admin-apparence ; CI avec GEOCODE_PROVIDER=stub ; i18n 5 x4 ; SPEC 165b ; ROADMAP 100

| ✅ | 165b API (provider stub en CI/local) : POST /api/admin/club/geocode -> 401 sans PIN, 400 adresse vide, 200 Toulouse -> { ok, provider: stub, lat: 43.6047, lon: 1.4442, label }, 429 au 2e appel immédiat (rate-limit 1,1 s), 404 adresse inconnue après 1,2 s, audit club_geocode, et AUCUNE écriture de prefs (GET prefs lat/lon toujours null après les appels) |  |
| ✅ | 165b vm : parseNominatim165 / parseGoogle165 (vraies fonctions de src/server.js) — Nominatim [{lat:"43.6047",lon:"1.4442"}] -> { lat: 43.6047, lon: 1.4442, label }, [] -> null ; Google status OK + location { lat, lng } -> { lat: 48.8566, lon: 2.3522 } (bien lng -> lon), ZERO_RESULTS -> null |  |
| ✅ | 165b front + docs : admin-apparence.html bouton btn-geocode-165 + fonction geocoderAdresse165 (POST /api/admin/club/geocode avec l’adresse du champ, préremplit pref-lat/pref-lon + label, n’écrit pas les prefs) + server.js : route + 4 providers (nominatim/google/stub/off) + GEOCODE_PROVIDER + GOOGLE_MAPS_API_KEY + rate-limit 429 + audit club_geocode + AbortController 8 s + User-Agent ; workflow CI batterie avec GEOCODE_PROVIDER=stub ; i18n 5 libellés x4 dicts ; ROADMAP 100 -> fait (165) ; SPEC 165b ; 1276 checks |  |

## 166. Fix UX 165 : après « Me localiser », si aucun club de la plateforme n’a partagé sa position (opt-in partager_position non coché), le panneau geo affiche un message explicite (Admin → Apparence) au lieu d’une liste vide trompeuse

| ✅ | 166: index.html panneau geo — si aucun club n’a lat/lon (opt-in off, avecPos165 = 0), message explicite « Aucun club n’a partagé sa position… Admin → Apparence » au lieu de la liste vide ; i18n 1 libellé ×4 dicts ; SPEC 166 ; 1276 checks |  |

## 167. Panneau geo centré CLUB (« Clubs autour de moi ») : une carte par club dans le rayon, triée par distance — badge km + nom + adresse + lien /?club=slug(&tournoi_id= du 1er tournoi), sous-lignes par tournoi (badge statut, inscrits/taille, lieu, date, en cours d’abord) ou « Aucun tournoi en cours ou planifié » ; messages « {n} club(s) trouvé(s) à moins de {km} km » / « Aucun club à moins de {km} km » ; i18n : 3 clés renommées + 1 nouvelle ×4 dicts ; message 166 (aucun club avec position) conservé ; ROADMAP 100 ; SPEC 167

| ✅ | 167 front : afficherGeo165 rendu PAR CLUB (clubsProches165 triés par distance, tParClub165 groupés par club, carte par club : badge km + nom + adresse + lien club + 1er tournoi, sous-lignes tournoi badge statut / inscrits-taille / lieu / date, « Aucun tournoi en cours ou planifié » si aucun), titre h2 « Clubs autour de moi », messages club-based, ancien rendu par tournoi supprimé |  |
| ✅ | 167 docs + i18n : clés « Clubs autour de moi » / « {n} club(s) trouvé(s)… » / « Aucun club à moins de {km} km. » / « Aucun tournoi en cours ou planifié » présentes ×4 dicts dans common.js (et plus aucune clé « Tournois autour de moi ») ; ROADMAP 100 panneau club ; SPEC 167 ; 1276 checks |  |

## 168. ROADMAP 103 hub : /api/plateforme renvoie actus (12 max, épinglées d’abord, clubs actifs, club_slug/club_nom) ; index.html : panneau « Actus des clubs » (panel-actus-168, 📌, lien club, date) + tournois groupés PAR JOUR (grouperParJour168, fmtJour168 : Aujourd’hui/Demain/jour, « Date à définir » en bas), lien direct /?club=slug&tournoi_id=id ; page Le club déjà couverte (27a) ; i18n 5 x4 ; ROADMAP 103 -> fait (168)

| ✅ | 168 API : /api/plateforme PUBLIC renvoie actus (avec club_slug/club_nom, épinglée en 1re position) + clubs + tournois (tableaux) — POST /api/admin/club/actu 200 |  |
| ✅ | 168 vm : fmtJour168 / grouperParJour168 (vraies fonctions de index.html) — fmtJour168("2026-03-12 20:00:00") = "jeudi 12/03/2026", sans date = "Date à définir" ; grouperParJour168 : 3 groupes triés (2026-03-10, 2026-03-12, zzz en dernier), B avant A dans le jour (heure asc) |  |
| ✅ | 168 front + docs : index.html panneau actus (panel-actus-168, actusPf168 depuis /api/plateforme, 📌 Épinglée, lien /?club=) + calendrier groupé (grouperParJour168 + h3 par jour + lien &tournoi_id= + heure seule) ; server.js /api/plateforme avec actus (FROM actu a JOIN club, epingle DESC LIMIT 12) ; i18n 5 libellés x4 dicts (Actus des clubs/Aujourd’hui/Demain/Date à définir/Épinglée) ; ROADMAP 103 -> fait (168) ; SPEC 168 ; 1276 checks |  |

## 171. Renommage couche marque « The Pool Corner » : sweep « Pink City Billard »/« Eight Ball Pink City » -> The Pool Corner dans TOUT public/*.html + common.js + sw.js (titres, h1 générique 24c, textes TV, clés i18n x4) + titres neutres + hero hub + preset « Rose » + User-Agent géocodeur ; inchangé par design : repo/apps Fly ebpc-*, slugs, localStorage ebpc_*, CLUB_DEFAULT_NAME « EBPC — Pink City Billard » (check 89), manifeste PWA par club ; ROADMAP 171 ; SPEC 171

| ✅ | 171 front : AUCUN « Pink City »/« Eight Ball » restant dans public/*.html + common.js + sw.js (marque générique remplacée partout : titres, h1 24c, textes TV, push sw.js, clés i18n) ; les 5 pages neutres titrées « The Pool Corner » sans EBPC dans le <title> ; h1 générique « 🎱 The Pool Corner » présente ; h1 hub en dur ; i18n clés titres ×4 dicts, plus de « Tournoi EBPC » dans common.js ; preset « Rose » |  |
| ✅ | 171 server/infra : User-Agent géocodeur = ThePoolCorner/1.0 (plus de EBPC-Tournoi-Billard) ; INCHANGÉS par design : CLUB_DEFAULT_NAME « EBPC — Pink City Billard » dans db.js (check 89 toujours vert) et manifeste PWA par défaut du club (short_name club, 17o/17t gèrent le nom du club par slug) |  |
| ✅ | 171 docs : ROADMAP ligne 171 « Marque plateforme The Pool Corner » -> fait (171) avec domaine the-pool-corner.com noté ; SPEC 171 ; 1276 checks |  |

## 172. ROADMAP 169 favoris clubs : table favori + GET/POST/DELETE /api/compte/favoris (401 sans compte, 404 club inconnu, 409 doublon/plafond 20, liste retournée) — PRIVÉS : absents de /api/plateforme ; compteur agrégé followers dans GET /api/admin/club/prefs ; hub : section favoris-172 + étoile data-fav172 sur les cartes + toggleFavori172 + filtre-mes-clubs-172 sur le calendrier + tri géoloc favoris d’abord ; admin-apparence followers-172 ; RGPD confidentialite ; i18n 5 x4 ; ROADMAP 169 -> fait (172)

| ✅ | 172 API : inscription compte pose le cookie ; POST /api/compte/favoris sans compte -> 401 ; avec compte : GET vide, POST club -> 200 + liste avec slug, doublon -> 409, club 999999 -> 404, DELETE -> 200, re-DELETE -> 404 ; GET /api/admin/club/prefs renvoie followers >= 1 ; /api/plateforme ne contient AUCUN champ favoris (donnée privée) |  |
| ✅ | 172 front + i18n : hub index.html — état favSlug172 (compte /api/compte/favoris ou localStorage ebpc_favoris), favBox172 section favoris-172, étoile data-fav172 + toggleFavori172 sur les cartes, filtre-mes-clubs-172 + renderCalendrier172 (filtre favoris), tri géoloc favoris d’abord ; admin-apparence followers-172 ; confidentialite.html note favoris privés ; i18n « Mes favoris »/« Mes clubs uniquement » ×4 dicts |  |
| ✅ | 172 db + routes + docs : db.js CREATE TABLE favori (PK compte_id+club_id) ; comptes.js routes GET/POST/DELETE /api/compte/favoris (plafond 20, 401/404/409) ; server.js GET /api/admin/club/prefs + followers (compteur agrégé) ; ROADMAP 169 -> fait (172) ; SPEC 172 ; 1276 checks |  |

## 173. ROADMAP 170 push par club : table push_mute + POST /api/compte/preferences {push_mute_club,mute} (404 club inconnu, 400 sans clé, push_mutes à jour) ; GET /api/compte/moi += clubs + prefs.push_mutes + push_tous_clubs ; POST /api/push/subscribe club_id:null -> 200 (tous mes clubs), sans club_id -> club courant, sans compte -> 401 ; filtre MUTE_CLUB_173 sur les envois ciblés club ; front push-client tousClubs + compte-vues toggles ; i18n 3x4 ; ROADMAP 170 -> fait (173)

| ✅ | 173 API : inscription (IP fictive 203.0.113.173) -> 201 + cookie ; GET /api/compte/moi -> clubs contient le club par défaut, prefs.push_mutes vide, push_tous_clubs=false ; POST preferences {push_mute_club,mute:true} -> 200 + push_mutes=[id] ; moi -> push_mutes contient id ; {mute:false} -> vide ; club 999999 -> 404 ; body vide -> 400 ; subscribe club_id:null -> 200, sans club_id -> 200 (club courant), sans compte -> 401 |  |
| ✅ | 173 code + i18n : db.js CREATE TABLE push_mute ; push.js MUTE_CLUB_173 défini + utilisé dans les 6 sites d envoi ciblés club (10 usages) + subscribe club_id===null ; comptes.js moi += clubs/push_mutes/push_tous_clubs + preferences push_mute_club ; push-client.js tousClubs + club_id = null ; compte-vues.js push-tous-clubs-173 + data-mute-club-173 ; i18n 3 libellés x4 dicts |  |
| ✅ | 173 docs : ROADMAP 170 -> fait (173) ; SPEC 173 ; confidentialite opt-out CLUB PAR CLUB ; 1276 checks |  |

## 174. common.js nav() : lien « 🛡️ Console super-admin » (/console.html) dans le burger principal (toutes pages, hub inclus) + burger compte, UNIQUEMENT si compteNav.role === super_admin (rôle exposé par GET /api/compte/moi) ; admin.html : raccourci « Accès rapide » supprimé (plus de href /console.html ni superAdminMenu) ; API : promotion super_admin via POST /api/super/compte/:id/role (code global), GET /api/super/scan via=global (clé de secours sans compte), PUT /api/admin/club {pin} sans confirm_pin -> 401 / avec -> 200 ; i18n 1x4 ; ROADMAP 174 + SPEC 174 + GUIDE_ADMIN (récupération mdp + PIN club) ; 1276 checks

| ✅ | 174 API : inscription (IP fictive 203.0.113.174) -> 201 ; POST /api/super/compte/:id/role {role:super_admin} avec le code global -> 200 ; GET /api/compte/moi (session) -> compte.role === super_admin (c est ce rôle que le burger lit pour le lien Console) ; GET /api/super/scan code global seul -> 200 {super_admin:true, via:global} (clé de secours sans compte) ; PUT /api/admin/club {pin} sans confirm_pin -> 401, avec confirm_pin -> 200, restore -> 200 |  |
| ✅ | 174 front : common.js — 2 usages du lien /console.html « 🛡️ Console super-admin » gardés UNIQUEMENT si compteNav.role === super_admin (burger principal hub inclus + burger compte) ; admin.html : plus aucun href /console.html ni superAdminMenu (raccourci « Accès rapide » supprimé) ; clubs.html garde sa redirection console ; i18n x4 dicts |  |
| ✅ | 174 docs : ROADMAP 174 -> fait (174) ; SPEC 174 ; GUIDE_ADMIN §9.3 : récupération mdp super-admin (oubli email + code global = clé de secours /api/super sans compte) + changement de PIN club ; 1276 checks |  |

## 175. ROADMAP 29+154 hors ligne : sw.js v175 (app shell precache, API GET network-first + repli cache + 503 JSON, assets cache-first, SSE /api/events et /sw.js exclus, mutations non interceptées) ; SW enregistré sur toutes les pages (common.js) ; common.js bloc 175 : apiHorsLigne file localStorage ebpc_horsligne_175 + rejeu au online + badge ; serveur middleware X-HL-Id table hl_op -> 409 {deja:true} sans réappliquer ; match.html bande/manche/runout/retirer via apiHorsLigne + reload après synchro ; i18n 3x4 ; ROADMAP 29+154 -> fait (175) ; 1276 checks

| ✅ | 175 API idempotence : POST /api/compte/inscription avec X-HL-Id -> 201 ; même X-HL-Id rejoué -> 409 {deja:true} SANS doublon (1 seul compte HL175) ; autre X-HL-Id, même email -> 409 métier (email déjà pris) |  |
| ✅ | 175 sw.js : caches v193 (bump 193 à chaque livraison front), SHELL precache avec /match.html + /common.js + /style.css, install precache + activate purge des vieux caches, fetch GET uniquement (mutations non interceptées), /api/events et /sw.js exclus, /api/* network-first + cache.put + repli cache/503 {offline:true}, assets cache-first + fallback navigate /index.html |  |
| ✅ | 175 front + vm : bloc 175 extrait entre marqueurs de common.js ; apiHorsLigne POST hors ligne -> file localStorage ebpc_horsligne_175 + {offline:true} ; rejoue online OK -> 1 op consommée, file vidée ; rejoue 409 {deja} -> op lâchée ; rejoue réseau coupé -> op conservée ; GET -> passthrough api() ; SW enregistré sur toutes les pages (register /sw.js avant api()) ; match.html : bande/manche/retirer via apiHorsLigne + hl-synchro-175 + panneau hors ligne ; i18n 3 libellés x4 dicts |  |
| ✅ | 175 db + middleware + docs : db.js CREATE TABLE hl_op (id PK) ; server.js middleware X-HL-Id -> 409 {deja:true} + INSERT au finish < 400 + purge 7 j ; ROADMAP 29 et 154 -> fait (175) ; SPEC 175 ; 1276 checks |  |

## 176. ROADMAP 138 multi-catégories : POST /api/admin/tournoi {evenement,categorie} -> 200 et exposé dans /api/etat.actifs, /api/tournois, /api/plateforme ; categorie sans evenement -> 400 ; PUT modifie categorie en phase inscription ; front : champs admin + badges (index 128/168, admin.html) + sélecteur 19a [cat] ; i18n 2x4 ; ROADMAP 138 -> fait (176) ; 1276 checks

| ✅ | 176 API : POST tournoi {categorie:U23} sans evenement -> 400 ; POST avec {evenement,categorie} -> 200 ; /api/etat.actifs, /api/tournois et /api/plateforme exposent categorie+evenement ; PUT en phase inscription change la catégorie (U23 -> Vétéran, relu dans /api/etat) |  |
| ✅ | 176 front + i18n : admin-tournoi.html — champs evenement/categorie (x2 formulaires création + édition edit-*) + datalist cats-138 + bodies POST/PUT avec evenement/categorie ; index.html badges a.categorie (liste 128) et tn.categorie (calendrier 168) via txt187 (188, anti nullnull) ; admin.html badge a.categorie via txt187 ; common.js sélecteur 19a avec préfixe [categorie] via txt187 (label + bouton) ; i18n 2 libellés x4 dicts |  |
| ✅ | 176 db + serveur + docs : db.js colonnes tournoi.evenement/categorie (CREATE frais + ALTER additif) ; server.js POST (validation 400 + INSERT), PUT (édition inscription, UPDATE categorie/evenement), /api/etat.actifs + map 409 + /api/plateforme avec categorie/evenement ; ROADMAP 138 -> fait (176) ; SPEC 176 ; 1276 checks |  |

## 177. ROADMAP 138 v2 : POST /api/admin/evenement (transaction, 1 tournoi par catégorie cochée, nom « event · cat », 400 si nom vide / 0 cat / >12) -> 200 ids=3, exposé dans /api/etat.actifs + /api/tournois ; front : modale événement (CATS_EV_177 avec Double/Équipes, ?evenement=1, bouton admin.html), liste 128 groupée par événement + inscrireRapide177, chips autres catégories ; i18n 9x4 ; ROADMAP 138 + SPEC 177 ; 1276 checks

| ✅ | 177 API événement : POST /api/admin/evenement sans nom -> 400 ; sans catégorie (ou que des vides) -> 400 ; avec 3 catégories -> 200 ids=[3 tournois] ; /api/etat.actifs expose les 3 avec evenement=Event177 et categories Double/U23/Équipes ; /api/tournois : nom « Event177 · U23 », categorie U23 |  |
| ✅ | 177 API dedoublonnage + rollback : categories [U23,U23,Double] -> 200 ids=2 (pas de doublon) ; taille 999 -> 400 et AUCUN tournoi Event177bad cree (rollback transaction) |  |
| ✅ | 177 front + i18n : admin-tournoi.html — CATS_EV_177 avec Double+Équipes, datalist cats-138 màj (x2), modale ouvrirCreationEvenement177 (POST /api/admin/evenement, checkbox .ev-cat-177), ?evenement=1 auto-open, bouton « Nouvel événement » dans renderCreer ; admin.html lien ?evenement=1 ; index.html grouperEvenements177 + panneau événement + bouton data-insc-177 + inscrireRapide177 + chips memeEvent177 ; i18n 9 libellés x4 dicts |  |
| ✅ | 177 serveur + docs : insererTournoi176 extrait (httpError + throw) + POST /api/admin/evenement en db.transaction + audit evenement_cree + push ; POST /api/admin/tournoi intact ; ROADMAP 138 mentionne 177 ; SPEC 177 ; 1276 checks |  |

## 178. POST /api/admin/evenement accepte categories en string (défauts du body) OU objets {nom,taille,nb_tables} : U23 taille 32 + 4 tables, Double en string -> défauts 16/8 -> 200 ids=2, /api/tournois reflète taille/nb_tables par tournoi ; {taille:999} par catégorie -> 400 + rollback (0 tournoi) ; modale : select .ev-cat-taille-178 + input .ev-cat-tables-178 par ligne, submit en objets via closest(label) ; i18n 1 libellé x4 ; ROADMAP 138 + SPEC 178 ; 1276 checks

| ✅ | 178 API : categories mixtes objet/string -> 200 ids=2 ; U23 -> taille 32 + 4 tables (override par catégorie), Double -> taille 16 + 8 tables (défauts du body) ; {taille:999} -> 400 et rollback (aucun tournoi Event178bad) |  |
| ✅ | 178 front + i18n : modale événement — select .ev-cat-taille-178 (16/32/64/128) + input .ev-cat-tables-178 (min 1 max 64) par catégorie, submit categories en objets {nom,taille,nb_tables} via closest(label) ; i18n 1 libellé x4 dicts |  |
| ✅ | 178 serveur + docs : normalisation categories (Map dédoublonnée par nom, taille/nb_tables surchargés par catégorie dans insererTournoi176), audit/push en noms de catégories ; ROADMAP 138 mentionne 178 ; SPEC 178 ; 1276 checks |  |

## 179. UX hub : plus de panneau « Reprendre <club> » ; « Choisis ton club » n affiche QUE les favoris (renderClubs179 : carte + badge tournoi + étoile, hint si vide) ; panneau geo renommé « Rechercher un club » et remonté juste après « Choisis ton club » (avant les tournois), input ville-179 -> GET /api/plateforme/geocode (q vide -> 400, stub Toulouse -> 200 lat/lon, inconnu -> 404, 11e requête/10min -> 429, provider off -> 503), filtre nom filtre-club-179, épingle data-fav172 sur les cartes résultats ; i18n 6 libellés x4 ; ROADMAP 179 ; SPEC 179 ; 1276 checks

| ✅ | 179 API géocodage public : GET /api/plateforme/geocode q vide -> 400 ; q=Toulouse (stub) -> 200 {ok, lat≈43.6047, lon≈1.4442, label contient Toulouse} ; q inconnu -> 404 ; après 10 recherches en 10 min (même IP) -> 429 |  |
| ✅ | 179 front + i18n : index.html — plus de t(Reprendre) ; renderClubs179 filtre favSlug172 + hint « Aucun club favori… » ; panneau renommé t(Rechercher un club) placé après main.append(boite20a) (185 : tournois remontés en haut) et « Les tournois… » ; input ville-179 + /api/plateforme/geocode + bouton Rechercher + filtre-club-179 + épingle data-fav172/toggleFavori172(f.cl.slug) dans les résultats geo + renderClubs179() au toggle ; i18n 6 libellés x4 dicts |  |
| ✅ | 179 serveur + docs : GET /api/plateforme/geocode public (geocodeRate179 10/10min/IP -> 429, provider off -> 503, réutilise geocoder165 + providerGeocode165, aucune clé servie) ; ROADMAP ligne 179 ; SPEC 179 ; 1276 checks |  |

## 180. Fix 179 : /api/plateforme clubs exposent id (number) ; test fonctionnel avec compte (IP fictive 203.0.113.180 + cookie) : POST /api/compte/favoris {club_id: id lu dans /api/plateforme} -> 200 favoris à jour ; sans club_id -> 404 (inchangé) ; index.html : étoile des résultats geo -> toggleFavori172(f.cl.slug, f.cl.id) ; ROADMAP 180 ; SPEC 180 ; 1276 checks

| ✅ | 180 API : /api/plateforme clubs exposent id (number) ; POST /api/compte/favoris avec cet id (compte connecté, IP fictive) -> 200 et favoris contient le club ; body sans club_id -> 404 « Club inconnu ou inactif » (comportement attendu, inchangé) |  |
| ✅ | 180 front + serveur + docs : /api/plateforme -> return { id: c.id, slug, nom, adresse, … } ; index.html étoile des résultats geo -> toggleFavori172(f.cl.slug, f.cl.id) ; ROADMAP ligne 180 ; SPEC 180 ; 1276 checks |  |

## 181. « Mes matchs » en haut du hub : GET /api/compte/moi/matchs/historique (401 anonyme) — matchs terminés/forfaits du compte sur toute la plateforme, tri id DESC, parPage 10 défaut (max 50), réponse {matchs, page, parPage, total, pages} avec adversaire/score/resultat/club ; fonctionnel : 2 matchs joués par le compte -> total=2, parPage=1 -> pages=2 (page 1 = récent, page 2 = ancien, page 9 vide) ; front : panel-matchs-181 après le hero et avant clubs-17v, chargerMatchs181(1), lignes (badge Gagné/Perdu, score, vs adversaire, tournoi, club, date) + pagination ; i18n 6 nouveaux x4 ; ROADMAP 181 ; SPEC 181 ; 1276 checks

| ✅ | 181 API : GET /api/compte/moi/matchs/historique anonyme -> 401 ; connecté après 2 matchs joués -> 200 total=2 parPage=10 ; parPage=1 -> pages=2, page 1 = match le plus récent (id max), page 2 = le précédent, page 9 -> vide ; chaque match : resultat gagne/perdu, score « x - y », adversaire.pseudo, tournoi_nom, club_slug |  |
| ✅ | 183 matching par pseudo sur toute la plateforme : joueur anonyme « Pseudo183 » dans le club secondaire club183 (NON rattaché au compte, créé après depuis le club par défaut) -> /historique total=1 et le match T183 y figure avec club_slug=club183 (compte_id OU LOWER(pseudo)) |  |
| ✅ | 182 regression collision de routes : GET /api/compte/moi/matchs (mes-matchs.html, forme vueMatch avec joueur1/joueur2/score1/etat, SANS pages) est intacte et distincte de /api/compte/moi/matchs/historique (hub 181, paginée) — 200, >= 2 matchs, bons champs |  |
| ✅ | 181 front + i18n : panel-matchs-181 rendu après le hero et AVANT clubs-17v (en haut du hub), chargerMatchs181(1) au chargement, lignes (badge Gagné/Perdu, score, vs adversaire, tournoi, club, date) + pagination (Matchs plus récents/plus anciens désactivés aux bornes, Page {p} / {n}), hint « Connecte-toi… » si anonyme, « Aucun match terminé… » si vide, appel /api/compte/moi/matchs?page= ; i18n 6 nouveaux libellés x4 dicts (Mes matchs/Gagné/Perdu préexistants) |  |
| ✅ | 184 front vm : chargerMatchs181 lit await api(...) directement (corps, PAS .data) — 2 lignes rendues (href club+ tournoi) + pagination 3 éléments (avant 184: TypeError reading data -> panneau vide) |  |
| ✅ | 181 serveur + docs : GET /api/compte/moi/matchs/historique dans comptes.js (401 sans compte, parPage défaut 10 max 50, filtre joueur.compte_id, etat termine/forfait, ORDER BY m.id DESC LIMIT/OFFSET, champs adversaire/score/resultat/club_slug, matching pseudo LOWER, sw.js bump v193) ; ROADMAP 181 ; SPEC 181 ; 1276 checks |  |

## 185. Hub plateforme : « Les tournois en cours et à venir » remonté EN HAUT (main.append(pT20a) avant panel-matchs-181 avant main.append(boite20a) avant panel-geo-165) ; bannière hero + panneau pJ20a supprimés ; h2 clubs = t(Mes clubs favoris) (boîte 17v garde t(Choisis ton club)) ; récap stats sous « Mes matchs » : stats {joues,gagnes,perdus,winrate} dans GET /api/compte/moi/matchs/historique (tous les matchs, pas que la page) + chips stats-matchs-185 rendues par vm ; i18n Mes clubs favoris x4 ; sw.js bump v193 ; ROADMAP 185 ; SPEC 185 ; 1276 checks

| ✅ | 185 API : GET /api/compte/moi/matchs/historique renvoie stats {joues, gagnes, perdus, winrate} sur TOUS les matchs du compte (pas que la page) ; anonyme -> 401 sans stats ; Moi181 (2 matchs gagnés, section 181) -> joues=2 gagnes=2 perdus=0 winrate=100 ; parPage=1 -> pages=2 mais stats.joues=2 quand même |  |
| ✅ | 185 front + i18n + vm : ordre hub main.append(pT20a) < panel-matchs-181 < main.append(boite20a) < panel-geo-165 ; plus de pJ20a ni de la baseline hero ; h2 = t(Mes clubs favoris) et la boîte 17v garde t(Choisis ton club) ; vm du vrai bloc pM181 : 4 chips stats depuis d181.stats (🏆 3 Gagnés, ❌ 2 Perdus, 🎱 5 Matchs, 📊 60 % victoires) ; i18n Mes clubs favoris x4 dicts |  |
| ✅ | 185 serveur + docs : /historique calcule stats sur tous les matchs (SELECT m.joueur1_id, m.joueur2_id, m.gagnant_id + base181, winrate = round(100*gagnes/joues), early return stats à 0, res.json avec stats) ; sw.js caches tpc-app-v287 / tpc-api-v287 ; ROADMAP ligne 185 ; SPEC 185 ; 1276 checks |  |

## 186. Fix 185 : les appels renderFavoris172()/renderClubs179() restés collés au bloc pT20a déplacé (AVANT la déclaration const de renderClubs179) levaient un ReferenceError TDZ -> initHub20a mourait après main.append(pT20a) -> seul le panneau tournois apparaissait ; corrigé : appels retirés du bloc déplacé et remis en FIN d initHub20a ; vm : initHub20a exécuté en entier sans erreur, 4 panneaux appendés dans l ordre pT20a/panel-matchs-181/clubs-17v/panel-geo-165 ; statique : plus d appel avant déclaration + trio de rendu en fin de init ; ROADMAP 186 ; SPEC 186 ; 1276 checks

| ✅ | 186 front statique : plus de renderFavoris172()/renderClubs179() entre la déclaration déplacée de renderCalendrier172 et le panneau 181 ; trio renderCalendrier172()+renderFavoris172()+renderClubs179() en FIN d initHub20a ; ordre main.append pT20a < pM181 < boite20a < pGeo165 ; chaque render appelé (niveau 2) APRÈS sa déclaration const |  |
| ✅ | 186 front vm : initHub20a exécuté EN ENTIER sans exception (avant 186 : ReferenceError TDZ sur renderClubs179 -> initHub20a mourait, seul pT20a était appendé) ; main reçoit 4 panneaux dans l ordre : pT20a (sans id) puis panel-matchs-181 puis clubs-17v puis panel-geo-165 |  |
| ✅ | 186 docs : ROADMAP ligne 186 (fix régression 185) ; SPEC 186 ; 1276 checks |  |

## 187. Fix « nullnull » : normTxt187(v, max) normalise categorie/evenement à TOUS les points d écriture serveur (insererTournoi176 + POST /api/admin/tournoi + PUT /api/admin/tournoi + POST /api/admin/evenement + import tournoi) et db.js nettoie les lignes existantes au boot (UPDATE ... IN ("null","undefined") -> "") ; fonctionnel : POST tournoi avec "null" -> 200 et stocké "" (vérifié via /api/plateforme ET /api/etat.actifs) ; PUT avec "undefined" -> "" ; POST evenement avec catégorie "null" -> filtrée (ids=1) ; ROADMAP 187 ; SPEC 187 ; 1276 checks

| ✅ | 187 API : POST /api/admin/tournoi avec categorie/evenement = "null" (chaînes littérales) -> 200 et stocké "" : /api/plateforme et /api/etat.actifs renvoient "" ; PUT /api/admin/tournoi avec "undefined" -> "" ; POST /api/admin/evenement avec catégorie "null" -> filtrée après normalisation (ids = 1, "U23" seule) |  |
| ✅ | 187 serveur : normTxt187(v, max) déclarée (return (s === "null" || s === "undefined") ? "" : s) et utilisée dans insererTournoi176 + POST tournoi (ev176/cat176 x2) + PUT (evEdit176/catEdit176) + POST evenement (evNom + nom catégorie) + import tournoi (t.categorie/t.evenement avant INSERT) ; db.js : UPDATE de nettoyage "null"/"undefined" -> "" au boot juste après les ALTER categorie/evenement |  |
| ✅ | 187 docs : ROADMAP ligne 187 (fix « nullnull » hub) ; SPEC 187 ; 1276 checks |  |

## 188. txt187(v) dans common.js (jamais de chaîne littérale "null"/"undefined" affichée, même avec un cache SW périmé ou une donnée sale) utilisé dans index.html (hub lig20a, liste 128, panneau événement + chips, prompt inscription rapide, Mes matchs, grouperEvenements177, memeEvent177), common.js (sélecteur 19a x2), admin.html ; import-club normalise aussi tournoi.categorie/evenement (normTxt187) ; sw.js bump v193 ; vm : initHub20a avec tournoi categorie/evenement="null" -> aucun "null" dans le texte rendu ; ROADMAP 188 ; SPEC 188 ; 1276 checks

| ✅ | 188 front vm : txt187 (vrai helper extrait de common.js et injecté) + initHub20a exécuté avec un tournoi categorie/evenement = "null" (chaînes littérales, ex cache SW périmé) -> le texte rendu du hub ne contient AUCUN "null" et contient bien le nom du tournoi et son club (avant 188 : badge "null" + label "null" à côté du nom) |  |
| ✅ | 188 statique : txt187 appelé dans index.html (hub lig20a x4, liste 128, panneau événement, chips, prompt, Mes matchs, grouperEvenements177, memeEvent177), common.js (sélecteur 19a x2), admin.html ; import-club : normTxt187 sur tournoi.categorie/evenement avant INSERT ; sw.js caches tpc-app-v287 / tpc-api-v287 |  |
| ✅ | 188 docs : ROADMAP ligne 188 ; SPEC 188 ; 1276 checks |  |

## 189. Géocodage CP : 31000 ne devait plus résoudre vers Oran (Nominatim sans countrycodes) — provider par défaut devient gouv (https://api-adresse.data.gouv.fr/search/, gratuit, sans clé, CP français exacts) avec parseGouv189 (GeoJSON coordinates [lon,lat]) ; nominatim conservé avec countrycodes=fr ; stub/off/google inchangés ; vm des 2 parsers ; ROADMAP 189 ; SPEC 189 ; GUIDE_DEPLOY ; 1276 checks

| ✅ | 189 serveur statique : providerGeocode165 défaut = gouv ; geocoder165 branche gouv -> api-adresse.data.gouv.fr/search/ ; parseGouv189 (GeoJSON [lon,lat] + label/postcode) ; dispatch provider === "gouv" ? parseGouv189 : parseNominatim165 ; nominatim avec countrycodes=fr ; branches stub/off/google intactes |  |
| ✅ | 189 vm : parseGouv189 (vrai code extrait de server.js) sur échantillon GeoJSON -> {lat: 43.6047, lon: 1.4442, label contenant 31000} ; features vide -> null ; parseNominatim165 toujours fonctionnel |  |
| ✅ | 189 docs : ROADMAP ligne 189 ; SPEC 189 ; GUIDE_DEPLOY mentionne gouv par défaut ; 1276 checks |  |

## 190. Disponibilités « jouer maintenant » : table disponibilite (expire_at = fin, purge boot + GET lazy), GET /api/dispos (ouvertes, non expirées), POST /api/dispo (compte ou pseudo, validations créneau : fin>début, fin non passée, <=48h, rate-limit 5/10min/IP, message 200) -> 201, POST /api/dispo/:id/accept (409 si prise, 410 si expirée, UPDATE atomique WHERE statut=ouverte, push auteur via notifierDispoPrise), DELETE auteur (403 sinon) + DELETE admin confirm_pin ; front index.html : panneauDispos190 dans init + SSE, formulaire De/à/message + Publier, liste avec data-accept-190 « Accepter de jouer » / badge « Prise par {p} », fmtUtc190 ; i18n 8 libellés x4 ; sw v188 ; ROADMAP 190 ; SPEC 190 ; 1276 checks

| ✅ | 190 API : POST /api/dispo validations (fin<=début -> 400, fin>48h -> 400, format invalide -> 400, anonyme sans pseudo -> 400) ; POST valide (compte Dispo190) -> 201 ; GET /api/dispos liste l annonce ouverte (pseudo, créneau, statut) ; accept anonyme -> 200 prise par Adv190 ; 2e accept -> 409 ; accept id inconnu -> 404 ; DELETE sans token -> 403 (même avec un pseudo au hasard), avec le token 265 -> 200 et l annonce disparaît de la liste (anti-spoof) |  |
| ✅ | 190 front + i18n : panneauDispos190 appelé dans init() ET dans le callback SSE ; panel-dispos-190 + liste-dispos-190 + formulaire dispo-debut-190/dispo-fin-190/dispo-msg-190 + Publier -> POST /api/dispo ; liste via GET /api/dispos avec data-accept-190 -> POST /api/dispo/:id/accept ; badge Prise par {p} ; fmtUtc190 ; 8 nouveaux libellés x4 dicts |  |
| ✅ | 190 serveur + db + push + docs : table disponibilite (CREATE IF NOT EXISTS + index + purge boot expire_at) ; routes GET /api/dispos (purge lazy + filtre expire_at > now), POST /api/dispo (rate-limit, pseudo, normDate190, fin>début, <=48h, expire_at=fin, audit dispo_cree), POST accept (404/410/409, UPDATE atomique, audit, push notifierDispoPrise), DELETE auteur (403) + /api/admin/dispo/:id (requireAdmin + requireConfirmPin) ; push.js exporte notifierDispoPrise (5 langues, MUTE_CLUB_173) ; sw.js v188 ; ROADMAP 190 ; SPEC 190 ; 1276 checks |  |

## 191. « Qui est dispo pour jouer ? » au niveau plateforme : GET /api/plateforme/dispos (jointure club actif, expire_at > now, purge lazy, ORDER BY debut LIMIT 50, club_slug/club_nom) ; hub index.html : panneau panel-dispos-191 après panel-geo-165 avec chargerDispos191 (bouton Rafraîchir) + data-accept-191 + accept avec X-Club explicite ; joueurs.html : panel-dispos-191-joueurs avec filtre-dispos-191 pré-rempli par q (pseudo/message/club) ; i18n 4 libellés x4 ; sw v189 ; ROADMAP 191 ; SPEC 191 ; 1276 checks

| ✅ | 191 API : GET /api/plateforme/dispos liste les annonces non expirées de TOUS les clubs actifs avec club_slug/club_nom (une au club par défaut, une à club183) ; tri par début ; POST accept depuis le hub avec X-Club explicite -> 200 (prise par Hub191, visible dans la liste plateforme avec statut prise) |  |
| ✅ | 191 front + i18n : hub index.html — panneau panel-dispos-191 appendé après main.append(pGeo165), chargerDispos191 + GET /api/plateforme/dispos, bouton Rafraîchir, data-accept-191/data-club-191, accept avec headers X-Club ; joueurs.html — panel-dispos-191-joueurs + filtre-dispos-191 (pré-rempli avec q) + liste-dispos-191-joueurs + GET /api/plateforme/dispos + data-accept-191j ; i18n 4 nouveaux libellés x4 dicts |  |
| ✅ | 191 serveur + docs : GET /api/plateforme/dispos (purge lazy, JOIN club actif=1, expire_at > datetime(now), ORDER BY debut LIMIT 50, club_slug/club_nom) ; sw.js v189 ; ROADMAP 191 ; SPEC 191 ; 1276 checks |  |

## 192. Dispos géo sur le hub : GET /api/plateforme/dispos?lat=&lon=&rayon= (haversine serveur distanceKmServeur192, clamp rayon 1-200 défaut 50, lat/lon validés, filtre partage_position opt-in 165 -> jamais de fuite de position, distance_km ajouté, tri distance puis début, club_id jamais exposé) ; sans params = liste 191 inchangée ; hub : zone dispos-geo-192 dans afficherGeo165 + chargerDisposGeo192 (params lat/lon/rayon, badge km, data-accept-192 -> accepterDispo191 avec X-Club) ; i18n 2 libellés x4 ; sw v190 ; ROADMAP 192 ; SPEC 192 ; 1276 checks

| ✅ | 192 API : club183 positionné à Toulouse + partage_position (PUT prefs 200) ; 2 dispos créées (club183 + club défaut sans position) ; SANS params -> les 2 visibles et AUCUN club_id/distance_km exposé ; ?lat/lon Toulouse rayon=50 -> uniquement les dispos de club183, avec distance_km <= 50, triées par distance ; depuis Paris rayon=50 -> aucune ; rayon=1 depuis le point exact -> toujours là (distance ~0) ; lat=999 invalide -> ignoré (mode liste complète) |  |
| ✅ | 192 front + i18n : zone dispos-geo-192 appendée dans afficherGeo165 + chargerDisposGeo192 appelé à chaque rendu géo ; appel /api/plateforme/dispos?lat=..&lon=..&rayon=.. avec pos165 et selRayon165 ; lignes avec badge km (Math.round(x.distance_km)), lien club, créneau fmtUtc190, data-accept-192/data-club-192 -> accepterDispo191 ; 2 nouveaux libellés x4 dicts |  |
| ✅ | 192 serveur + docs : distanceKmServeur192 (haversine) ; route avec avecPos192/rayon192 clamp Math.min(200, Math.max(1, ...|| 50)) ; filtre th.partager_position + th.lat/lon ; distance_km arrondi ; tri _d puis debut ; club_id strippé de la réponse ; sw.js v190 ; ROADMAP 192 ; SPEC 192 ; 1276 checks |  |

## 193. Un joueur ne peut pas publier 2 dispos qui se chevauchent (même compte OU même pseudo insensible à la casse, SUR TOUS LES CLUBS -> 409 avec la dispo en conflit) ; non-chevauchant -> 201 ; GET ajoute le flag mine (compte) sans jamais exposer compte_id ; DELETE auteur (403 mauvais pseudo, 200 bon pseudo / compte) ; front : bouton 🗑 data-del-193 sur ses annonces dans les 3 listes du hub + data-del-193j sur la page joueurs, publish mémorise ebpc_mes_dispos + ebpc_dispo_pseudo, supprimerDispo193/rafraichirDispos193 ; i18n 3 libellés x4 ; sw v191 ; ROADMAP 193 ; SPEC 193 ; 1276 checks

| ✅ | 193 API : POST dispo [t+1h,t+3h] compte Dual193 -> 201 ; même compte sur AUTRE club (club183) créneau chevauchant [t+2h,t+4h] -> 409 avec dispo en conflit (club_nom) ; créneau disjoint [t+4h,t+5h] -> 201 ; anon même pseudo (casse différente) sur autre club -> 409 ; pseudo différent -> 201 ; GET /api/dispos avec le compte -> mine=true sur SON annonce et AUCUN compte_id exposé, mine falsy sur celle d un autre ; GET anonyme -> aucun mine ; DELETE sans token -> 403 (même avec le bon pseudo), avec le token 265 -> 200 (anon) et 200 (compte proprio) |  |
| ✅ | 193 front + i18n : bouton 🗑 data-del-193 sur ses annonces dans les 3 listes du hub (club 190, plateforme 191, géo 192) + data-del-193j sur la page joueurs ; estMoiDispo193/mesIdsDispo193 dans common.js (mine serveur OU id en localStorage ebpc_mes_dispos) ; publish mémorise ebpc_mes_dispos + ebpc_dispo_pseudo ; supprimerDispo193 (+rafraichirDispos193 des 3 chargeurs) et supprimerDispo193j ; 3 libellés x4 dicts |  |
| ✅ | 193 serveur + docs : requête chevauchement193 (d.debut < fin AND d.fin > debut, compte_id OU LOWER(pseudo), tout club, non expirées) -> 409 {error, dispo} ; GET /api/dispos et /api/plateforme/dispos ajoutent mine (compte) et stripent compte_id ; sw.js v191 ; ROADMAP 193 ; SPEC 193 ; 1276 checks |  |

## 194. Fil d encouragements : table fil_msg (archivé avec le tournoi, 196) ; POST /api/fil/encourager (rate-limit 10/10min/IP, tournoi actif ciblé, cible = inscrit du tournoi sinon 400, texte 60 car max avec {pseudo} remplacé par le nom (ajouté si absent), emoji whitelist 👏🔥💪🎉🏆😄❤️ sinon 400, audit fil_encourage, push au joueur via notifierEncourage194, majEtBroadcast -> SSE) ; fil_msgs dans vueTournoiComplet (etat actif + /api/tournois/:id, 20 récents DESC) ; lignesFil les met en tête de fil ; panneauFil : compositeur (select joueur, input texte, select emoji, chips 7 mots, preview, POST) ; i18n 10 libellés x4 ; sw v193 ; ROADMAP 194 ; SPEC 194 ; 1276 checks

| ✅ | 194 API : POST /api/fil/encourager valide -> 201, texte « Allez Seb194 ! 👏 » ({pseudo} remplacé par le nom, emoji whitelist) ; cible non inscrite -> 400 ; emoji non autorisé -> 400 ; texte vide -> 400 ; texte libre « GG » sans {pseudo} -> « GG Michel194 ! » ; fil_msgs dans /api/etat (actif) ET /api/tournois/:id, 20 max, récents d abord |  |
| ✅ | 194/195 front + i18n : panneauFil = réponses INLINE sous chaque ligne (195 : plus de carte compositeur) — détection auto des joueurs cités (regex mot entier, max 2), boutons data-enc-194 « 👏 pseudo » -> envoyerEncouragement194 (POST /api/fil/encourager?tournoi_id=), bouton ⋯ data-choix-194 -> basculerChoix194 (input + select emoji + chips 7 mots + aperçu + data-enc-envoyer-194) ; lignesFil met fil_msgs en tête (U194.concat) ; 10 libellés x4 dicts |  |
| ✅ | 194 serveur + db + push + docs : table fil_msg + index + purge des orphelins au boot (196) ; vueTournoiComplet.fil_msgs (20 DESC) ; route POST /api/fil/encourager (filRate194 10/10min/IP, tournoi actif, cible inscrite sinon 400, texte 60 + {pseudo} -> nom, EMOJIS_FIL_194 whitelist, audit fil_encourage, push notifierEncourage194, majEtBroadcast) ; push.js exporte notifierEncourage194 (5 langues) ; check 116 à 11 envois ; sw.js v193 ; ROADMAP 194 ; SPEC 194 ; 1276 checks |  |

## 196. Encouragements en RÉPONSES sous la ligne du fil (style reply-to) + fil ARCHIVÉ avec le tournoi : colonne fil_msg.reply_to (clé client champion/m<id>/f<id>/s83-*, regex 1-40 sinon 400), POST /api/fil/encourager accepte/stocke/renvoie reply_to ; vueTournoiComplet.fil_msgs inclut reply_to ; lignesFil tague chaque ligne avec cle et propage reply_to/auteur sur les fil_msgs ; panneauFil rend les réponses indentées sous leur parent (récursif, data-cle-196/data-rep-196, boutons passent la cle -> reply_to dans le POST) ; PLUS de purge 7j : purge des orphelins au boot + DELETE fil_msg à la suppression du tournoi (supprimerTournoiComplet, cascade reset démo 84) ; le fil d un tournoi terminé reste servi par /api/tournois/:id (archive) ; sw v194 ; ROADMAP 196 ; SPEC 196 ; 1276 checks

| ✅ | 196 API + archive : POST /api/fil/encourager sans reply_to -> 201 msg.reply_to null ; avec reply_to m<id> -> stocké et renvoyé ; réponse à une réponse f<id> -> OK ; reply_to invalide (espace/!) ou > 40 car -> 400 ; fil_msgs de /api/etat ET /api/tournois/:id portent reply_to ; suppression du tournoi actif -> 200 puis /api/tournois/:id -> 404 (le fil part avec, DELETE cascade en 196-C) ; APRÈS /api/admin/terminer un tournoi garde son fil servi avec reply_to (archive, plus de purge 7j) |  |
| ✅ | 196 front + vm lignesFil : chaque ligne a une cle unique (champion / m3 en cours / m4 terminé / f11..f13) ; fil_msgs portent reply_to + auteur (f11 -> m3, f12 -> f11, f13 racine) ; panneauFil rend les réponses en thread sous leur parent (rendre196 récursif, fil-rep-196, data-cle-196, data-rep-196, préfixe ↩ auteur) et les boutons passent la cle de la ligne (envoyerEncouragement194(..., l.cle), basculerChoix194(..., l.cle), reply_to dans le POST, emo.value + cleLigne) ; lignesFil garde U194.concat(L, res) |  |
| ✅ | 196 serveur + db + docs : fil_msg.reply_to (CREATE + ALTER guard PRAGMA au boot) ; purge orphelins au boot et PLUS de DELETE sur created_at (fin de la purge 7j) ; route POST /api/fil/encourager : replyTo196 regex 1-40 sinon 400, INSERT avec reply_to, SELECT avec created_at + reply_to ; vueTournoiComplet.fil_msgs avec reply_to ; supprimerTournoiComplet : DELETE FROM fil_msg WHERE tournoi_id (cascade, reset démo 84 comprise) ; sw tpc-app-v287/tpc-api-v287 ; ROADMAP 196 ; SPEC 196 ; 1276 checks |  |

## 197. DELETE /api/fil/msg/:id (auteur uniquement : compte_id OU pseudo anonyme, 403 sinon, 404 inconnu, audit fil_supprime, majEtBroadcast SSE) + DELETE /api/admin/fil/msg/:id (requireAdmin + requireConfirmPin, audit fil_supprime_admin) ; vueTournoiComplet(t, compteMoi197) ajoute mine sur fil_msgs SANS exposer compte_id (etat + /api/tournois/:id) ; front : bouton 🗑 data-del-197 sur ses propres messages (mine OU ebpc_mes_msgs + ebpc_msg_pseudo), supprimerMsg197 (confirm + DELETE + render), publication mémorisée ; U194 live:false -> police normale (horodatage relatif, plus de fil-live gras rose) ; ajouterFil197 : fil de l actif seulement si en_cours, sinon fil du dernier terminé conservé sur l accueil (archive 196) ; i18n 2 libellés x4 ; sw v195 ; ROADMAP 197 ; SPEC 197 ; 1276 checks

| ✅ | 197 API : POST anonyme -> msg sans compte ; POST avec cookie compte -> msg avec compte ; /api/etat AVEC cookie -> mine=true sur SON message et mine=false sur celui de l autre, AUCUN compte_id exposé ; anonyme -> mine falsy ; DELETE id inconnu -> 404 ; mauvais pseudo -> 403 ; bon token (anonyme, 259) -> 200 ; message-compte supprimé en anonyme -> 403 ; avec le cookie compte -> 200 ; les 2 messages disparaissent de fil_msgs ; DELETE admin sans PIN -> 401, avec PIN -> 200 et le message disparaît |  |
| ✅ | 197 front + i18n (198: id: f.id sur les lignes + estMoiMsg197 au pseudo mémorisé) : bouton 🗑 data-del-197 sur ses propres lignes f* (estMoiMsg197 = mine OU ebpc_mes_msgs + ebpc_msg_pseudo), supprimerMsg197 (confirm + DELETE /api/fil/msg/:id + render), publication mémorisée dans envoyerEncouragement194 (ebpc_mes_msgs/ebpc_msg_pseudo) ; U194 live:false -> police normale des encouragements (plus de fil-live) ; ajouterFil197 aux 2 sites : fil actif seulement si en_cours, sinon fil-panneau + chargerFilDernier (fil du dernier terminé conservé) ; 2 libellés x4 dicts |  |
| ✅ | 197 serveur + docs : DELETE /api/fil/msg/:id (404, auteur compte OU pseudo, 403, DELETE, audit fil_supprime, majEtBroadcast) + DELETE /api/admin/fil/msg/:id (requireAdmin + requireConfirmPin, fil_supprime_admin) ; vueTournoiComplet(t, compteMoi197) : SELECT avec compte_id puis map -> mine SANS compte_id ; 2 sites d appel passent req.compte.id ; sw tpc-app-v287/tpc-api-v287 ; ROADMAP 197 ; SPEC 197 ; 1276 checks |  |

## 199. Lien arbitre par match (ROADMAP 6) : colonne match.ref_token (ALTER boot + token à la création dans bracket.creerMatch, 24 car base64url) ; requireAdminOuRef199 sur lancer/joueurs/table/correction/rouvrir/suspendre/forfait + GET events (403 si ref invalide, 404 match inconnu, isolation club, sinon requireAdmin) ; GET /api/match/:id/arbitre?ref= (public, le token est le secret) ; GET /api/admin/match/:id/referee (requireAdmin -> url), POST .../referee/regenerer (nouveau token, ancien invalidé, audit ref_match_regenere) ; vueMatch n expose JAMAIS ref_token ; front match.html : panneau panel-arbitre-199 si ?ref= valide (lancer/table/suspendre/forfait/correction/rouvrir via /api/admin/match/:id/...?ref=) ; admin-tournoi.html modale 24a : boutons Lien arbitre (copie) + Régénérer ; i18n 14 libellés x4 ; sw v197 ; ROADMAP 6 fait (199) + row 199 ; SPEC 199 ; 1276 checks

| ✅ | 199 API : ref_token JAMAIS exposé (ni /api/etat ni /api/tournois/:id) ; GET referee sans PIN -> 401, avec PIN -> 200 url ?ref= ; GET /api/match/:id/arbitre?ref=mauvais -> 403, bon ref -> 200 ; lancer sans PIN -> 401, ref invalide -> 403, bon ref -> 200 (en_cours) ; suspendre via ref -> 200 (pret) ; forfait via ref -> 200 (termine/forfait) ; ref d un AUTRE match -> 403 ; regénérer -> 200 token différent ; ancien ref -> 403, nouveau ref -> 200 (GET events) |  |
| ✅ | 199 front + i18n : match.html REF199 = params.get(ref) + refOk199 vérifié dans init via /api/match/:id/arbitre?ref= ; render ajoute panneauArbitre199 (panel-arbitre-199) si REF199 ; appels admin avec ?ref= (lancer/table/suspendre/forfait/correction/rouvrir) ; admin-tournoi.html modale 24a : Lien arbitre du match (GET referee + copie) + Régénérer (POST regenerer + confirmer) ; 14 libellés x4 dicts |  |
| ✅ | 199 serveur + db + docs : ALTER match.ref_token (PRAGMA guard boot) ; tokenRef199 (randomBytes 18 base64url) + refTokenMatch199 lazy ; requireAdminOuRef199 (403 ref invalide, 404, requireAdmin sinon) sur 8 routes match (lancer/joueurs/table/correction/rouvrir/suspendre/forfait/events) ; GET /api/match/:id/arbitre ; GET referee + POST regenerer (audit ref_match_regenere) ; bracket.creerMatch insère ref_token ; vueMatch sans ref_token ; sw v197 ; ROADMAP 6 fait (199) + row 199 ; SPEC 199 ; 1276 checks |  |

## 200. Fiche publique (ROADMAP 96) : compte.profil_json (ALTER boot) {club<=60, pays<=40, cuescore URL http/https <=200} ; PUT /api/compte/profil (session -> 401 sinon, 400 invalide, champs vides = tout vider, PAS d audit = donnée perso RGPD) ; /api/compte/moi expose profil ; GET /api/joueur/:id/profil PUBLIC (isolation club 404, joueur sans compte -> null, champs non vides uniquement) ; front : compte-vues.js panneau panel-profil-200 (3 inputs + save PUT) + joueur.html panel-profil-public-200 (chip club en lien si match /api/clubs, lien CueScore externe) ; RGPD : confidentialite.html + suppression avec le compte ; i18n 7 libellés x4 ; sw v198 ; ROADMAP 96 fait (200) + row 200 ; SPEC 200 ; 1276 checks

| ✅ | 200 API : PUT /api/compte/profil sans session -> 401 ; cuescore non-URL -> 400, ftp: -> 400, club 61 car -> tronqué à 60 (200) ; valide -> 200 + echo ; /api/compte/moi.profil rempli ; self-enroll puis GET /api/joueur/:id/profil -> profil public complet ; cross-club -> 404 ; joueur anonyme -> null ; id inconnu -> 404 ; champs vidés -> 200 puis profil public null ; re-rempli puis suppression du compte (admin) -> 200 puis profil public null (RGPD, parti avec le compte) |  |
| ✅ | 200 front + i18n + RGPD : compte-vues.js panneau panel-profil-200 (inputs profil-club-200/profil-pays-200/profil-cuescore-200 + bouton profil-save-200 -> PUT /api/compte/profil, profil pré-rempli depuis /api/compte/moi) ; joueur.html panel-profil-public-200 (GET /api/joueur/:id/profil, chip club en lien /?club=slug si match /api/clubs, lien CueScore target=_blank noopener) ; confidentialite.html bullet fiche publique ; 7 libellés x4 dicts |  |
| ✅ | 200 serveur + db + docs : ALTER compte.profil_json (PRAGMA guard) ; parseProfil200 + PUT /api/compte/profil (401 sans session, 400 cuescore non-URL/non-http, UPDATE profil_json, pas d audit, res profil) ; /api/compte/moi.profil ; GET /api/joueur/:id/profil (joueurDuClub 404, compte_id null -> null, champs non vides uniquement) ; sw v198 ; ROADMAP 96 fait (200) + row 200 ; SPEC 200 ; 1276 checks |  |

## 201. ELO all-time (ROADMAP 9) : compte.elo (ALTER, défaut 1200) + match.elo_json (trace, ALTER) ; syncElo200 hooké x4 (terminerMatch/corrigerScore/declarerForfait/rouvrirMatch), K=32 zero-sum, idempotent (revert elo_json avant re-apply), ELO seulement si les 2 joueurs ont un compte ; GET /api/elo public (top 50, base/k, matchs) ; session SELECT + comptePublic + /api/joueur/:id/stats exposent elo ; front : panel-elo-201 classement.html, chip ELO joueur.html, Ton ELO compte-vues ; i18n 4 x4 ; sw v199 ; ROADMAP 9 fait (201) + row 201 ; SPEC 201 ; 1276 checks

| ✅ | 201 API ELO : 4 comptes à 1200, tournoi complet joué -> somme ELO conservée (4800, zero-sum), au moins un compte a changé ; /api/elo public base 1200 k 32, top matchs >= 2 ; /api/joueur/:id/stats expose elo ; correction finale même gagnant -> 200 et ELO strictement inchangés (idempotent) ; rouvrir finale -> 200, somme conservée, seuls les 2 comptes de la finale ont bougé (±16) = revert exact |  |
| ✅ | 201 front + i18n : classement.html panneau panel-elo-201 (GET /api/elo, table #/joueur/ELO/matchs/club, top 20) ; joueur.html chip ELO sur la fiche si elo != null ; compte-vues.js ligne Ton ELO dans panel-profil-200 ; 4 libellés x4 dicts |  |
| ✅ | 201 serveur + db + docs : ALTER compte.elo (défaut 1200) + match.elo_json ; syncElo200 (K=32, revert elo_json puis apply si termine/forfait + gagnant et 2 comptes, zero-sum, elo_json stocké) hooké x4 (terminerMatch/corrigerScore/rouvrirMatch/declarerForfait) + exporté ; session SELECT c.elo + comptePublic.elo ; GET /api/elo (top 50, base/k) ; stats joueur -> elo ; sw v199 ; ROADMAP 9 fait (201) + row 201 ; SPEC 201 ; 1276 checks |  |

## 202. ELO optionnel par tournoi (ROADMAP 101) : tournoi.rating_officiel / rating_min (ALTER, défauts 1 / 0) ; verifRatingMin202 (409 si anonyme ou ELO < min) sur /api/joueur et /api/tournoi/inscrire ; syncElo200 ignore un tournoi rating_officiel = 0 (revert conservé) ; seeding auto par ELO au tirage si tetes_de_serie et pas de slots manuels 117 ; POST/PUT tournoi acceptent les 2 champs (verrouillés en_cours) ; front cases rating-off / rating-min x2 + édition + badges liste 128 ; i18n 4 x4 ; sw v200 ; ROADMAP 101 fait (202) + row 202 ; SPEC 202 ; 1276 checks

| ✅ | 202 API rating restreint + amical : POST tournoi rating_min=1300 -> anon /api/joueur 409 (compte requis) + compte ELO 1200 -> /api/tournoi/inscrire 409 ; rating_min=1200 -> 201 ; flags rating_officiel / rating_min exposés dans /api/etat ; tournoi rating_officiel=0 -> match joué et terminé, ELO des 2 comptes inchangé (1200) |  |
| ✅ | 202 API seeding ELO : duel entre 2 comptes -> ELO différenciés (±16, 1216/1184) ; tirage avec tetes_de_serie sur 4 payés sans slots manuels -> N = min(8, max(2, 4/2)) = 2 graines, le meilleur ELO a tete_de_serie 1, le plus faible NULL |  |
| ✅ | 202 front + i18n + serveur + db + docs : ALTER tournoi.rating_officiel (défaut 1) + rating_min (défaut 0) ; verifRatingMin202 exportée + skip rating_officiel=0 dans syncElo200 (après le revert) ; POST tournoi x2 + PUT (champs verrouillés en_cours) + actifs /api/etat + seeding_elo202 au tirage + check anon /api/joueur ; inscrire compte 409 ; admin-tournoi.html cases rating-off/rating-min x2 formulaires + edit-rating-off/edit-rating-min + PUT majInfos ; index.html badges liste 128 x2 ; 4 libellés x4 dicts ; sw v200 ; ROADMAP 101 fait (202) + row 202 ; SPEC 202 ; 1276 checks |  |

## 203. RSVP (ROADMAP 102) : joueur.rsvp + tournoi.rappel_veille_envoye (ALTER) ; POST /api/tournoi/rsvp (compte via son joueur ou anonyme via pseudo ; 400 invalide, 404 non inscrit, 409 tournoi lance) + POST /api/admin/joueur/:id/rsvp ; rsvp expose dans /api/etat ; scan 5 min + POST /api/admin/tournoi/rappel-veille -> notifierRsvpVeille203 aux inscrits compte et rsvp != absent des tournois a moins de 24h, flag pose, audit rappel_veille ; front boutons + bilan + select fiche joueur ; i18n 8 x4 ; sw v201 ; ROADMAP 102 fait (203) + row 203 ; SPEC 203 ; 1276 checks

| ✅ | 203 API RSVP : POST /api/tournoi/rsvp rsvp=oui -> 400 ; compte inscrit -> 200 rsvp=participe expose dans /api/etat ; anonyme via pseudo -> 200 rsvp=absent ; pseudo inconnu -> 404 ; compte non inscrit -> 404 ; admin /api/admin/joueur/:id/rsvp -> 200 (etat a jour) ; tournoi lance -> 409 |  |
| ✅ | 203 API rappel veille : POST /api/admin/tournoi/rappel-veille -> 200, tournoi a +2h traite (traites contient son id), cibles >= 1 (inscrits compte et rsvp != absent ; exclusion absent/anonyme verifiee en statique sur la requete SQL), flag rappel_veille_envoye = 1 dans /api/etat ; 2e appel -> plus dans traites, cibles 0 (flag one-shot) ; tournoi a +48h jamais traite |  |
| ✅ | 203 front + i18n + serveur + push + db + docs : ALTER joueur.rsvp + tournoi.rappel_veille_envoye ; routes POST /api/tournoi/rsvp + /api/admin/joueur/:id/rsvp + /api/admin/tournoi/rappel-veille + async verifierRappelsVeille203 + scan 5 min + rsvp dans le SELECT joueurs ; notifierRsvpVeille203 exportee (5 langues, tag rappel-veille-) ; index.html fonction rsvp203 + boutons participe/absent + etat RSVP sur la carte ; admin-tournoi.html bilan des reponses + select rsvp203 fiche joueur + marque ❌ sur les chips ; 8 libelles x4 dicts ; sw v201 ; ROADMAP 102 fait (203) + row 203 ; SPEC 203 ; 1276 checks |  |

## 204. Préinscription a valider + liste d attente (ROADMAP #8/#131) : tournoi.validation_requise (ALTER, défaut 0) + rebuild joueur (CHECK élargi demande/liste_attente) ; anon /api/joueur et compte /api/tournoi/inscrire -> statut demande (validation_requise) ou liste_attente (tableau plein, plus de 409) ; POST /api/admin/joueur/:id/valider (demande -> en_attente ou liste_attente si plein, 409 sinon, push notifierStatutInscription204) ; promouvoirListeAttente204 hooké après DELETE admin joueur et self-desinscription (promotion auto + push + audit promotion_liste_attente) ; count places = hors demande/liste_attente ; front : case valreq x2 formulaires + édition, bilan demandes/file, chips ⏳/📋, fiche Valider/Refuser, index statut demande/file + compteur ; i18n 7 x4 ; sw v202 ; ROADMAP 8+131 fait (204) + row 204 ; SPEC 204 ; 1276 checks

| ✅ | 204 API validation : POST tournoi validation_requise=true -> flag 1 dans /api/etat ; compte inscrire -> 201 statut demande ; anon -> statut demande ; admin direct -> en_attente ; POST valider -> 200 statut en_attente (etat a jour), 2e valider -> 409 ; PUT validation_requise=false -> 200 |  |
| ✅ | 204 API liste d attente : taille 16 remplie (16 admin) -> 17e admin 409 ; anon 17e/18e -> 200 statut liste_attente (plus de 409 Tableau complet) ; DELETE une place -> promotion auto du 1er de la file (Att204a -> en_attente, Att204b reste liste_attente) |  |
| ✅ | 204 front + i18n + serveur + push + db + docs : ALTER tournoi.validation_requise + rebuild joueur_mig_204 (CHECK avec demande/liste_attente) ; count places hors demande/liste_attente x2 ; anon INSERT avec statut ; route valider + promotion apres DELETE admin + self-desinscrire ; inscrire statut demande/liste_attente ; promouvoirListeAttente204 exportee (matchs) + notifierStatutInscription204 exportee (push, 5 langues, tag statut-insc-) ; admin-tournoi.html case valreq x2 + edit-valreq + bodies + bilan demandes/file + chips + fiche Valider/Refuser ; index.html statut demande/file + compteur places ; 7 libelles x4 ; sw v202 ; ROADMAP 8 et 131 fait (204) (x3 avec la row 204 elle-meme) + row 204 ; SPEC 204 ; 1276 checks |  |

## 205. Signalements (ROADMAP 135) : table signalement (statut ouvert/resolu/rejete, commentaire, traite_at/traite_par) + index + purge orphelins + cascade suppression tournoi ; POST /api/signalement (anti-flood 3/10min/IP, motif 200 max, cible match_id ou joueur_id scopée club, auteur compte ou pseudo, 400/404/429, audit signalement_cree, push admins 5 langues) ; GET /api/admin/signalements (401 sans PIN, liste 50 avec cible) ; POST /api/admin/signalement/:id/traiter (resolu/rejete/ouvert + commentaire, audit signalement_traite, push notifierSignalementTraite205 à l auteur si compte) ; front : signalerCible205 (common.js) + boutons 🚩 match.html/joueur.html, panneau panel-signalements-205 admin-tournoi.html (Résoudre/Rejeter + commentaire) ; i18n 14 x4 ; sw v203 ; ROADMAP 135 fait (205) + row 205 ; SPEC 205 ; 1276 checks

| ✅ | 205 API signalements : POST /api/signalement match_id -> 201 x3 puis 429 (anti-flood 3/10min/IP) ; joueur_id -> 201 ; motif vide -> 400 ; match inconnu -> 404 ; sans cible -> 400 ; GET admin sans PIN -> 401, avec PIN -> 200 (liste avec cible match/joueur) ; traiter resolu+commentaire -> 200, statut bidon -> 400, id inconnu -> 404 ; reliste : statut resolu + commentaire + traite_at renseignés |  |
| ✅ | 205 front + i18n : common.js signalerCible205 (prompt motif + pseudo mémo ebpc_msg_pseudo, POST /api/signalement match_id/joueur_id, alert envoyé) ; match.html bouton 🚩 signalerCible205('match', m.id) ; joueur.html bouton 🚩 signalerCible205('joueur', id) ; admin-tournoi.html panel-signalements-205 + chargerSignalements205 + traiterSignalement205 (Résoudre/Rejeter + commentaire -> POST traiter) ; 14 libellés x4 dicts |  |
| ✅ | 205 serveur + push + db + docs : CREATE TABLE signalement (CHECK ouvert/resolu/rejete) + idx_signalement_club_205 + purge orphelins + DELETE cascade dans supprimerTournoiComplet ; sigRate205 + POST /api/signalement (429, motif 200, 400, matchDuClub/joueurDuClub 404, audit signalement_cree, envoyerAdminsClub 5 langues) ; GET /api/admin/signalements + POST /api/admin/signalement/:id/traiter (statut, commentaire 300, traite_at/traite_par, audit signalement_traite, notifierSignalementTraite205) ; push.js notifierSignalementTraite205 exportée (5 langues, tag signalement-traite-) ; sw v203 ; ROADMAP 135 fait (205) + row 205 ; SPEC 205 ; 1276 checks |  |

## 206. Chat live modéré (ROADMAP 35) : tables chat_msg + chat_ban (purge orphelins/expirees, cascade tournoi) ; POST /api/chat (anti-flood 10/10min/IP 429, 400 vide/>280/sans pseudo, tournoi cible ou actif 409, ban actif 403, audit chat_msg, 201) ; chat_msgs dans vueTournoiComplet (mine sans compte_id) ; DELETE /api/chat/msg/:id auteur 403/404 + DELETE admin chat/msg (requireConfirmPin) ; GET /api/admin/chat (messages 50 + bans actifs) ; POST /api/admin/chat/ban (duree 1..10080, raison 200, upsert, audit chat_ban) + DELETE ban (chat_unban) ; front : panel-chat-206 index (composer + liste + 🗑 auteur/admin + 🔇 admin, brouillon SSE) + panneau modération admin-tournoi ; i18n 12 x4 ; sw v204 ; ROADMAP 35 fait (206) + row 206 ; SPEC 206 ; 1276 checks

| ✅ | 206 API chat : POST /api/chat compte -> 201, anon+pseudo -> 201 ; vide -> 400, >280 -> 400, sans pseudo -> 400 ; 11e message rapide meme IP -> 429 ; etat.chat_msgs avec mine (cookie) et SANS compte_id ; DELETE autre pseudo -> 403, auteur avec token (259) -> 200, inconnu -> 404 ; ban admin -> 200 puis chat banni -> 403 ; GET /api/admin/chat -> bans actifs ; unban -> 200 puis chat -> 201 ; DELETE admin du message d un compte -> 200 et il a disparu de etat |  |
| ✅ | 206 front + i18n : index.html panel-chat-206 + ajouterChat206 aux 2 sites du fil + envoyerChat206/supprimerChat206/supprimerChatAdmin206/bannirChat206 + brouillon __chatBrouillon206 + boutons 🗑 auteur et 🗑/🔇 admin ; admin-tournoi.html panel-chat-206-admin + chargerChatAdmin206 (liste messages + bans + Lever le bannissement + ban avec durée/raison) ; 12 libellés x4 dicts |  |
| ✅ | 206 serveur + db + docs : CREATE TABLE chat_msg + chat_ban + index + purge orphelins (chat_msg) et expirés (chat_ban) + DELETE cascade tournoi ; chat_msgs dans vueTournoiComplet (mine, sans compte_id) ; chatRate206 + POST /api/chat (429/400/409/403 ban, audit chat_msg) ; DELETE /api/chat/msg/:id (403/404, chat_supprime) + DELETE admin (chat_supprime_admin) ; GET /api/admin/chat ; POST ban (upsert, audit chat_ban) + DELETE ban (chat_unban) ; sw v204 ; ROADMAP 35 fait (206) + row 206 ; SPEC 206 ; 1276 checks |  |

## 207. Fix bouton ⚙️ Gérer de la table de marque (ROADMAP bug 199) : openGestion24a imbriquée dans renderTournoi(t) appelait t('…') avec t = objet tournoi -> TypeError à la construction de la modale (libellés 199 évalués tout de suite) ; fix globalThis.t(...) aux 7 sites + clé i18n courte ajoutée x4 + vm qui rejoue le vrai openGestion24a avec t masqué et clique Lien arbitre ; sw v205 ; ROADMAP row 207 ; SPEC 207 ; 1276 checks

| ✅ | 207-A statique : renderTournoi + openGestion24a extraits d admin-tournoi.html ; AUCUN appel bare t( (regex lookbehind) dans tout le corps de renderTournoi (openGestion24a comprise) ; 7 globalThis.t( dans openGestion24a dont Lien arbitre du match + Régénérer le lien arbitre |  |
| ✅ | 207-B vm : le vrai openGestion24a rejoué dans un bac à sable avec t masqué par l objet tournoi (comme dans renderTournoi) ouvre la modale sans exception (overlay appendé au body) puis le clic sur « Lien arbitre du match » ne plante pas (adminApi stub, globalThis.t i18n dispo) — aurait levé « t is not a function » avant le fix |  |
| ✅ | 207-C sw + i18n + docs : sw.js tpc-app-v287 / tpc-api-v287 ; 5 libellés lien arbitre x4 dicts (clé courte Régénérer le lien arbitre ajoutée) ; ROADMAP row 207 + ✅ fait (207) ; SPEC **207** ; 1276 checks |  |

## 208. Modale ⚙️ Gérer (match en cours) : le bloc score rapide +/- passe d une seule ligne flex-wrap (illisible sur mobile) à UNE LIGNE PAR JOUEUR (flex-direction:column, pseudo tronqué ellipsis, boutons − score + à droite) ; refs lblS1/lblS2/btnM1/btnM2 conservées (rafraichissement live 108 intact) ; vm rejoue openGestion24a et clique +1 -> correction envoyée avec le nouveau score ; sw v206 ; ROADMAP row 208 ; SPEC 208 ; 1276 checks

| ✅ | 208-A statique : openGestion24a extrait ; zone score en colonne (display:flex;flex-direction:column) ; exactement 2 lignes joueur avec pseudo tronqué (flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap x2) ; l ancienne ligne unique (flex-wrap + séparateur margin:0 6px) disparue ; refs btnM1/btnM2/lblS1/lblS2 conservées pour ajuster 108 |  |
| ✅ | 208-B vm : openGestion24a rejoué (t masqué) ouvre la modale ; la zone score contient exactement 2 lignes (1 par joueur, pseudo en premier enfant : Alice / Bob) ; clic sur + du joueur 1 -> POST /api/admin/match/10/correction avec score1=2 score2=0 et lblS1 rafraîchi à 2, sans exception |  |
| ✅ | 208-C sw + docs : sw.js tpc-app-v287 / tpc-api-v287 ; ROADMAP row 208 + ✅ fait (208) ; SPEC **208** ; 1276 checks |  |

## 209. matchCard gagne l opt adminEdit (defaut true) : adminEdit:false sur accueil (En direct), page tournoi, suivi.html x2 et mes matchs (compte-vues.js) -> clic = /match.html comme tout le monde, plus de modale openMatchEditor ni de title éditer ; table de marque (admin-tournoi.html) et tableau.html gardent la modale ; handler des noeuds renderBracket aussi garde ; vm 209-B rejoue matchCard avec estAdmin110()=true ; sw v207 ; ROADMAP row 209 ; SPEC 209 ; 1276 checks

| ✅ | 209-A statique : common.js 5 gardes opts.adminEdit !== false (matchCard handler + 2 titles + compteMoi110 + renderBracket handler + node title) ; adminEdit:false posé sur index.html x1, tournoi.html x1, suivi.html x2, compte-vues.js x1 ; admin-tournoi.html et tableau.html INCHANGES (matchCard(m, { t }) / matchCard(m, { sans adminEdit, aucune modale desactivee) |  |
| ✅ | 209-B vm : matchCard rejoué avec estAdmin110()=true et openMatchEditor dispo — card { adminEdit:false } : clic -> location.href = /match.html?id=10, AUCUNE modale (admin joueur navigue comme tout le monde) ; card par defaut {} : clic -> modale ouverte, pas de navigation ; aucune exception |  |
| ✅ | 209-C sw + docs : sw.js tpc-app-v287 / tpc-api-v287 ; ROADMAP row 209 + ✅ fait (209) ; SPEC **209** ; 1276 checks |  |

## 210. Page dispo dédiée : /dispos.html regroupe publish+liste club (190), liste plateforme (191) et géo (192) ; index.html ne les rend plus (ni panneauDispos190 dans init/SSE, ni zone dispos-geo-192 dans afficherGeo165) ; encart-lien 🎯 sur compte.html ; /dispos.html ajouté au SHELL_175 du SW ; checks 190-193 front repointés sur dispos.html + négatifs sur index.html ; vm 210-B rejoue la page (listes rendues, clic Accepter -> POST /api/dispo/:id/accept avec X-Club, 🗑 sur sa propre annonce) ; i18n 1 libellé x4 ; sw v208 ; ROADMAP row 210 ; SPEC 210 ; 1276 checks

| ✅ | 210-A statique : dispos.html existe avec nav('dispos'), panneauDispos190 + panel-dispos-190 + dispo-debut-190/dispo-fin-190/dispo-msg-190, panel-dispos-191 + liste-dispos-191 + chargerDispos191 + accepterDispo191 (X-Club) + supprimerDispo193 + rafraichirDispos193, panel-geo-dispos-210 + btnLoc165 + selRayon165 + dispos-geo-192 + chargerDisposGeo192 ; index.html ne contient PLUS aucun de ces panneaux/fonctions ; compte.html a le lien href /dispos.html ; sw.js SHELL_175 contient /dispos.html ; joueurs.html garde son panneau 191-joueurs |  |
| ✅ | 210-B vm : la page /dispos.html rejouée en bac à sable rend les 3 panneaux (panel-dispos-190 avec 1 annonce club, panel-dispos-191 avec 2 annonces plateforme, panel-geo-dispos-210) ; clic sur « Accepter de jouer » (data-accept-191=7) -> POST /api/dispo/7/accept avec header X-Club dmo ; l annonce à moi (id 8, ebpc_mes_dispos) a son bouton 🗑 data-del-193 ; aucune exception |  |
| ✅ | 210-C sw + i18n + docs : sw.js tpc-app-v287 / tpc-api-v287 + /dispos.html dans SHELL_175 ; libellé « Publie ta dispo... » x4 dicts ; ROADMAP row 210 + ✅ fait (210) ; SPEC **210** ; 1276 checks |  |

## 211. Fix headers perdus (X-Club) dans api()/adminApi()/adminCall() quand opts.headers present : ...opts passe AVANT headers: et les headers sont fusionnes (base + clubHeaders()/adminHeaders() + opts.headers, opts prioritaire) ; apiHorsLigne (X-HL-Id) envoie donc bien X-Club ; regression API sur club non défaut (bande 200 propre club / 404 autre club / 404 sans club) + vm du merge de headers ; sw v209 ; ROADMAP row 211 ; SPEC 211 ; 1276 checks

| ✅ | 211-A statique : api() (common.js) a ...opts avant headers: avec merge (Content-Type + X-Lang + clubHeaders() + opts.headers) et l ancien ordre a disparu ; adminApi() (admin-common.js) = { ...opts, headers: { ...adminHeaders(), ...(opts.headers||{}) } } ; adminCall() (common.js) idem avec X-Admin-Pin ; apiHorsLigne garde opts2 avec X-HL-Id fusionné |  |
| ✅ | 211-B API : POST /api/match/:id/bande sur tournoi du club NON défaut c211 -> 200 avec X-Club c211 ; 404 « Match introuvable » avec X-Club ebpc (autre club) ou SANS X-Club (isolation club intacte — c est ce 404 que voyait le front avant le fix, apiHorsLigne perdait X-Club via ...opts après headers:) |  |
| ✅ | 211-C vm + docs : api() rejouée avec opts.headers (X-HL-Id, comme apiHorsLigne) conserve X-Club dmo + Content-Type + X-Lang ; un X-Club explicite dans opts.headers reste prioritaire (override) ; sw v209 ; ROADMAP row 211 + ✅ fait (211) ; SPEC **211** ; 1276 checks |  |

## 212. joueurs.html : le panneau dispos panel-dispos-191-joueurs gagne un bouton-lien 🙋 « Je suis dispo aussi » -> /dispos.html dans l en-tête (à côté de Rafraîchir) + dans l état vide ; libellé i18n x4 ; vm rejoue la page (lien présent, annonce rendue, data-accept-191j) ; sw v210 ; ROADMAP row 212 ; SPEC 212 ; 1276 checks

| ✅ | 212-A statique : joueurs.html — 2 liens href /dispos.html dans le panneau panel-dispos-191-joueurs (en-tête à côté de Rafraîchir + état vide « Aucun joueur disponible ») avec le libellé « Je suis dispo aussi » ; libellé x4 dicts ; compte.html garde son lien /dispos.html ; dispos.html garde le formulaire de publication (dispo-debut-190) |  |
| ✅ | 212-B vm : joueurs.html rejouée en bac à sable — le panneau panel-dispos-191-joueurs contient le lien <a href="/dispos.html"> « Je suis dispo aussi » ; l annonce fixture (Zed212) est rendue avec son bouton data-accept-191j=9 |  |
| ✅ | 212-C sw + docs : sw.js tpc-app-v287 / tpc-api-v287 ; ROADMAP row 212 + ✅ fait (212) ; SPEC **212** ; 1276 checks |  |

## 213. Doc à jour : README (marque The Pool Corner, features 190-212, table des pages incl /dispos.html, env GEOCODE_PROVIDER, archi, tests 1276 checks) ; GUIDE_UTILISATEUR (dispos /dispos.html, chat live, RSVP, préinscription/file, signalements, ELO, encouragements, note 209) ; GUIDE_ADMIN (champs 202/204, RSVP+file 203/204, modale Gérer 208 + liens arbitre 199 + note 209, panneaux 205/206) ; GUIDE_DEPLOY (compteur batterie, routine recharge 2x apres bump SW, snapshot volume au go prod) ; SPEC (flux staging->main, multi-tournois/multi-club, inscriptions 203/204) ; aide.html in-app ; 3 checks de cohérence (plus de « un seul tournoi actif »/« batterie 316 »/« 203 checks », compteurs 871, toutes les pages du SHELL_175 citées dans le README) ; sw v211 ; ROADMAP row 213 ; 1276 checks

| ✅ | 213-A doc contenu : README = marque The Pool Corner + plus de « Un seul tournoi actif » + multi-tournois/multi-club + features 190-212 (dispos.html, chat, RSVP, file attente, signalements, ELO, arbitre 199, admin-joueur 209) + pages /joueurs.html /dispos.html /classement.html + env GEOCODE_PROVIDER + archi tables à jour ; GUIDE_UTILISATEUR sections dispo/chat/RSVP/file/signaler/ELO + note 209 ; GUIDE_ADMIN champs 202/204 + RSVP/file + modale « une ligne par joueur » + liens arbitre 199 + panneaux 205/206 ; GUIDE_DEPLOY sans « batterie 316 » + routine recharge 2x + snapshot go prod ; SPEC sans « push directs sur main » ni « Un seul tournoi actif » ; aide.html avec /dispos.html + Chat + Signaler |  |
| ✅ | 213-B compteurs + versions + rows : plus aucun ancien compteur 868 accolé à « checks » dans batterie/ROADMAP/SPEC/rapport ; « 1276 checks » présent dans chacun ; sw.js tpc-app-v287 / tpc-api-v287 et batterie idem ; ROADMAP row 213 + ✅ fait (213) ; SPEC **213** |  |
| ✅ | 213-C cohérence README <-> SW : toutes les pages .html du SHELL_175 du service worker sont citées (entre backticks) dans la table des pages du README ; README sans « 203 checks » ; GUIDE_ADMIN sans « 203 checks » |  |

## 214. Liens club des annonces dispo (dispos.html x2, joueurs.html) en target=_blank rel=noopener + « ↗ » : le club s ouvre dans un nouvel onglet, on reste sur la page plateforme ; hub index.html : autocomplétion « Nom du club » (rech-club-214) dès 2 lettres sur clubsGeo165 (nom+adresse, max 8, étoile favori cliquable), « Aucun club trouvé » sinon ; la ville/adresse reste un champ libre (admin-apparence pref-adresse = input libre, pas de select/datalist) ; i18n 2 libellés x4 ; vm 214-B rejoue joueurs.html (lien club en _blank) ; sw v212 ; ROADMAP row 214 ; SPEC 214 ; 1276 checks

| ✅ | 214-A statique : 3 liens club des lignes dispo avec target=_blank + rel=noopener + title « Voir le club (nouvel onglet) » + « ↗ » (dispos.html x2 : liste 191 + géo 192 ; joueurs.html x1) ; index.html : input rech-club-214 + zone res-rech-club-214 + filtre clubsGeo165 des 2 lettres (q214.length < 2) max 8 (slice(0, 8)) + « Aucun club trouvé » + étoile data-fav172 ; admin-apparence.html : pref-adresse reste un input libre (pas de datalist/select) ; i18n 2 libellés x4 |  |
| ✅ | 214-B vm : joueurs.html rejouée — la ligne dispo rendue a son lien club avec href /?club=dmo ET target=_blank + rel=noopener (nouvel onglet, on reste sur la page) ; bouton Accepter présent |  |
| ✅ | 214-C sw + docs : sw.js tpc-app-v287 / tpc-api-v287 ; ROADMAP row 214 + ✅ fait (214) ; SPEC **214** ; 1276 checks |  |

## 215. pageSansClub20a (common.js) : /dispos.html ajouté à PAGES_HUB20a + cas « toujours plateforme » (miroir de /joueurs.html) -> l intercepteur de liens 17s n injecte plus ?club= sur cette page et aucun thème/badge de club ne s y applique, même avec un club mémorisé ; les appels API continuent d envoyer X-Club (clubHeaders inchangé) donc le panneau club 190 publie bien dans le club courant ; vm 215-B rejoue pageSansClub20a sur une matrice (dispos.html avec/sans ?club= et club mémorisé = true ; match.html avec club mémorisé = false inchangé ; hub / = true) ; sw v213 ; ROADMAP row 215 ; SPEC 215 ; 1276 checks

| ✅ | 215-A statique : PAGES_HUB20a contient /dispos.html + ligne « pathname === /dispos.html » return true (toujours plateforme) ; le lien 🙋 de joueurs.html et 🎯 de compte.html pointent toujours sur /dispos.html (pas de ?club= codé en dur) |  |
| ✅ | 215-B vm : pageSansClub20a rejouée sur matrice — /dispos.html = true (plateforme) SANS ?club= même avec ebpc_club=dmo mémorisé, et AUSSI avec ?club=dmo (miroir de joueurs.html) ; /match.html avec club mémorisé = false (comportement club inchangé) ; hub / sans club = true, /?club=dmo = false |  |
| ✅ | 215-C sw + docs : sw.js tpc-app-v287 / tpc-api-v287 ; ROADMAP row 215 + ✅ fait (215) ; SPEC **215** ; 1276 checks |  |

## 216. Défi depuis /joueurs.html (bouton ⚔️ + modale race-to 3/5/7, POST /api/defi compte requis, anti-flood 5/10min, 409 doublon/match en cours) ; cible accepte -> match créé dans le tournoi amical plateforme (statut amical, lazy, rating_officiel=0, inscriptions clôturées) en etat en_cours avec tirage à la bande sur la card ; /api/etat expose amical à part (jamais actif/historique/actifs) ; match hors stats (stats-joueurs, joueur stats, h2h), hors ELO (syncElo200 + verifierFinTournoi guards), tournoi amical jamais terminé ; annulation: DELETE /api/defi/:id (créateur, en_attente) + POST /api/match/:id/annuler216 (joueur/admin, même joué 217) ; push notifierDefiRecu216/notifierDefiStatut216 ; front: chip ⚔️ matchCard, monMatch fallback amical, En direct inclut amical, panneau Défis sur mes-matchs ; vm 216-C rejoue joueurs.html (bouton ⚔️ -> modale -> POST sans X-Club (plateforme) + manches) ; nbSend116 14->16 ; sw v214 ; ROADMAP row 216 ; SPEC 216 ; 1276 checks

| ✅ | 216-A statique : db.js (table defi + idx_defi_club_216 + purge orphelins + tournoi_mig_216 + CHECK statut avec amical) ; matchs.js (guards amical dans verifierFinTournoi et syncElo200) ; server.js (tournoiAmical216/createurJoueur216/vueAmical216/defiParId217 + 5 routes + defiRate216 + amical dans etatGlobal + vueMatch.amical + 6x statut <> amical dans stats/h2h) ; push.js (notifierDefiRecu216 + notifierDefiStatut216 + export tail) ; front (chip ⚔️ matchCard, monMatch fallback amical, En direct amical, bouton data-defier-216 + modaleDefi216 + envoyerDefi216, panneauDefis216 compte-vues) ; i18n 16 libellés x4 |  |
| ✅ | 216-B API : cycle défi complet — POST /api/defi 200 (en_attente, manches 5) / doublon 409 / anonyme 401 ; GET /api/defis (cible voit le reçu) ; accepter 403 par le créateur, 200 par la cible -> match amical en_cours manches 5 amical=true ; /api/etat.amical exposé, actif/historique/actifs non pollués ; bande 200 ; 5 manches -> match termine, tournoi amical reste « amical » (jamais terminé) ; stats joueur joues=0, ELO 1200, stats-joueurs 200 sans le match ; annuler216 200 (match supprimé + défi annulé), supprimable même joué (217) ; DELETE défi en attente 200 / déjà traité 409 ; refuser 200 |  |
| ✅ | 216-C vm : joueurs.html?q=bo rejouée — le résultat Bob216 (club dmo) a le bouton data-defier-216=42 ; clic -> modale avec select defi-manches-216 (3/5/7) ; « Défier » avec 5 -> POST /api/defi, sans X-Club (plateforme 217), body { joueur_id: 42, manches: 5 } ; aucune exception |  |
| ✅ | 216-D sw + push + docs : sw v214 ; nbSend116 = 16 (2 nouveaux notificateurs defi) ; export tail notifierDefiStatut216 }; ; ROADMAP row 216 + ✅ fait (216) ; SPEC **216** ; 1276 checks |  |

## 217. Matchs amicaux au niveau PLATEFORME + suppression même joué + lien compte — defi.club_id nullable (defi_mig_217, club_id NULL) + tournoi amical club_id NULL (UPDATE au boot) ; routes defi sans filtre club (defiParId217, lookup joueur par id, INSERT club_id NULL, 409 sur les lignes plateforme des 2 comptes) ; GET /api/defis sans club_id ; etat.amical = vueAmical216() plateforme, visible depuis tous les clubs ; matchDuClub élargi (OR t.statut = amical) ; annuler216 SANS garde 0-0 (suppression même joué, 403 si tournoi non amical) ; push notifs defi en plateforme (WHERE s.compte_id = ? seul) ; front : compte.html carte ⚔️ -> /mes-matchs.html, joueurs.html POST /api/defi sans X-Club ; i18n 2x4 ; sw v215 ; ROADMAP row 217 ; SPEC 217 ; 1276 checks

| ✅ | 217-A statique : db.js (defi club_id nullable + defi_mig_217 + UPDATE tournoi SET club_id = NULL WHERE statut = amical) ; server.js (tournoiAmical216() club_id IS NULL + VALUES NULL, createurJoueur216(compte), vueAmical216() plateforme, defiParId217, etat amical: vueAmical216(), matchDuClub OR t.statut = amical, POST /api/defi lookup joueur sans club + INSERT club_id NULL + 409 sur cibleP217, GET /api/defis sans club_id, push defi en null, annuler216 sans garde score) ; push.js (2 notificateurs defi en WHERE s.compte_id = ? seul) ; front (compte.html carte ⚔️ href /mes-matchs.html, joueurs.html POST /api/defi sans headers X-Club) ; i18n 2 libellés x4 |  |
| ✅ | 217-B API : défi cross-club plateforme — POST /api/defi SANS X-Club (contexte club défaut) vers joueur du club c217 -> 200 ; recus vu par la cible avec X-Club c217 ; accepter -> match amical=true ; etat.amical identique depuis le club défaut ET c217 (plateforme, jamais actif) ; bande/manches depuis c217 -> 200 (matchDuClub élargi) ; 3 manches -> terminé ; annuler216 sur le match JOUÉ -> 200, match supprimé, défi annulé ; annuler216 sur match de tournoi normal -> 403 |  |
| ✅ | 217-C vm : compte.html rejouée (compte connecté) — entrée ⚔️ Défis (panneauDefis216, opts.entree en 218) rendue dans main avec le défi reçu #5 et son bouton accepter ; aucune exception |  |
| ✅ | 217-D sw + docs : sw v215 ; nbSend116 = 16 (inchangé) ; ROADMAP row 217 + ✅ fait (217) ; SPEC **217** ; 1276 checks |  |

## 218. Entrée « Défis » dans le compte plateforme + matchs amicaux visibles partout en compte — compte.html charge compte-vues.js et rend panneauDefis216(main, { entree: true }) (état vide + lien /joueurs.html) à la place du simple lien 217 ; /api/compte/moi/matchs inclut les matchs amicaux plateforme ((t.club_id = ? OR t.statut = amical)) même avec un X-Club autre ; « En direct » (index.html) n affiche les matchs amicaux que sur le hub (pageSansClub20a()), plus dans les pages club ; i18n 2x4 ; sw v216 ; ROADMAP row 218 ; SPEC 218 ; 1276 checks

| ✅ | 218-A statique : compte.html inclut compte-vues.js + panneauDefis216(main, { entree: true }) ; compte-vues.js panneauDefis216(main, opts = {}) + garde !opts.entree + état vide (t(Aucun défi...) + lien /joueurs.html) ; comptes.js /api/compte/moi/matchs WHERE (t.club_id = ? OR t.statut = amical) ; index.html enCours gate pageSansClub20a() ? amical : [] ; i18n 2 libellés x4 |  |
| ✅ | 218-B vm : compte.html rejouée avec AUCUN défi — l entrée ⚔️ Défis (panel-defis-216) est quand même rendue (opts.entree) avec l état vide « Aucun défi pour l’instant. » et le lien /joueurs.html ; aucune exception |  |
| ✅ | 218-C API : défi plateforme -> match amical ; GET /api/compte/moi/matchs avec le cookie du joueur : le match amical (tournoi club_id NULL) y figure AUSSI avec X-Club=c217 (autre club) et sans X-Club — mes matchs = plateforme pour les amicaux |  |
| ✅ | 218-D sw + docs : sw v216 ; nbSend116 = 16 (inchangé) ; ROADMAP row 218 + ✅ fait (218) ; SPEC **218** ; 1276 checks |  |

## 219. Pages compte toujours plateforme + entrée Défis uniquement sur compte.html — pageSansClub20a() renvoie true en dur pour /compte.html, /parametres.html, /amis.html, /mes-matchs.html même avec ?club= (miroir de /dispos.html 215) : plus de thème club ni de ?club= propagé depuis ces pages ; vueMesMatchs (mes-matchs.html) n appelle plus panneauDefis216 — l entrée ⚔️ Défis n existe que sur compte.html (218) ; SHELL_175 contient /compte-vues.js ; sw v217 ; ROADMAP row 219 ; SPEC 219 ; 1276 checks

| ✅ | 219-A statique (maj 278) : le hardcode 219 « pages compte toujours plateforme même avec ?club= » est SUPPRIMÉ, remplacé par le commentaire 278 (les pages compte suivent ?club=) ; vueMesMatchs n appelle plus panneauDefis216 ; compte.html garde panneauDefis216(main, { entree: true }) ; SHELL_175 contient /compte-vues.js |  |
| ✅ | 219-B vm (maj 278) : pageSansClub20a — /compte.html, /mes-matchs.html, /parametres.html AVEC ?club=dmo = false (pages CLUB désormais, liens conservent le club) ; sans ?club= = true (plateforme) ; /match.html et /?club=dmo restent false ; /dispos.html reste true |  |
| ✅ | 219-C vm : mes-matchs.html rejouée (vueMesMatchs) avec un défi en fixture (/api/defis) — AUCUN panel-defis-216 rendu dans Mes matchs (l entrée ⚔️ Défis a quitté cette page, elle est sur compte.html) ; panneau « Mes matchs » présent ; aucune exception |  |
| ✅ | 219-D sw + docs : sw v217 ; nbSend116 = 16 (inchangé) ; ROADMAP row 219 + ✅ fait (219) ; SPEC **219** ; 1276 checks |  |

## 220. Entrée menu « ⚔️ Défis » partout — nav() : lien /compte.html#panel-defis-216 dans le menu principal (compte connecté) ET dans le burger Compte (même sur le hub) ; compte.html : ancre #panel-defis-216 -> scrollIntoView direct sur le panneau ; la page compte reste plateforme même avec ?club= (219) ; i18n « Défis » déjà x4 ; sw v218 ; ROADMAP row 220 ; SPEC 220 ; 1276 checks

| ✅ | 220-A statique (ajusté 224) : nav() a UNE entrée ⚔️ Défis vers /defis.html, UNIQUEMENT dans le burger Compte (plus dans le menu principal ☰) ; compte.html a le scrollIntoView sur #panel-defis-216 ; i18n « Défis » x4 |  |
| ✅ | 220-B vm : compte.html rejouée avec location.hash=#panel-defis-216 — le panneau ⚔️ Défis (panel-defis-216) est rendu dans main ET scrollIntoView appelé dessus (entrée menu cliquable qui amène directement au panneau) ; aucune exception |  |
| ✅ | 220-C vm (maj 278) : pageSansClub20a — /compte.html?club=dmo = false (page CLUB depuis 278, les liens gardent le club) ; /?club=dmo reste false (page club) |  |
| ✅ | 220-D sw + docs : sw v218 ; nbSend116 = 16 (inchangé) ; ROADMAP row 220 + ✅ fait (220) ; SPEC **220** ; 1276 checks |  |

## 221. Page dédiée /defis.html (plateforme) : recherche joueur à défier (⚔️ sur chaque résultat), accepter/refuser/annuler, « ▶ Lancer le match » vers la card, historique des défis traités (avec score si match terminé) — GET /api/defis gagne match_etat/m_score1/m_score2 (LEFT JOIN match) ; page dans PAGES_HUB20a + return true en dur + SHELL_175 + README ; nav : les 2 entrées ⚔️ Défis mènent à /defis.html ; i18n 5x4 ; sw v219 ; ROADMAP row 221 ; SPEC 221 ; 1276 checks

| ✅ | 221-A statique : defis.html existe (nav(defis), panneauDefis216 entree, recherche panel-rech-defi-221 + data-defier-221, modaleDefi216 + data-envoyer-defi-221, panneauHistoDefis221 panel-defis-histo-221) ; dans PAGES_HUB20a + return true en dur + SHELL_175 + README (`/defis.html`) ; nav 1x href /defis.html (burger Compte, plateforme seule 224) ; server.js GET /api/defis LEFT JOIN match (match_etat, m_score1, m_score2) x2 ; compte-vues « ▶ Lancer le match » ; i18n 5 libellés x4 |  |
| ✅ | 221-B vm : defis.html rejouée (connecté) — panneau Défis rendu (reçu #7 avec bouton accepter, accepté #8 avec lien /match.html?id=55 « Lancer le match », refusé #9 dans l historique panel-defis-histo-221) ; recherche "bo" -> bouton data-defier-221=42 -> modale (select defi-manches-216) -> « Défier » à 5 -> POST /api/defi body {joueur_id:42, manches:5} sans X-Club ; aucune exception |  |
| ✅ | 221-C API : après acceptation + bande + 3 manches, GET /api/defis renvoie le défi avec match_etat=termine et le score (m_score1=3, m_score2=0, match_id renseigné) des deux côtés (envoyés côté créateur, reçus côté cible) — alimente l historique de /defis.html |  |
| ✅ | 221-D sw + docs : sw v219 + /defis.html dans SHELL_175 ; nbSend116 = 16 (inchangé) ; ROADMAP row 221 + ✅ fait (221) ; SPEC **221** ; 1276 checks |  |

## 222. Distances élargies (3/4/5/6/7/8) pour tournois, événements et défis + défi terminé retiré des listes — CHECK élargis (tournoi.distance_speciale, distance_round.manches, defi.manches) + migration elargirCheck222 (rebuild, index conservés) ; whitelists serveur [3,4,5,6,7,8] / [2,3,4,5,6,7,8] ; selects front admin-tournoi x4, modales défi joueurs.html + defis.html ; panneauDefis216 : défi accepté+match terminé retiré de recus/envoyes (déjà dans l historique 221), « ▶ Lancer le match » affiché seulement si match_etat != termine (aussi côté reçus) ; sw v220 ; ROADMAP row 222 ; SPEC 222 ; 1276 checks

| ✅ | 222-A statique : db.js CREATEs élargis (tournoi.distance_speciale, distance_round.manches, defi.manches en 4/6/8) + elargirCheck222 x3 (tournoi, distance_round, defi) ; server.js [3,4,5,6,7,8] x3 et [2,3,4,5,6,7,8] x1 ; admin-tournoi.html [2,3,4,5,6,7,8] x4 ; joueurs.html + defis.html [3,4,5,6,7,8] ; compte-vues.js filtre accepte+termine des recus/envoyes + match_etat !== termine sur le « Lancer » (x2) |  |
| ✅ | 222-B API : tournoi avec distance_speciale=8 -> 200 et persisté ; PUT /api/admin/distances wb1=8 -> 200 (CHECK distance_round élargi), wb1=9 -> 400 ; POST /api/defi manches=6 -> 200, accepter -> match amical manches=6 |  |
| ✅ | 222-C vm : panneauDefis216 rejoué — défi #7 en attente (bouton accepter) ; défi accepté EN COURS #8 -> lien « ▶ Lancer le match » /match.html?id=55 ; défis acceptés TERMINÉS #9/#10 -> retirés de la liste et AUCUN lien lancer (plus dans l historique 221) ; aucune exception |  |
| ✅ | 222-D sw + docs : sw v220 ; ROADMAP row 222 + ✅ fait (222) ; SPEC **222** ; 1276 checks |  |

## 223. Historique des défis en tableau + victoire/défaite + heure locale — GET /api/defis renvoie m_gagnant_id + victoire222 (CASE: 1 si le compte connecté a gagné le match) des 2 côtés ; defis.html : historique en <table> (Adversaire/Distance/Résultat/Statut/Date), résultat « ✅ Victoire 7-2 » ou « ❌ Défaite 2-7 », date via fmtDateHeureSql (dateSqlUtc -> heure LOCALE, plus de décalage UTC) ; i18n Statut/Date x4 (Victoire/Défaite/Adversaire/Résultat/Distance déjà x4) ; sw v221 ; ROADMAP row 223 ; SPEC 223 ; 1276 checks

| ✅ | 223-A statique : GET /api/defis a m_gagnant_id + victoire222 (CASE ... IN (SELECT id FROM joueur WHERE compte_id = ?)) x2 avec .all(req.compte.id, ...) ; defis.html : table-wrap + table.audit + th Adversaire/Distance/Résultat/Statut/Date + Victoire/Défaite + m_score1-m_score2 + fmtDateHeureSql(created_at) (plus de slice raw) ; i18n Statut/Date x4 |  |
| ✅ | 223-B API : match amical terminé 3-0 (A gagne) — GET /api/defis : côté créateur (envoyés) victoire222 = 1, m_gagnant_id renseigné ; côté cible (reçus) victoire222 = 0 ; match_etat = termine des 2 côtés |  |
| ✅ | 223-C vm : panneauHistoDefis221 rejoué — historique rendu en <table class=audit> dans panel-defis-histo-221 ; ligne « Envoyé à Old223 » avec « ✅ Victoire 7-2 » (victoire222=1) ; date au format local JJ/MM/AAAA à HHhMM (fmtDateHeureSql), plus de brut UTC « 2026-01-15 11:30 » ; aucune exception |  |
| ✅ | 223-D sw + docs : sw v221 ; ROADMAP row 223 + ✅ fait (223) ; SPEC **223** ; 1276 checks |  |

## 224. Visibilité du lien ⚔️ Défis : plus dans le menu principal ☰, burger Compte UNIQUEMENT sur la plateforme — nav() : l entree /defis.html du menu principal est supprimée (plus de active===defis), celle du burger Compte est gardée par if (sansClub92) (masquée sur les pages club, comme Mes matchs) ; pageSansClub20a(/defis.html, ?club=dmo) = true (la page défis reste plateforme même avec ?club=) ; sw v222 ; ROADMAP row 224 ; SPEC 224 ; 1276 checks

| ✅ | 224-A statique : nav() a exactement 1 entree href /defis.html (burger Compte), gardée par if (sansClub92) -> masquée sur les pages club ; plus d entree dans le menu principal (pas de active === defis) ; compte.html garde son entree panneauDefis216 |  |
| ✅ | 224-B vm : pageSansClub20a — /defis.html?club=dmo (mémo dmo) = true : la page défis reste plateforme même avec ?club= ; /?club=dmo = false (accueil club inchangé) |  |
| ✅ | 224-C statique : le bouton ⚔️ Défier n existe que sur les pages plateforme (joueurs.html data-defier-216 + defis.html data-defier-221), et index.html « En direct » n inclut les matchs amicaux que si pageSansClub20a() (218) |  |
| ✅ | 224-D sw + docs : sw v222 ; ROADMAP row 224 + ✅ fait (224) ; SPEC **224** ; 1276 checks |  |

## 225. Aide contextuelle : contenu plateforme separe du contenu club — aide.html branche sur pageSansClub20a() : sur le hub, panel-aide-plateforme-225 (hub multi-clubs + recherche joueurs plateforme + ⚔️ Défis & matchs amicaux /defis.html + dispos /dispos.html) ; dans un club (?club=), panel-aide-club-225 (RSVP, tableau/TV/suivi, jouer un match, chat, lien guide admin /admin-aide.html) ; panneau commun (compte, notifs, mdp, amis, historique, signaler) dans les 2 contextes ; i18n 6 nouvelles clés x4 ; sw v223 ; ROADMAP row 225 ; SPEC 225 ; GUIDE_UTILISATEUR section défis ; 1276 checks

| ✅ | 225-A statique : aide.html branche sur pageSansClub20a() (const sansClub225 + if (sansClub225)) avec panel-aide-plateforme-225 (Aide plateforme, hub, ⚔️ Défis & matchs amicaux /defis.html) AVANT le else, panel-aide-club-225 (Aide du club + lien /admin-aide.html) apres, et panel-aide-commun-225 (compte/notifs/signaler) ; la section Défis n existe que dans la branche plateforme |  |
| ✅ | 225-B vm : aide.html rejouée dans les 2 contextes — hub (sans ?club=) : panel-aide-plateforme-225 (Aide plateforme + ⚔️ Défis & matchs amicaux + /dispos.html), AUCUN panel club, pas de « TV pour la salle » ; ?club=dmo : panel-aide-club-225 (Aide du club + TV + /admin-aide.html), AUCUNE section Défis ; panneau commun (Mot de passe oublié, Signaler) dans les 2 ; aucune exception |  |
| ✅ | 225-C i18n : les 6 nouvelles clés de aide.html sont présentes x4 (EN/ES/IT/DE) |  |
| ✅ | 225-D sw + docs : sw v223 ; ROADMAP row 225 + ✅ fait (225) ; SPEC **225** ; GUIDE_UTILISATEUR section « ⚔️ Défier un joueur » ; 1276 checks |  |

## 226. Identité plateforme « The Pool Corner » (cuivre #d97b3f) sur le hub + indicateur de compte connecté — common.js : ACCENT_PLATEFORME_226, accentDepuisCache applique le cuivre sur pageSansClub20a, rafraichirThemeClub branche hub -> appliquerThemePlateforme226 (manifeste /manifest-plateforme.webmanifest, icône /icon-plateforme-192.png, favicon /favicon-plateforme.svg, theme-color) ; nav : wordmark logo-plateforme(-clair).svg sur le hub (classe large-226), bouton Compte = pastille verte connecte226 + pseudo si connecté, « Connexion » sinon ; server.js : manifestePlateforme226 + routes (manifest.webmanifest sans club -> plateforme, /manifest-plateforme.webmanifest, slug plateforme pour splash ?club=plateforme et /splash/plateforme/..), middleware 115 hub -> liens splash plateforme ; assets : logo-plateforme.svg, logo-plateforme-clair.svg, favicon-plateforme.svg, icon-plateforme-192/512.png (bille 8 cuivre, générés par recoloration) ; SHELL_175 + sw v224 ; i18n « Compte connecté » x4 ; ROADMAP row 226 ; SPEC 226 ; 1276 checks

| ✅ | 226-A statique + API : common.js a ACCENT_PLATEFORME_226 #d97b3f + branche hub dans accentDepuisCache (appliquerAccentClub(ACCENT_PLATEFORME_226)) et rafraichirThemeClub (appliquerThemePlateforme226 avec /manifest-plateforme.webmanifest, /icon-plateforme-192.png, /favicon-plateforme.svg, theme-color) ; nav : img logo-plateforme-226 (logo-plateforme[-clair].svg, classe large-226 sur sansClub92) + bouton Compte maj (connecte226 + pseudo, sinon t(Connexion)) ; server.js : manifestePlateforme226 (name The Pool Corner, start_url /?hub=1, icon-plateforme) + routes plateforme (query sans club, /manifest-plateforme.webmanifest, slug plateforme splash x2) + middleware 115 hub -> plateforme ; assets présents ; sw SHELL_175 + css (.large-226, .connecte226::before) |  |
| ✅ | 226-B vm : nav() rejouée — hub connecté : bouton Compte = « Aurélien226 » + classe connecte226 + title « Compte connecté », wordmark img.logo-plateforme-226 src /logo-plateforme.svg ; hub anonyme : « Connexion » sans pastille ; club ?club=dmo : img /favicon.svg (pas de wordmark) ; accentDesdeCache : hub -> --pink #d97b3f, club -> aucun accent appliqué ; aucune exception |  |
| ✅ | 226-C i18n : la clé « Compte connecté » est présente x4 (EN/ES/IT/DE) |  |
| ✅ | 226-D sw + docs : sw v224 + 5 assets plateforme dans SHELL_175 ; ROADMAP row 226 + ✅ fait (226) ; SPEC **226** ; 1276 checks |  |

## 227. Fix doublon de marque dans le bandeau du hub — sur le hub (sansClub92), si le h1 du bandeau est la marque « The Pool Corner » (pages d accueil type index/joueurs/compte/defis…), son texte est vidé : le wordmark logo-plateforme-226 (226) porte seul la marque ; les h1 descriptifs (« ❓ Aide »…) et les pages club (h1 = nom du club) sont inchangés ; sw v225 ; ROADMAP row 227 ; SPEC 227 ; 1276 checks

| ✅ | 227-A statique : nav() — garde « sansClub92 && titre22a && /The Pool Corner/ » qui vide le h1 sur le hub quand il porte la marque ; le wordmark 226 (logo-plateforme-226) reste en place ; rien côté club |  |
| ✅ | 227-B vm : nav() rejouée — hub accueil (h1 « 🎱 The Pool Corner ») : h1 vidé, wordmark logo-plateforme.svg présent ; hub page « ❓ Aide » : h1 conservé + wordmark ; club ?club=dmo (h1 « 🎱 Démo ») : h1 inchangé, img /favicon.svg sans wordmark |  |
| ✅ | 227-C sw + docs : sw v225 ; ROADMAP row 227 + ✅ fait (227) ; SPEC **227** ; 1276 checks |  |

## 228. Fix « nullnull » dans la liste hub « Les tournois en cours et à venir » — cause : cache SW périmé cote client (index.html ancien sans garde txt187, categorie/evenement SQL NULL rendus tels quels) ; correctifs : coalesce serveur /api/plateforme (categorie/evenement/lieu jamais null en JSON) + gardes txt187 du hub (188) + el() ignore les enfants null + sw v232 pour purger le cache ; ROADMAP row 228 ; SPEC 228 ; 1276 checks

| ✅ | 228-A statique : index.html hub (lig20a) garde txt187 sur categorie ET evenement ; common.js : txt187 rejette null/undefined/"null"/"undefined" et el() ignore les enfants null/false ; server.js /api/plateforme coalesce categorie/evenement/lieu (jamais de null en JSON) |  |
| ✅ | 228-B vm : el()/txt187 reels rejoues — card hub avec categorie/evenement = null (JSON) puis = "null"/"undefined" (chaines) : aucun « null » dans le texte rendu, nom et club presents ; valeurs propres conservees |  |
| ✅ | 228-C API live : GET /api/plateforme 200 — chaque tournoi a categorie/evenement/lieu de type string (jamais null, coalesce 228 serveur) |  |
| ✅ | 228-D sw + docs : sw v232 ; ROADMAP row 228 + ✅ fait (228) ; SPEC **228** ; 1276 checks |  |

## 229. SW : navigations HTML en network-first — plus jamais de shell périmé servi quand en ligne (cause racine du « nullnull » persistant : vieux SW en cache-first qui servait un index.html ancien) ; assets restent cache-first + revalidation ; hors ligne : repli cache puis shell /index.html ; sw v232 ; ROADMAP row 229 ; SPEC 229 ; 1276 checks

| ✅ | 229-A statique : sw.js — branche navigate network-first (req.mode === navigate : fetch d abord, repli cache puis shell /index.html), assets cache-first conservé, activate purge les vieux caches, skipWaiting + clients.claim, caches v227 |  |
| ✅ | 229-B vm : sw.js rejoué — install precache v227 + activate purge le vieux cache v226 ; navigate EN LIGNE = réponse réseau fraîche (jamais le shell périmé du cache) ; navigate HORS LIGNE = repli cache ; asset = cache-first ; /api hors ligne sans cache = 503 {offline:true} |  |
| ✅ | 229-C sw + docs : sw v232 ; ROADMAP row 229 + ✅ fait (229) ; SPEC **229** ; 1276 checks |  |

## 230. Smoke test hub en CI — test/smoke-hub.js rejoue le VRAI renderCalendrier172 (index.html servi) avec le VRAI el/txt187/t (common.js servi) sur les données live de /api/plateforme + un fixture null (vieux serveur pré-228) : exit 1 si le moindre « null »/« undefined » est rendu ; step CI « Smoke hub » (port 4106) ; ROADMAP row 230 ; SPEC 230 ; 1276 checks

| ✅ | 230-A statique : test/smoke-hub.js existe (extraction du vrai renderCalendrier172 + fixture categorie/evenement/lieu null + test /null|undefined/i + SMOKE HUB: PASS) et step CI « Smoke hub » (PORT=4106 + node test/smoke-hub.js) + smoke-hub-out.txt publié sur ci-rapport |  |
| ✅ | 230-B live : node test/smoke-hub.js contre le serveur courant de la batterie (BASE) — rendu réel du hub sur données live + fixture null : PASS, aucun « null » rendu |  |
| ✅ | 230-C docs : ROADMAP row 230 + ✅ fait (230) ; SPEC **230** ; 1276 checks |  |

## 231. Panneau de diagnostic visuel ?diag=1 sur le hub — aucune console requise (PWA mobile) : affiche URL, SW actif, tournois /api/plateforme avec categorie/evenement, présence de txt187 dans le common.js servi (no-store), et si le DOM rendu contient "null" ; sw v232 ; ROADMAP row 231 ; SPEC 231 ; 1276 checks

| ✅ | 231-A statique : index.html — bloc diag après « if (CLUB_EXPLICITE_20A) init(); else initHub20a(); » : get('diag'), sonde SW + /api/plateforme + common.js txt187 + test /null/i sur le DOM, panneau pre#diag-231 en tête de main ; sw v232 |  |
| ✅ | 231-B sw + docs : sw v232 ; ROADMAP row 231 + ✅ fait (231) ; SPEC **231** ; 1276 checks |  |

## 232. Patch DOM anti « nullnull » — cause réelle trouvée (diag 231: API propre + txt187 servi mais DOM avec nullnull) : les `append(... ? el() : null)` passaient null au DOM, qui rend la chaîne "null" ; fix = Element.prototype.append/appendChild/prepend filtrent désormais null/false (appliquerPatchDom232 top-level dans common.js + patch inline en tête de index.html pour un vieux common.js en cache) + wrapper var el qui filtre les enfants de el ; sw v232 ; ROADMAP row 232 ; SPEC 232 ; 1276 checks

| ✅ | 232-A statique : common.js a appliquerPatchDom232 (flag __patch232, append/appendChild/prepend filtrent c != null && c !== false) appelé au top level ; index.html a le patch inline en tête + le wrapper var el ; sw v232 |  |
| ✅ | 232-B vm : DOM fidèle (append(null) -> "null") — contrôle avant patch = "nullnull" ; après appliquerPatchDom232 + wrapper el + VRAI renderCalendrier172 (fixture categorie/evenement/lieu null) : aucun « null », nom et club présents |  |
| ✅ | 232-C sw + docs : sw v232 ; ROADMAP row 232 + ✅ fait (232) ; SPEC **232** ; 1276 checks |  |

## 233. ROADMAP 99 slice 1 — effets waouh : confettis couleur club à la victoire perso (match.html) et au champion (TV), vibration navigator.vibrate + bip optionnel à l’appel à la table (hook connectSSE + overlay plein écran sur match.html), QR pulsant sur l’écran d’attente TV, toggle « son » coupé par défaut (paramètres), prefers-reduced-motion respecté globalement (CSS + motionOK99) ; i18n 4 clés x4 ; sw v232 ; ROADMAP row 99 ; SPEC 233 ; 1276 checks

| ✅ | 233-A statique : common.js — motionOK99/confettis99/vibrer99/bip99 + vuAppelTable99 + hook appel-à-la-table dans connecterSSE (table + pret/en_cours + compte_id) ; match.html — confettis victoire + overlay appel table ; tv.html — confettis slide champion ; style.css — qrpulse233 + @media prefers-reduced-motion ; compte-vues.js — toggle pref-son-233 (ebpc_son_notif, off défaut) ; i18n 4 clés x4 ; sw v232 |  |
| ✅ | 233-B vm : helpers 99 rejoués — confettis99 crée un canvas plein écran si motion OK, retourne null si prefers-reduced-motion ; vibrer99 appelle navigator.vibrate([200,100,200,100,300]) ; bip99 ne crée AUCUN AudioContext si pref off, en crée un si ebpc_son_notif=1 |  |
| ✅ | 233-C sw + docs : sw v232 ; ROADMAP row 99 ✅ fait (233 slice 1 + 241 slice 2) ; SPEC **233** ; 1276 checks |  |

## 234. ROADMAP 156 — stats club + stats par match : GET /api/club/stats (matchs/terminés/forfaits/durée moyenne/tables/par jour 30j/par table/top joueur/tournois/joueurs) + GET /api/match/:id/stats depuis match_event (points, run-outs casse/reprise, série max, temps moyen entre points) ; stats.html panneau « Stats du club » en tête (puces + barres 30j + par table) ; match.html panneau « Stats du match » quand terminé ; i18n 9 clés x4 ; sw v232 ; ROADMAP row 156 ; SPEC 234 ; 1276 checks

| ✅ | 234-A statique : server.js a GET /api/club/stats (resume/parJour/parTable/topJoueur/tournois/joueurs) et GET /api/match/:id/stats (match_event, parJoueur points/runouts/serie_max, tps_moyen_s) ; stats.html panneau panel-stats-club-234 ; match.html panel-stats-match-234 sur termine/forfait ; i18n 9 clés x4 (36) ; sw v232 |  |
| ✅ | 234-B API live : /api/club/stats 200 (matchs>=1, tables_utilisees>=1, tournois>=1) ; /api/match/:id/stats 200 — parJoueur x2, J1 points=2 série_max>=2, J2 runouts=1 (reprise), nb_events>0 ; /api/match/999999/stats -> 404 |  |
| ✅ | 234-C sw + docs : sw v232 ; ROADMAP row 156 ✅ fait (234) ; SPEC **234** ; 1276 checks |  |

## 235. ROADMAP 159a — galerie de polices scoreboard au choix par club : 3 polices OFL auto-hébergées (Orbitron, Rajdhani 700, Audiowide) en plus de Big Shoulders, @font-face + html[data-font] sur --font-display (TV/scoreboard/embed) ; whitelist POLICES_DISPLAY_235 côté serveur, themeDuClub().font, PUT /api/admin/club/prefs {font}, exposé via /api/club-theme et /api/etat ; appliquerPoliceClub235 dans common.js (hub = bigshoulders) ; select pref-police dans admin-apparence (aperçu immédiat + save) ; 3 woff2 en precache SHELL_175 ; i18n « Police du scoreboard » x4 ; sw v232 ; ROADMAP row 159 ; SPEC 235 ; 1276 checks

| ✅ | 235-A statique : style.css 3 @font-face + 3 règles html[data-font] ; common.js appliquerPoliceClub235 + hub bigshoulders + hook rafraichirThemeClub ; server.js whitelist POLICES_DISPLAY_235 + themeDuClub.font + PUT prefs {font} + /api/club-theme font + /api/etat font ; admin-apparence select pref-police + populate + save + aperçu ; 3 woff2 présents (wOF2) et en SHELL_175 ; i18n x4 ; sw v232 |  |
| ✅ | 235-B API live : PUT prefs {font:"orbitron"} -> 200 prefs.font=orbitron et /api/club-theme font=orbitron et /api/etat.club.font=orbitron ; PUT {font:"police-pirate"} (hors whitelist) -> repli bigshoulders ; /api/club-theme font=bigshoulders |  |
| ✅ | 235-C sw + docs : sw v232 ; ROADMAP row 159 ✅ fait (235, 159a) ; SPEC **235** ; 1276 checks |  |

## 236. ROADMAP 98 — correction d'un match terminé depuis le tableau : éditeur admin UNIQUE dans common.js (doublure admin-common.js supprimée), clic bracket via estAdmin110 (PIN ou compte admin), 🔄 Inverser le vainqueur (gagnant_id, 400 si hors match), motif obligatoire sur termine/forfait (400 serveur + blocage client), confirmation listant l'aval recalculé, re-propagation d'un forfait corrigé, adminCall envoie X-Club, bouton Éditer (admin) sur match.html ; i18n 7 clés x4 ; sw v233 ; ROADMAP 98 ✅ + row 236 ; SPEC 236 ; 1276 checks

| ✅ | 236-A statique : UN SEUL openMatchEditor (async, signature (m, onChange, opts)) dans common.js ; admin-common.js n'en définit plus (comment 236) ; admin-data.html appelle toujours openMatchEditor(m, charger, { joueurs, tables }) ; adminCall envoie X-Club (clubHeaders, comme api/adminApi 211) |  |
| ✅ | 236-B statique front : renderBracket (vue bracket du tableau) — le clic du noeud passe par await estAdmin110() (PIN OU compte admin) avant openMatchEditor, sinon navigation /match.html (avant 236: hasAdminPin() seul -> un compte admin sans PIN était redirigé vers /match.html sans éditeur) ; éditeur : Inverser le vainqueur + gagnant_id + motif obligatoire (termine) + aval236/confirmerAval236 ; match.html : bouton Éditer le match (admin) si estAdmin110 |  |
| ✅ | 236-C statique serveur : route /correction destructure gagnant_id + 400 motif obligatoire sur termine/forfait + M.corrigerScore(..., auteurAdmin(req), ... gagnant_id ...) ; matchs.js : 7e param gagnantIdOverride, 400 si hors match, override appliqué (score atteint OU termine/forfait), re-propagation termine||forfait |  |
| ✅ | 236-D i18n : 7 nouvelles clés x4 langues |  |
| ✅ | 236-E API : match joué jusqu'à terminé (gagnant a1) — correction SANS motif -> 400 "Motif obligatoire", sans PIN -> 401, match inconnu -> 404 |  |
| ✅ | 236-F API : correction 0-3 (avec motif) sur match terminé -> 200, gagnant inversé a1->a2, match aval (suivant WB) recalculé avec a2 |  |
| ✅ | 236-G API : gagnant_id explicite (a1) -> 200, gagnant=a1 même si le score 1-3 dit a2, aval recalculé avec a1 ; gagnant_id hors match (999999) -> 400 |  |
| ✅ | 236-H API : un match forfait est corrigeable (gagnant_id override -> gagnant inversé, etat forfait conservé, re-propagation) ; events du match = correction avec avant/après ; audit contient correction_score avec le motif |  |
| ✅ | 236-I vm : openMatchEditor canonique rejoué sur un match terminé -> overlay avec boutons Corriger le score + 🔄 Inverser le vainqueur + Rouvrir ; Enregistrer SANS motif -> aucun appel, message "Motif obligatoire" ; Inverser -> confirm listant l'aval (WB2 #1) puis POST /correction {gagnant_id: 2, motif} ; aucune exception |  |
| ✅ | 236-J vm (régression du bug) : matchCard — estAdmin110()=true (compte admin, hasAdminPin()=false) -> clic ouvre l'éditeur, PAS de navigation ; estAdmin110()=false -> navigation /match.html?id=10 sans modale ; aucune exception |  |
| ✅ | 236-K sw + docs : sw v233 (tpc-app-v287 / tpc-api-v287) ; ROADMAP row 98 ✅ fait (236) + row 236 présente ; SPEC **236** ; 1276 checks dans SPEC + ROADMAP |  |

## 237. Annuaire des salles (ROADMAP 108 géo) : scripts/annuaire-import.js (parse CSV, dédoublonne, salles fermées -> actif=0, flags FFB/commercial, disciplines avec nb tables, géocode API Adresse + cache) -> data/annuaire.json embarqué ; table club_externe + seed au boot + POST /api/super/annuaire/refresh ; GET /api/annuaire public (q/discipline/ffb/commercial/lat-lon-rayon -> distance_km triée, salles vivantes uniquement) ; page /annuaire.html (hub) + lien hub + annuaire_total dans /api/plateforme ; i18n 12 clés x4 ; sw v234 ; ROADMAP row 237 ; SPEC 237 ; 1276 checks

| ✅ | 237-A statique : db.js table club_externe (lat/lon, ffb, salle_commerciale, disciplines_json, actif) + index + seedAnnuaire237 au boot (table vide uniquement) + reloadAnnuaire237 exporté ; data/annuaire.json embarqué (757 vivants, 66 morts marqués, tous géocodés) + scripts/annuaire-import.js ; server.js GET /api/annuaire (actif=1 uniquement, filtres q/discipline/ffb/commercial, distanceKmServeur192 + tri) + annuaire_total dans /api/plateforme + POST /api/super/annuaire/refresh (requireSuperZone) ; annuaire.html (nav annuaire, ficheAnnuaire237, filtres, géoloc client-side) + PAGES_HUB20a + SHELL_175 + lien hub index.html + README `/annuaire.html` ; i18n 12 clés x4 |  |
| ✅ | 237-B API : GET /api/annuaire -> total >= 750 salles VIVANTES, toutes géocodées (lat/lon), la salle morte "CMV Billard" (Montélimar, « plus en activité ») ABSENTE ; "Le 109 Billard Club" Grenoble présent avec lat/lon, ffb=1, salle_commerciale=1, disciplines {americain:8, blackball:1} |  |
| ✅ | 237-C API filtres : q=grenoble -> 3 salles incl. 109 Billard ; discipline=americain -> toutes ont americain>0 ; ffb=1&commercial=1 -> flags ok ; lat/lon Grenoble + rayon 30 -> distance_km renseignée, triée croissant, max <= 30 km |  |
| ✅ | 237-D vm : ficheAnnuaire237 rejouée -> nom + badges 🏛️ Club FFB / 🏢 Salle commerciale + distance « 12 km » + disciplines « ×8 » + adresse + tel + lien maps ; aucun « null » rendu |  |
| ✅ | 237-E API plateforme + refresh : /api/plateforme expose annuaire_total >= 750 ; POST /api/super/annuaire/refresh (PIN global) -> 200 {lignes: 823} et l'annuaire reste servi après refresh |  |
| ✅ | 237-F sw + docs : sw v234 (tpc-app-v287/tpc-api-v287) + /annuaire.html en precache ; ROADMAP row 237 + ✅ fait (237) ; SPEC **237** ; README `/annuaire.html` ; 1276 checks |  |

## 238. Annuaire fusionné à la recherche du hub + gestion super-admin + source retirée : index.html — résultats géo et autocomplétion interrogent aussi /api/annuaire (ligneSalle238 : lien Google Maps, badges 🏛️/🏢, distance) ; super-clubs.html — panelAnnuaire238 (liste, filtre, ajout géocodé auto, suppression avec confirm_pin, refresh) ; serveur — GET/POST /api/super/annuaire + DELETE /api/super/annuaire/:id (requireSuperZone, requireConfirmGlobal, audit annuaire_ajout/suppression, dédoublonnage 409, géocode auto via geocoder165) ; reloadAnnuaire237 préserve les salles source=manuel ; API publique /api/annuaire ne sert plus la source ; i18n 10 clés x4, clé source supprimée ; sw v235 ; ROADMAP row 238 ; SPEC 238 ; 1276 checks

| ✅ | 238-A statique : serveur — GET /api/super/annuaire + POST /api/super/annuaire (requireSuperZone, géocode auto geocoder165/providerGeocode165 si lat/lon absents, dédoublonnage 409, audit annuaire_ajout, source=manuel) + DELETE /api/super/annuaire/:id (requireSuperZone + requireConfirmGlobal, audit annuaire_suppression) ; db.js — insererAnnuaire237 + reloadAnnuaire237 préserve source=manuel ; API publique /api/annuaire ne sert PAS la source ; front — index.html fusion (afficherGeo165 + autocomplétion rech-214 appellent /api/annuaire, ligneSalle238) + lien hub sans texte source ; annuaire.html sans ligne source ; super-clubs.html panelAnnuaire238 (liste/filtre/ajout/suppression/refresh) ; i18n 10 nouvelles clés x4 + clé source x0 |  |
| ✅ | 238-B API CRUD : GET /api/super/annuaire sans PIN -> 403, avec PIN global -> 200 vivants >= 757 ; POST sans nom -> 400 ; POST « Salle Test 238 » Toulouse -> 200 géocodée (stub 43.6047), ffb/commercial, visible dans /api/annuaire SANS champ source ; doublon -> 409 ; DELETE sans confirm_pin -> 401, avec -> 200 et la salle disparaît de /api/annuaire |  |
| ✅ | 238-C refresh préserve le manuel : POST « Salle Manuelle 238 » -> 200 ; POST /api/super/annuaire/refresh -> 200 {lignes: 823} ; la salle manuelle est TOUJOURS là après refresh (source=manuel préservé) ; DELETE avec confirm_pin -> 200 |  |
| ✅ | 238-D vm : ligneSalle238 (ligne salle externe dans la recherche du hub) -> badge 🗺️ + distance « 12 km » + nom + badge 🏛️ Club FFB + adresse/ville + lien href maps ; aucun « null » |  |
| ✅ | 238-E sw + docs : sw v235 (tpc-app-v287/tpc-api-v287) ; ROADMAP row 238 + ✅ fait (238) ; SPEC **238** ; 1276 checks |  |

## 239. Édition des salles (super-admin) : PUT /api/super/annuaire/:id (requireSuperZone) — champs partiels ou complets, re-géocode auto si l'adresse a changé et pas de lat/lon fournis, dédoublonnage 409 (id != self), actif 0/1 (salle fermée = plus servie publiquement), audit annuaire_edition avant/après ; super-clubs.html — panelAnnuaire238 en mode édition (bouton ✏️ pré-remplit le formulaire, 💾 Enregistrer la salle -> PUT, Annuler, checkbox « salle vivante ») ; i18n 3 clés x4 ; sw v236 ; ROADMAP row 239 ; SPEC 239 ; 1276 checks

| ✅ | 239-A statique : PUT /api/super/annuaire/:id (requireSuperZone, 404, 400 nom/adresse/ville requis, re-géocode geocoder165 si adresse changée sans lat/lon, dédoublonnage 409 avec id != self, actif 0/1, audit annuaire_edition avant/après) ; UI super-clubs.html — editId238 + remplirForm238 (bouton ✏️) + soumettre238 (POST ajout / PUT édition) + resetForm238 + cbActif « salle vivante » ; i18n 3 clés x4 |  |
| ✅ | 239-B API édition : POST A + B -> 200 ; PUT A (nom/adresse changés, ffb retiré, commercial ajouté, disciplines 5 blackball + 1 snooker) -> 200, lat re-géocodée (stub 43.6047) car adresse changée ; PUT id inconnu -> 404 ; PUT sans nom -> 400 ; PUT B vers les coordonnées de A -> 409 (doublon, id != self) |  |
| ✅ | 239-C actif 0/1 : PUT {actif:0} -> 200, la salle DISPARAÎT de /api/annuaire (vivantes uniquement) mais reste dans /api/super/annuaire avec actif=false ; PUT {actif:1} -> elle revient ; audit contient annuaire_edition |  |
| ✅ | 239-D sw + docs : sw v236 (tpc-app-v287/tpc-api-v287) ; ROADMAP row 239 + ✅ fait (239) ; SPEC **239** ; 1276 checks |  |

## 240. Agent LLM du club : src/agent.js (provider abstrait LLM_PROVIDER=mistral|groq|openrouter|gemini|ollama|stub|off + LLM_API_KEY/LLM_MODEL, stub déterministe sans réseau en CI via tests.yml) ; table agent_msg (scopée club) ; routes POST /api/agent/message (compte requis, anti-flood 10/10min, 202 + boucle async), GET /api/agent/messages?since= (scopé club), POST /api/agent/exec (admin requis via agentPeutAgir240 = session admin/rôle club/PIN, prop -> fait=true, audit agent_action) ; tools lecture (lire_etat, lire_joueurs, exécutés dans la boucle) + actions JAMAIS auto-exécutées (creer_tournoi, inscrire_joueur, faire_tirage, lancer_match, corriger_match avec motif obligatoire si terminé + gagnant_id, forfait_match, rouvrir_match, suspendre_match) proposées en chips cliquables dédoublonnées ; page /agent.html (burger club, polling 1,5 s) ; i18n 9 clés x4 ; sw v241 ; ROADMAP row 240 ; SPEC 240 ; 1276 checks

| ✅ | 240-A statique : agent.js — providers (mistral/groq/openrouter/gemini/ollama) + stub + off, callLLM240 (chat/completions + tools, 429/402 -> 503 FR), callStub240 déterministe, TOOLS240 = 10 outils (lecture exécutés, action=true jamais auto-exécutés, dédoublonne propsVus, boucle max 4), runAgent240 + execProposition240 (fait=true, audit agent_action), systemPrompt (jamais inventer de scores, motif obligatoire si terminé) ; db.js agent_msg (club_id, role, props_json, index) ; server.js routes /api/agent/message|messages|exec + agentPeutAgir240 + anti-flood + scoping club_id ; agent.html (nav agent, poll 1,5 s, chips props -> adminCall /api/agent/exec) ; lien /agent.html sur la page admin (243, plus dans le burger) ; SHELL_175 ; README `/agent.html` ; tests.yml LLM_PROVIDER=stub ; i18n 9 clés x4 |  |
| ✅ | 240-B API stub : GET messages sans compte -> 401 ; POST message vide -> 400 ; POST « crée un tournoi « Open 240 » 16 joueurs blackball » (compte Seb) -> 202 puis réponse assistant avec UNE proposition dédoublonnée tool=creer_tournoi args {nom:"Open 240", taille:16, regle:blackball} |  |
| ✅ | 240-C API exec : sans PIN/session-admin -> 403 ; avec PIN -> 200, tournoi « Open 240 » créé (actif, statut inscription), message assistant « ✅ … », prop passée à fait=true, re-exec -> 409 ; audit contient agent_action + agent_creer_tournoi |  |
| ✅ | 240-D API correction via agent : match joué à terme (gagnant j1) ; message « corrige le match <id> à 0-3 motif test inverser » -> proposition corriger_match {score1:0, score2:manches, motif:"test", gagnant_id: j2} ; exec PIN -> 200 et le gagnant est inversé (j2), audit agent_corriger_match |  |
| ✅ | 240-E sw + docs : sw v241 (tpc-app-v287/tpc-api-v287) + /agent.html en precache ; ROADMAP row 240 + ✅ fait (240) ; SPEC **240** ; 1276 checks |  |

## 241. ROADMAP 99 slice 2 — empochage animé d’une boule par manche (TV + page match, thème blackball) : activerEmpochage99() (tv.html/match.html) + majScores99(s) diff des scores entre états SSE + empochage99(ev) canvas plein écran (boule accent/blanc, noire 8 à la manche décisive en blackball, roule dans une poche de coin, no-op si prefers-reduced-motion) ; hook connecterSSE ; sw v241 ; ROADMAP row 99 ✅ (233 slice 1 + 241 slice 2) + row 241 ; SPEC 241 ; 1276 checks

| ✅ | 241-A statique : common.js activerEmpochage99/majScores99/empochage99 (matchPoint, noire 8 blackball) + hook connecterSSE (empochageActif99) ; tv.html + match.html appellent activerEmpochage99() ; sw v241 |  |
| ✅ | 241-B1 vm helpers : motionOK99() true ; empochage99(...) -> canvas + requestAnimationFrame appelé une fois ; no-op (null) si prefers-reduced-motion |  |
| ✅ | 241-B2 vm majScores99 : init -> 0 événement ; score1 0->1 -> {cote:1,num:1,matchPoint:false} ; 1->3 (manches=3) -> matchPoint:true ; changement de tournoi -> reset (0) puis détection cote 2 regle ultimate matchPoint |  |
| ✅ | 241-C sw + docs : sw v241 (tpc-app/tpc-api) ; ROADMAP row 99 ✅ fait (233 slice 1 + 241 slice 2) + row 241 + ✅ fait (241) ; SPEC **241** ; 1276 checks dans ROADMAP + SPEC |  |

## 242. Agent dans la table de marque + fix « JSON invalide » : monterPanneauAgent240 (common.js) montée par /agent.html ET bouton 🤖 dans admin-tournoi.html (panneau panel-agent-242 dépliable, re-monté à chaque rendu SSE) ; fix envoi : api()/adminCall()/adminApi() normalisent un body objet en JSON.stringify (avant fetch envoyait « [object Object] » -> 400 « JSON invalide ») ; parseArgs240 robuste (balises ```json, texte autour, ok:false -> « arguments illisibles, reformule » au lieu d’une prop vide) + r.json() protégé (« Réponse LLM non JSON ») ; sw v241 ; ROADMAP row 242 ; SPEC 242 ; 1276 checks

| ✅ | 242-A statique : api()/adminCall() (common.js x2) + adminApi() (admin-common.js) normalisent un body objet en JSON.stringify ; agent.html n’envoie plus body: { contenu } et monte monterPanneauAgent240 ; bouton btn-agent-242 + panel-agent-242 + basculerAgent242 dans admin-tournoi.html ; parseArgs240 + pa.ok + « Réponse LLM non JSON » dans agent.js ; handler 400 « JSON invalide » serveur |  |
| ✅ | 242-B vm parseArgs240 : JSON valide / balises ```json / texte autour -> ok avec les bons args ; « pas de json » -> ok:false args {} ; vide/null -> ok:{} ; objet -> ok |  |
| ✅ | 242-C live : POST /api/agent/message avec body non-JSON -> 400 { error: « JSON invalide » } (le bug de l’envoi) ; body propre (stub) -> 202 puis proposition creer_tournoi { nom: « T242 », taille: 32, regle: blackball } |  |
| ✅ | 242-D sw + docs : sw v241 (tpc-app/tpc-api) ; ROADMAP row 242 + ✅ fait (242) ; SPEC **242** ; 1276 checks |  |

## 243. Fix page admin-tournoi.html VIDE (bouton « Gérer le tournoi ») + raccourci agent sur la page admin : bug — le bouton 🤖 de render() appelait t(’Assistant’) AVANT le « const t = adminTournoiActif(); » de la même fonction -> ReferenceError (TDZ) -> render() plantait -> main vide ; fix : globalThis.t(’Assistant’) + garde-fou batterie (aucun appel t( avant le const t dans render) + vm qui exécute vraiment render() ; le raccourci agent sort du burger (common.js) et entre dans « Accès rapide » de admin.html (bouton /agent.html, panneau dépliable conservé dans la table de marque) ; sw v241 ; ROADMAP row 243 ; SPEC 243 ; 1276 checks

| ✅ | 243-A statique : admin-tournoi.html — bouton btn-agent-242 avec globalThis.t (plus de t() avant le « const t » de render(), sinon TDZ) ; aucun appel t( dans le début de render() avant ce const ; burger common.js sans entrée /agent.html ; admin.html avec bouton href /agent.html + t(’Assistant’) ; basculerAgent242 + monterPanneauAgent240 conservés |  |
| ✅ | 243-B vm : render() de admin-tournoi.html s’exécute sans erreur avec des stubs (avant 243 : t(’Assistant’) avant le const t local -> ReferenceError TDZ -> page vide derrière « Gérer le tournoi ») — 4 append (bouton agent, signalements, chat admin, panneau agent) |  |
| ✅ | 243-C sw + docs + admin : sw v241 ; burger sans /agent.html mais SHELL_175 garde /agent.html ; admin.html bouton /agent.html ; ROADMAP row 243 + ✅ fait (243) ; SPEC **243** ; 1276 checks |  |

## 244. Guide LLM (docs/GUIDE_LLM.md) + erreurs 402/429 explicites : agent.js distingue HTTP 402 (« Crédits LLM insuffisants (provider / model) — active la facturation prépayée ou provider gratuit (Groq, OpenRouter :free, Gemini), voir docs/GUIDE_LLM.md ») et HTTP 429 (« Limite de débit LLM atteinte — réessaie dans quelques secondes »), provider+modèle dans le message ; guide complet (tableau providers + statut gratuit déc 2026 — Mistral Free mode sans API -> 402, commandes fly secrets test/prod, dépannage, RGPD, sécurité) lié depuis README ; ROADMAP row 244 ; SPEC 244 ; 1276 checks

| ✅ | 244-A statique : agent.js — 402 et 429 séparés (plus de « 429 || 402 » commun) avec provider+modèle et pointeur docs/GUIDE_LLM.md ; GUIDE_LLM.md existe avec tableau providers (mistral 402 déc 2026, groq, openrouter :free, gemini), « fly secrets set » test + prod, dépannage 401/402/429/404 |  |
| ✅ | 244-B docs : README lien `docs/GUIDE_LLM.md` ; ROADMAP row 244 + ✅ fait (244) ; SPEC **244** ; 1276 checks |  |

## 245. Agent : un match se désigne par son CODE affiché (wb1-002) comme dans l’UI — bug : l’agent proposait « match #2 » (id interne) et l’exec répondait 404 « Match introuvable » alors que wb1-002 existe ; fix : matchDuClubAgent240(clubId, ref) résout id numérique OU code bracket+tour+position (tournoi actif préféré, isolation club conservée, 404 explicite avec exemple wb1-002), les 5 tools match passent par m0.id, descriptions match_id + systemPrompt + labels refM245, stub accepte les codes (score lu après la réf) ; live : correction via code -> exec 200 + gagnant inversé, régression id numérique, code bidon -> 404 ; ROADMAP row 245 ; SPEC 245 ; 1276 checks

| ✅ | 245-A statique : matchDuClubAgent240 résout id OU code (UPPER(bracket)/tour/position, ORDER BY tournoi actif d’abord, 404 « indique le code affiché (ex. wb1-002) ») ; 5 tools via m0.id (lancerMatch/corrigerScore/declarerForfait/rouvrirMatch/suspendreMatch) ; 5 descriptions match_id « id numérique ou code affiché » ; systemPrompt préfère le CODE ; refM245 dans les labels ; stub matchStub240 + regex code + score après la réf |  |
| ✅ | 245-B live : message « corrige le match CODE à 0-N motif "t245" inverser » -> prop corriger_match avec args.match_id = le CODE (wb…) ; exec PIN+cookie -> 200 et gagnant inversé (j2) ; régression id numérique -> exec 200 |  |
| ✅ | 245-C live + docs : code bidon wb9-999 -> exec 404 avec le message « Match introuvable dans ce club — indique le code affiché (ex. wb1-002) » ; ROADMAP row 245 + ✅ fait (245) ; SPEC **245** ; 1276 checks |  |

## 246. Agent : vider la conversation pour en redémarrer une autre — bouton « 🗑 Nouvelle conversation » dans monterPanneauAgent240 (common.js, présent sur /agent.html ET dans la table de marque) -> confirm -> DELETE /api/agent/messages (compte requis 401, admin requis 403 via agentPeutAgir240, scopé club_id, audit agent_conversation_effacee, majEtBroadcast) -> zone vidée, dernierId=0 ; i18n 3 clés x4 ; sw v241 ; ROADMAP row 246 ; SPEC 246 ; 1276 checks

| ✅ | 246-A statique : route DELETE /api/agent/messages (401 sans compte, 403 agentPeutAgir240, DELETE FROM agent_msg WHERE club_id = ?, audit agent_conversation_effacee, majEtBroadcast) ; common.js bouton btn-vider-agent-246 + confirmer + adminCall DELETE + zone vidée/dernierId=0 ; i18n 3 clés x4 ; sw v241 |  |
| ✅ | 246-B live : DELETE sans compte -> 401 ; avec compte non-admin -> 403 ; avec PIN+compte -> 200 { supprimes: N = nb messages avant } ; GET après -> 0 message ; audit contient agent_conversation_effacee |  |
| ✅ | 246-C sw + docs : sw v241 ; ROADMAP row 246 + ✅ fait (246) ; SPEC **246** ; 1276 checks |  |

## 247. Suite de non-régression read-only test/regression.js : contrats API (health, plateforme, annuaire >=750 sans champ source + geo distance_km triée, clubs, etat, 404 Club inconnu, agent 401, 404 JSON), pages 200, SHELL_175 complet extrait du sw.js -> 200, sw vNNN app==api + agent/annuaire en precache, wrapper 232 + txt187 servis, boutons agent (243), manifest plateforme « The Pool Corner » ; lancée en CI en local (4107) ET contre https://ebpc-tournoi-billard-test.fly.dev après deploy ; exécutée live ici contre le serveur batterie ; README ; ROADMAP row 247 ; SPEC 247 ; 1276 checks

| ✅ | 247-A statique : test/regression.js avec marqueurs clés (annuaire_total, pas de champ source, distance_km, Club inconnu, __patch232, txt187(tn.categorie), btn-agent-242, globalThis.t, The Pool Corner, SHELL_175) ; tests.yml lance regression.js x2 (local PORT=4107 + URL fly.dev après deploy) ; README section Tests |  |
| ✅ | 247-B live : node test/regression.js contre le serveur de la batterie (BASE=http://127.0.0.1:4582) -> 0 ÉCHEC et au moins 15 checks |  |
| ✅ | 247-C docs : ROADMAP row 247 + ✅ fait (247) ; SPEC **247** ; 1276 checks |  |

## 248. Agent : l’état du club courant, pas celui du 1er club — bug : resumeClub240 faisait club_id = (SELECT MIN(id) FROM club) -> sur un 2e club, réponse « aucun tournoi actif » alors qu’un tournoi est en cours ; fix : ctx transmis au stub (callLLM240(messages, tools, ctx) -> callStub240(messages, ctx) -> resumeClub240(ctx.club.id)), MIN(id) seulement en fallback ; + règle systemPrompt : TOUJOURS lire_etat avant de répondre sur l’état (anti hallucination « aucun tournoi actif ») ; live : club c248 + tournoi T248, message « etat du tournoi » -> réponse avec Tournoi #<id T248> (pas ebpc) ; ROADMAP row 248 ; SPEC 248 ; 1276 checks

| ✅ | 248-A statique : plus de MIN(id) FROM club dans la requête principale ; resumeClub240(clubId) avec fallback MIN(id) seul si null ; callLLM240(messages, tools, ctx) -> callStub240(messages, ctx) ; runAgent240 appelle callLLM240(..., ctx) ; systemPrompt : TOUJOURS lire_etat avant réponse sur l’état |  |
| ✅ | 248-B live : club c248 + tournoi T248 en cours ; message « etat du tournoi » (stub) -> réponse avec « Tournoi #T248» du club c248 (id=TID), PAS « Aucun tournoi actif » et pas le tournoi du 1er club (avant 248: MIN(id)) |  |
| ✅ | 248-C docs : ROADMAP row 248 + ✅ fait (248) ; SPEC **248** ; 1276 checks |  |

## 249. Agent : correction d’un match terminé avec inversion du vainqueur — nouveau param inverser: true (gagnant_id calculé SERVEUR = l’autre joueur, plus de 400 « gagnant_id doit être l’un des 2 joueurs »), validation claire avec les ids des 2 joueurs ; motif nettoyé serveur (« inverser le vainqueur (…) » retiré) ; règles systemPrompt (inverser: true, motif = raison courte) ; une erreur d’exec (hors 409) est réinjectée dans la conversation (⚠ Proposition non exécutée) pour que le LLM re-propose ; live : corrige wb1-xxx à 1-3 motif "t249" inverser -> prop {inverser:true, motif:“t249”, gagnant_id=j2} -> exec 200, gagnant inversé ; code bidon -> exec 404 + warning dans la conversation ; ROADMAP row 249 ; SPEC 249 ; 1276 checks

| ✅ | 249-A statique : corriger_match a inverser: { type: boolean } + validation « gagnant_id invalide (…) — joueurs du match : #j1 et #j2 ; pour inverser, passe inverser: true » + motif nettoyé (regex inverser) ; systemPrompt : inverser: true + motif raison courte ; exec catch réinjecte ⚠ (hors 409) ; stub met args.inverser ; label ðŒ aussi sur inverser |  |
| ✅ | 249-B live : « corrige le match CODE à 1-N motif "t249" inverser le vainqueur » -> prop { inverser: true, motif: "t249" (nettoyé), gagnant_id: j2 } -> exec PIN -> 200, gagnant bien inversé (j2), audit agent_corriger_match |  |
| ✅ | 249-C live + docs : exec d’une prop invalide (code wb9-998) -> 404 { Match introuvable … wb1-002 } + message assistant « ⚠ Proposition non exécutée » réinjecté dans la conversation ; ROADMAP row 249 + ✅ fait (249) ; SPEC **249** ; 1276 checks |  |

## 250. Agent : outil de lecture lire_matchs_joueur — chercher les matchs d’un joueur par PSEUDO (avant: le LLM devait joindre ids->pseudos lui-même et répondait « aucun match » à tort, ex. SebM dans wb1-011) ; tool avec LEFT JOIN joueur, filtre pseudo insensible à la casse, renvoie {code, id, etat, score, j1, j2, table} ; stub: branche « cherche les matchs de X » + réponse après outil de lecture (sinon boucle d’appels) ; systemPrompt: lire_matchs_joueur pour chercher par pseudo ; live: « cherche les matchs du joueur <pseudo> » -> réponse avec le pseudo et un code wbN-xxx, pas « aucun match » ; ROADMAP row 250 ; SPEC 250 ; 1276 checks

| ✅ | 250-A statique : TOOLS240 + lire_matchs_joueur (param pseudo, LEFT JOIN joueur j1/j2, code padStart(3), filtre pseudo insensible à la casse) ; stub: réponse après tool de lecture (role === tool, hors PROPOSITION) + branche cherche -> lire_matchs_joueur ; systemPrompt: lire_matchs_joueur pour chercher par pseudo |  |
| ✅ | 250-B live : « cherche les matchs du joueur <pseudo> » (stub) -> lire_matchs_joueur -> réponse assistant contenant le pseudo ET un code wbN-xxx (pas « aucun match ») |  |
| ✅ | 250-C docs : ROADMAP row 250 + ✅ fait (250) ; SPEC **250** ; 1276 checks |  |

## 251. Fix remontée LB→F après correction d’un match amont (bye en cascade) : setJoueurDansSuivant rouvre en ‘prevu’ une cible terminée dont le gagnant n’est plus dans le match, retirerJoueurDuCible idem (jamais sur un match en cours), annulerEnAval lit la cible AVANT le retrait et retire le bon perdant (ancienPerdant), rafraichirPrets() après correction/forfait/rouvrir/joueurs admin ; live DKO k=1 taille 32 avec blancs : SebM perd WB1 -> bye LB1 -> F1 ; inversion du WB1 -> LB1 re-bye avec le nouveau perdant -> F1 rempli + invariant « gagnant ∈ match » ; ROADMAP row 251 ; SPEC 251 ; 1276 checks

| ✅ | 251-A statique : reset 251 dans setJoueurDansSuivant (sA251, gagnant stale -> prevu) + retirerJoueurDuCible (gStale251, guard en_cours, ended_at NULL) + annulerEnAval (sS/sP lus avant retrait, ancienPerdant) + rafraichirPrets() appelé dans corrigerScore/declarerForfait/rouvrirMatch/setJoueursAdmin |  |
| ✅ | 251-B live : SebM perd WB1 -> LB1 vs blanc auto-terminé (bye, gagnant = SebM) -> SebM présent dans le match F suivant |  |
| ✅ | 251-C live : après inversion du vainqueur du WB1, invariant « tout match terminé a un gagnant parmi ses 2 joueurs » respecté, le LB1 est re-bye (gagnant = nouveau perdant) et le match F suivant reçoit ce joueur |  |
| ✅ | 251-D docs : ROADMAP row 251 + ✅ fait (251) ; SPEC **251** ; 1276 checks |  |

## 252. Agent : NUMÉRO de table (pas l’id interne 979) dans lire_etat/lire_matchs_joueur + pseudos joints dans lire_etat + recherche joueur INSENSIBLE À LA CASSE (lire_joueurs gagne un filtre pseudo, stub extrait le pseudo depuis raw pour conserver la casse, branche « détail des matchs » -> lire_etat) ; systemPrompt règle casse/numéro ; live : match lancé sur table 1 -> lire_etat renvoie "table":1 + pseudos ; « cherche le joueur <pseudo en minuscules> » -> match malgré la casse ; ROADMAP row 252 ; SPEC 252 ; 1276 checks

| ✅ | 252-A statique : lire_etat matchs_liste avec j1p/j2p (LEFT JOIN joueur) et table = M.tableNumero ; lire_joueurs param pseudo + filtre toLowerCase ; stub raw.match /i + call lire_joueurs/lire_etat ; systemPrompt INSENSIBLES À LA CASSE |  |
| ✅ | 252-B live : « détail des matchs » -> lire_etat renvoie les pseudos (j1/j2) et le NUMÉRO de table ("table":1), pas l’id interne |  |
| ✅ | 252-C live : « cherche le joueur <pseudo en minuscules> » -> lire_joueurs insensible à la casse, réponse avec le pseudo en casse d’origine (Z25203) |  |
| ✅ | 252-D docs : ROADMAP row 252 + ✅ fait (252) ; SPEC **252** ; 1276 checks |  |

## 253. Réparation au boot des matchs incohérents (gagnant hors match, héritage bug 251) : reparerMatchsIncoherents253() rouvre en prevu (audit reparation_boot_253), appelé au boot dans server.js puis rafraichirPrets() re-joue les byes ; idempotent ; byes valides (gagnant dans le match) jamais touchés ; test unitaire test/repair-unit.js en CI (step repair-unit + ci-rapport) ; batterie 253-B live ; ROADMAP row 253 ; SPEC 253 ; 1276 checks

| ✅ | 253-A statique : reparerMatchsIncoherents253 dans matchs.js + exporté ; appel au boot dans server.js (try/catch, log [boot 253], rafraichirPrets si n>0) ; tests.yml step repair-unit + ci-rapport |  |
| ✅ | 253-B live : node test/repair-unit.js -> exit 0, 0 FAIL (corruption -> réparation -> byes conservés -> invariant OK -> idempotent) |  |
| ✅ | 253-C docs : ROADMAP row 253 + ✅ fait (253) ; SPEC **253** ; 1276 checks |  |

## 254. Suite de non-régression élargie (test/regression.js, read-only, CI local + post-deploy) : sécurité (injection SQL/XSS en query annuaire, id NaN -> 404, body > 256ko -> 413, headers nosniff/CSP/DENY), agent exec/messages DELETE 401, isolation club (?club= et X-Club), parité i18n des 4 dicts de common.js, PWA plateforme (manifest-plateforme + icon-plateforme-192) ; live : regression.js contre le serveur de la batterie -> 0 ÉCHEC et >= 30 checks ; ROADMAP row 254 ; SPEC 254 ; 1276 checks

| ✅ | 254-A statique : regression.js contient les nouveaux marqueurs 254 (injection, 413, nosniff, I18N_ES, manifest-plateforme, agent/exec 401, ?club= bogus) |  |
| ✅ | 254-B live : node test/regression.js contre le serveur de la batterie (BASE=http://127.0.0.1:4582) -> 0 ÉCHEC et >= 30 checks (19 de 247 + 14 de 254) |  |
| ✅ | 254-C docs : ROADMAP row 254 + ✅ fait (254) ; SPEC **254** ; 1276 checks |  |

## 255. Cas limites structurels : DKO k=3 taille 128 (structureBracket WB=112 / LB 4 tours / F 5 tours, câblage perdant WB(t,p)->LB(2t-2,p) slot 2, simu complète -> terminé + champion), consolante 3 tours taille 32 (lb1..lb4 + f1..f2, PUT consolante_tours en cours -> 409, 2 tournois terminés avec champion, invariant gagnant∈match pendant toute la simu) ; ROADMAP row 255 ; SPEC 255 ; 1276 checks

| ✅ | 255-A statique : structureBracket(128, double, k=3) -> WB=112, LB=96 (4 tours), F=31 (5 tours) ; perdant WB(t,p) -> LB(2t-2,p) slot 2 pour t=2,3 ; dernier tour LB -> F slot 2 |  |
| ✅ | 255-B live : DKO k=3 taille 128 — rounds wb1..3 + lb1..4 + f1..5 au tirage ; simu complète -> terminé + champion |  |
| ✅ | 255-C live : consolante 3 tours taille 32 — PUT consolante_tours en inscription -> 200 (modifiable), après tirage -> 200 verrouillé (valeur inchangée = 3) ; consolante = lb1..lb4 + f1..f2 ; simu -> 2 tournois terminés avec champion ; invariant gagnant∈match OK pendant toute la simu |  |
| ✅ | 255-D docs : ROADMAP row 255 + ✅ fait (255) ; SPEC **255** ; 1276 checks |  |

## 256. Audit sécurité des routes : scan statique (0 route mutante /api/admin|/api/super sans middleware require*, 12 routes publiques mutantes toutes rate-limitées via ratePublic256, headers nosniff/CSP/DENY, blocage progressif du PIN, rate limits compte insc/conn/oubli/reinit/email) ; live : 429 atteints sur /api/joueur (60), /api/tournoi/rsvp (30), /api/match/:id/manche (60/match/IP) et /api/compte/reinit (10) avec IP fake dédiées, et PAS de 429 sur une autre IP ; ROADMAP row 256 ; SPEC 256 ; 1276 checks

| ✅ | 256-A statique : 0 route mutante admin/super sans middleware require* (85 routes mutantes scannées) ; ratePublic256 présent ; les 12 routes publiques mutantes sont rate-limitées ; headers nosniff/CSP/DENY ; pinBloque progressif ; comptes.js rateLimit insc/conn/oubli/reinit/email |  |
| ✅ | 256-B live : 429 atteints sur /api/joueur (60/10min), /api/tournoi/rsvp (30), /api/match/:id/manche (60/match/IP) et /api/compte/reinit (10) avec IP fake dédiées ; une AUTRE IP n’est pas bloquée |  |
| ✅ | 256-C docs : ROADMAP row 256 + ✅ fait (256) ; SPEC **256** ; 1276 checks |  |

## 257. Mise à jour de la documentation : GUIDE_ADMIN (section 14 agent LLM 240-252 + bloc tests §12 à jour avec repair-unit/regression), GUIDE_UTILISATEUR (format du tournoi : double KO, consolante, tableau final, blanc/bye, codes wb1-002), GUIDE_DEPLOY (section variables d’environnement : LLM_*/AGENT_RATE_*/RATE_*_MAX, note réparation boot 253, artefacts ci-rapport, anti-flood 256 dans Sécurité), README (bullet consolante + repair-unit dans les tests) ; ROADMAP row 257 ; SPEC 257 ; 1276 checks

| ✅ | 257-A docs : GUIDE_ADMIN §14 agent (## 14. 🤖, lien docs/GUIDE_LLM.md, AGENT_RATE_MAX, 1276 checks + node test/repair-unit.js + node test/regression.js dans le bloc tests) ; GUIDE_UTILISATEUR (Consolante, wb1-002, blanc) ; GUIDE_DEPLOY (AGENT_RATE_MAX, RATE_JOUEUR_MAX, reparation_boot_253, ci-rapport) ; README (Consolante automatique) |  |
| ✅ | 257-B docs : ROADMAP row 257 + ✅ fait (257) ; SPEC **257** ; 1276 checks |  |

## 258. Série chaos (simu-chaos.js en sous-processus, config réduite) : toutes les actions publiques + table de marque, invariants après chaque mutation (0x500, gagnant dans le match, unicité des tables en_cours, anti-rematch) + fix libererTableSiReattribuee258 ; statique (marqueurs + étape CI + ci-rapport) ; ROADMAP row 258 ; SPEC 258 ; 1276 checks

| ✅ | 258-A statique : simu-chaos.js couvre les familles d’actions (compte/joueur/match public+admin/chat/fil/dispo/defi/signalement/agent/club) + invariants (gagnant-hors-match, table-double, rematch) ; fix libererTableSiReattribuee258 dans matchs.js (helper + 4 appels) ; étape CI simu-chaos + chaos-out.txt dans ci-rapport |  |
| ✅ | 258-B live : simu-chaos (2 tournois, taille<=32, 120 steps, seed 258258) -> exit 0, 0 ÉCHEC, 0 erreur 500 |  |
| ✅ | 258-C docs : ROADMAP row 258 + ✅ fait (258) ; SPEC **258** ; 1276 checks |  |

## 259. Sécurité de la saisie des scores (code d’accès par match + tournoi score_protege, 403 sans code) + anti-spoof des suppressions de messages anonymes (token hashé sha256, plus de check pseudo) + audit des 429 reinit ; front : &k= dans matchUrl/push, badge code, X-Match-Acces, tpc_msgtok_, cases création/édition ; sw v242 ; ROADMAP row 259 ; SPEC 259 ; 1276 checks

| ✅ | 259-A statique : migrations db.js (code_acces + remplissage boot, score_protege, token_hash x2) ; creerMatch génère le code ; accesMatch259 + 4 routes match instrumentées ; vueMatch expose acces ; chat/fil POST renvoient un token hashé ; DELETE vérifie le hash ; reinit 429 audité ; push &k= ; front X-Match-Acces + matchUrl &k= + badge + tpc_msgtok_ + cases ; sw v242 |  |
| ✅ | 259-B live : tournoi score_protege=1 — manche sans code -> 403, mauvais code -> 403, bon code (acces exposé par etat) -> bande 200 + manche 200 ; PUT score_protege=false -> 200 puis manche SANS code -> 200 (legacy) ; tournoi.score_protege relu à 0 |  |
| ✅ | 259-C live : chat/fil POST renvoient un token (201) ; DELETE mauvais token ou pseudo seul (spoof) -> 403 ; bon token -> 200 ; reinit 429 atteint et audité (reinit_429) |  |
| ✅ | 259-D docs : ROADMAP row 259 + ✅ fait (259) ; SPEC **259** ; 1276 checks |  |

## 260. Agent renforcé : SSE (/api/agent/sse) + quota LLM mensuel par club (agent_usage, AGENT_QUOTA_MSGS / quotas_json.agent_msgs, 429 audité) + GET /api/agent/usage + 4 nouveaux outils (lire_dispos, lire_actus, publier_actu, terminer_tournoi) + tokens LLM remontés ; front : EventSource + ligne quota ; sw v243 ; ROADMAP row 260 ; SPEC 260 ; 1276 checks

| ✅ | 260-A statique : table agent_usage ; quotaAgent260/bumpAgentUsage260 + clientsAgent260/broadcastAgent260 + routes /api/agent/sse et /api/agent/usage + 429 quota audité dans POST message ; exec/DELETE broadcastent ; 4 nouveaux outils TOOLS240 + branches stub + prompt + usage callLLM240 + bumpAgentTokens260 ; couperTournoiNet exporté ; front EventSource /api/agent/sse + /api/agent/usage + majQuota260 ; sw v243 |  |
| ✅ | 260-B live : quota LLM mensuel — AGENT_QUOTA_MSGS = msgs+2 -> 2 messages 202 puis 429 « Quota LLM du club atteint » + audit agent_quota_260 ; GET /api/agent/usage expose max/msgs/mois/provider |  |
| ✅ | 260-C live : GET /api/agent/sse -> 200 text/event-stream + event hello, puis event agent poussé à l’insertion d’un message ; 401 sans compte |  |
| ✅ | 260-D live : outils agent 260 — « publie une actu » -> prop publier_actu -> exec 200 + actu visible publiquement ; « termine le tournoi » -> prop terminer_tournoi -> exec 200 + statut termine + audit agent_action ; « dispos » -> lecture lire_dispos répondue |  |
| ✅ | 260-E docs : ROADMAP row 260 + ✅ fait (260) ; SPEC **260** ; 1276 checks |  |

## 261. Agent : saisie live des scores (saisir_bande/saisir_manche/saisir_runout/retirer_manche) + gestion joueurs avancée (statut_joueur/desinscrire_joueur/remplacer_joueur/renommer_joueur) -> 23 outils, actions = propositions cliquables admin auditées agent_*_261 ; stub + prompt + labels ; front : bouton 🎤 dictée vocale (SpeechRecognition, masqué si non supporté) + i18n x4 ; sw v244 ; ROADMAP row 261 ; SPEC 261 ; 1276 checks

| ✅ | 261-A statique : 8 nouveaux outils TOOLS240 (23 au total) + helpers joueurClubAgent261/joueurDuMatchAgent261/tournoiDeJoueur261 + branches stub (désinscrire AVANT inscri) + labels + règle prompt 261 ; front btn-micro-agent-261 (SpeechRecognition/webkitSpeechRecognition, display none si absent, stop dans detruire) + i18n Dictée vocale x4 ; sw v244 |  |
| ✅ | 261-B live : saisie live via agent (stub) sur wb1-001 — « bande gagnée par X » -> prop saisir_bande + exec 200 + casseur = X ; « manche pour X » -> 1-0 ; « runout casse ferme de Y » -> 1-1 ; « retirer une manche à Y » -> retour 1-0 ; match toujours en_cours ; audits agent_saisir_bande_261/manche/runout/retirer_manche_261 |  |
| ✅ | 261-C live : gestion joueurs via agent — « marque le joueur C261 payé » -> prop statut_joueur(paye) + exec 200 + statut paye ; « remplace X par Rempla261 » (tournoi en cours, 0 match joué) -> exec 200 ; « renomme Rempla261 en Renom261 » -> exec 200 + pseudo Renom261 ; « désinscris le joueur C261 » -> exec 200 + joueur supprimé ; audits agent_statut_joueur_261/agent_remplacer_joueur_261/agent_renommer_joueur_261/agent_desinscrire_joueur_261 |  |
| ✅ | 261-D docs : ROADMAP row 261 + ✅ fait (261) ; SPEC **261** ; GUIDE_ADMIN §14 8 nouveaux outils (261) + voix ; README ligne /agent.html (dictée vocale + saisie live) ; 1276 checks |  |

## 262. FIX panneau agent figé (réponse visible seulement en quittant/revenant) : le SW interceptait le flux SSE /api/agent/sse (cache.put sur flux infini -> events perdus) et depuis 260 aucun poll de secours quand EventSource existe ; correctifs : sw exclut TOUS les */sse, api() en cache no-store, resync onopen/onerror, poll de secours permanent (8 s avec SSE, 1,5 s sinon), retry si charger en cours ; sw v245 ; ROADMAP row 262 ; SPEC 262 ; 1276 checks

| ✅ | 262-A statique : sw.js exclut tous les flux SSE ("/api/events" + endsWith("/sse") + "/sw.js") + v245 ; common.js api() cache no-store ; panneau agent : onopen/onerror -> charger(true), setInterval es260?8000:1500 permanent, retry reessaie262 si enCours |  |
| ✅ | 262-B live : /api/agent/sse toujours streamé côté serveur (event hello puis event agent poussé à l’insertion d’un message ; 401 sans compte) — le fix SW ne touche pas au flux |  |
| ✅ | 262-C docs : ROADMAP row 262 + ✅ fait (262) ; SPEC **262** ; 1276 checks |  |

## 263. Agent : forfait/champion par pseudo — fin du bug « joueur #3 » (l’id ne se déduit pas du pseudo Simu03) : forfait_match accepte joueur = id #N ou pseudo résolu dans le match (400 listant les vrais #id + pseudos sinon), terminer_tournoi.champion_id accepte un pseudo, stub forfait|abandon avec le joueur réellement cité, label, règle prompt ; pas de changement front (sw v245) ; ROADMAP row 263 ; SPEC 263 ; 1276 checks

| ✅ | 263-A statique : forfait_match params joueur (id #N ou pseudo) + run via joueurDuMatchAgent261 + 400 listant les 2 vrais joueurs ; terminer_tournoi champion_id par pseudo (joueurClubAgent261) ; stub /(forfait|abandon)/ avec joueurDeMatchStub261 ; label 263 ; prompt « ne se déduit PAS » ; sw inchangé v245 |  |
| ✅ | 263-B live : « forfait du joueur #3 sur wb1-001 » -> prop forfait_match(joueur=#3) -> exec 400 listant les VRAIS ids + pseudos du match ; « abandon de <pseudo> sur wb1-001 » -> prop joueur = vrai id résolu depuis le pseudo -> exec 200, match forfait, gagnant = l’autre joueur, audit agent_forfait |  |
| ✅ | 263-C docs : ROADMAP row 263 + ✅ fait (263) ; SPEC **263** ; 1276 checks |  |

## 264. TV : taille des éléments adaptée à la résolution de l’écran — échelle globale --tvres (design 1920x1080, min(vw/1920, vh/1080) borné 0.5..4, au chargement + au resize via majEchelleTV264) ; tous les clamp() et les px de mise en page de tv.html enveloppés en calc(... * var(--tvres, 1)) (flash cqh suit son bandeau scalé) ; @media 900px intacts ; règles #qr/header/.tv-qr-label ; badge v264 ; sw v246 ; ROADMAP row 264 ; SPEC 264 ; 1276 checks

| ✅ | 264-A statique : majEchelleTV264 + addEventListener resize + --tvres ; clamp enveloppés (>=15) ; px de layout en calc(... * var(--tvres, 1)) (>=20) ; @media max-width:900px intact x2 ; règles 264 #qr / header h1 / tv-qr-label ; badge v264 ; sw v246 |  |
| ✅ | 264-B live + docs : GET /tv.html -> 200, servi avec majEchelleTV264/--tvres ; ROADMAP row 264 + ✅ fait (264) ; SPEC **264** ; 1276 checks |  |

## 265. Anti-spoof DELETE dispo (token_hash sha256 comme chat/fil 259 : token remis une fois à la publication, DELETE vérifie le hash, legacy anonyme -> table de marque seule) + UI super-admin quota LLM par club (quotas.agent_msgs affiché + usage agent_usage mois/msgs/tokens dans la liste + prompt Quotas ligne 3) ; quotasClub expose agent_msgs ; sw v247 ; ROADMAP row 265 ; SPEC 265 ; 1276 checks

| ✅ | 265-A statique : migration token_hash disponibilite + quotasClub agent_msgs ; POST dispo token base64url + sha256 + INSERT token_hash + token renvoyé une fois ; DELETE dispo hash vérifié + legacy (compte ok, anonyme -> 403) ; aucun SELECT ne fuit token_hash ; common.js tokDispo265/estMoiDispo193 token ; dispos.html stocke le token + DELETE body token + removeItem ; joueurs.html idem ; liste super clubs agent_usage ; super-clubs.html agent_msgs (cellule + prompt 300 + PUT body) ; sw v247 |  |
| ✅ | 265-B live : POST /api/dispo anonyme -> 201 + token renvoyé UNE fois ; DELETE sans token -> 403, faux token -> 403 (spoof pseudo impossible), bon token -> 200 ; annonce supprimée ; GET /api/dispos ne fuit pas token_hash ; audit dispo_suppr |  |
| ✅ | 265-C live + docs : PUT /api/super/club quotas.agent_msgs=4242 -> 200 ; GET /api/super/clubs expose quotas.agent_msgs=4242 + agent_usage {mois,msgs,tokens} ; quotas restaurés ; ROADMAP row 265 + ✅ fait (265) ; SPEC **265** ; 1276 checks |  |

## 266. Open Graph / Twitter sur toutes les pages publiques (meta par défaut injectés par le middleware 115 + metaOG266 par entité : match/tournoi/tableau/accueil/club) + routes /api/og/*.png (redirect vers le rendu PNG 17q : 1200x630 OG, 1080x1920 Story) ; 267. partage natif Web Share (boutons match/tournoi/club) + carte/affiche PNG canvas (1200x630, 1080x1920) + UTM dans le beacon usage (slice 80) ; i18n 6 clés x4 ; sw v248 ; ROADMAP 266+267 ; SPEC ; 1276 checks

| ✅ | 266-A statique : middleware 115 injecte og:*/twitter:* par défaut (og:image absolu) ; routes /api/og/defaut|club|match|tournoi|story.png ; usage slice 80 ; common.js metaOG266 + boot + lienPartage267/partager267/boutonPartager267/cartePNG267/telecharger267 + p31 avec query ; metaOG266 appelé dans match/tournoi/tableau/index/leclub ; boutons 267 (btn-carte-match-267, btn-affiche-story-267, Partager le club) ; i18n 6 clés x4 ; sw v248 |  |
| ✅ | 266-B live + vm : /api/og/defaut.png -> PNG 1200x630 ; /api/og/story.png?club=ebpc -> PNG 1080x1920 ; /api/og/club.png -> 1200x630 ; GET /match.html injecte og:site_name + /api/og/defaut.png dans le head ; vm metaOG266 pose og:title/og:image absolu + twitter:card |  |
| ✅ | 266-C docs : ROADMAP rows 266 + 267 + ✅ fait ; SPEC **266** + **267** ; 1276 checks |  |

## 267. Partage natif + mesure UTM : boutons Partager (Web Share API, repli copie) sur match/tournoi/club/admin + carte PNG 1200x630 (match) et affiche Story 1080x1920 (tournoi) téléchargeables ; liens partagés avec utm_source/utm_medium ; beacon usage logue la query (slice 80 serveur+client) ; sw v248 ; 1276 checks

| ✅ | 267-A/B statique + live : helpers 267 dans common.js (lienPartage267 utm_source/utm_medium, partager267 share->copie, boutonPartager267, cartePNG267, telecharger267) + beacon avec query ; POST /api/usage avec query UTM -> 204 accepté ; GET /tableau.html?tournoi_id=..&utm_source=instagram -> 200 + head OG injecté ; bouton partage tournoi + affiche story côté admin ; sw v248 |  |
| ✅ | 267-C docs : README bullet partage social ; ROADMAP 266/267 déjà vus en 266-C ; SPEC 1276 checks |  |

## 268. Bug panneau agent : au clic sur une proposition, HTMLCollection.children.forEach n existe pas (seulement NodeList a forEach) -> TypeError affiche APRES que l action s est executee cote serveur ; corrige en Array.from(zoneP.children).forEach ; une seule occurrence dans tout le front ; sw v249 ; 1276 checks

| ✅ | 268-A statique : common.js desactive les chips via Array.from(zoneP.children).forEach (plus aucun .children.forEach direct dans public/) ; sw v249 |  |
| ✅ | 268-B docs : ROADMAP row 268 + ✅ fait (268) ; SPEC **268** ; 1276 checks |  |

## 269. « L’assistant réfléchit… » clignote pendant la génération de l’agent : classe .agent-reflechit-269 + @keyframes clignote-agent-269 injectés une seule fois dans common.js (garde id style-agent-reflechit-269, prefers-reduced-motion respecté) ; placeholder à l’envoi + retiré par charger() dès l’arrivée des messages ; sw v250 ; 1276 checks

| ✅ | 269-A statique : @keyframes clignote-agent-269 + classe .agent-reflechit-269 injectés (garde style-agent-reflechit-269 + @media prefers-reduced-motion) ; placeholder « réfléchit » avec la classe ; charger() retire les .agent-reflechit-269 (querySelectorAll -> NodeList.forEach OK) ; sw v250 |  |
| ✅ | 269-B docs : ROADMAP row 269 + ✅ fait (269) ; SPEC **269** ; 1276 checks |  |

## 270. Agent terminer_tournoi : l’id n’est JAMAIS deviné — 404 enrichi avec l’id/nom du tournoi actif (omets tournoi_id pour viser l’actif), stub ne passe tournoi_id que s’il est explicitement cité, label « ⛔ Terminer le tournoi actif (sans gagnant) », règle prompt ; pas de changement front (sw v250) ; ROADMAP row 270 ; SPEC 270 ; 1276 checks

| ✅ | 270-A statique : tournoiActifAgent240 404 enrichi (actif de ce club #id « nom » + omets tournoi_id pour viser l’actif) ; stub terminer avec tournoi_id seulement si /tournoi #?(d+)/ cité ; label case terminer_tournoi ; description omets tournoi_id ; règle prompt 270 ; sw inchangé v250 |  |
| ✅ | 270-B live : « termine le tournoi #424242 » -> prop {tournoi_id:424242} -> exec 404 « Tournoi introuvable dans ce club » AVEC l’actif #<tid> en indice ; « termine le tournoi actif sans gagnant » -> prop SANS tournoi_id, label « Terminer le tournoi actif (sans gagnant) » -> exec 200, tournoi terminé champion null, audit agent_terminer_tournoi_260 |  |
| ✅ | 270-C docs : ROADMAP row 270 + ✅ fait (270) ; SPEC **270** ; 1276 checks |  |

## 271. Affiche Story façon poster d’accueil : affichePoster271 (canvas 1080x1920 : fond sombre dégradé + halo/liseré accent, pastille eyebrow, titre ajusté, ligne date·lieu, chips, barre de remplissage inscrits/taille, table271 + boule8_271 en filigrane, QR sur fond blanc, logo) ; cartePNG267 gagne accentBar/radial/ball8/table + pad blanc QR, la carte match 1200x630 passe en fond sombre avec déco ; sw v251 ; ROADMAP row 271 ; SPEC 271 ; 1276 checks

| ✅ | 271-A statique : helpers rgba271/rr271/boule8_271/table271 + affichePoster271 dans common.js ; cartePNG267 avec o.accentBar/o.radial/o.ball8/o.table + pad blanc QR ; admin-tournoi appelle affichePoster271 (eyebrow/titre/quand/chips/pct/insc271/footer) ; match.html carte en fond sombre avec ball8:true, table:true ; sw v251 |  |
| ✅ | 271-B vm : affichePoster271 tourne avec un stub canvas -> Blob rendu (toBlob) + fillText avec le titre « Coupe 271 », l’eyebrow en capitales « INSCRIPTIONS OUVERTES », les chips, le fillTxt « 8/16 inscrits » et le « 8 » de la boule |  |
| ✅ | 271-C docs : ROADMAP row 271 + ✅ fait (271) ; SPEC **271** ; 1276 checks |  |

## 272. Agent creer_tournoi : date jamais devinée — « aujourd’hui »/demain/JJ-MM-AAAA traduit en AAAA-MM-JJ 20:00 réelle (dateDans272, heure locale) côté stub, date passée ou invalide REFUSÉE 400 côté serveur (fin du bug 14/06/2024), date+lieu dans le label, règle prompt ; back-only (sw v251) ; ROADMAP row 272 ; SPEC 272 ; 1276 checks

| ✅ | 272-A statique : dateDans272 + stub traduit aujourd’hui/demain/JJ/MM/AAAA-MM-JJ en date_heure ; run() refuse date passée/invalide (400 « date_heure invalide ou passée ») ; label avec date/lieu ; règle prompt 272 ; sw inchangé v251 |  |
| ✅ | 272-B live : « crée un tournoi aujourd’hui 32 joueurs » -> prop avec date_heure = AAAA-MM-JJ 20:00 FUTURE (regex + Date.parse > now) -> exec 200, tournoi actif avec CETTE date, label la contient ; « le 14/06/2024 » -> prop date_heure « 2024-06-14 20:00 » -> exec 400 « date_heure invalide ou passée » (le bug du 14/06/2024 est bloqué) |  |
| ✅ | 272-C docs : ROADMAP row 272 + ✅ fait (272) ; SPEC **272** ; 1276 checks |  |

## 273. Date/heure RÉELLES du serveur injectées dans le prompt système à chaque appel (systemPrompt240 calcule aj273/dem273/jours273 et pose « Date et heure actuelles du serveur (heure locale) : AAAA-MM-JJ HH:MM — <jour> » + « aujourd’hui » = <date>, « demain » = <date+1> ; la règle 272 utilise ${aj273}) -> le LLM résout les dates relatives sans rien inventer ; back-only (sw v251) ; ROADMAP row 273 ; SPEC 273 ; 1276 checks

| ✅ | 273-A statique : systemPrompt240 calcule m273/aj273/dem273/jours273 et injecte « Date et heure actuelles du serveur (heure locale) : ${aj273} … » + « aujourd’hui » = ${aj273}, « demain » = ${dem273} ; règle 272 -> ${aj273} 20:00 (date injectée en haut) ; commentaire doublon 272 nettoyé ; sw v251 |  |
| ✅ | 273-B/C vm + live : systemPrompt240({nom}) -> prompt avec « Date et heure actuelles du serveur (heure locale) : 2027-01-01 … » et « aujourd’hui » = 2027-01-01 ; live « crée un tournoi aujourd’hui 16 joueurs » -> exec 200, date_heure du tournoi == 2027-01-01 20:00 (calculée côté test) — « aujourd’hui » résolu de bout en bout |  |
| ✅ | 273-D docs : ROADMAP row 273 + ✅ fait (273) ; SPEC **273** ; 1276 checks |  |

## 274. Icône de notif par club — plus jamais le logo EBPC par défaut : `/icone-<slug>.png` slug inconnu/inactif -> 302 `/icon-192.png` (générique) au lieu du club par défaut (avant : logo d’EBPC sur les notifs des autres clubs, vérifié en live : /icone-inconnu == /icone-ebpc) ; payload push `icon`/`badge` en URL absolue si `TPC_PUBLIC_URL` est posé ; `pushInit()` injecte manifeste par CHEMIN du club courant (`/manifest-<slug>.webmanifest`) + apple-touch-icon `/icone-<slug>.png` -> l’app installée depuis une page club a les bonnes icônes (iOS lit l’icône de la PWA installée, pas celle du payload) ; sw v252 ; ROADMAP row 274 ; SPEC 274 ; 1276 checks

| ✅ | 274-A statique : route /icone-:slug17t.png sans repli clubParDefaut (cl274 -> icône générique 302) ; avecIcone116 icon/badge absolus via TPC_PUBLIC_URL (BASE_URL_274) ; pushInit : manifest par chemin du club courant + apple-touch-icon /icone-<slug>.png ; sw v252 |  |
| ✅ | 274-B live : icône posée sur le club par défaut -> /icone-ebpc.png 200 PNG ; /icone-inconnu274.png -> 302 /icon-192.png et PAS le logo du club par défaut (bytes différents de /icone-ebpc.png, identiques à /icon-192.png) ; /api/club-icone?club=ebpc -> 200 PNG inchangé |  |
| ✅ | 274-C docs : ROADMAP row 274 + ✅ fait (274) ; SPEC **274** ; 1276 checks |  |

## 275. Pronostics gratuits (points, jamais d’argent) : table `pronostic` (UNIQUE compte/tournoi/type/cible, modifiable tant que le résultat est inconnu) ; GET /api/pronostics (mes pronos + classement, points calculés à la volée depuis champion_id/gagnant_id : champion exact 10 pts, gagnant de match exact 2 pts) ; POST /api/pronostics (401 sans compte ; champion uniquement en phase inscription, match uniquement prevu/pret, valeur = l’un des 2 joueurs, upsert, audit) ; panneau tournoi.html (select champion, boutons gagnant par match pret, top 5, partage UTM source=prono 267) ; i18n 8 clés x4 ; sw v253 ; ROADMAP row 275 ; SPEC 275 ; 1276 checks

| ✅ | 275-A statique : table pronostic + routes GET/POST /api/pronostics (points à la volée, 401 sans compte, 409 hors fenêtre, upsert, audit) ; tournoi.html renderPronos275 + pronoMatch275 + appel dans init + partage source=prono ; i18n 8 clés x4 ; sw v253 |  |
| ✅ | 275-B live : POST sans compte -> 401 ; prono champion en phase inscription -> 200, upsert (changement d’avis) -> 200, mes[] reflète la valeur courante ; après tirage -> 409 ; prono match (pret) -> 200, valeur hors match -> 400 ; forfait j1 -> gagnant j2 -> mes prono match = 2 points à la volée ; classement non vide ; audit pronostic |  |
| ✅ | 275-C docs : ROADMAP row 275 + ✅ fait (275) ; SPEC **275** ; 1276 checks |  |

## 276. Agent récap auto (idée disruptive #3) : outil d’action `recap_tour` — publie une actu récap des 6 derniers matchs terminés du tournoi actif (codes wb1-001, scores, vainqueurs, forfait), 409 si aucun match terminé, audit agent_action ; stub « récap/résumé/dernier tour » ; label 📝 ; règle prompt ; bouton table de marque « 🤖 Récap auto du tour » (ouvre le panneau agent + envoie la demande) ; i18n x4 ; sw v254 ; ROADMAP row 276 ; SPEC 276 ; 1276 checks

| ✅ | 276-A statique : outil recap_tour (actu INSERT + audit agent_action, 409 si aucun match terminé) ; stub récap/résumé ; label case ; règle prompt 276 ; bouton btn-recap-agent-276 (ouvre btn-agent-242 + POST /api/agent/message) ; i18n « Récap auto du tour » x4 ; sw v254 |  |
| ✅ | 276-B live : tournoi T276 + match terminé (forfait) ; « publie un récap du dernier tour » -> prop recap_tour -> exec 200 ; /api/club-actu contient l’actu « Récap » avec le code wb1-001 et le vainqueur ; audit agent_action recap_tour |  |
| ✅ | 276-C docs : ROADMAP row 276 + ✅ fait (276) ; SPEC **276** ; 1276 checks |  |

## 277. Panneau prono partout + récap auto avec retour : renderPronos277/pronoMatch277 déplacés dans common.js et appelés AUSSI depuis l’accueil (index.html, sous l’affiche du tournoi actif) et /tournoi.html ; bouton btn-recap-agent-276 avec retour visuel « ✅ Demande envoyée à l’assistant » (et alert si le panneau agent est introuvable) ; i18n x4 ; sw v255 ; ROADMAP row 277 ; SPEC 277 ; 1276 checks

| ✅ | 277-A statique : renderPronos277/pronoMatch277 dans common.js ; tournoi.html appelle renderPronos277(t, p275, tournoiId) sans redéfinir ; index.html affiche le panneau pronos sur l’accueil ; bouton récap avec retour « Demande envoyée à l’assistant » + alert si panneau absent ; i18n x4 ; sw v255 |  |
| ✅ | 277-B live : GET /api/pronostics?tournoi_id=<actif> -> 200 {tournoi, mes, classement} ; POST prono (compte) -> 200 ; /index.html ET /tournoi.html servis contiennent renderPronos277 |  |
| ✅ | 277-D vm : renderPronos277 rend le panneau (id panel-pronos-277, titre 🎯 Pronostics, select champion + options, classement, bouton partager ; en en_cours : boutons des 2 joueurs du match pret) |  |
| ✅ | 277-C docs : ROADMAP row 277 + ✅ fait (277) ; SPEC **277** ; 1276 checks |  |

## 278. Navigation club : les pages compte (compte/parametres/amis/mes-matchs) suivent le club quand ?club= est présent (avant 219: forcées plateforme -> depuis « Mon compte » on retombait sur le hub) ; sans ?club= elles restent plateforme ; joueurs/dispos/defis/auth restent plateforme ; SEUL le logo haut-gauche (logo-plateforme-22a -> /?hub=1) renvoie à la plateforme ; l’intercepteur 17s ajoute ?club= aux liens internes depuis toute page club ; sw v256 ; ROADMAP row 278 ; SPEC 278 ; 1276 checks

| ✅ | 278-A statique : le hardcode 219 « pages compte toujours plateforme même avec ?club= » est supprimé (les pages compte retombent sur `return !p20b.get("club")`) ; intercepteur 17s intact (ajoute ?club= hors pages plateforme, garde ?hub=1) ; seul logo-plateforme-22a pointe /?hub=1 ; auth (connexion/inscription/oubli) toujours neutres ; sw v256 |  |
| ✅ | 278-B vm : pageSansClub20a — /compte.html?club=dmo -> false (page CLUB, les liens gardent le club) ; /compte.html sans club -> true (plateforme) ; /parametres.html?club=dmo -> false ; /defis.html?club=dmo -> true (reste plateforme) ; /connexion.html?club=dmo -> true (auth neutre) ; /tableau.html?club=dmo -> false |  |
| ✅ | 278-C docs : ROADMAP row 278 + ✅ fait (278) ; SPEC **278** ; 1276 checks |  |

## 279. Modération scoping tournoi courant + purge des anciens : GET /api/admin/signalements?tournoi_id= filtre par tournoi (panneau = tournoi courant par défaut, case « Voir aussi les anciens tournois ») ; DELETE /api/admin/signalements/purge-anciens (requireAdmin + requireConfirmPin) supprime signalements ET fil_msg des tournois TERMINÉS du club, audit purge_anciens_279 ; front : chargerSignalements205(box, tournoiId), #voir-anciens-279, #btn-purge-anciens-279 (adminApiDestructif) ; i18n 3 clés x4 ; sw v274 ; ROADMAP row 279 ; SPEC 279 ; 1276 checks

| ✅ | 279-A statique : GET signalements avec ?tournoi_id= (tid279) ; DELETE purge-anciens (requireAdmin+requireConfirmPin, DELETE signalement+fil_msg des terminés, audit purge_anciens_279) ; front : chargerSignalements205(box, tournoiId), #voir-anciens-279, #btn-purge-anciens-279 (adminApiDestructif), appel avec tournoiIdActif279 ; i18n x4 ; sw v274 |  |
| ✅ | 279-B live : 2 tournois + 1 signalement chacun + 1 msg fil sur B ; GET sans filtre -> 2 ; GET ?tournoi_id=A -> 1 seul (scoping) ; terminer B ; DELETE purge sans confirm_pin -> 401 ; avec confirm_pin -> 200 {signalements:1, fil:1} ; GET après -> plus que celui de A ; audit purge_anciens_279 |  |
| ✅ | 279-C docs : ROADMAP row 279 + ✅ fait (279) ; SPEC **279** ; 1276 checks |  |

## 280. admin-tournoi : bouton assistant + récap VRAIMENT visibles et page repliée (avant : panneau agent créé en bas de page = "le bouton n'ouvre rien", plantage de render possible entre les deux, et le récap refermait le panneau s'il était déjà ouvert) : barre d'actions sticky en haut (btn-agent-242 + btn-tout-replier-280) ; panel-agent-242 créé juste sous la barre, AVANT le reste du render enveloppé en try/catch (erreur affichée inline) ; scrollIntoView à l'ouverture ; récap : b.click() seulement si panneau fermé + scrollIntoView ; panneaux secondaires en <details class="panneau-replie-280"> repliés par défaut (checklist, signalements auto-ouvert si ouverts>0, chat, overlays, sauvegarde, auto, alertes, distances x2, joueurs 111, simu) + état persisté entre les re-rendus SSE (etatsPanneaux280 + toggle délégué capture) + basculerTout280 ; i18n 2 clés x4 ; sw v274 ; ROADMAP row 280 ; SPEC 280 ; 1276 checks

| ✅ | 280-A statique : barre-actions-280 sticky + btn-tout-replier-280 ; panel-agent-242 entre la barre et `const t = adminTournoiActif()` ; try/catch (e280) ; scrollIntoView x2 (bascule + récap) ; récap `!agentOuvert242` ; attrsDetails280/panneauRepliable280/etatsPanneaux280/toggle délégué/basculerTout280 ; >=4 attrsDetails280(' et >=7 panneauRepliable280(' ; signalements auto-ouvert si ouverts205 > 0 ; i18n Tout replier/Tout déplier x4 ; sw v274 |  |
| ✅ | 280-B vm : render() réel de admin-tournoi.html (common.js + admin-common.js réels) — barre sticky en 1er enfant, panel-agent-242 dans les 3 premiers, fermé au départ ; récap depuis fermé OUVRE le panneau (display '' + monté) ; toggle assistant ferme (none) puis rouvre ('') ; récap depuis ouvert NE referme PAS ; >=6 details panneau-replie-280 tous repliés par défaut ; basculerTout280 ouvre tout puis replie tout ; render qui plante (matchs=null) -> catch(e280), message inline, bouton+panneau toujours présents et le clic fonctionne après |  |
| ✅ | 280-C docs : ROADMAP row 280 + ✅ fait (280) ; SPEC **280** ; 1276 checks |  |

## 281. Assistant « pro » : suggestions cliquables à l’ouverture + listes en tableaux Markdown rendus en vrais <table> : common.js SUGGESTIONS_AGENT_281 + blocSuggestions281 (6 chips, clic = envoi du message) + majSuggestions281 dans le panneau (conversation vide / après « Nouvelle conversation ») ; renduContenu281 (HTML échappé puis tableaux |…| -> <table class="tbl-agent-281">, **gras**, `code`, listes -) + classe bulle-agent-281 sur les messages ; style.css tbl-agent-281 / chip-sugg-281 / bulle-agent-281 ; agent.js : règle 281 dans systemPrompt240 (tableau Markdown obligatoire pour les listes) + tableMd281 dans le stub (JSON -> tableau) + branches stub « liste des joueurs » (avant /inscri[st]/) et « en cours » -> lire_etat ; i18n 6 clés x4 ; sw v274 ; ROADMAP row 281 ; SPEC 281 ; 1276 checks

| ✅ | 281-A statique : SUGGESTIONS_AGENT_281 (6) + blocSuggestions281 + renduContenu281 + inline281 ; bulle-agent-281 + renduContenu281(m.contenu) dans bulle ; majSuggestions281() appelé dans charger + vider + init ; CSS tbl-agent-281/chip-sugg-281/bulle-agent-281/suggestions-agent-281 ; agent.js tableMd281 + règle « TABLEAU Markdown » + branche /liste.*joueurs/ avant /inscri[st]/ + branche en cours -> lire_etat ; i18n 6 clés x4 ; sw v274 |  |
| ✅ | 281-B vm : renduContenu281 réel — tableau Markdown -> <table class="tbl-agent-281"> (th Joueur/Statut, td S281b, ligne |---| sautée), **gras** -> <strong>, `code` -> <code>, - -> <ul>, HTML échappé (&lt;img&gt;, pas de <img) ; blocSuggestions281 -> 6 boutons chip-sugg-281, libellé traduit, clic -> onPick(message) |  |
| ✅ | 281-C live + unité : stub « liste des joueurs » -> réponse assistant en TABLEAU Markdown (en-tête | id | pseudo | statut | + ligne | --- | + lignes de données) ; tableMd281 extrait : JSON liste -> tableau complet, objet lire_etat -> titre « Tournoi » + tableau matchs_liste (code wb1-001), non-JSON -> null |  |
| ✅ | 281-D docs : ROADMAP row 281 + ✅ fait (281) ; SPEC **281** ; 1276 checks |  |

## 282. Agent : « modifier le score » sans match -> propose la liste des matchs en tableau + récap du tour EN TABLEAU : stub /(modif|corrig|sais[ie]|score)/ && !mm -> lire_etat (placé après le calcul de mm, avant /bande/) ; règle 282 dans systemPrompt240 (lire_etat d’abord, choisir le code wb1-002, puis saisir_manche/corriger_match) ; recap_tour publie un tableau Markdown « | Match | Score | Vainqueur | » + |---|---|---| dans l’actu ; actus rendues via renduContenu281 (index.html, leclub.html, admin-actu.html) -> vrais <table> ; sw v274 ; ROADMAP row 282 ; SPEC 282 ; 1276 checks

| ✅ | 282-A statique : recap_tour -> tableau Markdown | Match | Score | Vainqueur | + |---|---|---| dans l’actu ; stub branche /(modif|corrig|sais[ie]|score)/ && !mm -> lire_etat placée après mmRef261 et avant /bande/ ; règle 282 « SANS match désigné » dans le prompt ; index/leclub/admin-actu rendent les actus via renduContenu281 ; sw v274 |  |
| ✅ | 282-B live : récap agent exécuté -> actu « 🏆 Récap » en TABLEAU Markdown (| Match | Score | Vainqueur | + |---| + ligne wb1-…) ; « je veux modifier le score d’un match » (sans code) -> réponse assistant = tableau des matchs EN COURS uniquement (333/334/335 : | code | …, code en cours présent, code du match terminé ABSENT) |  |
| ✅ | 282-C docs : ROADMAP row 282 + ✅ fait (282) ; SPEC **282** ; 1276 checks |  |

## 283. Panneau pronostics (pronos + classement) sur TOUTES les pages publiques : leclub.html (page club « Paris » etc.) et tableau.html (tableau public) l’avaient manqué — désormais, comme l’accueil (277) et /tournoi.html (275), si un tournoi est en inscription/en cours : fetch /api/etat puis /api/pronostics?tournoi_id= et append renderPronos277 ; sw v274 ; ROADMAP row 283 ; SPEC 283 ; 1276 checks

| ✅ | 283-A statique : renderPronos277 branché sur les 4 pages publiques (index 277, tournoi 275, leclub 283, tableau 283) avec /api/pronostics?tournoi_id= ; sw v274 |  |
| ✅ | 283-B live : GET /api/pronostics?tournoi_id= -> 200 {tournoi, mes:[], classement:[]} ; POST champion avec compte -> 200 ; re-GET -> mes=1 (type champion, points 0) + classement top avec le pseudo du compte ; POST sans compte -> 401 |  |
| ✅ | 283-C docs : ROADMAP row 283 + ✅ fait (283) ; SPEC **283** ; 1276 checks |  |

## 284. Pronos « tournoi dans le tournoi » : /pronos.html (saisie champion + matchs à venir/terminés en tableaux, mes points, classement tournoi, panneau admin barème + ajustements audités) + /classement-pronos.html (sélecteur saison, podium 🥇🥈🥉, classement saison avec ajustements) ; barème par club (club.prono_pts_champion/match, défaut 10/2) appliqué à la volée (GET /api/pronostics renvoie regles) + GET /api/pronostics/saison?annee= ; admin PUT regles / POST ajustement / GET ajustements / DELETE ajustement/:id (confirm_pin, audits prono_regles_284, prono_ajustement_284, prono_ajustement_suppr_284) ; table prono_ajustement ; liens depuis renderPronos277 (4 pages) ; i18n 18 clés ×4 ; sw v274 ; ROADMAP 284 ; SPEC 284 ; 1276 checks

| ✅ | 284-A statique : db (prono_ajustement + club.prono_pts_champion/match) ; serveur (reglesProno284, GET pronostics renvoie regles + barème appliqué, routes saison/regles/ajustement/ajustements/suppr) ; 2 pages dans SHELL_175 avec marqueurs ; liens /pronos.html + /classement-pronos.html dans renderPronos277 ; i18n 18 clés ×4 ; sw v274 |  |
| ✅ | 284-B live : GET pronostics -> regles 10/2 ; POST champion (compte) 200 ; PUT regles {20,5} 200 ; re-GET regles 20/5 ; GET saison?annee -> annees + classement (pseudo n=1 pts 0) ; POST ajustement +5 (pseudo) 200 ; saison mes ajust=5 total=5 ; tirage + terminer champion=j1 -> saison mes pts=20 total=25 ; GET ajustements contient ; DELETE ajustement 200 ; PUT regles sans PIN 401 |  |
| ✅ | 284-C docs : ROADMAP row 284 + ✅ fait (284) ; SPEC **284** ; 1276 checks |  |
| ✅ | 284-D front (285) : pronos.html + classement-pronos.html sans ".data." sur api() ; smoke vm du chargement de /pronos.html sans exception, #main rempli (tbl-avenir-284 + mes points) |  |

## 286. Raccourci 🎯 Pronos déplacé dans le burger Compte (compte connecté, pages club) et retiré de renderPronos277 (plus sur l’accueil) ; /pronos.html embarque le classement de la SAISON en bas de page (top 10 visibles, le reste replié via btn-tout-saison-286 / lignes .ligne-suite-286) + lien page complète ; rappelPronos286 : popup overlay-prono-286 à la 1re visite de l’accueil après le lancement (statut en_cours), comptes connectés sans aucun prono, 1x par (club,tournoi,compte) via localStorage ebpc_prono_rappel_286_*, lien direct /pronos.html?tournoi_id= — appelé dans init() et le handler SSE d’index.html ; i18n 5 clés ×4 ; sw v274 ; ROADMAP 286 ; SPEC 286 ; 1276 checks

| ✅ | 286-A statique : burger Compte -> /pronos.html + qsClub17n() gardé par !sansClub92 (connecté, pages club) ; renderPronos277 sans lien pronos ; rappelPronos286 dans common.js, appelé 2x dans index.html (init + SSE), overlay-prono-286 + clé localStorage ebpc_prono_rappel_286_ ; pronos.html : panel-saison-286 + tbl-saison-embed-286 + btn-tout-saison-286 + repli i>=10 (.ligne-suite-286) + api direct sans .data. ; i18n 5 clés ×4 ; sw v274 |  |
| ✅ | 286-B live+vm : T286 créé, tirage -> en_cours, GET pronostics mes=0 puis POST match -> mes=1 ; vm rappelPronos286 : popup affiché 1x (clé posée, 1 appel api) si en_cours + 0 prono ; PAS de popup si prono déjà posé (clé posée), si clé déjà là (0 appel api), si statut inscription |  |
| ✅ | 286-C docs : ROADMAP row 286 + ✅ fait (286) ; SPEC **286** ; 1276 checks |  |

## 287. suivi.html : joueur avec compte visible/sélectionnable UNIQUEMENT par son propre compte (invité ou compte connecté non inscrit -> seulement les joueurs sans compte, garde aussi sur un joueurId mémorisé périmé) ; entrée Pronos du burger Compte sans emoji 🎯 ; pronos.html : garde genProno287 après chaque await (init + SSE ne dupliquent plus le panneau) + en-tête saison incassable (h2 flex:1 min-width:0, lien Page complète nowrap) ; sw v274 ; ROADMAP 287 ; SPEC 287 ; 1276 checks

| ✅ | 287-A statique : suivi.html visibles = !compte_id OU compte_id == compte courant + garde render() joueurId périmé ; menu Compte Pronos sans 🎯 ; pronos.html genProno287 + 5 gardes après await + header saison (flex:1;min-width:0 / nowrap;flex-shrink:0) ; sw v274 |  |
| ✅ | 287-B live+vm : /api/etat expose compte_id sur les joueurs ; /suivi.html et /pronos.html 200 ; vm suivi.html : invité voit UNIQUEMENT les joueurs sans compte ; compte inscrit auto-sélectionné (joueurId=2) ; compte non inscrit avec joueurId périmé -> reset, ne voit RIEN (288) ; invité avec joueurId périmé -> voit seulement les sans-compte |  |
| ✅ | 287-C docs : ROADMAP row 287 + ✅ fait (287) ; SPEC **287** ; 1276 checks |  |

## 288. suivi.html : compte connecté non inscrit au tournoi -> panneau 🔒 « Tu n’es pas inscrit à ce tournoi — aucun joueur à suivre » et AUCUN bouton joueur (même les joueurs sans compte sont cachés) ; invité (pas de compte) -> toujours uniquement les joueurs sans compte ; compte inscrit -> auto-sélection inchangée ; i18n 1 clé ×4 ; sw v274 ; ROADMAP 288 ; SPEC 288 ; 1276 checks

| ✅ | 288-A statique : suivi.html bloc 288 (state.compte && !inscrit -> panneau 🔒 + return, avant le sélecteur) + visibles inchangé pour invité ; i18n clé 288 ×4 ; sw v274 |  |
| ✅ | 288-B live+vm : T288 créé + /api/etat 200 (compte_id exposé) + /suivi.html 200 ; vm : compte connecté NON inscrit -> panneau « inscrit » + AUCUN joueur (ni Anon1 ni SebM) ; invité -> uniquement Anon1 (pas SebM) |  |
| ✅ | 288-C docs : ROADMAP row 288 + ✅ fait (288) ; SPEC **288** ; 1276 checks |  |

## 289. Pronos de matchs : un match auto-lancé (en_cours) n'apparaissait plus dans /pronos.html (filtre prevu/pret) et le serveur refusait le prono. Désormais : pronoOuvert289 (commun) autorise le prono tant qu'aucune manche n'est terminée (prevu/pret, ou en_cours à 0-0 — anti-triche : dès 1-0 c'est fermé 409) ; tbl-avenir-284 affiche TOUS les matchs non terminés avec colonne Score (live pour les en_cours 🔴) et boutons désactivés 🔒 quand fermé ; renderPronos277 (panneaux des 4 pages) idem ; i18n 1 clé ×4 ; sw v274 ; ROADMAP 289 ; SPEC 289 ; 1276 checks

| ✅ | 289-A statique : serveur autorise en_cours à 0-0 (409 si score > 0) ; pronoOuvert289 dans common.js et utilisé dans renderPronos277 (prets inclut en_cours, boutons disabled) ; pronos.html tbl-avenir-284 sur prevu+pret+en_cours avec colonne Score + 🔴 + disabled 🔒 ; i18n clé 289 ×4 ; sw v275 |  |
| ✅ | 289-B live : tirage -> prono sur match 200 ; match lancé (en_cours 0-0) -> prono encore 200 (valeur modifiée) ; 1 manche jouée (1-0) -> prono 409 ; GET mes contient le prono match (valeur j2, points 0) |  |
| ✅ | 289-C docs : ROADMAP row 289 + ✅ fait (289) ; SPEC **289** ; 1276 checks |  |

## 290. Quiz du jour éducatif (sans classement) : banque déplacée dans src/quiz-bank/ depuis 318 (524 questions ; 101 à l’origine) — vérifiées : blackball FFB/WEPF + ultimate FBEP/IEPF + différences, 8-ball WPA, snooker, matériel, histoire, joueurs internationaux, compétitions/équipes) + questionDuJour déterministe par (club, jour UTC) ; table quiz_reponse (1 réponse unique par compte/club/jour) ; GET /api/quiz/jour (question SANS la bonne réponse, maReponse+explication si déjà répondu, stats perso) + POST /api/quiz/repondre (401 sans compte, 400 index invalide, idempotent) ; page /quiz.html + widget panel-quiz-290 sur l’accueil + entrée « Quiz du jour » dans le burger Compte (compte connecté, pages club) ; i18n 11 clés ×4 ; sw v274 ; ROADMAP 290 ; SPEC 290 ; 1276 checks

| ✅ | 290-A statique : banque >= 100 questions valides (4 options, a dans la plage, explication) + questionDuJour déterministe par club/jour ; db quiz_reponse (UNIQUE compte/jour, plateforme depuis 292) ; routes /api/quiz/jour + /api/quiz/repondre ; quiz.html (panel-quiz-290, btn-rep-290-, panel-stats-quiz-290) ; widget renderQuizWidget290 dans common.js + appelé dans index.html ; entrée Quiz du jour dans le burger Compte (hub seul depuis 294) ; i18n 11 clés ×4 ; sw v274 |  |
| ✅ | 290-B live : GET /api/quiz/jour -> 200 question 4 options SANS bonne réponse, total>=100, index déterministe (2 GET identiques) ; POST sans compte 401 ; index 99 -> 400 ; POST bonne réponse (compte) -> 200 bonne=true ; re-POST -> dejaRepondu, bonne inchangée ; re-GET -> maReponse.bonne=true + stats (repondues>=1, correctes>=1, serie>=1) |  |
| ✅ | 290-C docs : ROADMAP row 290 + ✅ fait (290) ; SPEC **290** ; 1276 checks |  |

## 291. Version mixte SW : pronos.html redéfinit localement pronoOuvert289 si absent du common.js servi (repli, même règle 289) ; index.html garde les appels aux fonctions récentes de common.js par typeof (renderQuizWidget290 widget quiz, rappelPronos286 popup) ; sw v274 ; ROADMAP 291 ; SPEC 291 ; 1276 checks

| ✅ | 291-A statique : repli pronoOuvert289 dans pronos.html (typeof !== function) ; index.html : typeof renderQuizWidget290 + 2x typeof rappelPronos286 ; sw v274 |  |
| ✅ | 291-B vm smoke : pronos.html exécuté SANS pronoOuvert289 dans le scope (vieux common.js) -> repli local -> rendu complet (tbl-avenir-284, mes points) sans panneau « Erreur : » |  |
| ✅ | 291-C docs : ROADMAP row 291 + ✅ fait (291) ; SPEC **291** ; 1276 checks |  |

## 292. Quiz plateforme : questionDuJour(jour) sans clubId (même question du jour pour TOUS les clubs) ; quiz_reponse UNIQUE(compte_id, jour) avec migration de l’ancienne contrainte par club (recréation propre, 1re réponse conservée) ; routes /api/quiz/* en jour-only (club_id gardé en info) ; entrée « Quiz du jour » du burger Compte aussi sur le hub ; widget quiz aussi sur l’accueil hub (initHub20a) ; sw v274 ; ROADMAP 292 ; SPEC 292 ; 1276 checks

| ✅ | 292-A statique : quiz.js hash sans clubId (questionDuJour(jour)) ; db migration idx_quiz_compte_jour + quiz_reponse_mig292, plus d’UNIQUE inline par club ; serveur questionDuJour(jour) x2 + WHERE compte_id/jour ; burger Compte : Quiz du jour gardé par if (sansClub92) (hub seul, 294) ; index.html : widget dans initHub20a ; sw v274 |  |
| ✅ | 292-B live : question du jour identique quel que soit le club (même index, hash sans clubId) ; réponse faite dans le club par défaut -> maReponse visible depuis un AUTRE club (q292) = plateforme ; re-POST depuis q292 -> dejaRepondu=true (une seule réponse par compte/jour globalement) |  |
| ✅ | 292-C docs : ROADMAP row 292 + ✅ fait (292) ; SPEC **292** ; 1276 checks |  |

## 293. Banque de questions enrichie : +43 questions vérifiées (101 au total) — règles ultimate FBEP/IEPF (2 visites après faute, bille en main dans la zone de casse, 8 à la casse = recasse par le même joueur, choix de la couleur à la casse, WEPF devenue IEPF en 2024 affiliée WPA, Blackpool, UFAP→FBEP 1999), différences blackball WPA vs ultimate vs 8-ball américain (tir libre vs 2 visites, bille en main partout vs zone de casse, aucune annonce, poches arrondies vs en pointe, blanche plus petite à cause des monnayeurs), matériel (table 6×3 à 7×3,5 ft, 16 billes, Aramith Pro-Cup, baulk, craie, rest, carambole sans poches), arbitrage (pied au sol, billes arrêtées, 3 fautes = perte de manche, déplacer la blanche interdit) ; seuils 290 relevés à 100 (>=, banque 101 à l’origine, 524 depuis 318) ; ROADMAP 293 ; SPEC 293 ; 1276 checks

| ✅ | 293-A statique : banque >= 101 questions valides (4 options non vides, a dans 0..3, explication, catégorie non vide) — 101 à l’origine, 524 depuis 318 (src/quiz-bank/) ; catégories ultimate + différences présentes (Ultimate (FBEP), Blackball vs ultimate, Blackball vs 8-ball) |  |
| ✅ | 293-B live : GET /api/quiz/jour -> 200, total = taille de la banque (101 à l’origine, 524 depuis 318), index déterministe (2 GET identiques) et cohérent avec questionDuJour local, question 4 options SANS bonne réponse exposée |  |
| ✅ | 293-C docs : ROADMAP row 293 + ✅ fait (293) ; SPEC **293** ; 1276 checks |  |

## 293b/294. Quiz 100% plateforme côté front : le lien « ↗ Quiz du jour » du widget accueil (renderQuizWidget290) ne porte plus ?club= (href /quiz.html nu) ; l’entrée « Quiz du jour » du burger Compte n’apparaît QUE sur le hub (if (sansClub92)) — plus dans le menu des pages club ; /quiz.html servi sans club (200, panel-quiz-290) ; sw v274 ; ROADMAP 294 ; SPEC 294 ; 1276 checks

| ✅ | 294-A statique : widget quiz -> href /quiz.html SANS qsClub17n (plus de ?club=) ; burger Compte : entrée Quiz du jour gardée par if (sansClub92) (hub seul), plus de quiz dans le menu club ; sw v274 |  |
| ✅ | 294-B live : GET /quiz.html sans ?club= -> 200 (panel-quiz-290 présent) ; GET /api/quiz/jour sans header X-Club -> 200, question 4 options, total = banque (>= 101 ; 524 depuis 318) — aucun club requis |  |
| ✅ | 294-C docs : ROADMAP row 294 + ✅ fait (294) ; SPEC **294** ; 1276 checks |  |

## 295. Support de présentation : public/pitch.html = deck 12 slides autonome (nav clavier ←→/clic/Échap, hash #n, barre de progression, impression PDF), marque The Pool Corner, anti-flash thème, concurrence (CueScore/Scoreholio/RackerTracker/CompuSport/Challonge/TournamentApp/CompetHub/FFB), différenciation, modèle freemium ~10 €/club/mois, roadmap, démo ; docs/PITCH.md = script slide par slide + sources + FAQ ; AUCUNE page existante modifiée (sw v274 inchangé, pitch.html hors SHELL, servie network-first) ; ROADMAP 295 ; SPEC 295 ; 1276 checks

| ✅ | 295-A statique : pitch.html existe (anti-flash ebpc_theme, >= 10 slides class="slide", nav ArrowRight, marque The Pool Corner, table concurrence CueScore+Scoreholio+Challonge, AUCUN tarif chiffré nous-mêmes (296), démo fly.dev, pas de /admin.html, pas de .data., sw v274 inchangé et pitch.html HORS SHELL_175) ; docs/PITCH.md (script + sources + FAQ) |  |
| ✅ | 295-B live : GET /pitch.html -> 200, sert le deck (The Pool Corner + slides + CueScore) sans aucun paramètre de club |  |
| ✅ | 295-C docs : ROADMAP row 295 + ✅ fait (295) ; SPEC **295** ; 1276 checks |  |

## 296. Pitch v2 : nos tarifs retirés du deck (plus de 10 €/0 € — prix indicatifs des concurrents conservés) ; nav arrière réparée (boutons ◀ ▶ btn-prev-296/btn-next-296, hashchange live #n, swipe tactile touchstart/touchend, Échap = slide 1) ; slide « Le produit en images » + maquette écran TV CSS ; 3 visuels servis depuis public/pitch/ (accueil.png capture réelle, splash.png 1280×720 PWA, partage.png 1200×630) ; docs/PITCH.md à jour (14 slides, script, FAQ sans montants) ; sw v274 inchangé (pitch + images hors SHELL, network-first) ; ROADMAP 296 ; SPEC 296 ; 1276 checks

| ✅ | 296-A statique : plus de nos tarifs dans pitch.html (ni 10 € ni 0 € ; prix concurrents présents ex. 25 €/mois) ; nav arrière : btn-prev-296 + btn-next-296 + hashchange + touchstart (swipe) + ArrowLeft + stopPropagation ; 3 images src="/pitch/..." et fichiers public/pitch/*.png existants ; maquette TV .tv-mock ; sw v274 inchangé et /pitch/ hors SHELL |  |
| ✅ | 296-B live : GET /pitch.html -> 200 avec btn-prev-296 + /pitch/hub.png (galerie 297) et SANS 10 € ; GET /pitch/accueil.png -> 200 image/png (magic PNG 0x89 0x50 + dims lus) |  |
| ✅ | 296-C docs : ROADMAP row 296 + ✅ fait (296) ; SPEC **296** ; 1276 checks |  |

## 297. Pitch v3 : galerie produit — 16 visuels servis depuis public/pitch/ (captures réelles : hub, accueil club, pronos, défis, tableau matchs mobile, tableau tournoi, table de marque, gestion tournoi, fiche joueur, mes matchs, annuaire joueurs, assistant IA, console super-admin + splash PWA + carte partage) répartis en 4 slides (grid2 x4 + shots x3), deck 17 slides ; docs/PITCH.md à jour ; sw v274 inchangé (images hors SHELL, network-first) ; ROADMAP 297 ; SPEC 297 ; 1276 checks

| ✅ | 297-A statique : 16 PNG dans public/pitch/ (tous magic PNG lus), 13 nuevos référencés dans le deck (refs >= 13), 17 slides, grid2 présent, toujours pas de 10 €/0 € (tarifs), sw v274 inchangé et /pitch/ hors SHELL |  |
| ✅ | 297-B live : GET /pitch.html -> 200 avec galerie (hub.png + grid2 + 17 slides) ; GET /pitch/tableau-matchs.png et /pitch/console.png -> 200 image/png (magic PNG) |  |
| ✅ | 297-C docs : ROADMAP row 297 + ✅ fait (297) ; SPEC **297** ; 1276 checks |  |

## 298. Time-clock global du match (#7) : tournoi.time_clock_minutes (0 = OFF par défaut à la création ; si activé, durée défaut 60 min = 1h, plage 1..480) modifiable par PUT même tournoi lancé (logué audit maj_tournoi) ; match.mort_subite ; match_event type time_clock (migration table recréée) ; vueMatch expose time_clock {minutes, deadline, deadline_ms} + mort_subite ; verifierTimeClocks298 (setInterval 5s + appelé dans etatGlobal) : à la deadline le leader (+ de manches) gagne, égalité -> mort_subite puis la prochaine manche/runout déclarée termine le match ; front : champs admin création+édition (timeclock/timeclock-min, edit-timeclock/edit-timeclock-min), chipChrono298 (ticker global data-deadline) dans matchCard + TV (grille + grande vue), i18n 2 clés x4 (Temps restant, Mort subite), sw v274 ; ROADMAP 298 ; SPEC 298 ; 1276 checks

| ✅ | 298-A statique : db time_clock_minutes + mort_subite + event time_clock (CHECK recréé) ; serveur POST/PUT acceptent time_clock/time_clock_minutes (tcMin298 clamp 1..480 défaut 60, tcEdit298 même lancé) + INSERT/UPDATE + vueMatch time_clock/mort_subite + verifierTimeClocks298 + setInterval + appel etatGlobal ; matchs.js mort_subite dans declarerManche+declarerRunout ; front champs admin (timeclock/edit-timeclock) + bodies POST/PUT ; chipChrono298 dans common.js + matchCard + tv.html (cell-meta + tv-table) ; i18n Temps restant/Mort subite x4 ; sw v274 |  |
| ✅ | 298-B live : création time-clock 60 min (tournoi.time_clock_minutes=60) ; 2 matchs lancés -> time_clock {minutes:60, deadline≈started+1h} sur les 2, mort_subite=false ; PUT à chaud 5 min -> 200 et valeur 5 (même lancé) ; PUT off -> 0 ; deadline passée (started_at -61 min via DB) + GET etat -> mA terminé gagnant=leader 1-0, mB mort_subite=1 encore en cours, events time_clock + audit_log écrits ; manche suivante sur mB -> terminé gagnant=déclarant |  |
| ✅ | 298-C docs : ROADMAP row 298 + ✅ fait (298) ; SPEC **298** ; 1276 checks |  |

## 299. Prévision de lancement des matchs (niveau tableau) : previsionsLancement299 côté serveur — durée moyenne constatée des matchs terminés du tournoi (started_at/ended_at), sinon time-clock 298 si actif, sinon 25 min ; les matchs en cours libèrent leur table à started_at + durée (plafonné à la deadline time-clock), les tables libres lancent tout de suite ; file prevu/pret ordonnée (WB<LB<F, tour, position) -> est_lancement_ms par match exposé dans vueTournoiComplet (+ prevision299.duree_moyenne_s) ; front : chipEstLancement299 « ≈ HH:MM » dans matchCard (tableau/admin/match), i18n 1 clé x4 ; sw v274 ; ROADMAP 299 ; SPEC 299 ; 1276 checks

| ✅ | 299-A statique : previsionsLancement299 dans server.js (duree moyenne termine / time_clock / 25 min, freeTimes tables libres + est fin en_cours plafonnée deadline, file prevu/pret WB<LB<F) + prev299 dans vueTournoiComplet (est_lancement_ms sur matchs map + prevision299.duree_moyenne_s) ; chipEstLancement299 dans common.js + matchCard (garde typeof) ; i18n Lancement estimé x4 ; sw v274 |  |
| ✅ | 299-B live : 1 match terminé (durée moyenne mesurée) + 1 en cours -> les matchs prevu/pret ont est_lancement_ms >= now, ordre croissant selon la file (WB<LB<F, tour, position), AUCUN est sur le match en cours, prevision299.duree_moyenne_s exposé |  |
| ✅ | 299-C docs : ROADMAP row 299 + ✅ fait (299) ; SPEC **299** ; 1276 checks |  |

## 300. UX quotas super-clubs : parsing tolérant du prompt quotas — séparateurs acceptés : espaces / virgules / points-virgules / retours à la ligne, donc « 3 50 100 » sur UNE ligne passe (avant : split strict ligne à ligne -> NaN -> alerte générique) ; valeur manquante = 0 (illimité) ; message d’erreur PAR CHAMP avec la valeur reçue et la plage (0-50 tournois / 0-100000 joueurs / 0-1000000 msgs LLM) ; exemple « 3 50 100 » dans le texte du prompt ; serveur inchangé (validerQuotas37) ; sw v274 ; ROADMAP 300 ; SPEC 300 ; 1276 checks

| ✅ | 300-A statique : super-clubs.html — nums300 (split multi-séparateurs + flatMap split espaces + filter vide), défauts 0, boucle champs300 {nom, brut, v, max}, alerte « Quotas invalides — » + champ + valeur reçue + plage, prompt avec exemple « 3 50 100 » ; ancien parsing ligne-à-ligne et ancienne alerte générique retirés ; sw v274 |  |
| ✅ | 300-B live : PUT quotas {tournois_actifs:3, joueurs:50, agent_msgs:100} -> 200 (validerQuotas37 : entiers 0-50 / 0-100000 / 0-1000000, 0 = illimité) ; GET /api/super/clubs reflète 3/50/100 sur q300 ; PUT hors bornes (51) -> 400 avec le nom du champ ; PUT non entier (« 3 50 100 » brut non parsé) -> 400 ; club supprimé |  |
| ✅ | 300-C docs : ROADMAP row 300 + ✅ fait (300) ; SPEC **300** ; 1276 checks |  |

## 301. Refacto modulaire (1re extraction) : routeur /api/quiz déplacé de src/server.js vers src/routes/quiz.js — factory à dépendances explicites ({ db, logAuditReq }) -> express.Router(), montage app.use("/api/quiz", …) à la même place dans server.js (ordre des middlewares conservé : auth/session/contexte club avant), URLs et réponses identiques, AUCUN changement fonctionnel ; checks 290-A/292-A adaptés pour lire le routeur ; sw inchangé v274 (aucun changement front) ; ROADMAP 301 ; SPEC 301 ; 1276 checks

| ✅ | 301-A statique : src/routes/quiz.js = module.exports factory ({ db, logAuditReq }) -> express.Router() avec quizStats290 + router.get("/jour") + router.post("/repondre") + require("../quiz") + logAuditReq ; server.js monte app.use("/api/quiz", require("./routes/quiz")({ db, logAuditReq })) et ne contient plus app.get("/api/quiz/…"), require("./quiz") ni quizStats290 ; sw v274 inchangé |  |
| ✅ | 301-B docs : ROADMAP row 301 + ✅ fait (301) ; SPEC **301** ; 1276 checks |  |

## 302. Refacto modulaire (2e extraction) : routeur /api/agent (POST /message, GET /usage, GET /sse, GET /messages, POST /exec, DELETE /messages) + helpers agentPeutAgir240, rate-limit agentRate240/AGENT_RATE_250, quota quotaAgent260/bumpAgentUsage260, SSE clientsAgent260/broadcastAgent260 déplacés de src/server.js vers src/routes/agent.js — factory à dépendances explicites, montage app.use("/api/agent", …) à la même place, URLs/réponses identiques, SSE inchangé (mêmes chemins, le sw exclut déjà */sse) ; checks 240-A/246-A/260-A adaptés ; sw inchangé v274 ; ROADMAP 302 ; SPEC 302 ; 1276 checks

| ✅ | 302-A statique : src/routes/agent.js = factory ({ db, logAudit, logAuditReq, auteurAdmin, majEtBroadcast, estAdminSession, roleClubSession, verifierPinAdmin }) -> express.Router() avec agentPeutAgir240 + agentRate240/AGENT_RATE_250 + clientsAgent260/broadcastAgent260 + quotaAgent260/bumpAgentUsage260 + router.post("/message") + router.get("/usage") + router.get("/sse") + router.get("/messages") + router.post("/exec") + router.delete("/messages") + require("../agent") ; server.js monte app.use("/api/agent", …) et ne contient plus app.*("/api/agent/…"), agentPeutAgir240, quotaAgent260, broadcastAgent260, clientsAgent260 ni require("./agent") ; sw v274 inchangé |  |
| ✅ | 302-B docs : ROADMAP row 302 + ✅ fait (302) ; SPEC **302** ; 1276 checks |  |

## 303. Quiz du jour = page PLATEFORME (bug « redirigé vers un club ») : /quiz.html ajouté à PAGES_HUB20a + cas « toujours plateforme » dans pageSansClub20a (miroir de /dispos.html : true même avec ?club= et un club mémorisé -> plus de thème/logo/badge de club sur la page) + exemption dans l’intercepteur de clic 17s (href /quiz.html jamais de ?club= ajouté, même depuis une page club : entrée burger hub + lien du widget accueil) ; sw v274 ; ROADMAP 303 ; SPEC 303 ; 1276 checks

| ✅ | 303-A statique : PAGES_HUB20a contient /quiz.html + ligne « pathname === /quiz.html » return true (toujours plateforme, même avec ?club=) + intercepteur 17s exempte href.startsWith("/quiz.html") (jamais de ?club= au clic) ; entrée burger Compte « Quiz du jour » (hub seul) et lien du widget pointent toujours sur /quiz.html en clair ; sw v274 |  |
| ✅ | 303-B vm : pageSansClub20a rejouée sur matrice — /quiz.html = true (plateforme) SANS ?club= même avec ebpc_club=dmo mémorisé, AUSSI avec ?club=dmo et ?hub=1 ; /tableau.html + club mémo = false (comportement club inchangé) ; hub / = true, /?club=dmo = false |  |
| ✅ | 303-C docs : ROADMAP row 303 + ✅ fait (303) ; SPEC **303** ; 1276 checks |  |

## 304. Refacto modulaire (3e extraction) : domaine comptes converti en Router factory — src/comptes.js expose désormais compteRoutes304(deps) => express.Router() (24 routes, chemins complets conservés : /api/compte/…, /api/comptes/recherche, /api/push/test) ; nouveau point d’entrée src/routes/comptes.js ; server.js monte app.use(require("./routes/comptes")(…)) à la même place ; middlewareSession inchangé (app.use ligne 90) ; AUCUN changement fonctionnel ; checks 172/181/200 adaptés ; sw inchangé v274 ; ROADMAP 304 ; SPEC 304 ; 1276 checks

| ✅ | 304-A statique : src/comptes.js — compteRoutes304({ baseUrl, tournoiActif, tournoiInscription19c, majEtBroadcast, vueMatch }) construit express.Router() + return router, 24 router.(get|post|put|delete)( conservés tels quels, plus aucun app.* ni registerCompteRoutes dans le module, require("express") ajouté, export compteRoutes304 ; src/routes/comptes.js = point d’entrée (module.exports = compteRoutes304 de ../comptes) ; server.js monte app.use(require("./routes/comptes")(…)) et ne contient plus registerCompteRoutes ; sw v274 inchangé |  |
| ✅ | 304-B live : routes du Router monté répondent comme avant — GET /api/compte/moi sans session -> 200 { compte: null } ; GET /api/compte/amis sans session -> 401 ; GET /api/comptes/recherche -> 200 { comptes: [...] } |  |
| ✅ | 304-C docs : ROADMAP row 304 + ✅ fait (304) ; SPEC **304** ; 1276 checks |  |

## 305. Refacto modulaire (4e extraction) : zone super-admin /api/super/* (17 routes : scan, annuaire refresh/liste/ajout/suppression/édition, clubs, club CRUD, comptes, compte/:id/role, kpi, audit, compte/:id/actif, base export/import) + middlewares requireSuperZone/requireConfirmGlobal + handlers super-only (vueComptesTous, handlerSuperModifClub, salleConsole238, handlerKpi37, handlerAuditSuper37, handlerActifCompte37) extraits de src/server.js vers src/routes/super.js — factory à dépendances explicites (handlers partagés avec /api/admin/* passés en deps), montage app.use à la même place, parseur 25mb sur /api/super/base/import conservé dans server.js (ligne 31), AUCUN changement fonctionnel ; checks 17i/37/238/239 adaptés ; sw inchangé v274 ; ROADMAP 305 ; SPEC 305 ; 1276 checks

| ✅ | 305-A statique : src/routes/super.js = factory superRoutes305({ db, logAuditReq, clubParDefaut, quotasClub, validerQuotas37, reloadAnnuaire237, geocoder165, providerGeocode165, handler* partagés, estAdminSession, ipClient, pinBloque, pinEchec, pinAttempts, hashPin, getSetting }) -> express.Router() avec 17 router.(get|post|put|delete)("/api/super/…") + requireSuperZone/requireConfirmGlobal/vueComptesTous/handlerSuperModifClub/salleConsole238/handlerKpi37/handlerAuditSuper37/handlerActifCompte37 déplacés + return router ; server.js monte app.use(require("./routes/super")(…)) et ne contient plus app.*("/api/super/…"), requireSuperZone, handlerKpi37, handlerSuperModifClub, salleConsole238 — mais garde handlerListeClubs/handlerCreateClub/handlerSuppressionClub/handlerRoleGlobal/handlerExportBase/handlerImportBase (partagés /api/admin) et le parseur 25mb ligne 31 ; sw v274 inchangé |  |
| ✅ | 305-A2 statique : server.js ne contient plus de routes super (app.* "/api/super/") hors parseur 25mb, ni les handlers/middlewares déplacés ; handlers partagés conservés ; sw v274 |  |
| ✅ | 305-B live : zone super répond comme avant via le Router monté — GET /api/super/scan (code global) -> 200 { super_admin: true, via: "global" } ; mauvais PIN -> 401 ; GET /api/super/kpi -> 200 (clubs, comptes, par_club) ; GET /api/super/clubs -> 200 { clubs: [...] } |  |
| ✅ | 305-C docs : ROADMAP row 305 + ✅ fait (305) ; SPEC **305** ; 1276 checks |  |

## 306. Refacto modulaire (5e extraction) : routes push (GET /api/push/vapid-public, POST /api/push/subscribe, POST /api/push/unsubscribe) converties en Router factory — src/push.js expose désormais pushRoutes306({ vueMatch }) => express.Router() (3 routes, chemins complets conservés, notifiers inchangés) ; nouveau point d’entrée src/routes/push.js ; server.js monte app.use(require("./routes/push")(…)) à la même place ; AUCUN changement fonctionnel ; sw inchangé v274 ; ROADMAP 306 ; SPEC 306 ; 1276 checks

| ✅ | 306-A statique : src/push.js — pushRoutes306({ vueMatch }) construit express.Router() + 3 router.(get|post)("/api/push/…") + return router, plus aucun app.* ni registerPushRoutes, require("express") ajouté, export pushRoutes306 (notifiers inchangés) ; src/routes/push.js = module.exports = pushRoutes306 de ../push ; server.js monte app.use(require("./routes/push")(…)) et ne contient plus registerPushRoutes ; sw v274 inchangé |  |
| ✅ | 306-B live : routes du Router monté répondent comme avant — GET /api/push/vapid-public -> 200 { publicKey } sans compte ; POST /api/push/subscribe sans session -> 401 ; POST /api/push/unsubscribe sans session -> 401 |  |
| ✅ | 306-C docs : ROADMAP row 306 + ✅ fait (306) ; SPEC **306** ; 1276 checks |  |

## 307. Refacto modulaire (6e extraction) : hub SSE de l état (/api/events) extrait de src/server.js vers src/routes/sse.js — factory sseRoutes307() retourne { router, broadcast, clients } ; server.js monte app.use(sseRouter307) à la place de l ancien app.get("/api/events") et garde les mêmes noms broadcast/clients (majEtBroadcast + arrêt propre SIGTERM/SIGINT inchangés) ; URL /api/events inchangée (le sw l exclut déjà) ; AUCUN changement fonctionnel ; sw inchangé v274 ; ROADMAP 307 ; SPEC 307 ; 1276 checks

| ✅ | 307-A statique : src/routes/sse.js = module.exports sseRoutes307() -> { router, broadcast, clients } avec router.get("/api/events") (writeHead SSE + hello + ping 25 s + close) ; server.js : destructure { router: sseRouter307, broadcast, clients } + app.use(sseRouter307) à l ancienne place, plus de "function broadcast" / "const clients = new Set()" / app.get("/api/events"), l arrêt propre itère toujours clients (bye) ; sw exclut /api/events et v274 inchangé |  |
| ✅ | 307-B live : GET /api/events (Router monté) -> 200 text/event-stream + event hello ; après une mutation (suppression/création de tournoi -> majEtBroadcast), le hub broadcast « update » arrive sur le flux (broadcast du sse.js) |  |
| ✅ | 307-C docs : ROADMAP row 307 + ✅ fait (307) ; SPEC **307** ; 1276 checks |  |

## 308. Refacto modulaire (7e extraction) : cluster AUTH de src/server.js vers src/middleware/auth.js — factory authMiddleware308({ db, getSetting }) retournant { pinAttempts, publicRate256, ipClient, ratePublic256, pinBloque, pinEchec, verifierPinAdmin, estAdminSession, roleClubSession, requireAdmin, requireConfirmPin, auteurAdmin, requireSuperAdmin, hashPin, superAdminSoumis, requireRoleClub } ; server.js destructure les mêmes noms à la place des anciennes définitions (routes et monteur super inchangés textuellement) ; AUCUN changement fonctionnel ; checks 17g/256 adaptés ; sw inchangé v274 ; ROADMAP 308 ; SPEC 308 ; 1276 checks

| ✅ | 308-A statique : src/middleware/auth.js = module.exports authMiddleware308({ db, getSetting }) avec require("crypto") + les 13 fonctions/consts déplacés (ipClient, ratePublic256, pinBloque, pinEchec, verifierPinAdmin, estAdminSession, roleClubSession, requireAdmin, requireConfirmPin, auteurAdmin, requireSuperAdmin, hashPin, superAdminSoumis, requireRoleClub, pinAttempts, publicRate256) + return { … } ; server.js : destructure require("./middleware/auth")({ db, getSetting }) + plus aucune "function requireAdmin("/"function verifierPinAdmin(" etc. + les routes continuent d utiliser les noms (ex app.delete(..., requireAdmin, requireConfirmPin, ...) intact) + le monteur super reçoit toujours pinAttempts/hashPin/estAdminSession en deps ; sw v274 inchangé |  |
| ✅ | 308-B live : auth déplacé répond comme avant — GET /api/admin/super avec le code global -> 200 { super_admin: true } (requireAdmin + superAdminSoumis du middleware/auth.js) ; mauvais PIN -> 401 ; sans PIN -> 401 |  |
| ✅ | 308-C docs : ROADMAP row 308 + ✅ fait (308) ; SPEC **308** ; 1276 checks |  |

## 309. Refacto modulaire (8e extraction) : résolution du club courant (req.club) extraite de src/server.js vers src/middleware/club.js — factory clubMiddleware309({ clubParSlug, clubParDefaut }) retournant { clubDepuisHote20, middleware } ; contrat conservé (X-Club/?club= 404 si inconnu, « plateforme » = défaut, sous-domaine, sinon club par défaut) ; server.js destructure les mêmes noms et monte app.use(clubCourant309) à la même place, les autres usages de clubDepuisHote20 (manifeste 17o, ?club= 115) inchangés ; AUCUN changement fonctionnel ; check 20 adapté ; sw inchangé v274 ; ROADMAP 309 ; SPEC 309 ; 1276 checks

| ✅ | 309-A statique : src/middleware/club.js = module.exports clubMiddleware309({ clubParSlug, clubParDefaut }) avec clubDepuisHote20 + le middleware (x-club/?club=, 404 Club inconnu, plateforme, sous-domaine host, req.club = club || clubParDefaut()) + return { clubDepuisHote20, middleware: clubCourant309 } ; server.js : destructure + app.use(clubCourant309), plus de "function clubDepuisHote20" ni du app.use anonyme de résolution, mais "const hostClub17o = clubDepuisHote20(req.headers.host);" conservé ; sw v274 inchangé |  |
| ✅ | 309-B live : résolution du club identique — /api/etat sans club -> 200 (club par défaut) ; ?club=ebpc (X-Club) -> 200 ; ?club=inconnu -> 404 « Club inconnu » |  |
| ✅ | 309-C docs : ROADMAP row 309 + ✅ fait (309) ; SPEC **309** ; 1276 checks |  |

## 310. Refacto modulaire (9e extraction) : noyau « état » + audit de src/server.js vers src/services/ — services/audit.js (logAuditReq, dep auteurAdmin) + services/etat.js (16 fonctions : etatGlobal, vueTournoiListe/Complet, tournoiActif(s), tournoiInscription19c, vueMatch, vueAmical216, h2hPourMatchs, calculerStats, distancesMap, previsionsLancement299, codeMatchRow/codesLances, notifierAutoLances, majEtBroadcast ; deps explicites { broadcast, verifierAlertes82, pointsParTournoi, themeDuClub, alertes82Seui, verifierTimeClocks298 }, db/M/bracket/push en require directs) + services/index.js qui compose ; server.js destructure les mêmes noms après le middleware auth (routes/monteurs inchangés) ; AUCUN changement fonctionnel ; checks 197/216/299 adaptés ; sw inchangé v274 ; ROADMAP 310 ; SPEC 310 ; 1276 checks

| ✅ | 310-A statique : src/services/etat.js = createEtatServices310({ broadcast, verifierAlertes82, pointsParTournoi, themeDuClub, alertes82Seui, verifierTimeClocks298 }) avec require("../db")/(M="../matchs")/"../bracket"/"../push" + les 16 fonctions déplacées + return { … } ; services/audit.js = createAuditServices310({ auteurAdmin }) + logAuditReq + require("../db") ; services/index.js compose les deux ; server.js : require("./services")({ broadcast, …, auteurAdmin }) + destructure des 17 noms, plus aucune "function etatGlobal("/"function majEtBroadcast("/"function logAuditReq(" ; sw v274 inchangé |  |
| ✅ | 310-B live : services déplacés répondent comme avant — GET /api/etat -> 200 (etatGlobal+vueTournoiListe du services) ; POST tournoi T310 -> 200 puis /api/etat liste T310 dans actifs (majEtBroadcast/logAuditReq du services) ; GET /api/admin/journal?q=tournoi -> 200 avec entrée (logAuditReq du services/audit.js) |  |
| ✅ | 310-C docs : ROADMAP row 310 + ✅ fait (310) ; SPEC **310** ; 1276 checks |  |

## 311. Refacto modulaire (10e extraction) : 18 routes matchs (/api/match/:id/stats|arbitre|bande|manche|runout|retirer|annuler216 + /api/admin/match/:id/lancer|joueurs|table|correction|rouvrir|suspendre|forfait|referee|referee/regenerer|events + DELETE event/:eventId) extraites de src/server.js vers src/routes/matchs.js — factory matchRoutes311({ matchDuClub, accesMatch259, tokenRef199, refTokenMatch199, requireAdminOuRef199, requireAdmin, requireConfirmPin, auteurAdmin, estAdminSession, roleClubSession, ipClient, ratePublic256, codeMatchRow, logAuditReq, majEtBroadcast, vueMatch }) + require ../db/../matchs/../bracket/../push ; montage app.use à la place de la 1re route (tous les middlewares globaux sont avant), chemins complets, AUCUN changement fonctionnel ; assertions match redirigées vers RMATCH ; sw inchangé v274 ; ROADMAP 311 ; SPEC 311 ; 1276 checks

| ✅ | 311-A statique : src/routes/matchs.js = module.exports matchRoutes311({ …16 deps… }) -> express.Router() avec 18 router.(get|post|put|delete)("/api/(admin/)?match/…") en chemins complets + return router + require ../db/../matchs/../bracket/../push ; server.js monte app.use(require("./routes/matchs")({ … })) et ne contient plus aucune app.*("/api/…match…") ; sw v274 inchangé |  |
| ✅ | 311-B live : routes match du Router monté répondent comme avant — GET /api/match/:id/stats -> 200 ; POST /api/match/:id/bande -> 200 et le match passe en_cours dans /api/etat |  |
| ✅ | 311-C docs : ROADMAP row 311 + ✅ fait (311) ; SPEC **311** ; 1276 checks |  |

## 312. Refacto modulaire (11e extraction) : 31 routes tournoi/joueurs/tirage (/api/tournois*, /api/joueur*, /api/admin/tournoi* : création/PUT/DELETE/cloturer/rouvrir/rappels/rollback/export/usage/import + tirage, joueurs admin/simulation/paiement/remplace/rsvp/valider + /api/joueur + rsvp) extraites de src/server.js vers src/routes/tournoi.js — factory tournoiRoutes312({ 14 helpers locaux + 9 services + 4 auth }) + require ../db/../matchs/../bracket/../push ; montage app.use à la place de la 1re route tournoi ; chemins complets, AUCUN changement fonctionnel ; assertions redirigées vers RTOUR ; sw inchangé v274 ; ROADMAP 312 ; SPEC 312 ; 1276 checks

| ✅ | 312-A statique : src/routes/tournoi.js = module.exports tournoiRoutes312({ …27 deps… }) -> express.Router() avec 31 router.(get|post|put|delete)("/api/…tournoi|joueur|tirage…") en chemins complets + return router + require ../db/../matchs/../bracket/../push/express ; server.js monte app.use(require("./routes/tournoi")({ … })) et ne contient plus aucune app.*("/api/…tournoi|joueur|tirage…") ; sw v274 inchangé |  |
| ✅ | 312-B live : routes tournoi du Router monté répondent comme avant — POST /api/admin/tournoi T312 -> 200 (actif) ; GET /api/tournois -> 200 avec T312 ; GET /api/tournois/:id -> 200 { tournoi } ; POST /api/joueur (inscription publique) -> 200/201 ; DELETE /api/admin/tournoi/:id -> 200 |  |
| ✅ | 312-C docs : ROADMAP row 312 + ✅ fait (312) ; SPEC **312** ; 1276 checks |  |

## 313. Refacto modulaire (12e extraction) : 46 routes /api/admin/* (pronostics, alertes, auto, evenement, distances, terminer, signalements, chat/ban, simuler, comptes, audit, club*, dispo, fil, actu, base/*) extraites de src/server.js vers src/routes/admin.js — factory adminRoutes313({ 45 deps }) + require ../db (db+setSetting+clubParDefaut+quotasClub+validerQuotas37)/../matchs/../push/../comptes ; montage app.use après le dernier span admin (après les const TABLES_CLUB/geocodeRate165) ; chemins complets, AUCUN changement fonctionnel ; assertions redirigées vers RADM ; sw inchangé v274 ; ROADMAP 313 ; SPEC 313 ; 1276 checks

| ✅ | 313-A statique : src/routes/admin.js = module.exports adminRoutes313({ …45 deps… }) -> express.Router() avec 46 router.(get|post|put|delete)("/api/admin/…") en chemins complets + return router + require ../db/../matchs/../push/../comptes/express ; server.js monte app.use(require("./routes/admin")({ … })) après le dernier span admin (donc après const TABLES_CLUB et const geocodeRate165) et ne contient plus aucune app.*("/api/admin/…") ; sw v274 inchangé |  |
| ✅ | 313-B live : routes admin du Router monté répondent comme avant — GET /api/admin/audit (requireAdmin) -> 200 ; GET /api/admin/clubs (requireAdmin+requireSuperAdmin, PIN global) -> 200 ; GET /api/admin/club/prefs -> 200 ; GET /api/admin/club/comptes (requireRoleClub) -> 200 { comptes } ; DELETE /api/admin/audit (requireConfirmPin via confirm_pin) -> 200 { ok, supprimes } |  |
| ✅ | 313-C docs : ROADMAP row 313 + ✅ fait (313) ; SPEC **313** ; 1276 checks |  |

## 314. Refacto modulaire (13e extraction) : 42 routes /api publiques restantes (etat, usage, elo, clubs, annuaire, plateforme*, club-theme/actu/calendrier/banniere/tv-fond/icone/splash/stats, og/*, pronostics*, stats-joueurs, classement-saison, signalement, chat*, dispo*, fil*, defi*, qrcode.svg) extraites de src/server.js vers src/routes/public.js — factory publicRoutes314({ 38 deps }) + require express/crypto/qrcode/../db (db+clubParDefaut+clubParSlug)/../bracket/../push/../comptes ; montage app.use avant /api/health (après toutes les const, aucun chevauchement de chemins) ; /api/health et les 5 routes pages (manifest*, icone-:slug, splash/:slug) restent dans server.js (avant express.static) ; AUCUN changement fonctionnel ; assertions redirigées vers RPUB ; sw inchangé v274 ; ROADMAP 314 ; SPEC 314 ; 1276 checks

| ✅ | 314-A statique : src/routes/public.js = module.exports publicRoutes314({ …38 deps… }) -> express.Router() avec 42 router.(get|post|put|delete)("/api/…") en chemins complets + return router + require express/crypto/qrcode/../db/../bracket/../push/../comptes ; server.js monte app.use(require("./routes/public")({ … })) avant /api/health (qui reste dans server.js, les 5 routes pages sont sorties dans pages.js en 315) et ne contient plus aucune app.*("/api/…public…") ; sw v274 inchangé |  |
| ✅ | 314-B live : routes publiques du Router monté répondent comme avant — GET /api/etat -> 200 ; GET /api/clubs, /api/plateforme, /api/annuaire, /api/club-theme -> 200 ; GET /api/qrcode.svg?text= -> 200 image/svg+xml ; POST /api/usage -> 200/204 ; DELETE /api/chat/msg/:id sans compte -> 404 « Message introuvable » (route atteinte, pas « Route inconnue ») |  |
| ✅ | 314-C docs : ROADMAP row 314 + ✅ fait (314) ; SPEC **314** ; 1276 checks |  |

## 315. Refacto modulaire (14e et dernière extraction) : les 5 dernières routes hors /api/ de server.js (/manifest-plateforme.webmanifest, /manifest.webmanifest, /manifest-:slug17t.webmanifest, /icone-:slug17t.png, /splash/:slug17t/:dim17t) extraites vers src/routes/pages.js — factory pagesRoutes315({ 8 deps }) + require express/../db (clubParSlug+clubParDefaut) ; factory club 309 remontée avant le montage (clubDepuisHote20) ; montage à la place de la 1re route page, AVANT le middleware 115 et express.static (public/manifest.webmanifest statique ne doit pas shadow) ; server.js = pur assemblage (requires + middlewares + 10 routeurs + /api/health + 404 + erreur + boot) ; AUCUN changement fonctionnel ; assertions redirigées vers RPAGES ; sw inchangé v274 ; ROADMAP 315 ; SPEC 315 ; 1276 checks

| ✅ | 315-A statique : src/routes/pages.js = module.exports pagesRoutes315({ …8 deps… }) -> express.Router() avec 5 router.*("/…" hors /api/) en chemins complets + return router + require express/../db ; server.js monte app.use(require("./routes/pages")({ … })) à la place de la 1re route page, avant express.static et avant le middleware 115, avec la factory club 309 remontée avant le montage ; plus aucune app.*("/…" hors /api/) dans server.js ; /api/health reste ; sw v274 inchangé |  |
| ✅ | 315-B live : routes pages du Router monté répondent comme avant — GET /manifest-plateforme.webmanifest -> 200 manifest+json ; GET /manifest.webmanifest?club=ebpc -> 200 avec name du club ; GET /manifest-ebpc.webmanifest -> 200 ; GET /icone-ebpc.png -> 200 image OU 302 vers /icon-192.png ; GET /splash/ebpc/640x1136.png -> 200 image/png ; GET /index.html -> 200 text/html avec apple-touch-startup-image (middleware 115 intact) ; GET /api/health -> 200 (reste dans server.js) |  |
| ✅ | 315-C docs : ROADMAP row 315 + ✅ fait (315) ; SPEC **315** ; 1276 checks ; server.js = assemblage (0 route hors /api/health) |  |

## 316. Ménage final : tous les helpers métier restants de src/server.js (88 déclarations : création/suppression tournoi, thème club, codec PNG, images, géocodage, sauvegardes base/club, alertes, time-clocks, défis, tokens réf, KPI usage) extraits dans src/lib/helpers.js — factory helpers316({ deps auth+services+config }) + require ../db/../matchs/../bracket/../push/../comptes/../i18n/node, mêmes noms réexportés et destructurés dans server.js juste après la factory club 309 ; server.js = assemblage pur (requires + middlewares + 11 montages + /api/health + 404 + boot, 704 lignes) ; AUCUN changement fonctionnel ; assertions redirigées vers LHELP ; sw inchangé v274 ; ROADMAP 316 ; SPEC 316 ; 1276 checks

| ✅ | 316-A statique : src/lib/helpers.js = module.exports helpers316({ …deps… }) -> return { …noms… } + require ../db/../matchs/../bracket/../push/../comptes/../i18n/crypto/fs/path/zlib ; server.js câble const helpers316 = require("./lib/helpers")({ … }) + destructure après la factory club 309, avant tous les montages ; plus aucune function/const helper dans server.js (insererTournoi176, themeDuClub, handlerExportBase, geocoder165, encoderPng17q, defiParId217 absents) ; /api/health + 404 + boot restent ; sw v274 inchangé |  |
| ✅ | 316-B live : helpers du module lib/helpers.js toujours appelés par les routeurs — POST /api/admin/tournoi T316 (insererTournoi176) -> 200 actif ; GET /api/etat (themeDuClub via services) -> 200 ; GET /manifest.webmanifest?club=ebpc (themeDuClub/iconeClub17o via pages) -> 200 name EBPC ; POST /api/joueur -> 200/201 ; DELETE /api/admin/tournoi/:id (supprimerTournoiComplet) -> 200 |  |
| ✅ | 316-C docs : ROADMAP row 316 + ✅ fait (316) ; SPEC **316** ; 1276 checks |  |

## 317. Specs techniques détaillées : docs/ARCHITECTURE.md (stack, arborescence src/, ordre d'assemblage de server.js, 11 routeurs + préfixes, db/migrations/sauvegardes, sécurité, SSE/push, front + SW v274, batterie + suites + CI, déploiement Fly + env, workflow de livraison) ; README lien ; ROADMAP 317 ; SPEC 317 ; 1276 checks

| ✅ | 317-A docs : ARCHITECTURE.md présent avec markers clés (# ARCHITECTURE, src/routes/, lib/helpers.js, tpc-app-v287, recharge 2×, batterie, Fly.io) + README lien + ROADMAP row 317 + ✅ fait (317) + SPEC **317** + 1276 checks |  |

## 318. Banque du quiz passée à 500+ questions : la banque quitte src/quiz.js → src/quiz-bank/ (00-base.js = les 101 questions 290/293 verbatim + 11 fichiers d’extensions 318 : règles blackball, ultimate FBEP/IEPF, 8-ball WPA, comparatifs blackball/ultimate/8-ball, arbitrage/fautes, snooker/carambole/billard russe/pool anglais, matériel, technique, histoire, joueurs/compétitions, records & divers) + index src/quiz-bank.js ([].concat des require, régénéré au readdir trié) ; src/quiz.js = require("./quiz-bank") + questionDuJour inchangé (déterministe par jour UTC, plateforme depuis 292) ; 524 questions, 16 catégories, questions uniques, format {cat,q,options[4],a,exp} inchangé ; routes /api/quiz/* inchangées ; sw v274 (back only, pas de bump) ; ROADMAP 318 ; SPEC **318** ; 1276 checks

| ✅ | 318-A statique : banque >= 500 questions valides (4 options non vides, a 0..3, exp > 10 car., cat) + questions uniques + >= 15 catégories ; src/quiz.js require ./quiz-bank et ne contient plus de littéral de question ; src/quiz-bank.js = [].concat(...) listant chaque fichier src/quiz-bank/*.js (readdir trié, >= 10 fichiers) ; questionDuJour déterministe + index dans la plage ; sw v274 inchangé (back only) |  |
| ✅ | 318-B live : GET /api/quiz/jour -> 200 total >= 500, question 4 options SANS bonne réponse, index = questionDuJour local ; POST /api/quiz/repondre (compte) -> 200 ok + bonneReponse = a de la question du jour ; re-POST -> dejaRepondu=true |  |
| ✅ | 318-C docs : ROADMAP row 318 + ✅ fait (318) ; SPEC **318** ; 1276 checks |  |

## 319. Anti self-prono : POST /api/pronostics type=match -> 409 « Pronostic sur son propre match interdit » quand le compte connecté est rattaché (joueur.compte_id) à l’un des 2 joueurs du match ; prono « champion = soi » TOUJOURS autorisé en phase inscriptions (choix utilisateur) ; front : estMonMatch319(m) dans common.js (boutons renderPronos277 off + title) et pronos.html (boutons tbl-avenir-284 off + 🚫, repli typeof 291) ; i18n 1 clé ×4 ; sw v275 ; ROADMAP 319 ; SPEC **319** ; 1276 checks

| ✅ | 319-A statique : garde serveur 409 « propre match » dans public.js (branche match uniquement : 1 occurrence, lookup joueur.compte_id IN (j1,j2) = req.compte.id) ; estMonMatch319 défini dans common.js + appelé dans renderPronos277 (2 boutons disabled) ; pronos.html (monMatch319 + disabled + 🚫 + repli typeof) ; i18n clé ×4 dicts ; sw v275 (plus de v274) |  |
| ✅ | 319-B live : prono champion = soi en phase inscriptions -> 200 (autorisé) ; prono sur SON match (valeur = soi OU l’autre joueur du même match) -> 409 « propre match » ; prono sur un match adverse -> 200 |  |
| ✅ | 319-C docs : ROADMAP row 319 + ✅ fait (319) ; SPEC **319** ; 1276 checks |  |

## 320. Plein écran des cartes match : basculerPleinEcran320 dans common.js (API Fullscreen + préfixes webkit/moz/ms, repli CSS .fs320 si indisponible OU refusée — iPhone/webview —, re-clic = sortie via exitFullscreen ou retrait de classe) ; match.html appelle basculerPleinEcran320 (repli typeof 291, sinon requestFullscreen direct) ; style.css .scoreboard.fs320 partage les règles :fullscreen + position:fixed inset:0 z-index 9999 ; sw v276 ; ROADMAP 320 ; SPEC **320** ; 1276 checks

| ✅ | 320-A statique : basculerPleinEcran320 défini dans common.js (requestFullscreen + webkit/moz/ms préfixes + classList fs320 + exitFullscreen + catch sur la promesse) ; match.html l’appelle avec repli typeof ; style.css .scoreboard.fs320 (sélecteurs partagés avec :fullscreen + fixed inset:0 z-index 9999) ; sw v276 (plus de v275) |  |
| ✅ | 320-B vm + live : basculerPleinEcran320 — API ok -> fullscreen demandé sans repli CSS ; API refusée (webview) -> repli .fs320 ; pas d’API (iPhone) -> repli .fs320 direct ; re-clic -> sortie (classe retirée) ; déjà plein écran -> exitFullscreen ; GET /match.html servi avec le nouveau handler |  |
| ✅ | 320-C docs : ROADMAP row 320 + ✅ fait (320) ; SPEC **320** ; 1276 checks |  |

## 321. Menus : (1) raccourci « Mon tournoi » (/suivi.html) déplacé du burger ☰ vers le menu Compte (toujours masqué si aucun tournoi actif via tournoiOuvert, active sur la page suivi) ; (2) emojis retirés des entrées de menu ⚔️ Défis (hub) et 🛡️ Console super-admin (burger + compte, 2 liens) ; (3) listes des menus déroulants en ordre descendant : sélecteur de tournoi trié id DESC côté front + « Aller au tour » (tableau.html) inversé ; sw v277 ; ROADMAP 321 ; SPEC **321** ; 1276 checks

| ✅ | 321-A statique : plus de lien /suivi.html dans le tableau links du burger, mais entrée « Mon tournoi » dans le menu Compte (href /suivi.html + qsClub17n(), active === joueur, garde tournoiOuvert !== false, t("Mon tournoi")) ; plus d'emoji « ⚔️ »+t( ni « 🛡️ Console super-admin » dans les menus (2 liens console sans emoji) ; sélecteur tournoi .sort((a,b) => (b.id||0)-(a.id||0)) ; tableau.html t.rounds.slice().reverse() ; sw v277 (plus de v276) |  |
| ✅ | 321-B live : GET /api/tournois -> T321B (id le plus grand) AVANT T321A : liste en ordre descendant ; /common.js et /tableau.html servis avec le nouveau code (sort DESC front + aller-au-tour inversé) |  |
| ✅ | 321-C docs : ROADMAP row 321 + ✅ fait (321) ; SPEC **321** ; 1276 checks |  |

## 322. Clic notif push ouvre la card du match : (1) nouvelle route publique GET /api/match/:id (scopée club via matchDuClub, vueMatch) + match.html la sollicite en fallback quand le match n’est pas dans le tournoi actif sélectionné (multi-tournois 19c — avant « Match introuvable ») : matchHorsEtat322 + monMatch() utilisé partout (pseudoDe/confirmerFin/envoyerAvecConfirm) ; (2) SW notificationclick navigue d’abord les fenêtres du même club puis celles SANS club (hub/accueil), jamais un autre club (17s), avant openWindow ; (3) URL push « prochain match » inclut le code k comme le lancement ; sw v278 ; ROADMAP 322 ; SPEC **322** ; 1276 checks

| ✅ | 322-A statique : GET /api/match/:id public (matchDuClub + 404 + vueMatch) dans matchs.js ; match.html : matchHorsEtat322 + fallback api("/api/match/"+matchId) dans init + 0 state.actif.matchs.find restant (monMatch() partout, >= 4 appels) ; push.js urlProchain17s avec &k= ; sw.js memeClub322/sansClub322/concat dans notificationclick ; sw v278 (plus de v277) |  |
| ✅ | 322-B live : 2 tournois actifs — le match de l’autre tournoi est HORS state.actif.matchs (inActif=false) mais GET /api/match/:id -> 200 { match.id } (fallback match.html) ; depuis un autre club (q322) -> 404 ; /match.html?id= servi avec matchHorsEtat322 |  |
| ✅ | 322-C docs : ROADMAP row 322 + ✅ fait (322) ; SPEC **322** ; 1276 checks |  |

## 323. Le clock du match démarre au tirage à la bande : setBande pose started_at = COALESCE(started_at, now) dès la bande ; lancerMatch conserve started_at (COALESCE) donc l’attente de table compte dans la durée max ; vueMatch expose time_clock dès l’état pret (chip ⏱ visible sur la card aussi en attente de table, matchCard + TV) ; verifierTimeClocks298 filtre toujours en_cours mais la deadline part de started_at=bande ; back-only, sw v278 inchangé ; ROADMAP 323 ; SPEC **323** ; 1276 checks

| ✅ | 323-A statique : setBande pose started_at = COALESCE(started_at, datetime('now')) + marqueur 323 ; lancerMatch garde started_at = COALESCE(...) ; bloc time_clock de SVCETAT accepte etat pret ((m.etat !== 'en_cours' && m.etat !== 'pret')) + marqueur 323 ; LHELP verifierTimeClocks298 : marqueur 323 + filtre toujours "WHERE m.etat = 'en_cours' AND m.started_at IS NOT NULL" ; sw v278 à l’époque (323 back-only ; 324 bump v279) |  |
| ✅ | 323-B live : tournoi T323 time-clock 60 ; match sans bande -> time_clock null + started_at null ; après bande (etat=pret, non lancé) -> started_at posé + time_clock {minutes:60, deadline≈started_at+1h à 5s près} ; lancer -> etat en_cours, started_at inchangé (égal à celui de la bande), deadline_ms inchangée ; 2e match jamais bandé -> toujours started_at null + time_clock null ; match_event type=bande écrit |  |
| ✅ | 323-C docs : ROADMAP row 323 + ✅ fait (323) ; SPEC **323** ; 1276 checks |  |

## 324. Quand le shot clock (time-clock 298) est actif : previsionsLancement299 renvoie estFin (est_fin_ms par match en_cours = libération prédite de la table, plafonnée à la deadline) + prochain_lancement_ms (1re table libérée = heure prédite du prochain match de la file) ; vueTournoiComplet attache est_fin_ms sur les matchs en_cours et prevision299.prochain_lancement_ms ; front chipProchain324 « ⏭ ≈ HH:MM » sur la card en_cours (matchCard + TV x2), affiché seulement si m.time_clock présent ; i18n « Match suivant estimé » x4 ; sw v279 ; ROADMAP 324 ; SPEC **324** ; 1276 checks

| ✅ | 324-A statique : SVCETAT previsionsLancement299 -> estFin324 + prochain324/prochain_lancement_ms (gate time_clock_minutes > 0) ; vueTournoiComplet attache est_fin_ms + prevision299.prochain_lancement_ms ; common.js function chipProchain324 (garde etat en_cours + est_fin_ms + time_clock) + chip-prochain-324 + appel dans matchCard ; tv.html chipProchain324(m) x2 ; i18n « Match suivant estimé » x4 ; sw v279 (plus de v278) |  |
| ✅ | 324-B live : tournoi AVEC time-clock 60 -> match lancé : est_fin_ms ≈ deadline (durée moyenne = clock car aucun match terminé), prevision299.prochain_lancement_ms numérique, matchs en attente avec est_lancement_ms ; tournoi SANS clock -> match en_cours sans time_clock ni est_fin_ms, prevision299.prochain_lancement_ms = null |  |
| ✅ | 324-C docs : ROADMAP row 324 + ✅ fait (324) ; SPEC **324** ; 1276 checks |  |

## 325. Plus de confirm()/alert() bloquants sur les actions de routine : nouveau toast325 non bloquant (common.js + .toast-325 dans style.css) ; pronos (pronoMatch277 + champion 277/284, common.js + pronos.html) -> toast au lieu d’alert ; notifs push activer/désactiver/tester (compte-vues.js) -> toast ; confirm() supprimés : désinscriptions (index.html + compte-vues.js), déconnexion (compte.html + menu Compte), retirer un ami, annuler un défi, supprimer une annonce (dispos.html/joueurs.html), supprimer ses messages fil/chat (index.html), verrouiller la table de marque (admin-common.js), rappel paiement / clore / rouvrir les inscriptions / refuser une préinscription / retirer un joueur (admin-tournoi.html) — les confirmations destructives restent (supprimer tournoi/joueur, restaurer, vider journal/conversation agent, forfait, rouvrir/suspendre un match, tirage manuel, simuler, rollback, mot SUPPRIMER) ; sw v280 ; ROADMAP 325 ; SPEC **325** ; 1276 checks

| ✅ | 325-A statique : toast325 dans common.js + .toast-325 dans style.css ; pronoMatch277 -> toast325 sans alert ; menu déconnexion sans confirm ; pronos.html alert -> toast325 (>=6) ; compte-vues.js notifs/amis/défi/désinscription sans alert/confirm ; index.html désinscrire + 2 suppressions msg sans confirm + inscrireRapide toast ; compte.html déconnexion directe ; dispos/joueurs suppression annonce directe ; admin-common verrouiller direct ; admin-tournoi rappel/clore/rouvrir/refuser/retirer sans confirm ; confirm destructifs conservés (supprimer tournoi, forfait admin+match, restaurer base, vider journal) ; sw v280 (plus de v279) |  |
| ✅ | 325-B live : /common.js servi avec toast325, /style.css avec .toast-325, /pronos.html -> 200 |  |
| ✅ | 325-C docs : ROADMAP row 325 + ✅ fait (325) ; SPEC **325** ; 1276 checks |  |

## 326. Les boîtes de confirmation restantes deviennent une modale custom : modalConfirm326 (overlay flouté + panneau animé, promesse ; Échap / clic overlay = Annuler, Entrée = Confirmer, focus sur Confirmer) dans common.js + CSS .modal-ov-326/.modal-box-326 dans style.css ; confirmer() devient async et tous les sites « if (!confirm(/confirmer( » passent en « if (!await confirmer( » (handlers sync -> async dans match.html ; confirmerAval236 async + await au site 236) ; i18n Annuler/Confirmer existants x4 ; window.confirm natif gardé en filet de secours ; sw v281 ; ROADMAP 326 ; SPEC **326** ; 1276 checks

| ✅ | 326-A statique : modalConfirm326 + async confirmer dans common.js + CSS modale dans style.css ; plus aucun « if (!confirm( » / « if (confirm( » / « if (!confirmer( » dans public/ (hors définition window.confirm) ; sites convertis en « await confirmer( » (admin-tournoi x8+, match.html onclick async x3, common.js vider-agent + confirmerAval236 await) ; i18n Annuler x4 ; sw v281 (plus de v280) |  |
| ✅ | 326-B live : /common.js servi avec modalConfirm326 + async confirmer ; /style.css avec .modal-ov-326 ; /admin-tournoi.html servi avec « await confirmer( » et plus de « if (!confirm( » |  |
| ✅ | 326-C docs : ROADMAP row 326 + ✅ fait (326) ; SPEC **326** ; 1276 checks |  |

## 327. « L’assistant réfléchit » visible : bulle animée bulleAttente327 (3 points, .agent-typing-327/.typing-dots-327) affichée IMMÉDIATEMENT à l’envoi (avant le POST 202 — l’agent tourne en arrière-plan) et aussi pendant l’exec d’une proposition (finally remove) ; retirée seulement à l’arrivée d’une réponse role=assistant (plus à l’écho du message user : liste.some(m => m.role === "assistant")) ; CSS points rebondissants + prefers-reduced-motion ; i18n clé existante x4 ; sw v282 ; ROADMAP 327 ; SPEC **327** ; 1276 checks

| ✅ | 327-A statique : bulleAttente327 + agent-typing-327/typing-dots-327 dans common.js ; envoyer() append la bulle AVANT le await api(/api/agent/message et la retire en cas d’erreur ; exec : attente327 avant adminCall + finally remove ; charger retire .agent-reflechit-269 seulement si liste.some(role=assistant) ; CSS .typing-dots-327 + @keyframes dot327 + prefers-reduced-motion dans style.css ; i18n « L’assistant réfléchit… » x4 ; sw v282 (plus de v281) |  |
| ✅ | 327-B live : /common.js servi avec bulleAttente327 + retrait assistant-only ; /style.css avec .agent-typing-327 ; POST /api/agent/message (compte) -> 202 puis réponse assistant reçue (stub) |  |
| ✅ | 327-C docs : ROADMAP row 327 + ✅ fait (327) ; SPEC **327** ; 1276 checks |  |

## 328. L’agent propose la SUITE après chaque proposition exécutée : runApresExec328 relance runAgent240 (extraUser, msgId optionnel) après un exec réussi -> nouvelles props cliquables ; propsVus seedé des props fait=true de l’historique (jamais re-proposer une action exécutée) ; stub « propose la suite » (après creer_tournoi -> faire_tirage) ; system prompt 328 (chaînage) ; POST /exec renvoie toujours la réponse immédiatement, la suite arrive en SSE/poll ; langage naturel toujours possible (POST /message inchangé) ; front : alerte « Proposition exécutée » -> toast325 ; sw v283 ; ROADMAP 328 ; SPEC **328** ; 1276 checks

| ✅ | 328-A statique : agent.js runApresExec328 (exporté) appelle runAgent240 avec extraUser + msgId null ; runAgent240 : msgId optionnel + ctx.extraUser poussé dans messages + propsVus seedé des props fait=true ; stub callStub240 branche « propose la suite » ; systemPrompt240 règle 328 ; routes/agent.js POST /exec lance runApresExec328 en arrière-plan avant res.json ; common.js exec -> toast325 (plus d’alert) ; sw v283 (plus de v282) |  |
| ✅ | 328-B live : POST message NL -> 202 + prop creer_tournoi « Open 328 » ; exec (PIN) -> 200 (tournoi créé, ✅) puis relance auto : nouvelle réponse assistant avec prop cliquable faire_tirage (fait=false) ; puis POST « liste les joueurs » -> réponse assistant (langage naturel toujours OK) |  |
| ✅ | 328-C docs : ROADMAP row 328 + ✅ fait (328) ; SPEC **328** ; 1276 checks |  |

## 329. Correction de match sans rien taper : après lire_etat (demande sans match désigné, ou relance 328), le stub renvoie le tableau + UNE proposition cliquable par match EN COURS uniquement (333) (corriger_match : code, score actuel, inverser: true, motif renseigné) ; branche 328 : après exec d’une correction -> lire_etat pour enchaîner les chips restantes (dedup fait=true) ; system prompt 329 ; back-only, sw inchangé v283 ; ROADMAP 329 ; SPEC **329** ; 1276 checks

| ✅ | 329-A statique : stub branche 329 (stub329-, parse matchs_liste, filtre 333 : m.etat === "en_cours" UNIQUEMENT + m.j1 && m.j2, plus de prio329, inverser: true + motif, tableau 334 filtré sur matchs329 (tableMd281(JSON.stringify({ matchs_liste: matchs329.map… }))) + « Voici les matchs en cours » dans le content) placée avant la branche générique lastTool ; condition (!mm329 || /propose la suite/) ; branche 328 route les corrections vers lire_etat ; prompt règle 329+333 ; sw v286 inchangé (back-only) |  |
| ✅ | 329-B live (333) : « corrige un match » sans désigner -> 202 puis réponse = tableau Markdown « matchs en cours » + chips corriger_match UNIQUEMENT sur les matchs EN COURS (inverser:true, motif renseigné, match_id=code ; le code du match terminé est ABSENT) ; exec d’une chip (PIN) -> 200 et le match en cours reste en cours ; relance 328 après exec -> nouvelles chips fait=false sur les matchs en cours restants (jamais le terminé) |  |
| ✅ | 329-C docs : ROADMAP row 329 + ✅ fait (329) ; SPEC **329** ; 1276 checks |  |

## 330. Les codes (wb1-001…) des tableaux de l’agent sont cliquables : inline281 rend <button class="code-match-330" data-code> ; clic -> CustomEvent agent-code-330 -> le panneau remplit l’input « corrige le match <code> » et envoie ; stub : « corrige <code> » sans score -> chips d’action (inverser avec le score ACTUEL + forfait de chaque joueur), jamais de reset 0-0 ; prompt 330 ; CSS ; sw v284 ; ROADMAP 330 ; SPEC **330** ; 1276 checks

| ✅ | 330-A statique : inline281 rend les codes en bouton code-match-330 (regex (wb|lb|f)\d+-\d{3}) + délégation clic -> CustomEvent agent-code-330 ; panneau : écouteur onCode330 (input « corrige le match <code> » + envoyer) + removeEventListener dans detruire ; CSS .code-match-330 ; stub : branche 330 (!sc && !invers && m) -> stub330-inv (inverser, score actuel) + stub330-f<id> (forfait par joueur) ; prompt 330 ; sw v284 (plus de v283) |  |
| ✅ | 330-B live : clic sur le code <code> simulé (POST « corrige le match <code> ») -> 202 puis chips d’action : inverser avec le score ACTUEL (3-0, pas de reset 0-0) + forfait des 2 joueurs ; exec inverser (PIN) -> 200 et gagnant inversé ; /common.js servi avec code-match-330 |  |
| ✅ | 330-C docs : ROADMAP row 330 + ✅ fait (330) ; SPEC **330** ; 1276 checks |  |

## 331. Workflow correction 100% chips : prompt 331 (toujours tool_calls, jamais liste à puces) ; stub branche 330 ajoute la chip saisie:true ; labelProp240 « ✏️ Modifier le score de <code> » ; front : clic sur prop p.saisie -> pré-remplit l’input « corrige le match <code> score » + focus (pas d’exec) ; sw v285 ; ROADMAP 331 ; SPEC **331** ; 1276 checks

| ✅ | 331-A statique : stub chip stub331-saisie (saisie:true) ; labelProp240 « Modifier le score de » ; prompt 331 (tool_calls, pas de liste à puces) ; front : if (p.saisie) -> inp.value « corrige le match <code> score » + focus ; sw v285 (plus de v284) |  |
| ✅ | 331-B live : « corrige le match <code> » -> 202 puis réponse avec CHIPS cliquables : inverser (score actuel) + forfait des 2 joueurs + chip saisie:true « modifier le score » (jamais exécutée, pré-remplit l’input) ; /common.js servi avec le garde if (p.saisie) |  |
| ✅ | 331-C docs : ROADMAP row 331 + ✅ fait (331) ; SPEC **331** ; 1276 checks |  |

## 332. Clic sur un code (wb1-001…) dans un tableau de l’agent : en plus du message « corrige le match <code> », la modale de gestion du match s’ouvre (openMatchEditor si admin via estAdmin110, sinon navigation /match.html?id= via matchUrl) ; le code est résolu via state.actif ou /api/etat (codeMatch) ; sw v286 ; ROADMAP 332 ; SPEC **332** ; 1276 checks

| ✅ | 332-A statique : onCode330 async — message « corrige le match <code> » envoyé + résolution du code (state.actif ou api(urlEtat19a), codeMatch(m) === code) + openMatchEditor(m332, charger) si estAdmin110, sinon matchUrl(m332) ; removeEventListener conservé dans detruire ; sw v286 (plus de v285) |  |
| ✅ | 332-B live : /common.js servi avec onCode330 async + openMatchEditor(m332 + matchUrl + estAdmin110 + codeMatch ; openMatchEditor présent dans le bundle |  |
| ✅ | 332-C docs : ROADMAP row 332 + ✅ fait (332) ; SPEC **332** ; 1276 checks |  |

## 333. Correction de score sans match désigné : la branche 329 du stub ne propose QUE les matchs EN COURS (m.etat === 'en_cours' && m.j1 && m.j2, plus de prio329 ni de pret/terminé/forfait) + content « Voici les matchs en cours » ; un match terminé/forfait reste corrigeable UNIQUEMENT via clic explicite sur son code (branche 330 inchangée) ; prompt 329+333 ; sw inchangé v286 (back-only) ; ROADMAP 333 ; SPEC **333** ; 1276 checks

| ✅ | 333-A statique : branche 329 filtrée sur m.etat === 'en_cours' UNIQUEMENT (plus de prio329, plus de liste en_cours/pret/termine/forfait) + « Voici les matchs en cours » + prompt 329+333 (terminé/forfait via clic code, règle 330) ; branche 330 (clic explicite sur le code) inchangée : stub330-inv + scApres330 présents ; sw v286 inchangé (back-only) |  |
| ✅ | 333-B live : tournoi T333 (mA terminé 3-2, mB en cours 2-0) — « corrige un match » sans désigner -> 202 + chips UNIQUEMENT sur les matchs EN COURS (code mB présent, code mA terminé ABSENT, contenu « matchs en cours ») ; clic explicite « corrige le match <codeA> » -> branche 330 inchangée : chip inverser avec le score actuel 3-2 + forfait des 2 joueurs (le terminé reste corrigeable via son code) |  |
| ✅ | 333-C docs : ROADMAP row 333 + ✅ fait (333) ; SPEC **333** ; 1276 checks |  |

## 334. Correction de score sans match désigné : le TABLEAU affiché ne contient QUE les matchs en cours — branche 329 du stub construit le content depuis les matchs FILTRÉS (tableMd281(JSON.stringify({ matchs_liste: matchs329.map(m => ({ code, score, j1, j2 })) }))) et non plus depuis le JSON brut de lire_etat (qui contient terminés/prêts/byes) ; prompt 282+334 (après lire_etat répondre UNIQUEMENT par tool_calls, aucun tableau/liste rédigé par le LLM dans ce workflow) + règle 329+333 renforcée 334 (jamais de liste texte ni tableau : terminés/forfaits/prêts/byes exclus) ; sw inchangé v286 (back-only) ; ROADMAP 334 ; SPEC **334** ; 1276 checks

| ✅ | 334-A statique : branche 329 construit le tableau depuis matchs329 filtrés (tableMd281(JSON.stringify({ matchs_liste: matchs329.map… })) + tab329 dans le content) ; prompt 282+334 (tool_calls uniquement, aucun tableau/liste rédigé par le LLM : terminés/prêts/byes exclus) + 329+333 renforcé « 334: dans ce workflow ne rédige JAMAIS toi-même de liste de matchs » ; sw v286 inchangé (back-only) |  |
| ✅ | 334-B live : « modifie le score d’un match » (sans désigner) -> 202 + contenu « matchs en cours » dont le TABLEAU ne contient QUE les matchs en cours (code en cours présent, code du match terminé ABSENT du contenu) + chips UNIQUEMENT sur les matchs en cours |  |
| ✅ | 334-C docs : ROADMAP row 334 + ✅ fait (334) ; SPEC **334** ; 1276 checks |  |

## 335. Correction/modification de score sans code de match : garde-fou DÉTERMINISTE dans runAgent240 (après la boucle LLM, le contenu final est remplacé par le tableau des matchs EN COURS + chips corriger_match inverser reconstruites serveur ; lire_etat rejoué si le LLM ne l'a pas appelé) + regex de ref de match resserrée ((?:wb|lb|f)d+-d{3}|d{1,6} : « match en cours » ne capture plus rien, 3 occurrences) + prompt 335 ; sw inchangé v286 (back-only) ; ROADMAP 335 ; SPEC **335** ; 1276 checks

| ✅ | 335-A statique : garde-fou 335 dans runAgent240 (remplace finalContent par « Voici les matchs en cours » + tab335, reconstruit les chips corriger_match inverser avec dedup propsVus/props, lire_etat rejoué si absent) ; regex de ref resserrée (mm329, mm, mm335 + aCode336, >= 3 occurrences) ; prompt règle 335 ; sw v286 inchangé (back-only) |  |
| ✅ | 335-B live : « je veux modifier le score d’un match en cours » (formulation « en cours ») -> 202 + contenu « matchs en cours » dont le TABLEAU ne contient QUE les matchs en cours (code en cours présent, code du terminé ABSENT du contenu) + chips UNIQUEMENT sur les matchs en cours — le garde-fou serveur rend le résultat déterministe même si le LLM rédigeait une liste de terminés |  |
| ✅ | 335-C docs : ROADMAP row 335 + ✅ fait (335) ; SPEC **335** ; 1276 checks |  |

## 336. Questions « quels matchs… » (en cours/prêts à lancer/terminés/tous) : reponseListeMatchs336 construit la réponse CÔTÉ SERVEUR via lire_etat + tableMd281 (filtrée par catégorie, byes exclus) et runAgent240 la renvoie SANS appeler le LLM (hook avant la boucle, hors extraUser) ; exclusions : liste par joueur (matchs de X -> LLM), action avec code cité -> LLM ; prompt règle 336 (ne jamais construire soi-même de liste/codes de matchs) ; sw inchangé v286 (back-only) ; ROADMAP 336 ; SPEC **336** ; 1276 checks

| ✅ | 336-A statique : reponseListeMatchs336 (patterns « quels matchs »/« liste des matchs »/« matchs en cours|prêts|terminés »…, exclusions matchs de X et action+code, lire_etat + tableMd281 sur matchs_liste filtrés, byes exclus) appelée dans runAgent240 hors extraUser AVANT la boucle LLM (insert agent_msg direct, props []) ; prompt règle 336 ; sw v286 inchangé (back-only) |  |
| ✅ | 336-B live : « quels matchs sont en cours ou prêts à lancer ? » -> réponse 100% serveur (sans LLM) : tableau « en cours ou prêts à lancer » avec le code en cours + les codes prêts, PAS le code terminé, aucune props, et AUCUN code hors de la liste réelle (anti-hallucination : tous les codes cités existent) ; « quels matchs sont terminés ? » -> tableau avec le code terminé, pas l’en cours, codes tous réels |  |
| ✅ | 336-C docs : ROADMAP row 336 + ✅ fait (336) ; SPEC **336** ; 1276 checks |  |

## 337. lire_etat plafonne matchs_liste à slice(0,30) : sur un grand tableau, les matchs en cours au-delà de l'id 30 étaient invisibles pour les réponses serveur (« Aucun match… »). Nouvelle fonction matchsTournoiActifServeur336 (requête SQL directe sur le tournoi actif, ORDER BY id, AUCUN plafond) utilisée par reponseListeMatchs336 (liste « quels matchs… ») ET par le garde-fou 335 (chips correction) ; sw inchangé v286 (back-only) ; ROADMAP 337 ; SPEC **337** ; 1276 checks

| ✅ | 337-A statique : matchsTournoiActifServeur336 (SELECT … WHERE m.tournoi_id = ? ORDER BY m.id, .all(t.id), AUCUN slice(0,30)) utilisée >= 3 fois (définition + reponseListeMatchs336 + garde-fou 335 qui filtre en_cours) ; la liste 336 n'utilise plus lire_etat plafonné ; sw v286 inchangé (back-only) |  |
| ✅ | 337-B live (régression plafond slice(0,30)) : tournoi T337 taille 64, le match en cours wb1-031 a l'id > 30 (invisible via lire_etat plafonné) — « quels matchs sont en cours ou prêts à lancer ? » -> tableau serveur qui CONTIENT wb1-031 (et pas le terminé wb1-001) ; « corrige un match » -> chips du garde-fou 335 incluent wb1-031 |  |
| ✅ | 337-C docs : ROADMAP row 337 + ✅ fait (337) ; SPEC **337** ; 1276 checks |  |

## 338. Front : un compte avec un rôle sur le club courant (role_club admin/opérateur, exposé par /api/compte/moi) voit « Table de marque » dans le burger ET le menu Compte, estAdmin110() l'accepte (comme requireAdmin/session_club serveur), matchCard « Clic = éditer (admin) » et le chat index.html (estAdmin206) aussi ; sw v287 (bump front) ; ROADMAP 338 ; SPEC **338** ; 1276 checks

| ✅ | 338-A statique : estAdmin110 = role admin/super_admin OU role_club ; les 2 entrées menu « Table de marque » testent compteNav.role_club (burger !sansClub92 + menu Compte) ; matchCard « Clic = éditer (admin) » teste c.role_club ; index.html estAdmin206 teste compteNav.role_club ; sw v287 (tpc-app-v287/tpc-api-v287, plus de v286) |  |
| ✅ | 338-B live : Seb promu admin du club club338 (role=user globalement) -> /api/compte/moi X-Club:clubc renvoie compte.role="user" + role_club="admin" ; sans club (hub) role_club null ; session seule (sans PIN) ouvre requireAdmin sur clubc -> 200 ; /common.js servi avec estAdmin110 + menus en role_club |  |
| ✅ | 338-C docs : ROADMAP row 338 + ✅ fait (338) ; SPEC **338** ; 1276 checks |  |

## 339. Quiz : les 524 questions de la banque avaient a:0 et aucune options n'était mélangée -> la bonne réponse était TOUJOURS la A. questionDuJour(jour, compteId) mélange désormais les 4 options (Fisher-Yates, PRNG mulberry32 seedé hash290("quiz339|"+jour+"|"+compte)) et recalcule a = position de la bonne réponse ; déterministe par (jour, compte) ; routes /api/quiz/* passent req.compte.id ; sw v287 inchangé (back-only) ; ROADMAP 339 ; SPEC **339** ; 1276 checks

| ✅ | 339-A statique + distribution : questionDuJour(jour, compteId) avec rng339 (mulberry32) + Fisher-Yates seedé hash290("quiz339|"+jour+"|"+compte), hash290("quiz290|"+jour) conservé pour l'index ; sur 120 jours les 4 positions de la bonne réponse sont toutes atteintes (>= 10 fois chacune) pour 2 comptes ; options = permutation exacte de la banque ; options[a] = texte de la bonne réponse d'origine ; ordre différent entre 2 comptes pour >= 60 jours ; routes passent req.compte.id x2 ; sw v287 inchangé (back-only) |  |
| ✅ | 339-B live : GET /api/quiz/jour (compte Quiz339) renvoie les options mélangées du questionDuJour(jour, compteId) local (JSON identique), anon = graine null ; POST /api/quiz/repondre avec l'index local -> 200 bonne=true + bonneReponse=a ; re-POST -> dejaRepondu, bonne conservée |  |
| ✅ | 339-C docs : ROADMAP row 339 + ✅ fait (339) ; SPEC **339** ; 1276 checks |  |
| ✅ | infra: app de test ebpc-tournoi-billard-test déployée automatiquement sur la branche staging après CI verte (job deploy-test, fly.test.toml, volume tournoi_data séparé, notice et saut si FLY_TEST_TOKEN absent) + prod déployée automatiquement sur push main (intégration GitHub Fly conservée) + workflow « Déployer prod » conservé en plan B (confirmation PROD, FLY_PROD_TOKEN) + GUIDE_DEPLOY.md + SPEC/ROADMAP à jour |  |
| ✅ | roadmap: cap produit plateforme confirme dans l en-tete + nouveaux chantiers documentes : vidéo live (embed externe puis WebRTC/HLS) + chat live modéré (modération admin, anti-flood, distinct du chat par match) + disciplines paramétrables par club (vocabulaire, format de score, règles activables) + super admin plateforme (gestion clubs, KPI globaux) + KPI enrichis santé d usage + ordre conseillé axe plateforme (20 -> 37 -> 19 -> 31 -> 36) |  |
| ✅ | garde syntaxe: tous les blocs <script> inline de public/*.html compilent (vm.Script) — une page dont le script ne parse plus est morte |  |

## 164. FIX : (A) rafraichirPrets boucle jusqu au point fixe — un match devenu complet PENDANT la cascade de byes passait pret et se lançait aussitot (avant: restait prevu, 409 incomplet) ; (B) rollback + rollback/diff ciblent le tournoi DU SNAPSHOT (avant: tournoiActif = plus grand id, avec 2 tournois actifs la restauration partait sur le mauvais tournoi)

| ✅ | 164A: DKO 2 joueurs / taille 32 — apres WB1-1, la cascade de byes va jusqu au bout en UN rafraichissement : la finale F est prete avec 2 joueurs et se lance (avant: prevu, 409 incomplet) |  |
| ✅ | 164B: 2 tournois actifs (B2 id > B1, B1 lance) — rollback de B1 vers sa creation -> 200, B1 repasse inscription sans match en cours, B2 intact, rollback/diff 200 (avant: 409 ou mauvais tournoi restaure) |  |

## Couverture

- Sécurité admin (PIN 401/200)
- Création/validation tournoi (taille, règle, doublon)
- Inscriptions (ajout, doublon, paiement, suppression, simulation)
- Comptes joueurs (inscription, doublon, email/mdp invalides, connexion, mauvais mdp, déconnexion, oubli mdp + réinit par token, anti-énumération, self-enroll, 401 sans compte, double enroll)
- Tirage (blancs/bye auto-gagnés + propagation, match vide, aléatoire crypto)
- Matchs (lancer, table, +1/−1, runout casse, forfait, 403 externe)
- Mode auto (on/off persistant, ordre des tables préféré 3..8,1,2)
- Tables dynamiques en cours (ajout, réduction, 409 si occupées, nom verrouillé)
- Double KO (liens LB/F, croisement anti-re-match sur tournoi complet, champion)
- Stats (stats-joueurs avec titres distincts, fiche joueur, historique), QR code, journal d'audit
- Amis (recherche, ajout 200/409/404/400, liste+statut, retrait, rattachement compte à l'inscription)
- Règles match (bande ⚪, alternance, blocage saisie sans bande, 403 casse/reprise, modale admin table/joueurs/rouvrir-409)
- Admin-data (PUT joueur 200/409, delete event + recalc, 401 sans PIN)
- Points au classement (présents, gagnant >= 1) + clôture coupe net (champion null)
- Rollback point-in-time (snapshots audit: has_snapshot, rollback 200/401/404, état restauré, logué, rollback avec match en cours -> pret 0-0 + table libérée) + confirm_pin requis sur suppressions admin (401 sans/mauvais code) sauf désinscription joueur + slots suivant/perdant exposés + byes exclus du classement + lancements lisibles dans l'audit
- Anti brute-force PIN admin (section 12, si TEST_BRUTEFORCE=1: 429 après N échecs par IP, lockout même pour le bon code, déblocage après délai, compteur remis à zéro au succès)
- Anti-rematch: changement manuel de joueurs vers une paire déjà jouée -> 409 hors finale (section 11) ; simu complète randomisée avec invariant anti-rematch après chaque mutation: test/simu-invariants.js
- Robustesse (section 13): /api/health, 404 JSON routes inconnues, 400 JSON malformé, 413 body >256ko, id NaN -> 404, pseudo tronqué/nettoyé, injection SQL sans effet, 20 manches en parallèle sans 500 ni double comptage
- Lot sécurité 1 (section 14): rate-limit comptes keyé sur x-forwarded-for (429 après 10 échecs sur une IP proxy, IP réelle non lockée) + session admin 8h avec bouton Verrouiller (front)
- Lot fiabilité admin (section 15): export JSON du tournoi, import avec remap des ids + FK validées au COMMIT (401 sans/bon confirm_pin, 400 invalide, 409 si actif sans replace), diff avant rollback (resume + matchs modifiés), filtre du journal ?q=/?action=
- Garde syntaxe front : scripts inline de toutes les pages public/*.html compilent (vm.Script)
- Rôles (section 16): compte role=admin -> session suffit pour requireAdmin ET confirm_pin (destructif); sinon PIN requis (401 sans), confirm_pin requis sur destructifs; POST /api/admin/compte/:id/role (admin/user, 400 invalide)
- Multi-club (section 17): table club + backfill club_id au boot, req.club via X-Club/?club= (404 si slug inconnu, défaut sinon), GET /api/clubs, POST /api/admin/club (200/409/400), tournoi créé dans le club courant, etat/historique/audit/match/joueur scopés par club, isolation cross-club (404: lecture, suppression, saisie) — mono-club = comportement inchangé
- Multi-club PIN et réglages (section 17b): PUT /api/admin/club (nom sans confirm / pin 4-8 chiffres avec confirm_pin / actif), club inactif exclu de /api/clubs et 404 à la résolution, réactivation à distance (super-admin: PIN global ou session admin, 403 pour un simple admin de club), GET /api/admin/clubs (pin_propre/actif, jamais de hash), audit club_modifié
- Multi-club comptes et rôles (section 17c): table compte_club, rôles admin (gestion complète du club par session, confirmations levées) et operateur (routes admin ouvertes, confirmations et rôles refusés), attribution/changement/retrait par le super-admin (PUT/DELETE /api/admin/club/compte), GET /api/admin/club/comptes, /api/compte/moi expose role_club, nb_comptes dans GET /api/admin/clubs, console super-admin /console.html (création, réglages, rôles, 17i)
- Rattachement compte/joueurs anonymes (section 18): compte créé après un tournoi archivé (sans tournoi actif) rattache quand même les lignes anonymes du même pseudo (tournois passés inclus), fiche joueur + classement conservent les stats
- Fil du tournoi (section 20): chronique du tournoi dérivée de l'état (aucun stockage -> cohérente avec les tableaux, rollback et corrections inclus), lignes victoire/forfait/champion/belle, élimination définitive mentionnée uniquement en double KO (LB/F) et fusionnée dans la ligne, 3 dernières lignes + « Voir tout » sur l'accueil, horodatage relatif, dernier tournoi terminé consultable sans tournoi actif (/api/tournois/:id public), phrases i18n dans les 5 langues (clés statiques + règles dynamiques alignées I18N_DYN/REPS_DYN_*)
- Variantes, durées et revanche (section 21): phrases variées par hachage déterministe (7 variantes victoires/forfaits/champion/belles, 4 belles sans table, 6 égalités, 7 revanches underdog), durée des matchs finis dans les lignes (· durée 42 min), lignes « revanche » en direct pour les paires déjà croisées (actif.h2h, historique du club complet, underdog « une revanche à prendre », « mène X-Y », égalité), pas de double ligne si à la belle ; traces après fin (suffixes « · après la belle » et « · revanche prise ! / manquée » via h2h antérieur sur les résultats, servies aussi sur /api/tournois/:id sans tournoi actif) ; 47 règles i18n du fil (dont 4 séries 83) + règle Reçu du refus logo (17k v5) alignées dans les 5 langues (cDyn = 140, 127: +15 formulations)
- Menu principal (section 22): liens Tableau / TV / « Mon tournoi » masqués tant qu'aucun tournoi n'est actif (ré-évalué à chaque ouverture du burger, affichés par défaut avant la réponse), lien suivi.html renommé « Mon tournoi » (ex-« Joueur »), traduit dans les 5 langues
- Journal d'audit (section 23): colonne « Par » = pseudo du compte admin à l'origine de chaque modification (null si code PIN ou action automatique, migration incluse), corrections de score et forfaits porteurs de l'auteur ; les modifications de préférences du compte (langue des push, notifs amis) ne sont plus loggées ; burger Compte sans emojis, labels traduits dans les 4 langues
- Tableaux responsive (section 24): enveloppe .table-wrap (overflow-x: auto) autour de chaque table de données (stats joueurs, fiche joueur face-à-face/historique, journal d'audit admin, classement du compte, comptes admin) : sur petit écran la table défile horizontalement à l'intérieur du panneau, les bordures du panneau englobent toujours toute la table
- i18n compléments (section 25): label « Confidentialité » du menu corrigé (traduit dans les 4 langues, ex-label fautif « Confidentialitè » impossible), burger « ☰ Menu » + aria-label traduits, en-têtes du tableau des stats (Perdus, % victoires, Titres, Pts, Run-outs), boutons de la table de marque (Guide admin, Historique public, Liens publics, Historique (N) segmenté), Sauvegarde / 📍 Lieu / « géré dans sa page dédiée » du tournoi admin, champion et zone WB/LB (Tour, Tableau final) segmentés, Mode auto ACTIF/inactif traduits, window.prompt patché (Distance, Motif, correction table de marque), boutons « 🗑 Supprimer » segmentés (historique public/admin, comptes), alerte du journal « entrées supprimées » traduite
- Infra CI/CD (section 26): flux à deux branches — staging → app de test ebpc-tournoi-billard-test auto-déployée après CI verte (job deploy-test, fly.test.toml, volume tournoi_data séparé, notice et saut si FLY_TEST_TOKEN absent) ; main → prod automatique (intégration GitHub Fly conservée), mise en prod = fusion staging vers main ; workflow « Déployer prod » en plan B (confirmation PROD, FLY_PROD_TOKEN) ; docs/GUIDE_DEPLOY.md (tokens Fly par app, restauration snapshot prod vers test)
- Roadmap cap produit (section 27): plateforme centralisée, séparation logique par club/discipline/tournoi ; nouveaux chantiers : vidéo live (34), chat live modéré (35), disciplines paramétrables par club (36), super admin plateforme (37), KPI enrichis santé d'usage (31) ; axe conseillé : 20 -> 37 -> 19 -> 31 -> 36
- Consolante automatique (section 81): case a la creation + nb de tours (1-3, uniquement en epreuve simple), tournoi consolante auto-cree au tirage (LB + finale F redimensionnee, perdants des WB 1..k cables en perdant_id inter-tournois), actif par defaut = le principal, fin propre avec champion, suppression en cascade
- Alertes table de marque (section 82): seuils match long / table libre en minutes (defaut 60/30, 0-240, 400 sinon), scan a chaque broadcast + intervalle 60s, push envoyerAdminsClub aux admins du club (role admin/super_admin ou compte_club admin), une alerte par match et par periode libre, etat par tournoi dans settings nettoye a la terminaison, audit alerte_match_long/alerte_table_libre SANS snapshot
- Séries en cours sur le fil (section 83): lignes live 🔥 « X en série : N victoires de suite » dérivées des matchs finis du tournoi (ordre chrono, une défaite casse la série), seuil N >= 2, 4 variantes i18n x 5 langues (cDyn = 140, 127: +15 formulations)
- Mode démo par club (section 84): flag demo réservé au super-admin (PUT /api/admin/club, 400/403), exposé (/api/clubs, /api/club-theme, /api/etat), badge 🧪 dans le bandeau + hub, reset POST /api/admin/club/demo/reset réservé demo=1 + confirm_pin (401/409), purge tournois/actus/usage/audit du club (comptes conservés, cascade consolante 81), bannière + bouton dans la table de marque, toggle + reset dans la console super-admin
- Identité visuelle du club (section 17n): favicon de l onglet = logo du club (repli favicon.svg), bannière de l accueil + photo de fond TV importées (PNG/JPG/SVG, 8 Mo, réduites à 1600/1280 px, plafond 400 000 caractères) servies par /api/club-banniere et /api/club-tv-fond (?club=, 204 sans image, jamais dans le payload club-theme), page publique « Le club » (leclub.html, lien du menu : bannière + nom + adresse + présentation 500 + contact 200) avec fond TV assombri par dégradé pour garder les scores lisibles, gardes pliées dans le check 17k réinitialisation (1276 checks conservés)
- i18n FR/EN/ES/IT/DE (section 19): header X-Lang (en/es/it/de) -> erreurs API traduites (Route inconnue -> Unknown route / Ruta desconocida / Percorso sconosciuto / Unbekannte Route), defaut fr inchange, couverture front complete dans common.js (~490 entrees x 4 langues cibles + ~66 regles dynamiques x 4 via I18N_ES/IT/DE + REPS_DYN, LANG multi-valeurs, t(), traduireDomStatique, X-Lang sur api() ET les appels admin, alert/confirm natifs traduits, titre de page traduit, attributs placeholder/title/aria-label/alt), selecteur de langue 5 entrees dans le bandeau (FR/EN/ES/IT/DE data-driven via LANGUES, drapeaux + libelles natifs, ancienne rangee Langue retiree de parametres.html ; interrupteurs theme alignes .pref-row, sous-sections Preferences et Notifications, sans texte d aide; checkboxes de reglages habillees en interrupteurs toggle-mini, burger compte a entrees dynamiques vers des pages dediees (login/register, parametres, amis, mes matchs, ma fiche, deconnexion, table de marque seule si role admin), append filtre les null; selecteur langue colle a l extremite droite de l ecran, sur desktop comme sur mobile <=560px (#nav flex + margin-left auto, #nav pleine largeur en colonne mobile ; listes deroulantes du bandeau alignees sur le bord droit de leur bouton ; entree Accueil ex-Tournoi du menu principal, traduite Home en EN) ; push traduits par destinataire en 5 langues (compte.lang, repli X-Lang pour le test manuel, payloads par langue dans push.js + envoyerTous versions {en,es,it,de}) ; limite restante: payload SSE restent en francais)
