const { db, logAudit } = require('./db');
const push = require('./push'); // 17p: notif « ton prochain match arrive » quand l appariement d un match aval se complète
// audit scopé au club du tournoi concerné (multi-club) ; auteur = pseudo du compte admin si session admin
function logAuditTournoi(action, cible, avant, apres, tournoiId, auteur) {
  const t = tournoiId != null ? db.prepare('SELECT club_id FROM tournoi WHERE id = ?').get(tournoiId) : null;
  logAudit(action, cible, avant, apres, t && t.club_id != null ? t.club_id : undefined, auteur);
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function matchById(id) {
  return db.prepare('SELECT * FROM match WHERE id = ?').get(id);
}

// 201 (ROADMAP 9). ELO all-time par compte (base 1200, K=32, zero-sum) — idempotent grâce à match.elo_json :
// si le match a déjà une trace, on la REVERT d'abord (rouvrir / correction changeant le gagnant), puis on
// applique si le match est terminé avec un gagnant et que LES DEUX joueurs ont un compte.
function syncElo200(matchId) {
  const row = matchById(matchId);
  if (!row) return;
  if (row.elo_json) {
    try {
      const e = JSON.parse(row.elo_json);
      db.prepare('UPDATE compte SET elo = elo - ? WHERE id = ?').run(e.da, e.a);
      db.prepare('UPDATE compte SET elo = elo - ? WHERE id = ?').run(e.db, e.b);
      db.prepare('UPDATE match SET elo_json = NULL WHERE id = ?').run(row.id);
      } catch {}
    }
  // 202 (ROADMAP 101): tournoi amical (rating_officiel = 0) -> aucun ELO ; le revert ci-dessus reste actif (rouvrir/correction)
  const t202 = db.prepare('SELECT rating_officiel FROM tournoi WHERE id = ?').get(row.tournoi_id);
  if (t202 && !t202.rating_officiel) return;
  const t216 = db.prepare('SELECT statut FROM tournoi WHERE id = ?').get(row.tournoi_id); // 216: match amical = hors ELO quoi qu'il arrive
  if (t216 && t216.statut === 'amical') return;
  if (!((row.etat === 'termine' || row.etat === 'forfait') && row.gagnant_id != null)) return;
  const j1 = row.joueur1_id ? joueurById(row.joueur1_id) : null;
  const j2 = row.joueur2_id ? joueurById(row.joueur2_id) : null;
  if (!j1 || !j2 || !j1.compte_id || !j2.compte_id) return; // ELO uniquement compte vs compte
  const winJ = row.gagnant_id === row.joueur1_id ? j1 : j2;
  const loseJ = row.gagnant_id === row.joueur1_id ? j2 : j1;
  const cw = db.prepare('SELECT elo FROM compte WHERE id = ?').get(winJ.compte_id);
  const cl = db.prepare('SELECT elo FROM compte WHERE id = ?').get(loseJ.compte_id);
  if (!cw || !cl) return;
  const K = 32;
  const ea = 1 / (1 + Math.pow(10, (cl.elo - cw.elo) / 400)); // espérance du gagnant
  const da = Math.round(K * (1 - ea));
  const dbb = Math.round(K * (0 - (1 - ea))); // perdant (zero-sum)
  db.prepare('UPDATE compte SET elo = elo + ? WHERE id = ?').run(da, winJ.compte_id);
  db.prepare('UPDATE compte SET elo = elo + ? WHERE id = ?').run(dbb, loseJ.compte_id);
  db.prepare('UPDATE match SET elo_json = ? WHERE id = ?').run(JSON.stringify({ a: winJ.compte_id, b: loseJ.compte_id, da, db: dbb }), row.id);
}

// 202 (ROADMAP 101). Tournoi à rating restreint (tournoi.rating_min > 0) : inscription réservée aux comptes dont
// l'ELO atteint le seuil. Renvoie null si OK, sinon le message d'erreur (409 côté appelant).
function verifRatingMin202(t, compteId) {
  const min202 = t && t.rating_min != null ? Number(t.rating_min) : 0;
  if (!min202 || min202 <= 0) return null;
  if (compteId == null) return 'Tournoi restreint : crée un compte (pseudo + email + mot de passe) pour t’inscrire';
  const c202 = db.prepare('SELECT elo FROM compte WHERE id = ?').get(compteId);
  const elo202 = c202 && typeof c202.elo === 'number' ? c202.elo : 1200;
  if (elo202 < min202) return `ELO insuffisant pour ce tournoi restreint (minimum ${min202}, ton ELO actuel : ${elo202})`;
  return null;
}

// 204 (ROADMAP #8): promotion auto du 1er de la liste d'attente quand une place se libère (retrait/désinscription, phase inscription)
function promouvoirListeAttente204(tournoiId) {
  const t = db.prepare('SELECT * FROM tournoi WHERE id = ?').get(tournoiId);
  if (!t || t.statut !== 'inscription') return null;
  const places = db.prepare(`SELECT COUNT(*) c FROM joueur WHERE tournoi_id = ? AND statut NOT IN ('demande','liste_attente')`).get(tournoiId).c;
  if (places >= t.taille) return null;
  const att = db.prepare(`SELECT * FROM joueur WHERE tournoi_id = ? AND statut = 'liste_attente' ORDER BY id LIMIT 1`).get(tournoiId);
  if (!att) return null;
  db.prepare(`UPDATE joueur SET statut = 'en_attente' WHERE id = ?`).run(att.id);
  logAuditTournoi('promotion_liste_attente', `joueur ${att.id}`, { statut: 'liste_attente' }, { statut: 'en_attente', pseudo: att.pseudo }, tournoiId);
  if (att.compte_id) { try { push.notifierStatutInscription204(att.compte_id, t.nom, t.id, 'promue', t.club_id != null ? t.club_id : undefined).catch(() => {}); } catch {} }
  return { id: att.id, pseudo: att.pseudo };
}

function joueurById(id) {
  return id == null ? null : db.prepare('SELECT * FROM joueur WHERE id = ?').get(id);
}

function pseudo(id) {
  const j = joueurById(id);
  return j ? j.pseudo : null;
}

function tableNumero(tableId) {
  const t = db.prepare('SELECT numero FROM table_billard WHERE id = ?').get(tableId);
  return t ? t.numero : null;
}

function insererEvent(matchId, joueurId, type, detail) {
  db.prepare('INSERT INTO match_event (match_id, joueur_id, type, detail) VALUES (?, ?, ?, ?)')
    .run(matchId, joueurId, type, detail ? JSON.stringify(detail) : null);
}

function setJoueurDansSuivant(m, champ, toId, slot, joueurId) {
  const s = matchById(toId);
  if (!s) return;
  const col = slot === 1 ? 'joueur1_id' : 'joueur2_id';
  const autre = slot === 1 ? 'joueur2_id' : 'joueur1_id';
  if (s[autre] === joueurId) return; // ne jamais créer un match avec le même joueur des 2 côtés
  const autreConnu17p = s[autre] != null && s[col] == null; // 17p: ce remplissage complète l appariement du match aval (prevu -> pret)
  db.prepare(`UPDATE match SET ${col} = ?, etat = CASE WHEN ${autre} IS NOT NULL AND etat = 'prevu' THEN 'pret' ELSE etat END, updated_at = datetime('now') WHERE id = ?`)
    .run(joueurId, s.id);
  // 251: cible terminée dont le gagnant n'est plus l'un de ses 2 joueurs (slot écrasé par une correction amont) -> on rouvre en 'prevu', le bye sera re-joué par appliquerBye juste après
  const sA251 = matchById(s.id);
  if ((sA251.etat === 'termine' || sA251.etat === 'forfait') && sA251.gagnant_id != null && sA251.gagnant_id !== sA251.joueur1_id && sA251.gagnant_id !== sA251.joueur2_id) {
    db.prepare(`UPDATE match SET etat = 'prevu', score1 = 0, score2 = 0, gagnant_id = NULL, ended_at = NULL, updated_at = datetime('now') WHERE id = ?`).run(s.id);
  }
  if (s.bracket) {
    // sweep anti-rematch sur tout le tour (WB/LB/F): un swap peut devenir possible quand les autres matchs du tour se remplissent
    let garde = 0, swapped = true;
    while (swapped && garde++ < 10) {
      swapped = false;
      const tous = db.prepare(`SELECT id FROM match WHERE tournoi_id = ? AND bracket = ? AND tour = ? AND etat IN ('prevu','pret') AND joueur1_id IS NOT NULL AND joueur2_id IS NOT NULL ORDER BY position`)
        .all(s.tournoi_id, s.bracket, s.tour);
      for (const f of tous) { if (eviterRematch(f.id)) { swapped = true; break; } }
    }
  }
  appliquerBye(s.id);
  // 17p: le match aval vient de devenir pret (appariement complet) -> notifie ses joueurs SANS jamais bloquer la propagation
  if (autreConnu17p) { try { push.notifierProchainMatch17p(s.id).catch(() => {}); } catch (e) {} }
}

function feederTermine(m, slot) {
  const feeder = db.prepare('SELECT etat FROM match WHERE suivant_id = ? AND suivant_slot = ?').get(m.id, slot)
    || db.prepare('SELECT etat FROM match WHERE perdant_id = ? AND perdant_slot = ?').get(m.id, slot);
  return !feeder || feeder.etat === 'termine' || feeder.etat === 'forfait';
}

function appliquerBye(matchId) {
  const m = matchById(matchId);
  if (!m || m.etat === 'termine' || m.etat === 'forfait' || m.etat === 'en_cours') return;
  let gagnant = null;
  let raison = null;
  if (m.joueur1_id != null && m.joueur2_id == null && feederTermine(m, 2)) {
    gagnant = m.joueur1_id;
    raison = 'adversaire absent (bye)';
  } else if (m.joueur2_id != null && m.joueur1_id == null && feederTermine(m, 1)) {
    gagnant = m.joueur2_id;
    raison = 'adversaire absent (bye)';
  } else if (m.joueur1_id == null && m.joueur2_id == null && feederTermine(m, 1) && feederTermine(m, 2)) {
    raison = 'match vide (aucun joueur des deux côtés)';
  } else return;
  db.prepare(`UPDATE match SET gagnant_id = ?, etat = 'termine', ended_at = COALESCE(ended_at, datetime('now')), updated_at = datetime('now') WHERE id = ?`)
    .run(gagnant, matchId);
  insererEvent(matchId, gagnant, 'bye', { raison });
  if (gagnant != null) propagerGagnant(matchId, gagnant);
  verifierFinTournoi(matchById(matchId));
}

function propagerGagnant(matchId, gagnantId) {
  const m = matchById(matchId);
  if (m.suivant_id) setJoueurDansSuivant(m, 'suivant', m.suivant_id, m.suivant_slot, gagnantId);
}

function propagerPerdant(matchId, perdantId) {
  if (perdantId == null) return;
  const m = matchById(matchId);
  if (m.perdant_id) setJoueurDansSuivant(m, 'perdant', m.perdant_id, m.perdant_slot, perdantId);
}

function verifierFinTournoi(m) {
  const t216 = db.prepare('SELECT statut FROM tournoi WHERE id = ?').get(m.tournoi_id); // 216: un tournoi amical ne se termine jamais (pas de champion, reste ouvert aux défis)
  if (t216 && t216.statut === 'amical') return;
  const dernier = db.prepare(`
    SELECT id, gagnant_id FROM match WHERE tournoi_id = ?
    ORDER BY CASE bracket WHEN 'F' THEN 2 WHEN 'WB' THEN 1 ELSE 0 END DESC, tour DESC, position ASC LIMIT 1
  `).get(m.tournoi_id);
  if (dernier && dernier.id === m.id && dernier.gagnant_id != null) {
    // garde-fou: on ne termine le tournoi que s'il ne reste plus aucun match jouable
    const reste = db.prepare(`SELECT COUNT(*) c FROM match WHERE tournoi_id = ?
      AND (etat IN ('pret', 'en_cours') OR (etat = 'prevu' AND (joueur1_id IS NOT NULL OR joueur2_id IS NOT NULL)))`)
      .get(m.tournoi_id).c;
    if (reste > 0) return;
    db.prepare(`UPDATE tournoi SET statut = 'termine', champion_id = ? WHERE id = ?`).run(dernier.gagnant_id, m.tournoi_id);
    logAuditTournoi('tournoi_termine', `tournoi ${m.tournoi_id}`, null, { champion: pseudo(dernier.gagnant_id) }, m.tournoi_id);
  }
}

function terminerMatch(matchId, gagnantId, perdantId, raison) {
  const m = matchById(matchId);
  db.prepare(`UPDATE match SET gagnant_id = ?, etat = 'termine', ended_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`)
    .run(gagnantId, matchId);
  // ne PAS re-loguer la manche gagnante si elle vient d'être loguée (runout/manche) -> sinon double comptage dans les stats
  const dernier = db.prepare(`SELECT type, joueur_id FROM match_event WHERE match_id = ? ORDER BY id DESC LIMIT 1`).get(matchId);
  if (!(dernier && (dernier.type === 'manche' || dernier.type === 'runout') && dernier.joueur_id === gagnantId)) {
    insererEvent(matchId, gagnantId, raison === 'forfait' ? 'forfait' : 'manche', { detail: raison || 'distance atteinte' });
  }
  propagerGagnant(matchId, gagnantId);
  propagerPerdant(matchId, perdantId);
  verifierFinTournoi(matchById(matchId));
  syncElo200(matchId); // 201: ELO appliqué à la fin du match
}

// Tirage à la bande: déclare qui casse en premier
function setBande(matchId, joueurId) {
  const m = matchById(matchId);
  if (!m) throw httpError(404, 'Match introuvable');
  if (m.joueur1_id !== joueurId && m.joueur2_id !== joueurId) throw httpError(403, 'Vous ne jouez pas ce match');

  db.prepare("UPDATE match SET casseur_id = ?, started_at = COALESCE(started_at, datetime('now')), updated_at = datetime('now') WHERE id = ?").run(joueurId, matchId); // 323: le time-clock (298) démarre au tirage à la bande, pas au lancement
  insererEvent(matchId, joueurId, 'bande', { gagnant_bande: pseudo(joueurId) });
  return matchById(matchId);
}

// 258 (série chaos) : à chaque passage d'un match en en_cours, si sa table a été réattribuée à un
// AUTRE match en cours entre-temps (les tables des matchs non-en-cours sont réutilisables), on la
// libère — sinon on aurait 2 matchs en_cours sur la même table physique.
function libererTableSiReattribuee258(matchId) {
  const m = matchById(matchId);
  if (!m || m.table_id == null) return;
  const prise = db.prepare(`SELECT id FROM match WHERE tournoi_id = ? AND etat = 'en_cours' AND table_id = ? AND id != ?`).get(m.tournoi_id, m.table_id, matchId);
  if (prise) db.prepare(`UPDATE match SET table_id = NULL, updated_at = datetime('now') WHERE id = ?`).run(matchId);
}

function declarerManche(matchId, joueurId) {
  const m0 = matchById(matchId);
  if (m0 && m0.casseur_id == null && (m0.etat === 'en_cours' || m0.etat === 'pret')) throw httpError(409, 'Tirage à la bande non fait');
  const m = matchById(matchId);
  if (!m) throw httpError(404, 'Match introuvable');
  if (m.etat !== 'en_cours' && m.etat !== 'pret') throw httpError(409, 'Le match n\'est pas en cours');
  if (m.joueur1_id !== joueurId && m.joueur2_id !== joueurId) throw httpError(403, 'Vous ne jouez pas ce match');
  libererTableSiReattribuee258(matchId); // 258
  const s1 = m.joueur1_id === joueurId ? m.score1 + 1 : m.score1;
  const s2 = m.joueur2_id === joueurId ? m.score2 + 1 : m.score2;
  db.prepare(`UPDATE match SET score1 = ?, score2 = ?, etat = 'en_cours', updated_at = datetime('now') WHERE id = ?`)
    .run(s1, s2, matchId);
  insererEvent(matchId, joueurId, 'manche', { score1: s1, score2: s2 });
  // règle tournoi: le gagnant d'une manche casse la suivante
  const adversaire = (m.casseur_id || joueurId) === m.joueur1_id ? m.joueur2_id : m.joueur1_id; // alternance: on inverse le casseur actuel
  db.prepare('UPDATE match SET casseur_id = ?, updated_at = datetime(\'now\') WHERE id = ?').run(adversaire, matchId);
  const cur = matchById(matchId);
  if (s1 >= cur.manches || s2 >= cur.manches) {
    const gagnant = s1 > s2 ? cur.joueur1_id : cur.joueur2_id;
    const perdant = s1 > s2 ? cur.joueur2_id : cur.joueur1_id;
    terminerMatch(matchId, gagnant, perdant, 'distance atteinte');
  }
  const ms298 = matchById(matchId); // 298: time clock atteint à égalité -> la manche déclarée termine le match (mort subite)
  if (ms298.etat === 'en_cours' && ms298.mort_subite) {
    const g298 = s1 > s2 ? ms298.joueur1_id : ms298.joueur2_id;
    const p298 = s1 > s2 ? ms298.joueur2_id : ms298.joueur1_id;
    terminerMatch(matchId, g298, p298, 'mort subite (time clock atteint à égalité)');
  }
  return matchById(matchId);
}

// 19c. Tables partagées entre tournois du MÊME club : le billard physique est son NUMÉRO dans le club.
// Un numéro occupé par un match en cours d un autre tournoi actif du club n est JAMAIS réattribué
// (attribution auto ET choix manuel): deux tournois le même soir ne posent jamais deux matchs sur le même billard.
function clubIdDuTournoi19c(tournoiId) {
  const t = db.prepare('SELECT club_id FROM tournoi WHERE id = ?').get(tournoiId);
  return t ? t.club_id : null;
}
function numerosOccupesClub19c(tournoiId) {
  const clubId = clubIdDuTournoi19c(tournoiId);
  if (clubId == null) return [];
  return db.prepare(`
    SELECT DISTINCT tb.numero FROM match m JOIN table_billard tb ON tb.id = m.table_id JOIN tournoi tr ON tr.id = tb.tournoi_id
    WHERE tr.club_id = ? AND m.etat = 'en_cours'
  `).all(clubId).map(r => r.numero);
}

// 19d. Zone de tables du tournoi : « 1-4 », « 1,3,5-8 » (vide = toutes les tables comme avant).
// L attribution automatique ET le choix manuel ne prennent QUE les tables de la zone du
// tournoi : l admin garde le controle de qui joue ou (l Open sur 1-4, la consolande sur 5-8).
function parserZone19d(zone) {
  if (typeof zone !== 'string' || !zone.trim()) return null;
  const nums19d = [];
  for (const part19d of zone.split(',')) {
    const p19d = part19d.trim();
    if (/^\d+$/.test(p19d)) nums19d.push(parseInt(p19d, 10));
    else if (/^\d+\s*-\s*\d+$/.test(p19d)) {
      const b19d = p19d.split('-').map(s => parseInt(s.trim(), 10));
      for (let n19d = Math.min(b19d[0], b19d[1]); n19d <= Math.max(b19d[0], b19d[1]); n19d++) nums19d.push(n19d);
    } else return 'INVALIDE';
  }
  const uniq19d = [...new Set(nums19d)].filter(n19d => n19d >= 1).sort((a, b) => a - b);
  return uniq19d.length ? uniq19d : null;
}
function zoneTables19d(tournoiId) {
  const t19d = db.prepare('SELECT zone_tables FROM tournoi WHERE id = ?').get(tournoiId);
  return t19d ? parserZone19d(t19d.zone_tables) : null;
}

function tableLibre(tournoiId, exclureMatchId) {
  const occupees = db.prepare(`
    SELECT table_id FROM match WHERE tournoi_id = ? AND etat = 'en_cours' AND table_id IS NOT NULL
  `).all(tournoiId).map(r => r.table_id);
  const prises19c = numerosOccupesClub19c(tournoiId); // 19c: numéros occupés par les tournois voisins du club
  const zone19d = zoneTables19d(tournoiId); // 19d: zone de tables réservée à ce tournoi
  const t = db.prepare(`
    SELECT id, numero FROM table_billard WHERE tournoi_id = ? ORDER BY numero
  `).all(tournoiId).find(tb => !occupees.includes(tb.id) && !prises19c.includes(tb.numero) && (!zone19d || zone19d.includes(tb.numero)));
  return t || null;
}

function declarerRunout(matchId, joueurId, kind = 'reprise') {
  const m0 = matchById(matchId);
  if (m0 && m0.casseur_id == null && (m0.etat === 'en_cours' || m0.etat === 'pret')) throw httpError(409, 'Tirage à la bande non fait');
  const m = matchById(matchId);
  if (!m) throw httpError(404, 'Match introuvable');
  if (m.etat !== 'en_cours' && m.etat !== 'pret') throw httpError(409, 'Le match n\'est pas en cours');
  if (m.joueur1_id !== joueurId && m.joueur2_id !== joueurId) throw httpError(403, 'Vous ne jouez pas ce match');
  const k = kind === 'casse' ? 'casse' : 'reprise';
  // règle: seul le casseur (⚪) peut faire une casse ferme; l'autre fait des reprises
  if (m.casseur_id != null) {
    if (k === 'casse' && m.casseur_id !== joueurId) throw httpError(403, 'Seul le joueur qui a la casse peut faire une casse ferme');
    if (k === 'reprise' && m.casseur_id === joueurId) throw httpError(403, 'Le joueur qui a la casse ne peut pas faire de reprise ferme');
  }
  libererTableSiReattribuee258(matchId); // 258
  const s1 = m.joueur1_id === joueurId ? m.score1 + 1 : m.score1;
  const s2 = m.joueur2_id === joueurId ? m.score2 + 1 : m.score2;
  db.prepare(`UPDATE match SET score1 = ?, score2 = ?, etat = 'en_cours', updated_at = datetime('now') WHERE id = ?`)
    .run(s1, s2, matchId);
  insererEvent(matchId, joueurId, 'runout', { kind: k, score1: s1, score2: s2 });
  const adversaire = (m.casseur_id || joueurId) === m.joueur1_id ? m.joueur2_id : m.joueur1_id; // alternance: on inverse le casseur actuel
  db.prepare('UPDATE match SET casseur_id = ?, updated_at = datetime(\'now\') WHERE id = ?').run(adversaire, matchId);
  const cur = matchById(matchId);
  if (s1 >= cur.manches || s2 >= cur.manches) {
    const gagnant = s1 > s2 ? cur.joueur1_id : cur.joueur2_id;
    const perdant = s1 > s2 ? cur.joueur2_id : cur.joueur1_id;
    terminerMatch(matchId, gagnant, perdant, k === 'casse' ? 'casse ferme (8 à la casse)' : 'reprise ferme (run out)');
  }
  const ms298b = matchById(matchId); // 298: idem runout
  if (ms298b.etat === 'en_cours' && ms298b.mort_subite) {
    const g298b = s1 > s2 ? ms298b.joueur1_id : ms298b.joueur2_id;
    const p298b = s1 > s2 ? ms298b.joueur2_id : ms298b.joueur1_id;
    terminerMatch(matchId, g298b, p298b, 'mort subite (time clock atteint à égalité)');
  }
  return matchById(matchId);
}

function retirerManche(matchId, joueurId) {
  const m = matchById(matchId);
  if (!m) throw httpError(404, 'Match introuvable');
  if (m.etat !== 'en_cours' && m.etat !== 'pret') throw httpError(409, 'Le match n\'est pas en cours');
  if (m.joueur1_id !== joueurId && m.joueur2_id !== joueurId) throw httpError(403, 'Vous ne jouez pas ce match');
  const s1 = m.joueur1_id === joueurId ? Math.max(0, m.score1 - 1) : m.score1;
  const s2 = m.joueur2_id === joueurId ? Math.max(0, m.score2 - 1) : m.score2;
  db.prepare(`UPDATE match SET score1 = ?, score2 = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(s1, s2, matchId);
  // on inverse l'alternance du ⚪: le casseur redevient l'adversaire du casseur actuel
  if (m.casseur_id != null) {
    const precedent = m.casseur_id === m.joueur1_id ? m.joueur2_id : m.joueur1_id;
    db.prepare("UPDATE match SET casseur_id = ?, updated_at = datetime('now') WHERE id = ?").run(precedent, matchId);
  }
  insererEvent(matchId, joueurId, 'correction', { action: 'retirer_manche', score1: s1, score2: s2 });
  return matchById(matchId);
}

// Garantie anti-rematch: aucun match ne peut démarrer (ou finir par forfait/correction) avec une paire
// de joueurs déjà appariée ailleurs, hors finale (dernier tour F à 1 match) et cas forcé (dernier tour LB à 1 match).
function assertPasDeRematch(m) {
  if (!m.joueur1_id || !m.joueur2_id) return;
  const maxT = dernierTourB(m.tournoi_id, m.bracket);
  const nbDernier = db.prepare('SELECT COUNT(*) c FROM match WHERE tournoi_id = ? AND bracket = ? AND tour = ?').get(m.tournoi_id, m.bracket, maxT).c;
  if (m.tour >= maxT && nbDernier <= 1) return; // finale / dernier tour à 1 match: rematch autorisé
  { // sweep du tour au cas où un swap est possible
    let garde = 0, swapped = true;
    while (swapped && garde++ < 10) {
      swapped = false;
      const tous = db.prepare(`SELECT id FROM match WHERE tournoi_id = ? AND bracket = ? AND tour = ? AND etat IN ('prevu','pret') AND joueur1_id IS NOT NULL AND joueur2_id IS NOT NULL ORDER BY position`)
        .all(m.tournoi_id, m.bracket, m.tour);
      for (const f of tous) { if (eviterRematch(f.id)) { swapped = true; break; } }
    }
  }
  const m2 = matchById(m.id);
  if (paireExiste(m2.tournoi_id, m2.joueur1_id, m2.joueur2_id, [m2.id]))
    throw httpError(409, 'Rematch interdit hors finale : ces deux joueurs sont déjà appariés dans un autre match');
}

function lancerMatch(matchId, tableId) {
  const m = matchById(matchId);
  if (!m) throw httpError(404, 'Match introuvable');
  if (m.joueur1_id == null || m.joueur2_id == null) throw httpError(409, 'Match incomplet (joueur manquant)');
  if (m.etat !== 'pret' && m.etat !== 'prevu') throw httpError(409, 'Match non lançable dans cet état');
  assertPasDeRematch(m);
  if (tableId == null) {
    const libre = tableLibrePref(m.tournoi_id, matchId); // pref + tables réservées en phase finale
    tableId = libre ? libre.id : null;
  } else {
    const existe = db.prepare('SELECT id, numero FROM table_billard WHERE id = ? AND tournoi_id = ?').get(tableId, m.tournoi_id);
    if (!existe) throw httpError(400, 'Table inconnue');
    const zoneChoix19d = zoneTables19d(m.tournoi_id); // 19d: choix manuel borné à la zone du tournoi
    if (zoneChoix19d && !zoneChoix19d.includes(existe.numero)) throw httpError(400, `Table hors zone de ce tournoi (zone : ${zoneChoix19d.join(', ')})`);
    const prise = db.prepare(`SELECT id FROM match WHERE tournoi_id = ? AND etat = 'en_cours' AND table_id = ? AND id != ?`).get(m.tournoi_id, tableId, matchId);
    if (prise) throw httpError(409, 'Cette table est déjà occupée par un match en cours');
    const voisine19c = db.prepare(`
      SELECT tr.nom FROM match mm JOIN table_billard tb2 ON tb2.id = mm.table_id JOIN tournoi tr ON tr.id = tb2.tournoi_id
      WHERE tr.club_id = ? AND tb2.numero = ? AND tb2.tournoi_id != ? AND mm.etat = 'en_cours' LIMIT 1
    `).get(clubIdDuTournoi19c(m.tournoi_id), existe.numero, m.tournoi_id);
    if (voisine19c) throw httpError(409, `Table ${existe.numero} occupée par un match du tournoi voisin « ${voisine19c.nom} »`); // 19c: même billard physique, deux tournois le même soir
  }
  db.prepare(`UPDATE match SET etat = 'en_cours', table_id = ?, started_at = COALESCE(started_at, datetime('now')), updated_at = datetime('now') WHERE id = ?`).run(tableId, matchId);
  insererEvent(matchId, null, 'lancement', { table: tableId != null ? tableNumero(tableId) : null });
  return matchById(matchId);
}

function retirerJoueurDuCible(m, champ, slot, joueurId) {
  const cibleId = champ === 'suivant' ? m.suivant_id : m.perdant_id;
  if (!cibleId) return;
  const s = matchById(cibleId);
  if (!s) return;
  const col = slot === 1 ? 'joueur1_id' : 'joueur2_id';
  const val = slot === 1 ? s.joueur1_id : s.joueur2_id;
  if (val !== joueurId) return;
  db.prepare(`UPDATE match SET ${col} = NULL, updated_at = datetime('now') WHERE id = ?`).run(s.id);
  const cur = matchById(s.id);
  if (cur.etat === 'en_cours') return; // 251: un match en cours n'est jamais rouvert ici
  const gStale251 = cur.gagnant_id != null && cur.gagnant_id !== cur.joueur1_id && cur.gagnant_id !== cur.joueur2_id;
  // 251: on rouvre aussi un match terminé/forfait dont le gagnant n'est plus dans le match (slot vidé par une correction amont)
  if (gStale251 || ((cur.joueur1_id == null || cur.joueur2_id == null) && cur.etat !== 'termine' && cur.etat !== 'forfait')) {
    db.prepare(`UPDATE match SET etat = 'prevu', score1 = 0, score2 = 0, gagnant_id = NULL, ended_at = NULL, updated_at = datetime('now') WHERE id = ?`).run(s.id);
  }
}

function annulerEnAval(matchId) {
  const m = matchById(matchId);
  if (!m) return;
  // retire le gagnant/perdant de ce match des matchs suivants, en cascade
  if (m.gagnant_id != null && m.suivant_id) {
    const sS = matchById(m.suivant_id); // 251: lu AVANT le retrait (le retrait peut rouvrir la cible en 'prevu')
    retirerJoueurDuCible(m, 'suivant', m.suivant_slot, m.gagnant_id);
    if (sS && (sS.etat === 'termine' || sS.etat === 'forfait' || sS.etat === 'en_cours')) annulerEnAval(sS.id);
  }
  if (m.gagnant_id != null && m.perdant_id) {
    const sP = matchById(m.perdant_id); // 251: lu AVANT le retrait
    const ancienPerdant = m.gagnant_id === m.joueur1_id ? m.joueur2_id : m.joueur1_id; // 251: c'est le perdant (pas le gagnant) qui siège dans la cible perdante
    retirerJoueurDuCible(m, 'perdant', m.perdant_slot, ancienPerdant);
    if (sP && (sP.etat === 'termine' || sP.etat === 'forfait' || sP.etat === 'en_cours')) annulerEnAval(sP.id);
  }
  // le perdant de ce match venait peut-être d'ailleurs: on annule aussi son ancien perdant si le match était joué
  // (le perdant de m reste, il est toujours valide; seul le gagnant change potentiellement)
}

function rouvrirMatch(matchId) {
  const m = matchById(matchId);
  if (!m) throw httpError(404, 'Match introuvable');
  if (m.etat !== 'termine' && m.etat !== 'forfait') throw httpError(409, 'Seul un match terminé peut être rouvert');
  if (m.joueur1_id == null || m.joueur2_id == null) throw httpError(409, 'Match sans 2 joueurs');
  // réouverture interdite si l'aval a déjà commencé/joué (corriger manuellement les matchs suivants à la place)
  for (const toId of [m.suivant_id, m.perdant_id]) {
    if (!toId) continue;
    const s = matchById(toId);
    if (s && (s.etat === 'en_cours' || s.etat === 'termine' || s.etat === 'forfait' || s.joueur1_id != null || s.joueur2_id != null)) {
      throw httpError(409, `Réouverture interdite : le match aval #${s.position} (${s.bracket}${s.tour}) a déjà commencé. Corrige les joueurs/scores à la main sur ce match.`);
    }
  }
  annulerEnAval(matchId);
  libererTableSiReattribuee258(matchId); // 258 : table peut avoir été réattribuée entre-temps
  db.prepare(`UPDATE match SET etat = 'en_cours', gagnant_id = NULL, ended_at = NULL, updated_at = datetime('now') WHERE id = ?`).run(matchId);
  insererEvent(matchId, null, 'correction', { action: 'rouvrir' });
  syncElo200(matchId); // 201: rouvrir -> revert de l'ELO appliquée
  rafraichirPrets(); // 251
  return matchById(matchId);
}

// 23b: suspendre un match lancé à 0 manche jouée: repasse pret, table libérée, relançable plus tard (débloque le remplacement 23a)
function suspendreMatch(matchId) {
  const m = matchById(matchId);
  if (!m) throw httpError(404, 'Match introuvable');
  if (m.etat !== 'en_cours') throw httpError(409, 'Seul un match en cours peut être suspendu');
  if (m.score1 !== 0 || m.score2 !== 0) throw httpError(409, 'Suspension possible seulement à 0 manche jouée (utilise Corriger ou Forfait à la place)');
  db.prepare(`UPDATE match SET etat = 'pret', table_id = NULL, started_at = NULL, updated_at = datetime('now') WHERE id = ?`).run(matchId);
  insererEvent(matchId, null, 'correction', { action: 'suspendre' });
  return matchById(matchId);
}

function corrigerScore(matchId, score1, score2, manches, motif, auteur, gagnantIdOverride) { // 236 (ROADMAP 98): gagnantIdOverride = inverser le vainqueur explicitement
  let m = matchById(matchId);
  if (!m) throw httpError(404, 'Match introuvable');
  const avant = { score1: m.score1, score2: m.score2, manches: m.manches, etat: m.etat, gagnant_id: m.gagnant_id };
  if (gagnantIdOverride != null && m.joueur1_id !== gagnantIdOverride && m.joueur2_id !== gagnantIdOverride) throw httpError(400, "gagnant_id doit être l'un des 2 joueurs du match"); // 236
  if (avant.etat === 'termine' || avant.etat === 'forfait') annulerEnAval(matchId);
  const s1 = Math.max(0, Math.min(score1, manches));
  const s2 = Math.max(0, Math.min(score2, manches));
  if (s1 >= manches || s2 >= manches) { assertPasDeRematch(matchById(matchId)); m = matchById(matchId); }
  let etat = m.etat;
  let gagnant = m.gagnant_id;
  if (s1 >= manches || s2 >= manches) {
    etat = 'termine';
    gagnant = gagnantIdOverride != null ? gagnantIdOverride : (s1 > s2 ? m.joueur1_id : m.joueur2_id); // 236: override vainqueur prioritaire sur le score
  } else if (gagnantIdOverride != null && (etat === 'termine' || etat === 'forfait')) {
    gagnant = gagnantIdOverride; // 236: inverser le vainqueur d'un match terminé/forfait sans toucher au score
  }
  db.prepare(`UPDATE match SET score1 = ?, score2 = ?, manches = ?, etat = ?, gagnant_id = ?, ended_at = CASE WHEN ? = 'termine' THEN COALESCE(ended_at, datetime('now')) ELSE ended_at END, updated_at = datetime('now') WHERE id = ?`)
    .run(s1, s2, manches, etat, gagnant, etat, matchId);
  insererEvent(matchId, null, 'correction', { avant, apres: { score1: s1, score2: s2, manches, etat, gagnant_id: gagnant }, motif });
  logAuditTournoi('correction_score', `match ${matchId}`, avant, { score1: s1, score2: s2, manches, etat, gagnant_id: gagnant }, m.tournoi_id, auteur);
  if ((etat === 'termine' || etat === 'forfait') && gagnant != null) { // 236: un forfait avec vainqueur corrigé se re-propage aussi
    const perdant = gagnant === m.joueur1_id ? m.joueur2_id : m.joueur1_id;
    propagerGagnant(matchId, gagnant);
    propagerPerdant(matchId, perdant);
    verifierFinTournoi(matchById(matchId));
  }
  syncElo200(matchId); // 201: revert si plus terminé, appliqué si terminé avec gagnant (correction changeant le gagnant)
  rafraichirPrets(); // 251: re-déclenche les byes en cascade après une correction
  return matchById(matchId);
}

function declarerForfait(matchId, forfaitJoueurId, auteur) {
  const m = matchById(matchId);
  if (!m) throw httpError(404, 'Match introuvable');
  if (m.etat === 'termine') throw httpError(409, 'Match déjà terminé');
  assertPasDeRematch(m);
  const autre = forfaitJoueurId === m.joueur1_id ? m.joueur2_id : m.joueur1_id;
  db.prepare(`UPDATE match SET etat = 'forfait', gagnant_id = ?, ended_at = COALESCE(ended_at, datetime('now')), updated_at = datetime('now') WHERE id = ?`).run(autre, matchId);
  insererEvent(matchId, forfaitJoueurId, 'forfait', { perdant: pseudo(forfaitJoueurId), gagnant: pseudo(autre) });
  logAuditTournoi('forfait', `match ${matchId}`, { etat: m.etat }, { forfait: pseudo(forfaitJoueurId), gagnant: pseudo(autre) }, m.tournoi_id, auteur);
  propagerGagnant(matchId, autre);
  propagerPerdant(matchId, forfaitJoueurId);
  verifierFinTournoi(matchById(matchId));
  syncElo200(matchId); // 201: forfait = victoire ELO pour l'autre (les 2 comptes requis)
  rafraichirPrets(); // 251
  return matchById(matchId);
}

// Ordre de priorité demandé : round 1 d'abord, puis LB1#1, WB2#1, LB2#1... 
// => tri par (niveau, WB avant LB, position). Niveau: WB tour t -> t, LB tour t -> t, F tour t -> k+t
function niveauMatch(m, k) {
  if (m.bracket === 'WB') return m.tour;
  if (m.bracket === 'LB') return m.tour;
  return k + m.tour;
}

function prochainMatchAuto(tournoiId) {
  const t = db.prepare('SELECT dko_tours FROM tournoi WHERE id = ?').get(tournoiId);
  const k = t ? t.dko_tours : 0;
  const rows = db.prepare(`
    SELECT * FROM match WHERE tournoi_id = ? AND etat = 'pret'
      AND joueur1_id IS NOT NULL AND joueur2_id IS NOT NULL
  `).all(tournoiId);
  rows.sort((a, b) => {
    const na = niveauMatch(a, k), nb = niveauMatch(b, k);
    if (na !== nb) return na - nb;
    if (a.bracket !== b.bracket) return a.bracket === 'WB' ? -1 : 1; // WB avant LB
    return a.position - b.position;
  });
  return rows[0] || null;
}

// Tables réservées (setting tables_reservees, ex "1,2") à partir d'un tour (défaut: quarts = log2(taille)-2).
// Ex 16 joueurs: quarts = tour 2 -> à partir de ce tour T1/T2 ne sont plus utilisées (sauf si plus assez de tables ailleurs)
function tablesReserveesAuTour(tournoiId, m) {
  const { getSetting } = require('./db');
  const nums = (getSetting('tables_reservees') || '').split(',').map(x => parseInt(x.trim(), 10)).filter(n => Number.isInteger(n) && n > 0);
  if (!nums.length || !m) return [];
  const t = db.prepare('SELECT taille FROM tournoi WHERE id = ?').get(tournoiId);
  const quarts = Math.max(1, Math.round(Math.log2(t.taille)) - 2);
  const seuil = parseInt(getSetting('reservees_tour') || '', 10) || quarts;
  const phaseFinale = m.bracket === 'F' || m.tour >= seuil;
  return phaseFinale ? nums : [];
}

// Table libre en respectant l'ordre préférentiel (setting table_pref, ex "3,4,5,6,7,8,1,2")
function tableLibrePref(tournoiId, matchId) {
  const { getSetting } = require('./db');
  const m = matchId ? db.prepare('SELECT bracket, tour FROM match WHERE id = ?').get(matchId) : null;
  const reservees = tablesReserveesAuTour(tournoiId, m);
  const occupees = db.prepare(`
    SELECT table_id FROM match WHERE tournoi_id = ? AND etat = 'en_cours' AND table_id IS NOT NULL
  `).all(tournoiId).map(r => r.table_id);
  const toutes = db.prepare(`SELECT id, numero FROM table_billard WHERE tournoi_id = ? ORDER BY numero`).all(tournoiId);
  const prises19c = numerosOccupesClub19c(tournoiId); // 19c: numéros occupés par les tournois voisins du club
  const zone19d = zoneTables19d(tournoiId); // 19d: zone du tournoi, l attribution respecte la zone choisie par l admin
  const libres = toutes.filter(tb => !occupees.includes(tb.id) && !reservees.includes(tb.numero) && !prises19c.includes(tb.numero) && (!zone19d || zone19d.includes(tb.numero)));
  const pref = (getSetting('table_pref') || '').split(',').map(s => parseInt(s.trim(), 10)).filter(n => Number.isInteger(n) && n > 0);
  if (pref.length === 0) return libres[0] || null;
  libres.sort((a, b) => {
    const ia = pref.indexOf(a.numero), ib = pref.indexOf(b.numero);
    return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib) || a.numero - b.numero;
  });
  return libres[0] || null;
}

function autoLancer(tournoiId) {
  const { getSetting } = require('./db');
  if (getSetting('auto_on') !== '1') return 0;
  let lances = 0;
  for (let i = 0; i < 64; i++) {
    const m = prochainMatchAuto(tournoiId);
    if (!m) break;
    const libre = tableLibrePref(tournoiId, m.id);
    if (!libre) break; // plus de table libre -> on attend
    lancerMatch(m.id, libre.id);
    lances++;
  }
  return lances;
}

function rafraichirPrets() {
  // 17w: plusieurs tournois actifs en parallèle (un par club) -> on rafraîchit TOUS les tournois actifs,
  // sinon seul le tournoi au plus grand id voyait ses matchs passer prevu -> pret : l autre club restait
  // « en attente » (mode auto ET manuel) tant que ce tournoi n etait pas terminé
  const actifs = db.prepare(`SELECT id FROM tournoi WHERE statut IN ('inscription', 'en_cours')`).all();
  for (const actif of actifs) {
    // FIX 164 : boucle jusqu'au point fixe. Un seul passage ne suffisait pas : un match qui ne devient
    // complet (ou bye) que PENDANT la cascade de byes restait 'prevu' -> jamais 'pret' -> jamais
    // lançable (409 "Match incomplet") tant qu'aucune autre action ne déclenchait un rafraichissement.
    for (let passe = 0; passe < 50; passe++) {
      let change = false;
      const complets = db.prepare(`
        SELECT id FROM match
        WHERE tournoi_id = ? AND etat = 'prevu' AND joueur1_id IS NOT NULL AND joueur2_id IS NOT NULL
      `).all(actif.id);
      for (const r of complets) {
        db.prepare(`UPDATE match SET etat = 'pret', updated_at = datetime('now') WHERE id = ?`).run(r.id);
        change = true;
      }
      for (const r of db.prepare(`SELECT id FROM match WHERE tournoi_id = ? AND etat = 'prevu' ORDER BY id`).all(actif.id)) {
        const avant = matchById(r.id).etat;
        appliquerBye(r.id);
        if (matchById(r.id).etat !== avant) change = true;
      }
      if (!change) break;
    }
  }
}

// Admin: déplacer un match sur une autre table (vérifie que la table existe et n'est pas occupée)
function setTableAdmin(matchId, tableId) {
  const m = matchById(matchId);
  if (!m) throw httpError(404, 'Match introuvable');
  if (tableId == null) { // libérer la table
    db.prepare('UPDATE match SET table_id = NULL, updated_at = datetime(\'now\') WHERE id = ?').run(matchId);
    return matchById(matchId);
  }
  const t = db.prepare('SELECT id, numero FROM table_billard WHERE id = ? AND tournoi_id = ?').get(tableId, m.tournoi_id);
  if (!t) throw httpError(400, 'Table inconnue pour ce tournoi');
  const zoneAdmin19d = zoneTables19d(m.tournoi_id); // 19d: changement de table borné à la zone du tournoi
  if (zoneAdmin19d && !zoneAdmin19d.includes(t.numero)) throw httpError(400, `Table hors zone de ce tournoi (zone : ${zoneAdmin19d.join(', ')})`);
  const prise = db.prepare(`SELECT id FROM match WHERE tournoi_id = ? AND etat = 'en_cours' AND table_id = ? AND id != ?`).get(m.tournoi_id, tableId, matchId);
  if (prise) throw httpError(409, `Table déjà occupée par le match #${prise}`);
  db.prepare('UPDATE match SET table_id = ?, updated_at = datetime(\'now\') WHERE id = ?').run(tableId, matchId);
  return matchById(matchId);
}


// Admin: changer les joueurs d'un match (joueur1_id / joueur2_id, null autorisé pour un blanc)
function setJoueursAdmin(matchId, j1, j2) {
  const m = matchById(matchId);
  if (!m) throw httpError(404, 'Match introuvable');
  if (j1 != null && j1 === j2) throw httpError(400, 'Les deux joueurs doivent être différents');
  for (const j of [j1, j2]) {
    if (j != null && !db.prepare('SELECT id FROM joueur WHERE id = ? AND tournoi_id = ?').get(j, m.tournoi_id))
      throw httpError(400, 'Joueur inconnu dans ce tournoi');
  }
  // rematch interdit hors finale : on refuse un changement manuel qui remettrait ensemble 2 joueurs
  // déjà appariés (joués OU prévus) dans un autre match — sauf si l'un des deux matchs est la vraie finale
  if (j1 != null && j2 != null) {
    const existe = paireExiste(m.tournoi_id, j1, j2, [m.id]);
    if (existe) {
      const estFinale = (x) => x.bracket === 'F' && x.tour === dernierTourF(m.tournoi_id);
      if (!estFinale(m) && !estFinale(existe))
        throw httpError(409, `Rematch interdit hors finale : cette paire est déjà au match #${existe.id}`);
    }
  }
  db.prepare('UPDATE match SET joueur1_id = ?, joueur2_id = ?, updated_at = datetime(\'now\') WHERE id = ?').run(j1, j2, matchId);
  // si un côté devient null et l'autre non -> bye auto (uniquement si le feeder du côté null est terminé)
  appliquerBye(matchId);
  rafraichirPrets(); // 251
  return matchById(matchId);
}


// ---- Anti-rematch strict jusqu'à la vraie finale (dernier tour F) ----
function dejaJoues(tournoiId, a, b, saufIds = []) {
  if (!a || !b || a === b) return false;
  let sql = `
    SELECT 1 FROM match WHERE tournoi_id = ? AND etat IN ('termine','forfait','en_cours')
      AND ((joueur1_id = ? AND joueur2_id = ?) OR (joueur1_id = ? AND joueur2_id = ?))`;
  const params = [tournoiId, a, b, b, a];
  if (saufIds.length) { sql += ` AND id NOT IN (${saufIds.map(() => '?').join(',')})`; params.push(...saufIds); }
  return !!db.prepare(sql + ' LIMIT 1').get(...params);
}

// paire présente dans un match quel que soit son état (prevu/pret/joué) — anti-rematch strict
function paireExiste(tournoiId, a, b, saufIds = []) {
  if (!a || !b || a === b) return null;
  let sql = `SELECT id, bracket, tour FROM match WHERE tournoi_id = ? AND ((joueur1_id = ? AND joueur2_id = ?) OR (joueur1_id = ? AND joueur2_id = ?))`;
  const params = [tournoiId, a, b, b, a];
  if (saufIds.length) { sql += ` AND id NOT IN (${saufIds.map(() => '?').join(',')})`; params.push(...saufIds); }
  return db.prepare(sql + ' LIMIT 1').get(...params) || null;
}

function dernierTourF(tournoiId) {
  const r = db.prepare("SELECT MAX(tour) t FROM match WHERE tournoi_id = ? AND bracket = 'F'").get(tournoiId);
  return r ? r.t : 0;
}
function dernierTourB(tournoiId, bracket) {
  const r = db.prepare('SELECT MAX(tour) t FROM match WHERE tournoi_id = ? AND bracket = ?').get(tournoiId, bracket);
  return r ? r.t : 0;
}

// Si un match F ou LB (hors dernier tour du bracket = finale) a ses 2 joueurs déjà appariés ailleurs,
// on essaie de swap un seul joueur avec un autre match du même tour pour casser le rematch.
function eviterRematch(fMatchId) {
  const f = matchById(fMatchId);
  if (!f || !f.bracket || (f.etat !== 'prevu' && f.etat !== 'pret')) return false; // on ne swappe que des matchs non démarrés
  const maxT = dernierTourB(f.tournoi_id, f.bracket);
  const nbDernier = db.prepare('SELECT COUNT(*) c FROM match WHERE tournoi_id = ? AND bracket = ? AND tour = ?').get(f.tournoi_id, f.bracket, maxT).c;
  if (f.tour >= maxT && nbDernier <= 1) return false; // finale (dernier tour à 1 match): rematch autorisé (forcé)
  if (!f.joueur1_id || !f.joueur2_id) return false;
  if (!paireExiste(f.tournoi_id, f.joueur1_id, f.joueur2_id, [f.id])) return false;
  // partenaires: tout match du même bracket+tour avec AU MOINS un joueur (l'autre slot peut être encore vide)
  const autres = db.prepare(`SELECT * FROM match WHERE tournoi_id = ? AND bracket = ? AND tour = ? AND id != ?
    AND etat IN ('prevu','pret') AND (joueur1_id IS NOT NULL OR joueur2_id IS NOT NULL)`).all(f.tournoi_id, f.bracket, f.tour, f.id);
  // f=(a,b) est un rematch; on essaie de séparer a et b en échangeant UN SEUL joueur avec g
  // (4 orientations: on échange le slot de f avec un slot rempli de g)
  for (const g of autres) {
    const F = { j1: f.joueur1_id, j2: f.joueur2_id };
    const G = { j1: g.joueur1_id, j2: g.joueur2_id };
    for (const fs of ['j1', 'j2']) {
      for (const gs of ['j1', 'j2']) {
        if (G[gs] == null) continue;
        const newF = { ...F, [fs]: G[gs] };
        const newG = { ...G, [gs]: F[fs] };
        if (newF.j1 === newF.j2) continue; // ne jamais créer j1 === j2
        if (newG.j1 != null && newG.j2 != null && newG.j1 === newG.j2) continue;
        if (paireExiste(f.tournoi_id, newF.j1, newF.j2, [f.id, g.id])) continue;
        if (newG.j1 != null && newG.j2 != null && paireExiste(f.tournoi_id, newG.j1, newG.j2, [f.id, g.id])) continue;
        const fCol = fs === 'j1' ? 'joueur1_id' : 'joueur2_id';
        const gCol = gs === 'j1' ? 'joueur1_id' : 'joueur2_id';
        db.prepare(`UPDATE match SET ${fCol} = ? WHERE id = ?`).run(G[gs], f.id);
        db.prepare(`UPDATE match SET ${gCol} = ? WHERE id = ?`).run(F[fs], g.id);
        try { db.prepare('INSERT INTO audit_log (action, cible, avant, apres) VALUES (?, ?, ?, ?)').run(`rematch_swap_${f.bracket.toLowerCase()}`, `swap ${f.bracket}${f.tour} #${f.position}<->#${g.position}`, JSON.stringify({ f: F, g: G }), JSON.stringify({ f: newF, g: newG })); } catch {}
        return true;
      }
    }
  }
  return false;
}
const eviterRematchF = eviterRematch; // alias (rétro-compat)


// Admin: events d'un match + suppression avec recalcul des scores
function listerEvents(matchId) {
  return db.prepare(`SELECT e.id, e.type, e.detail, e.created_at, j.pseudo FROM match_event e LEFT JOIN joueur j ON j.id = e.joueur_id WHERE e.match_id = ? ORDER BY e.id`).all(matchId);
}
function supprimerEventAdmin(matchId, eventId) {
  const m = matchById(matchId);
  if (!m) throw httpError(404, 'Match introuvable');
  const ev = db.prepare('SELECT * FROM match_event WHERE id = ? AND match_id = ?').get(eventId, matchId);
  if (!ev) throw httpError(404, 'Événement introuvable');
  if (ev.type === 'bande') throw httpError(400, 'Impossible de supprimer le tirage à la bande');
  db.prepare('DELETE FROM match_event WHERE id = ?').run(eventId);
  const evs = db.prepare("SELECT joueur_id, type FROM match_event WHERE match_id = ? AND type IN ('manche','runout')").all(matchId);
  const s1 = evs.filter(e => e.joueur_id === m.joueur1_id).length;
  const s2 = evs.filter(e => e.joueur_id === m.joueur2_id).length;
  db.prepare(`UPDATE match SET score1 = ?, score2 = ?, updated_at = datetime('now') WHERE id = ?`).run(s1, s2, matchId);
  let cur = matchById(matchId);
  if (cur.etat === 'termine' && s1 < cur.manches && s2 < cur.manches) {
    libererTableSiReattribuee258(matchId); // 258 : réouverture d'un match terminé, table peut avoir été reprise
    db.prepare(`UPDATE match SET etat = 'en_cours', gagnant_id = NULL, perdant_id = NULL, ended_at = NULL WHERE id = ?`).run(matchId);
  } else if (cur.etat !== 'termine' && (s1 >= cur.manches || s2 >= cur.manches)) {
    const g = s1 > s2 ? cur.joueur1_id : cur.joueur2_id;
    const p = s1 > s2 ? cur.joueur2_id : cur.joueur1_id;
    terminerMatch(matchId, g, p, 'correction admin');
  }
  return matchById(matchId);
}

// 253: réparation au boot — un match terminé/forfait dont le gagnant_id n'est plus l'un de ses 2 joueurs
// (héritage de corrections anciennes, ex. bug 251 avant fix) est rouvert en 'prevu' (scores/gagnant/ended_at remis à zéro) ;
// l'appelant re-joue ensuite les byes en cascade via rafraichirPrets(). Idempotent. Retourne le nb de matchs réparés.
function reparerMatchsIncoherents253() {
  const rows = db.prepare(`SELECT id, tournoi_id, etat, gagnant_id, score1, score2 FROM match
    WHERE etat IN ('termine', 'forfait') AND gagnant_id IS NOT NULL
      AND gagnant_id <> COALESCE(joueur1_id, -1) AND gagnant_id <> COALESCE(joueur2_id, -1)`).all();
  for (const r of rows) {
    logAuditTournoi('reparation_boot_253', `match ${r.id}`, { etat: r.etat, gagnant_id: r.gagnant_id, score1: r.score1, score2: r.score2 }, { etat: 'prevu', gagnant_id: null }, r.tournoi_id, null);
    db.prepare(`UPDATE match SET etat = 'prevu', score1 = 0, score2 = 0, gagnant_id = NULL, ended_at = NULL, updated_at = datetime('now') WHERE id = ?`).run(r.id);
  }
  return rows.length;
}

module.exports = { reparerMatchsIncoherents253, listerEvents, supprimerEventAdmin, eviterRematchF, eviterRematch, dejaJoues, paireExiste, setTableAdmin, setJoueursAdmin,
  httpError,
  matchById,
  setBande,
  joueurById,
  pseudo,
  tableNumero,
  insererEvent,
  appliquerBye,
  propagerGagnant,
  propagerPerdant,
  terminerMatch,
  declarerManche,
  syncElo200,
  verifRatingMin202,
  promouvoirListeAttente204,
  retirerManche,
  lancerMatch,
  corrigerScore,
  declarerForfait,
  declarerRunout,
  rafraichirPrets,
  tableLibre,
  rouvrirMatch,
  suspendreMatch,
  annulerEnAval,
  autoLancer,
  prochainMatchAuto,
  tableLibrePref,
  parserZone19d,
  zoneTables19d,
};
