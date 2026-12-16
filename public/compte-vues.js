// vues du compte, partages par les pages dediees du burger Compte :
// /parametres.html (vueParametres), /amis.html (vueAmis), /mes-matchs.html (vueMesMatchs).
// Ex-panneaux de compte.html extraits sans duplication.
// Dependances : common.js (el, api, LANG, themeActuel, basculerTheme, matchCard) ; push-client.js pour vueParametres.

async function vueParametres(main) {
  const { compte, prefs, clubs, push_tous_clubs, profil } = await api('/api/compte/moi'); // 173: + clubs + push_tous_clubs ; 200 (ROADMAP 96): + profil fiche publique
  // panneau parametres : theme clair/sombre (preferences locales, disponibles meme sans compte) ;
  // interrupteur 0-1 aligne (grille .pref-row) : 0 = sombre (defaut) / 1 = clair ; la langue se choisit dans le bandeau (liste deroulante FR/EN)
  const majSwTheme = () => { const on = themeActuel() === 'light'; swTheme.className = 'toggle-mini' + (on ? ' on' : ''); swTheme.setAttribute('aria-pressed', on ? 'true' : 'false'); };
  const swTheme = el('button', { class: 'toggle-mini' + (themeActuel() === 'light' ? ' on' : ''), 'aria-pressed': themeActuel() === 'light' ? 'true' : 'false', 'aria-label': 'Interrupteur mode clair', title: '0 = sombre · 1 = clair', onclick: () => { basculerTheme(); majSwTheme(); } });
  const prefTheme = el('div', { class: 'pref-row' },
    el('span', {}, 'Mode clair'),
    el('span', { class: 'hint muted small' }, '0'), swTheme,
    el('span', { class: 'hint muted small' }, '1'));
  const panneauParams = el('div', { class: 'panel', style: 'max-width:420px;margin:20px auto' },
    el('h2', {}, '⚙️ Paramètres'),
    el('div', { class: 'pref-sub' }, 'Préférences'),
    prefTheme);
  main.append(panneauParams);
  if (!compte) return;
  // sous-section Notifications (connecte uniquement) : push + preferences notifs amis
  const notifOk = await pushEstActif().catch(() => false);
  const btnNotif = notifOk
    ? el('button', { class: 'secondary', style: 'width:100%', onclick: async () => { try { await pushDesactiver(); alert('Notifications désactivées'); location.reload(); } catch (e) { alert(e.message); } } }, 'Désactiver')
    : el('button', { style: 'width:100%', onclick: async () => { try { await pushActiver(); alert('Notifications activées !'); location.reload(); } catch (e) { alert(e.message); } } }, 'Activer les notifications');
  const btnTest = el('button', { class: 'secondary', style: 'width:100%', onclick: async () => {
    try { const r = await api('/api/push/test', { method: 'POST', pin: null }); alert(r.envoyes > 0 ? '📨 Notif de test envoyée (' + r.envoyes + ' appareil(s)) !' : '⚠️ Aucun appareil abonné — active les notifications avant.'); }
    catch (e) { alert(e.message); }
  } }, 'Tester la notification');
  panneauParams.append(...[
    el('div', { class: 'pref-sub' }, 'Notifications'),
    el('p', { class: 'muted small' }, 'Reçois une notification push quand un de tes matchs est lancé (même écran verrouillé).'),
    estIOS() && !estPWA() ? el('p', { class: 'muted small' }, '📱 Sur iPhone : ajoute d\'abord le site à l\'écran d\'accueil (Safari → Partager → « Sur l\'écran d\'accueil »), puis active les notifications.') : null,
    el('div', {}, btnNotif),
    el('div', { style: 'margin-top:10px' }, btnTest),
    // 173 (ROADMAP 170): push PAR CLUB — abonnement "tous mes clubs" + un toggle par club (opt-out push_mute, RGPD)
    el('label', { class: 'row', style: 'justify-content:space-between;align-items:center;border-top:1px solid var(--line);padding:6px 0;cursor:pointer' },
      el('span', {}, '🔔 Recevoir les notifications de tous mes clubs'),
      el('input', { id: 'push-tous-clubs-173', type: 'checkbox', class: 'toggle-mini', checked: !!push_tous_clubs, onchange: async (e) => {
        const on = e.target.checked;
        try { await pushActiver({ tousClubs: on }); } // 173: resouscrit avec club_id null (tous) ou le club courant
        catch (err) { e.target.checked = !on; alert(err.message); }
      } })),
    (clubs && clubs.length) ? el('div', { style: 'border-top:1px solid var(--line);padding-top:4px' },
      el('div', { class: 'pref-sub' }, '🔔 Notifications par club'),
      ...clubs.map((c) => {
        const muet173 = ((prefs && prefs.push_mutes) || []).includes(c.id);
        return el('label', { class: 'row', style: 'justify-content:space-between;align-items:center;padding:6px 0;cursor:pointer' },
          el('span', {}, c.nom, muet173 ? el('span', { class: 'muted small' }, ' (' + t('Muet') + ')') : null),
          el('input', { type: 'checkbox', class: 'toggle-mini', 'data-mute-club-173': String(c.id), checked: !muet173, onchange: async (e) => {
            const actif = e.target.checked;
            try { await api('/api/compte/preferences', { method: 'POST', body: JSON.stringify({ push_mute_club: c.id, mute: !actif }) }); } // 173
            catch (err) { e.target.checked = !actif; alert(err.message); }
          } }));
      })) : null,
    el('label', { class: 'row', style: 'justify-content:space-between;align-items:center;border-top:1px solid var(--line);padding:6px 0;cursor:pointer' },
      el('span', {}, '🔔 Notifier quand un ami s\'inscrit à un tournoi'),
      el('input', { id: 'pref-ami-inscription', type: 'checkbox', class: 'toggle-mini', checked: !prefs || prefs.notif_amis_inscription !== false, onchange: async (e) => {
        const actif = e.target.checked;
        try { await api('/api/compte/preferences', { method: 'POST', body: JSON.stringify({ notif_amis_inscription: actif }) }); }
        catch (err) { e.target.checked = !actif; alert(err.message); }
      } })),
    el('label', { class: 'row', style: 'justify-content:space-between;align-items:center;border-top:1px solid var(--line);padding:6px 0;cursor:pointer' },
      el('span', {}, '🔔 Notifier quand le match d\'un ami commence'),
      el('input', { id: 'pref-ami-match', type: 'checkbox', class: 'toggle-mini', checked: !prefs || prefs.notif_amis_match !== false, onchange: async (e) => {
        const actif = e.target.checked;
        try { await api('/api/compte/preferences', { method: 'POST', body: JSON.stringify({ notif_amis_match: actif }) }); }
        catch (err) { e.target.checked = !actif; alert(err.message); }
      } })),
    el('label', { class: 'row', style: 'justify-content:space-between;align-items:center;border-top:1px solid var(--line);padding:6px 0;cursor:pointer' },
      el('span', {}, '🔊 ' + t('Son des notifications (bip)'), el('span', { class: 'hint muted small' }, 'off')),
      el('input', { id: 'pref-son-233', type: 'checkbox', class: 'toggle-mini', checked: localStorage.getItem('ebpc_son_notif') === '1', onchange: (e) => { try { localStorage.setItem('ebpc_son_notif', e.target.checked ? '1' : '0'); } catch (err) {} } })),
  ].filter(Boolean));

  // 200 (ROADMAP 96) : panneau « Ma fiche publique » (champs optionnels, opt-in RGPD)
  if (compte) {
    const p200 = profil || {};
    const inpClub200 = el('input', { id: 'profil-club-200', maxlength: 60, value: p200.club || '', placeholder: 'Ex. Le 147 Toulouse', style: 'width:100%' });
    const inpPays200 = el('input', { id: 'profil-pays-200', maxlength: 40, value: p200.pays || '', placeholder: 'FR', style: 'width:100%' });
    const inpCue200 = el('input', { id: 'profil-cuescore-200', maxlength: 200, value: p200.cuescore || '', placeholder: 'https://cuescore.com/...', style: 'width:100%' });
    main.append(el('div', { class: 'panel', id: 'panel-profil-200', style: 'max-width:420px;margin:20px auto' },
      el('h2', {}, '🌐 ' + t('Ma fiche publique')),
      el('p', { class: 'muted small' }, '⚡ ' + t('Ton ELO') + ' : ' + (compte.elo != null ? compte.elo : 1200)), // 201 (ROADMAP 9)
      el('p', { class: 'muted small' }, t('Champs optionnels, visibles par tous sur ta fiche joueur.html — modifiables ou supprimables ici à tout moment (RGPD).')),
      el('div', { class: 'small muted', style: 'margin-top:8px' }, t('Club (ta salle habituelle)')), inpClub200,
      el('div', { class: 'small muted', style: 'margin-top:8px' }, t('Pays')), inpPays200,
      el('div', { class: 'small muted', style: 'margin-top:8px' }, t('Lien CueScore')), inpCue200,
      el('div', { style: 'margin-top:10px' }, el('button', { id: 'profil-save-200', style: 'width:100%', onclick: async () => {
        try {
          await api('/api/compte/profil', { method: 'PUT', body: JSON.stringify({ club: inpClub200.value, pays: inpPays200.value, cuescore: inpCue200.value }) });
          alert(t('Fiche publique enregistrée !'));
        } catch (e) { alert(e.message); }
      } }, t('Enregistrer')))));
  }
}

async function vueAmis(main) {
  const { compte } = await api('/api/compte/moi');
  if (!compte) { location.replace('/connexion.html'); return; } // 112: page connexion dediee
  async function renderAmis() {
    const box = document.getElementById('amis-box');
    if (!box) return;
    const { amis } = await api('/api/compte/amis');
    box.innerHTML = '';
    const inp = el('input', { id: 'ami-q', placeholder: '🔍 Rechercher un pseudo… (Entrée)', maxlength: 24, style: 'width:100%;max-width:280px' });
    const res = el('div', { style: 'margin:6px 0' });
    inp.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter') return;
      res.innerHTML = '';
      const q = inp.value.trim();
      if (q.length < 2) return;
      const { comptes } = await api('/api/comptes/recherche?q=' + encodeURIComponent(q));
      for (const c of comptes) {
        if (c.moi) continue;
        const deja = amis.some(a => a.compte_id === c.id);
        res.append(el('div', { class: 'row', style: 'justify-content:space-between;border-top:1px solid var(--line);padding:4px 0' },
          el('span', {}, c.pseudo),
          deja ? el('span', { class: 'muted small' }, 'déjà ami') : el('button', { class: 'secondary', style: 'padding:3px 10px;font-size:12px', onclick: async () => {
            try { await api('/api/compte/amis', { method: 'POST', body: JSON.stringify({ pseudo: c.pseudo }) }); renderAmis(); }
            catch (err) { alert(err.message); }
          } }, '➕ Ajouter')));
      }
      // aucun compte exact avec ce pseudo -> proposer le suivi par pseudo (ami sans compte)
      if (!comptes.some(c => c.pseudo.toLowerCase() === q.toLowerCase())) {
        const dejaSuivi = amis.some(a => a.sans_compte && a.pseudo.toLowerCase() === q.toLowerCase());
        res.append(el('div', { class: 'row', style: 'justify-content:space-between;border-top:1px solid var(--line);padding:4px 0' },
          el('span', {}, q, ' ', el('span', { class: 'muted small' }, '(sans compte)')),
          dejaSuivi ? el('span', { class: 'muted small' }, 'déjà suivi') : el('button', { class: 'secondary', style: 'padding:3px 10px;font-size:12px', onclick: async () => {
            try { await api('/api/compte/amis-pseudo', { method: 'POST', body: JSON.stringify({ pseudo: q }) }); renderAmis(); }
            catch (err) { alert(err.message); }
          } }, '➕ Suivre')));
      }
      const f = document.getElementById('ami-q'); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
    });
    box.append(inp, res);
    if (!amis.length) { box.append(el('p', { class: 'muted small', style: 'margin-top:8px' }, 'Aucun ami pour le moment — recherche un pseudo ci-dessus.')); return; }
    for (const a of amis) {
      const st = a.statut || {};
      const stTxt = { en_cours: `🟢 en cours vs ${st.vs || '?'} (${st.score}${st.table ? ' · table ' + st.table : ''})`, pret: `🕐 match programmé vs ${st.vs || '?'}`, inscrit: '📝 inscrit au tournoi', hors_tournoi: '— hors tournoi' }[st.type] || '—';
      const libelle = '👤 ' + a.pseudo + (a.sans_compte ? ' (sans compte)' : '');
      box.append(el('div', { class: 'row', style: 'justify-content:space-between;border-top:1px solid var(--line);padding:6px 0' },
        el('div', {}, a.joueur_id
          ? el('a', { href: `/joueur.html?id=${a.joueur_id}`, title: `Fiche de ${a.pseudo}`, style: 'color:inherit;text-decoration:none' }, el('div', { style: 'font-weight:700' }, libelle, ' ›'))
          : el('div', { style: 'font-weight:700' }, libelle), el('div', { class: 'muted small' }, stTxt)),
        el('button', { class: 'danger', style: 'padding:3px 10px;font-size:12px', onclick: async () => {
          if (!confirm('Retirer ' + a.pseudo + ' de tes amis ?')) return;
          await api(a.sans_compte ? '/api/compte/amis-pseudo/' + a.id : '/api/compte/amis/' + a.compte_id, { method: 'DELETE' }); renderAmis();
        } }, '🗑')));
    }
  }
  main.append(el('div', { class: 'panel', style: 'max-width:420px;margin:20px auto' },
    el('h2', {}, '👥 Amis'),
    el('p', { class: 'muted small' }, 'Suis des joueurs : tu reçois une notif quand leur match commence ou quand ils s\'inscrivent à un tournoi, et leur statut ici. Pas besoin de compte pour eux : entre son pseudo dans la recherche puis « Suivre ».'),
    el('div', { id: 'amis-box' })));
  renderAmis();
}

async function repondreDefi216(id, action) { // 216: accepter / refuser un défi reçu
  try { await api('/api/defi/' + id + '/' + action, { method: 'POST' }); } catch (e) { alert(e.message); }
  location.reload();
}
async function annulerDefi216(id) { // 216: le créateur annule son défi en attente
  try { await api('/api/defi/' + id, { method: 'DELETE' }); alert(t('Défi annulé.')); } catch (e) { alert(e.message); }
  location.reload();
}
async function annulerMatchAmical216(mid) { // 216: annuler un match amical (tant qu'aucune manche jouée)
  if (!confirm(t('Match amical annulé.') + ' ?')) return;
  try { await api('/api/match/' + mid + '/annuler216', { method: 'POST' }); location.reload(); } catch (e) { alert(e.message); }
}
async function panneauDefis216(main, opts = {}) { // 218: opts.entree = entrée rendue même vide // 216: défis reçus/envoyés + matchs amicaux acceptés (annulables)
  let d216;
  try { d216 = await api('/api/defis'); } catch (e) { return; } // pas connecté -> rien
  const recus = (d216.recus || []).filter(x => !(x.statut === 'accepte' && x.match_etat === 'termine')), envoyes = (d216.envoyes || []).filter(x => !(x.statut === 'accepte' && x.match_etat === 'termine')); // 222: défi accepté dont le match est terminé -> retiré de la liste (déjà dans l historique)
  if (!recus.length && !envoyes.length && !opts.entree) return; // 218: entrée compte = panneau même vide
  const p = el('div', { class: 'panel', id: 'panel-defis-216', style: opts.entree ? 'max-width:420px;margin:0 auto 20px' : '' }); // 218: entrée compte centrée
  p.append(el('h2', {}, '⚔️ ' + t('Défis')));
  if (recus.length) {
    p.append(el('h3', { style: 'margin:10px 0 4px' }, t('Défis reçus')));
    for (const d of recus) {
      p.append(el('div', { style: 'border-top:1px solid var(--line);padding:8px 2px;display:flex;flex-wrap:wrap;gap:8px;align-items:center' },
        el('b', {}, d.createur_pseudo),
        el('span', { class: 'muted small' }, t('race to {n}').replace('{n}', String(d.manches))),
        d.statut === 'en_attente'
          ? [el('button', { 'data-accept-defi-216': d.id, onclick: () => repondreDefi216(d.id, 'accepter') }, '✅ ' + t('Accepter le défi')), el('button', { class: 'secondary', 'data-refuse-defi-216': d.id, onclick: () => repondreDefi216(d.id, 'refuser') }, '❌ ' + t('Refuser le défi'))]
          : d.statut === 'accepte' && d.match_id && d.match_etat !== 'termine'
            ? [el('a', { href: '/match.html?id=' + d.match_id }, '▶ ' + t('Lancer le match'))]
            : el('span', { class: 'badge ' + (d.statut === 'accepte' ? 'en_cours' : 'termine') }, d.statut)));
    }
  }
  if (envoyes.length) {
    p.append(el('h3', { style: 'margin:10px 0 4px' }, t('Défis envoyés')));
    for (const d of envoyes) {
      const lig = el('div', { style: 'border-top:1px solid var(--line);padding:8px 2px;display:flex;flex-wrap:wrap;gap:8px;align-items:center' },
        el('b', {}, d.cible_pseudo),
        el('span', { class: 'muted small' }, t('race to {n}').replace('{n}', String(d.manches))),
        d.statut === 'en_attente'
          ? [el('span', { class: 'muted small' }, t('en attente de réponse de {p}').replace('{p}', d.cible_pseudo)), el('button', { class: 'secondary', 'data-annuler-defi-216': d.id, onclick: () => annulerDefi216(d.id) }, '🗑 ' + t('Annuler'))]
          : d.statut === 'accepte' && d.match_id && d.match_etat !== 'termine' // 222: plus de « Lancer le match » si le match est terminé
            ? [el('a', { href: '/match.html?id=' + d.match_id }, '▶ ' + t('Lancer le match')), el('button', { class: 'danger', 'data-annuler-match-216': d.match_id, onclick: () => annulerMatchAmical216(d.match_id) }, '🚫 ' + t('Annuler'))]
            : el('span', { class: 'badge termine' }, d.statut));
      p.append(lig);
    }
  }
  if (!recus.length && !envoyes.length) {
    p.append(el('p', { class: 'muted small' }, t('Aucun défi pour l’instant.')));
    p.append(el('p', { class: 'muted small' }, el('a', { href: '/joueurs.html' }, t('Défier un joueur depuis la recherche de la plateforme'))));
  }
  main.append(p);
}

async function vueMesMatchs(main) {
  const { compte } = await api('/api/compte/moi');
  if (!compte) { location.replace('/connexion.html'); return; } // 112: page connexion dediee
  // mes matchs (inscriptions en cours / matchs joues) ; init() global de la page mes-matchs.html rafraichit apres desinscription
  const mm = await api('/api/compte/moi/matchs');
  const t = (await api(urlEtat19a())).actif; // 19a: suit le tournoi choisi (sélecteur du bandeau)
  const mesInscriptions = t ? t.joueurs.filter(j => j.compte_id === compte.id) : [];
  if (mesInscriptions.length) {
    main.append(el('div', { class: 'panel' },
      el('h2', {}, '📋 Mon inscription'),
      ...mesInscriptions.map(j => el('p', {}, `✅Inscrit au tournoi « ${t.tournoi.nom} » en tant que ${j.pseudo} — statut : ${j.statut === 'paye' ? 'payé' : 'en attente'}`)),
      t.tournoi.statut === 'inscription' ? el('div', { style: 'margin-top:8px' },
        mesInscriptions[0].statut === 'paye'
          ? el('p', { class: 'muted small' }, '💰 Déjà payé : la désinscription se fait auprès de la table de marque (remboursement à voir avec le club).')
          : el('div', {},
              el('button', { class: 'danger', onclick: async () => {
                  if (!confirm('Te désinscrire du tournoi « ' + t.tournoi.nom + ' » ?')) return;
                  try { await api('/api/tournoi/desinscrire', { method: 'DELETE' }); init(); } catch (e) { alert(e.message); }
                } }, 'Me désinscrire'),
              el('p', { class: 'muted small', style: 'margin-top:6px' }, 'Possible tant que les inscriptions sont ouvertes et que tu n\'as pas payé.'))) : null));
  }
  if (mm.matchs && mm.matchs.length) {
    main.append(el('div', { class: 'panel' },
      el('h2', {}, '🎱 Mes matchs'),
      el('div', { class: 'matchs-grid' }, mm.matchs.map(m => matchCard(m, { adminEdit: false }))))); // 209: mes matchs = navigation publique ; tous les matchs, pas de limite (216: les matchs amicaux y figurent avec le chip ⚔️)
  }
  // 219: plus de panneau ⚔️ Défis ici — l entrée Défis vit uniquement sur compte.html (218) // 216: panneau ⚔️ Défis (reçus/envoyés, accepter/refuser/annuler, annuler le match amical)
  if (!mesInscriptions.length && !(mm.matchs && mm.matchs.length)) {
    main.append(el('div', { class: 'panel', style: 'max-width:420px;margin:20px auto;text-align:center' },
      el('h2', {}, '🎱 Mes matchs'),
      el('p', { class: 'muted' }, 'Pas (encore !) d\'inscription ni de match à afficher.')));
  }
}
