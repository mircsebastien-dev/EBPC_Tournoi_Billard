// Test unitaire 253 : réparation au boot des matchs terminés/forfait dont le gagnant
// n'est plus l'un des 2 joueurs du match (héritage de corrections anciennes, ex. bug 251).
// Usage: node test/repair-unit.js
const os = require('os');
const path = require('path');
const fs = require('fs');

process.env.DB_PATH = path.join(os.tmpdir(), `repair-unit-${process.pid}.db`);
for (const suf of ['', '-wal', '-shm']) { try { fs.unlinkSync(process.env.DB_PATH + suf); } catch {} }

const { db } = require('../src/db');
const M = require('../src/matchs');
const bracket = require('../src/bracket');

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
  if (cond) passed++; else failed++;
  console.log(`${cond ? '  OK ' : '  FAIL'} ${name}${cond ? '' : ' — ' + String(detail).slice(0, 200)}`);
}

const clubId = db.prepare('SELECT MIN(id) c FROM club').get().c;
const info = db.prepare(`INSERT INTO tournoi (club_id, nom, regle, taille, format, dko_tours, nb_tables, statut) VALUES (?, 'TU253', 'blackball', 8, 'double', 1, 2, 'en_cours')`).run(clubId);
const tid = Number(info.lastInsertRowid);
const insJ = db.prepare(`INSERT INTO joueur (tournoi_id, pseudo, statut) VALUES (?, ?, 'paye')`);
const joueurs = [];
for (let i = 1; i <= 6; i++) { const r = insJ.run(tid, 'J253' + i); joueurs.push(db.prepare('SELECT * FROM joueur WHERE id = ?').get(Number(r.lastInsertRowid))); }
const t = db.prepare('SELECT * FROM tournoi WHERE id = ?').get(tid);
bracket.genererBracket(t, joueurs, {});
M.rafraichirPrets(); // byes WB1 (2 blancs sur 8 places)

const byesQuery = `SELECT COUNT(*) c FROM match WHERE tournoi_id = ? AND etat = 'termine' AND gagnant_id IS NOT NULL AND (gagnant_id = joueur1_id OR gagnant_id = joueur2_id)`;
const badQuery = `SELECT COUNT(*) c FROM match WHERE etat IN ('termine','forfait') AND gagnant_id IS NOT NULL AND gagnant_id <> COALESCE(joueur1_id, -1) AND gagnant_id <> COALESCE(joueur2_id, -1)`;
// jouer un WB1 à 2 joueurs réels : j1 gagne, j2 perd -> propagé en LB1
const m = db.prepare(`SELECT * FROM match WHERE tournoi_id = ? AND bracket = 'WB' AND tour = 1 AND joueur1_id IS NOT NULL AND joueur2_id IS NOT NULL ORDER BY position LIMIT 1`).get(tid);
M.corrigerScore(m.id, m.manches, 0, m.manches, 'test unit 253', null);
const lb = db.prepare('SELECT * FROM match WHERE id = ?').get(m.perdant_id);
check('le perdant du WB1 est propagé dans le LB1', !!lb && (lb.joueur1_id === m.joueur2_id || lb.joueur2_id === m.joueur2_id), JSON.stringify(lb && [lb.id, lb.joueur1_id, lb.joueur2_id]));

const byesAvant = db.prepare(byesQuery).get(tid).c;
check('préparation : des byes valides existent (terminés avec gagnant dans le match)', byesAvant >= 1, 'byes=' + byesAvant);
const byesSnapshot = db.prepare(`SELECT id, gagnant_id FROM match WHERE tournoi_id = ? AND etat = 'termine' AND gagnant_id IS NOT NULL AND (gagnant_id = joueur1_id OR gagnant_id = joueur2_id)`).all(tid); // snapshot AVANT corruption

// corrompre : gagnant hors du match (état exact du bug 251 sur les vieilles bases)
const autre = (j1, j2) => db.prepare(`SELECT id FROM joueur WHERE tournoi_id = ? AND id <> COALESCE(?, -1) AND id <> COALESCE(?, -1) LIMIT 1`).get(tid, j1, j2).id;
db.prepare(`UPDATE match SET etat = 'termine', gagnant_id = ? WHERE id = ?`).run(autre(lb.joueur1_id, lb.joueur2_id), lb.id);
db.prepare(`UPDATE match SET gagnant_id = ? WHERE id = ?`).run(autre(m.joueur1_id, m.joueur2_id), m.id);
check('2 matchs corrompus (gagnant hors match)', db.prepare(badQuery).get().c === 2, 'bad=' + db.prepare(badQuery).get().c);

const n = M.reparerMatchsIncoherents253();
check('réparation : 2 matchs incohérents rouverts (retour = 2)', n === 2, 'n=' + n);
const lbA = db.prepare('SELECT * FROM match WHERE id = ?').get(lb.id);
const mA = db.prepare('SELECT * FROM match WHERE id = ?').get(m.id);
check('LB1 rouvert en prevu, gagnant NULL, scores à 0', lbA.etat === 'prevu' && lbA.gagnant_id == null && lbA.score1 === 0 && lbA.score2 === 0, JSON.stringify([lbA.etat, lbA.gagnant_id]));
check('WB1 joué rouvert aussi', mA.etat === 'prevu' && mA.gagnant_id == null, JSON.stringify([mA.etat, mA.gagnant_id]));
// les 2 matchs corrompus (m, lb) sont exclus : la réparation les rouvre, c'est voulu
const byesInchanges = byesSnapshot.filter(b => b.id !== m.id && b.id !== lb.id).every(b => { const cur = db.prepare('SELECT etat, gagnant_id FROM match WHERE id = ?').get(b.id); return cur && cur.etat === 'termine' && cur.gagnant_id === b.gagnant_id; });
check('byes valides NON touchés par la réparation (hors les 2 corrompus)', byesInchanges, JSON.stringify(byesSnapshot.map(b => b.id)));
check('invariant : aucun match terminé/forfait avec gagnant hors match', db.prepare(badQuery).get().c === 0, 'bad=' + db.prepare(badQuery).get().c);
check('idempotent : 2e appel -> 0 réparation', M.reparerMatchsIncoherents253() === 0);
M.rafraichirPrets();
check('après rafraichirPrets : invariant toujours OK', db.prepare(badQuery).get().c === 0);

console.log(`=== ${passed} OK / ${failed} ÉCHEC ===`);
process.exit(failed ? 1 : 0);
