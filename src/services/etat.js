// 310. Service « état » (noyau métier) extrait de server.js — AUCUN changement fonctionnel.
// Regroupe : vues tournoi/match (vueTournoiListe/Complet, vueMatch, vueAmical216, h2hPourMatchs),
// tournois actifs (tournoiActif, tournoisActifs19c, tournoiInscription19c), stats (calculerStats,
// distancesMap, previsionsLancement299), codes de match (codeMatchRow, codesLances),
// notifierAutoLances, majEtBroadcast et etatGlobal.
// Dépendances explicites passées par server.js : { broadcast, verifierAlertes82, pointsParTournoi, themeDuClub, alertes82Seui, verifierTimeClocks298 } (broadcast = hub SSE de src/routes/sse.js,
// les autres sont des helpers restés dans server.js pour l'instant).
// db/logAudit/getSetting viennent du singleton ../db ; M/bracket/push sont les modules métier.
const { db, logAudit, getSetting } = require('../db');
const M = require('../matchs');
const bracket = require('../bracket');
const push = require('../push');

module.exports = function createEtatServices310({ broadcast, verifierAlertes82, pointsParTournoi, themeDuClub, alertes82Seui, verifierTimeClocks298 }) {
  function codeMatchRow(r) {
    return `${String(r.bracket || '').toLowerCase()}${r.tour}-${String(r.position).padStart(3, '0')}`;
  }

  function codesLances(tid, avant) {
    return db.prepare("SELECT id, bracket, tour, position FROM match WHERE tournoi_id = ? AND etat = 'en_cours'").all(tid)
      .filter(r => !avant.has(r.id)).map(codeMatchRow);
  }

  function vueMatch(m) {
    const cids = m.joueur1_id ? db.prepare('SELECT compte_id FROM joueur WHERE id = ?').get(m.joueur1_id) : null;
    const cids2 = m.joueur2_id ? db.prepare('SELECT compte_id FROM joueur WHERE id = ?').get(m.joueur2_id) : null;
    const tStat216 = m.tournoi_id ? db.prepare('SELECT statut FROM tournoi WHERE id = ?').get(m.tournoi_id) : null; // 216
    m.joueur1_compte_id = cids ? cids.compte_id : null;
    m.joueur2_compte_id = cids2 ? cids2.compte_id : null;
    return {
      id: m.id,
      tournoi_id: m.tournoi_id,
      amical: !!(tStat216 && tStat216.statut === 'amical'), // 216: match amical = hors stats/ELO/historique
      bracket: m.bracket,
      tour: m.tour,
      position: m.position,
      joueur1: m.joueur1_id ? { id: m.joueur1_id, pseudo: M.pseudo(m.joueur1_id), compte_id: m.joueur1_compte_id ?? null } : null,
      joueur2: m.joueur2_id ? { id: m.joueur2_id, pseudo: M.pseudo(m.joueur2_id), compte_id: m.joueur2_compte_id ?? null } : null,
      casseur: m.casseur_id ? { id: m.casseur_id, pseudo: M.pseudo(m.casseur_id) } : null,
      score1: m.score1,
      score2: m.score2,
      manches: m.manches,
      gagnant_id: m.gagnant_id,
      gagnant: m.gagnant_id ? M.pseudo(m.gagnant_id) : null,
      etat: m.etat,
      table: m.table_id ? M.tableNumero(m.table_id) : null,
      acces: m.code_acces || null, // 259: code d'accès du match (badge card / lien / push / TV)
      suivant_id: m.suivant_id,
      suivant_slot: m.suivant_slot,
      perdant_id: m.perdant_id,
      perdant_slot: m.perdant_slot,
      mort_subite: !!m.mort_subite, // 298
      time_clock: (() => { const tt298 = m.tournoi_id ? db.prepare('SELECT time_clock_minutes tc FROM tournoi WHERE id = ?').get(m.tournoi_id) : null; if (!tt298 || !tt298.tc || tt298.tc <= 0 || (m.etat !== 'en_cours' && m.etat !== 'pret') || !m.started_at) return null; const dms298 = new Date(m.started_at.replace(' ', 'T') + 'Z').getTime() + tt298.tc * 60000; return { minutes: tt298.tc, deadline_ms: dms298, deadline: new Date(dms298).toISOString() }; })(), // 298 (#7) + 323 : time-clock global du match — démarre au tirage à la bande (started_at posé par setBande), visible dès l’état pret (attente de table) ; deadline absolue, countdown front
      started_at: m.started_at,
      ended_at: m.ended_at,
      duree_s: (m.started_at && m.ended_at)
        ? Math.max(0, Math.round((new Date(m.ended_at.replace(' ', 'T') + 'Z') - new Date(m.started_at.replace(' ', 'T') + 'Z')) / 1000))
        : null,
    };
  }

  // « revanche » du fil d'accueil : pour chaque paire de joueurs d'un match pas encore terminé,
  // + traces « revanche prise / manquée » des matchs TERMINÉS ;
  // bilan des confrontations STRICTEMENT antérieures au match, de TOUT l'historique du club (tournoi en cours compris) :
  // nombre de duels, victoires de chaque côté, dernière rencontre. Identité historique = pseudo
  // (le rattachement compte/inscriptions se fait déjà par pseudo).
  function h2hPourMatchs(clubId, matchs) {
    const paires = new Map();
    for (const m of matchs) {
      if (m.virtuel || (m.etat !== 'pret' && m.etat !== 'en_cours' && m.etat !== 'termine' && m.etat !== 'forfait') || !m.joueur1 || !m.joueur2) continue;
      const ps = [m.joueur1.pseudo, m.joueur2.pseudo].sort();
      paires.set(ps[0] + '\u0001' + ps[1], ps);
    }
    const bilans = new Map();
    for (const [k, ps] of paires) {
      bilans.set(k, db.prepare(`
        SELECT m.id, m.joueur1_id, m.joueur2_id, m.gagnant_id, m.score1, m.score2, m.etat, m.ended_at,
               j1.pseudo p1, j2.pseudo p2, t.nom AS duel_tournoi
        FROM match m
        JOIN tournoi t ON t.id = m.tournoi_id
        JOIN joueur j1 ON j1.id = m.joueur1_id
        JOIN joueur j2 ON j2.id = m.joueur2_id
        WHERE (? IS NULL OR t.club_id = ?)
          AND ((j1.pseudo = ? AND j2.pseudo = ?) OR (j1.pseudo = ? AND j2.pseudo = ?))
          AND m.gagnant_id IS NOT NULL
        ORDER BY m.id DESC
      `).all(clubId ?? null, clubId ?? null, ps[0], ps[1], ps[1], ps[0]));
    }
    const gagnantPseudo = (r) => (r.gagnant_id === r.joueur1_id ? r.p1 : r.p2);
    const out = {};
    for (const m of matchs) {
      if (m.virtuel || (m.etat !== 'pret' && m.etat !== 'en_cours' && m.etat !== 'termine' && m.etat !== 'forfait') || !m.joueur1 || !m.joueur2) continue;
      const ps = [m.joueur1.pseudo, m.joueur2.pseudo].sort();
      const rows = (bilans.get(ps[0] + '\u0001' + ps[1]) || []).filter(r => r.id < m.id);   // rencontres STRICTEMENT antérieures : jamais le match lui-même ni un duel postérieur
      const v1 = rows.filter(r => gagnantPseudo(r) === m.joueur1.pseudo).length;
      const d = rows[0];   // ORDER BY m.id DESC : la dernière rencontre d'abord
      out[m.id] = { n: rows.length, v1, v2: rows.length - v1, dernier: d ? {
        gagnant: gagnantPseudo(d),
        score: d.etat === 'forfait' ? 'forfait' : (d.gagnant_id === d.joueur1_id ? `${d.score1}-${d.score2}` : `${d.score2}-${d.score1}`),
        quand: d.ended_at,
        tournoi: d.duel_tournoi,
      } : null };
    }
    return out;
  }

  function vueTournoiListe(clubId) {
    const sql = `
      SELECT t.*, (SELECT COUNT(*) FROM match WHERE tournoi_id = t.id) nb_matchs,
             (SELECT COUNT(*) FROM joueur WHERE tournoi_id = t.id) nb_joueurs
      FROM tournoi t ${clubId != null ? 'WHERE t.club_id = ?' : ''} ORDER BY t.id DESC
    `;
    const rows = clubId != null ? db.prepare(sql).all(clubId) : db.prepare(sql).all();
    return rows.map(t => ({
      ...t,
      champion: t.champion_id ? M.pseudo(t.champion_id) : null,
    }));
  }

  function tournoiActif(clubId) {
    // 81. une consolante (est_consolante=1) n'est jamais le tournoi actif par défaut : c'est son principal qui pilote
    if (clubId != null) {
      return db.prepare(`SELECT * FROM tournoi WHERE club_id = ? AND statut IN ('inscription', 'en_cours') AND COALESCE(est_consolante, 0) = 0 ORDER BY id DESC LIMIT 1`).get(clubId) || null;
    }
    return db.prepare(`SELECT * FROM tournoi WHERE statut IN ('inscription', 'en_cours') AND COALESCE(est_consolante, 0) = 0 ORDER BY id DESC LIMIT 1`).get()
      || null;
  }

  // 19c. Écriture multi-tournois : plusieurs tournois ACTIFS en même temps dans LE MÊME club (la
  // lecture suit depuis 19a via ?tournoi_id=). L admin cible le tournoi choisi (?tournoi_id= ou
  // champ tournoi_id du body, forcément ACTIF dans le club ouvert sinon 404) ; sans cible on garde
  // le comportement d origine si UN SEUL actif correspond, sinon 409 explicite : JAMAIS le plus
  // grand id par accident silencieux. inscription=true filtre sur la phase inscription (inscriptions
  // admin et publiques, simulation, rappel) pour garder le réflexe d origine côté joueurs.
  function tournoisActifs19c(clubId, phaseInscription19c) {
    return db.prepare(`SELECT * FROM tournoi WHERE club_id = ? AND statut IN ('inscription', 'en_cours')${phaseInscription19c ? " AND statut = 'inscription'" : ''} ORDER BY id DESC`).all(clubId);
  }

  // 19c: résolution du tournoi d inscription pour les pages de comptes (src/comptes.js) : { t, plusieurs, inconnu }
  // cible explicite sinon l unique ouvert aux inscriptions ; plusieurs sans cible -> t null + plusieurs (409 côté route)
  function tournoiInscription19c(req) {
    const actifs = tournoisActifs19c(req.club.id, true);
    const recu = Number((req.body && req.body.tournoi_id) || (req.query && req.query.tournoi_id)) || 0;
    if (recu > 0) {
      const t = actifs.find((a) => a.id === recu);
      return { t: t || null, plusieurs: false, inconnu: !t };
    }
    if (actifs.length === 1) return { t: actifs[0], plusieurs: false };
    return { t: null, plusieurs: actifs.length > 1, inconnu: false };
  }

  function distancesMap(tournoiId) {
    const rows = db.prepare('SELECT round, manches FROM distance_round WHERE tournoi_id = ?').all(tournoiId);
    const map = {};
    for (const r of rows) map[r.round] = r.manches;
    return map;
  }

  // 299. Prévision de lancement des matchs à venir (indication au niveau du tableau) :
  // durée moyenne constatée des matchs TERMINÉS du tournoi (started_at/ended_at), sinon le time-clock
  // s'il est actif, sinon 25 min. Chaque match en cours libère sa table à started_at + durée moyenne
  // (plafonné à la deadline du time-clock si actif) ; une table libre lance tout de suite.
  // File d'attente des matchs prevu/pret ordonnée par (bracket WB<LB<F, tour, position).
  function previsionsLancement299(t, matchsRows) {
    const durees299 = matchsRows.filter(m => m.started_at && m.ended_at && m.etat === 'termine')
      .map(m => (new Date(m.ended_at.replace(' ', 'T') + 'Z').getTime() - new Date(m.started_at.replace(' ', 'T') + 'Z').getTime()))
      .filter(d => d > 0);
    const dureeMoy299 = durees299.length ? (durees299.reduce((a, b) => a + b, 0) / durees299.length) : (t.time_clock_minutes > 0 ? t.time_clock_minutes * 60000 : 25 * 60000);
    const now299 = Date.now();
    const enCours299 = matchsRows.filter(m => m.etat === 'en_cours' && m.started_at);
    const freeTimes = [];
    const libres299 = Math.max(0, (t.nb_tables || 8) - enCours299.length);
    for (let i = 0; i < libres299; i++) freeTimes.push(now299);
    const estFin324 = {}; // 324: libération prédite de la table par match en cours (uniquement si time-clock actif)
    for (const m of enCours299) {
      const s = new Date(m.started_at.replace(' ', 'T') + 'Z').getTime();
      let e = s + dureeMoy299;
      if (t.time_clock_minutes > 0) e = Math.min(e, s + t.time_clock_minutes * 60000); // 298: plafonné à la deadline
      if (t.time_clock_minutes > 0) estFin324[m.id] = Math.max(now299, e); // 324
      freeTimes.push(Math.max(now299, e));
    }
    freeTimes.sort((a, b) => a - b);
    const ordreBracket = { WB: 0, LB: 1, F: 2 };
    const pending = matchsRows.filter(m => !m.virtuel && (m.etat === 'prevu' || m.etat === 'pret'))
      .sort((a, b) => (ordreBracket[a.bracket] - ordreBracket[b.bracket]) || (a.tour - b.tour) || (a.position - b.position));
    const est = {};
    pending.forEach((m, i) => {
      while (freeTimes.length <= i) freeTimes.push(freeTimes[freeTimes.length - 1] + dureeMoy299);
      est[m.id] = freeTimes[i];
    });
    const prochain324 = t.time_clock_minutes > 0 && pending.length ? freeTimes[0] : null; // 324: heure prédite du prochain match de la file (1re table qui se libère) — seulement si time-clock actif
    return { duree_moyenne_s: Math.round(dureeMoy299 / 1000), est, estFin: estFin324, prochain_lancement_ms: prochain324 };
  }

  function calculerStats(tournoiId) {
    // un match contre blanc (bye: un côté NULL) ne compte ni comme joué, ni gagné, ni perdu
    const rows = db.prepare(`
      SELECT joueur1_id j1, joueur2_id j2, gagnant_id, etat, started_at, ended_at, bracket, tour
      FROM match WHERE tournoi_id = ? AND etat IN ('termine', 'forfait') AND gagnant_id IS NOT NULL
        AND joueur1_id IS NOT NULL AND joueur2_id IS NOT NULL
    `).all(tournoiId);
    // matchs avec 2 joueurs (pour le calcul des points: dernier tour WB/F + passage en LB)
    const matchsJoues = db.prepare(`SELECT joueur1_id j1, joueur2_id j2, bracket, tour FROM match WHERE tournoi_id = ? AND joueur1_id IS NOT NULL AND joueur2_id IS NOT NULL AND etat != 'annule'`).all(tournoiId);
    const parJoueur = {};
    for (const j of db.prepare('SELECT id, pseudo FROM joueur WHERE tournoi_id = ?').all(tournoiId)) {
      parJoueur[j.id] = { id: j.id, pseudo: j.pseudo, joues: 0, gagnes: 0, perdus: 0, pct: 0, serie: 0 };
    }
    let dureeTot = 0, nbDurees = 0, plusRapide = null, plusLong = null, dernierGagnant = null, dernierFin = null;
    for (const r of rows) {
      for (const jid of [r.j1, r.j2]) {
        if (jid == null || !parJoueur[jid]) continue;
        const p = parJoueur[jid];
        p.joues++;
        if (r.gagnant_id === jid) { p.gagnes++; p.serie = p.serie >= 0 ? p.serie + 1 : 1; }
        else { p.perdus++; p.serie = p.serie <= 0 ? p.serie - 1 : -1; }
      }
      if (r.started_at && r.ended_at) {
        const d = Math.max(0, Math.round((new Date(r.ended_at.replace(' ', 'T') + 'Z') - new Date(r.started_at.replace(' ', 'T') + 'Z')) / 1000));
        dureeTot += d; nbDurees++;
        if (!plusRapide || d < plusRapide.d) plusRapide = { d, gagnant: M.pseudo(r.gagnant_id) };
        if (!plusLong || d > plusLong.d) plusLong = { d, gagnant: M.pseudo(r.gagnant_id) };
      }
      if (!dernierFin || (r.ended_at && r.ended_at > dernierFin)) { dernierFin = r.ended_at; dernierGagnant = M.pseudo(r.gagnant_id); }
    }
    for (const p of Object.values(parJoueur)) p.pct = p.joues ? Math.round((p.gagnes / p.joues || 0) * 100) : 0;
    const pts = pointsParTournoi(tournoiId);
    for (const p of Object.values(parJoueur)) p.points = pts[p.id] || 0;
    const classement = Object.values(parJoueur).sort((a, b) => (b.points - a.points) || (b.gagnes - a.gagnes) || (b.pct - a.pct) || a.pseudo.localeCompare(b.pseudo));
    const total = db.prepare('SELECT COUNT(*) c FROM match WHERE tournoi_id = ?').get(tournoiId).c;
    return {
      classement,
      resume: {
        joues: rows.length,
        total,
        restants: total - rows.length,
        duree_moyenne_s: nbDurees ? Math.round(dureeTot / nbDurees) : null,
        plus_rapide: plusRapide,
        plus_long: plusLong,
        dernier_gagnant: dernierGagnant,
      },
    };
  }

  function vueTournoiComplet(t, compteMoi197) { // 197: flag mine sur fil_msgs (compte courant), sans jamais exposer compte_id
    if (!t) return null;
    const joueurs = db.prepare('SELECT id, pseudo, tete_de_serie, statut, compte_id, rsvp FROM joueur WHERE tournoi_id = ? ORDER BY pseudo').all(t.id);
    let matchs = db.prepare(`SELECT * FROM match WHERE tournoi_id = ? ORDER BY CASE bracket WHEN 'WB' THEN 1 WHEN 'LB' THEN 2 ELSE 3 END, tour, position`).all(t.id);
    const distances = distancesMap(t.id);
    const rounds = (t.est_consolante // 81. consolante : LB + F redimensionné, pas de WB
      ? bracket.listeRoundsConsolante(t.taille, t.dko_tours).map(r => ({ ...r, label: bracket.labelRoundConsolante(r.key, t.taille, t.dko_tours), manches: distances[r.key] || 3 }))
      : bracket.listeRounds(t.taille, t.format, t.dko_tours).map(r => ({ ...r, label: bracket.labelRound(r.key, t.taille, t.format, t.dko_tours), manches: distances[r.key] || 3 })));
    const tables = db.prepare('SELECT * FROM table_billard WHERE tournoi_id = ? ORDER BY numero').all(t.id);
    const champion = t.champion_id ? { id: t.champion_id, pseudo: M.pseudo(t.champion_id) } : null;
    // Tableau « à vide » avant le tirage : la structure complète (câblage identique au futur
    // tirage) est exposée sous forme de matchs VIRTUELS (ids "v1".."vN", virtuel: true),
    // sans aucun joueur et non cliquables côté client. Le tour 1 WB est affiché j1..jN
    // par le front ; le vrai tirage remplace tout ça par les matchs réels.
    let matchsVirtuels = false;
    if (t.statut === 'inscription' && matchs.length === 0) {
      matchsVirtuels = true;
      const structure = bracket.structureBracket(t, distances);
      const idDe = (i) => `v${i + 1}`;
      matchs = structure.map((sm, i) => ({
        id: idDe(i),
        virtuel: true,
        tournoi_id: t.id,
        bracket: sm.bracket,
        tour: sm.tour,
        position: sm.position,
        joueur1: null,
        joueur2: null,
        casseur: null,
        score1: 0,
        score2: 0,
        manches: sm.manches,
        gagnant_id: null,
        gagnant: null,
        etat: 'prevu',
        table: null,
        suivant_id: sm.suivant ? idDe(sm.suivant.vers) : null,
        suivant_slot: sm.suivant ? sm.suivant.slot : null,
        perdant_id: sm.perdant ? idDe(sm.perdant.vers) : null,
        perdant_slot: sm.perdant ? sm.perdant.slot : null,
        started_at: null,
        ended_at: null,
        duree_s: null,
      }));
    }
    const prev299 = matchsVirtuels ? null : previsionsLancement299(t, matchs); // 299
    return {
      tournoi: t,
      joueurs,
      matchs: (matchsVirtuels ? matchs : matchs.map(vueMatch)).map(mv => { if (prev299 && prev299.est[mv.id]) mv.est_lancement_ms = prev299.est[mv.id]; if (prev299 && prev299.estFin && prev299.estFin[mv.id]) mv.est_fin_ms = prev299.estFin[mv.id]; return mv; }), // 299+324: est_lancement_ms (prevu/pret) + est_fin_ms (en_cours, clock actif)
      prevision299: prev299 ? { duree_moyenne_s: prev299.duree_moyenne_s, prochain_lancement_ms: prev299.prochain_lancement_ms || null } : null, // 299+324
      rounds,
      tables,
      champion,
      stats: calculerStats(t.id),
      fil_msgs: db.prepare('SELECT id, auteur_pseudo, compte_id, cible_pseudo, texte, created_at, reply_to FROM fil_msg WHERE tournoi_id = ? ORDER BY created_at DESC, id DESC LIMIT 20').all(t.id).map(f197 => { const mine197 = !!(compteMoi197 && f197.compte_id === compteMoi197); return { id: f197.id, auteur_pseudo: f197.auteur_pseudo, cible_pseudo: f197.cible_pseudo, texte: f197.texte, created_at: f197.created_at, reply_to: f197.reply_to, mine: mine197 }; }), // 194/196/197: encouragements dans le fil (+ reply_to thread 196, flag mine 197 sans compte_id), etat actif + /api/tournois/:id
      chat_msgs: db.prepare('SELECT id, auteur_pseudo, compte_id, texte, created_at FROM chat_msg WHERE tournoi_id = ? ORDER BY created_at DESC, id DESC LIMIT 20').all(t.id).map(c206 => ({ id: c206.id, auteur_pseudo: c206.auteur_pseudo, texte: c206.texte, created_at: c206.created_at, mine: !!(compteMoi197 && c206.compte_id === compteMoi197) })), // 206: chat live du tournoi, jamais de compte_id exposé
    };
  }

  function vueAmical216() { // exposé dans /api/etat à part
    const t = db.prepare("SELECT * FROM tournoi WHERE club_id IS NULL AND statut = 'amical' ORDER BY id LIMIT 1").get();
    if (!t) return null;
    return { tournoi: { id: t.id, nom: t.nom, statut: t.statut }, matchs: db.prepare('SELECT * FROM match WHERE tournoi_id = ? ORDER BY id DESC').all(t.id).map(vueMatch) };
  }

  // notifie les matchs passés en_cours depuis `avant` (lancement auto)
  function notifierAutoLances(tournoiId, avant) {
    const rows = db.prepare("SELECT * FROM match WHERE tournoi_id = ? AND etat = 'en_cours'").all(tournoiId);
    for (const r of rows) {
      if (avant.has(r.id)) continue;
      const m = vueMatch(r);
      if (!m.joueur1 && !m.joueur2) continue;
      push.notifierMatchLance(
        { id: m.id, joueur1_id: m.joueur1 ? m.joueur1.id : null, joueur2_id: m.joueur2 ? m.joueur2.id : null },
        m.joueur1 ? m.joueur1.pseudo : '—', m.joueur2 ? m.joueur2.pseudo : '—', m.table,
        `${m.bracket ? m.bracket.toLowerCase() : ''}${m.tour}-${String(m.position).padStart(3, '0')}`
      );
    }
  }

  function majEtBroadcast() {
    M.rafraichirPrets();
    for (const c of db.prepare('SELECT id FROM club ORDER BY id').all()) { // auto-lancement par club
      for (const t of tournoisActifs19c(c.id)) { // 19c: TOUS les tournois actifs du club, pas seulement le plus grand id
        if (t.statut !== 'en_cours') continue;
        const avant = new Set(db.prepare("SELECT id FROM match WHERE tournoi_id = ? AND etat = 'en_cours'").all(t.id).map(r => r.id));
        const lances = M.autoLancer(t.id);
        notifierAutoLances(t.id, avant);
        if (lances > 0) logAudit('auto_lancement', `tournoi ${t.id}`, null, { lances, matchs: codesLances(t.id, avant) }, c.id); // pas de req ici: logAudit direct avec le club
      }
    }
    try { verifierAlertes82(); } catch (e) { console.error('[ALERTES82]', e.message); } // 82: alertes table de marque (fire-and-forget)
    broadcast('update', { changed: true, at: Date.now() }); // payload léger: le client re-fetch /api/etat
  }

  function etatGlobal(req) {
    try { verifierTimeClocks298(); } catch (e) {} // 298: vérif aussi à chaque lecture d'état (déterministe)
    const clubId = req && req.club ? req.club.id : undefined;
    // 19a: lecture multi-tournois : le front peut cibler un tournoi précis du club (?tournoi_id=, sélecteur du
    // bandeau), forcément ACTIF dans le club OUVERT sinon repli silencieux sur le tournoi actif du club
    // (comportement d origine sans le paramètre) ; actifs = tournois ouverts du club pour le sélecteur (léger)
    let cible19a = null;
    if (req && req.query && req.query.tournoi_id != null && clubId != null) {
      cible19a = db.prepare("SELECT * FROM tournoi WHERE id = ? AND club_id = ? AND statut IN ('inscription', 'en_cours')").get(Number(req.query.tournoi_id), clubId);
    }
    const actif = vueTournoiComplet(cible19a || tournoiActif(clubId), req.compte ? req.compte.id : null); // 197: mine sur fil_msgs
    // fil du tournoi (accueil) : confrontations passées des matchs pas terminés (lignes « revanche »)
    if (actif && Array.isArray(actif.matchs)) actif.h2h = h2hPourMatchs(clubId, actif.matchs);
    return {
      actif,
      amical: vueAmical216(), // 216: matchs amicaux du club (défis), exposés à part — jamais dans actif ni historique
      historique: vueTournoiListe(clubId).filter(t => t.statut === 'termine'),
      club: req && req.club ? { id: req.club.id, slug: req.club.slug, nom: req.club.nom, accent: themeDuClub(req.club).accent, font: themeDuClub(req.club).font, demo: !!req.club.demo } : null, // 235: police display exposée dans /api/etat // 84: mode démo exposé au front
      actifs: clubId == null ? [] : db.prepare("SELECT id, nom, statut, inscriptions_cloturees, categorie, evenement, rating_officiel, rating_min FROM tournoi WHERE club_id = ? AND statut IN ('inscription', 'en_cours') ORDER BY id DESC").all(clubId), // 19a + 128: tournois ouverts du club (sélecteur du bandeau, liste accueil)
      auto: getSetting('auto_on') === '1',
      alertes: alertes82Seui(), // 82. alertes table de marque (push admins club)
      table_pref: getSetting('table_pref') || '',
      tables_reservees: getSetting('tables_reservees') || '',
      reservees_tour: getSetting('reservees_tour') || '',
      compte: req && req.compte ? { id: req.compte.id, pseudo: req.compte.pseudo, role: req.compte.role || 'user' } : null,
    };
  }

  return { codeMatchRow, codesLances, vueMatch, h2hPourMatchs, vueTournoiListe, tournoiActif, tournoisActifs19c, tournoiInscription19c, distancesMap, previsionsLancement299, calculerStats, vueTournoiComplet, vueAmical216, notifierAutoLances, majEtBroadcast, etatGlobal };
};
