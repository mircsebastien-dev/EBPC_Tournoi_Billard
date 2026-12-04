// Test unitaire du push "inscriptions ouvertes" (envoyerTous) + "inscription d'un ami" + "match d'un ami" (prefs) avec web-push mocké.
// Usage: node test/push-unit.js  (aucun serveur requis, DB temporaire)
const os = require('os');
const path = require('path');
const fs = require('fs');

const DB_PATH = path.join(os.tmpdir(), `push-unit-${process.pid}.db`);
process.env.DB_PATH = DB_PATH;

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
  if (cond) passed++; else failed++;
  console.log(`${cond ? '  OK ' : '  FAIL'} ${name}${cond ? '' : ' — ' + String(detail).slice(0, 200)}`);
}

// --- mock de web-push AVANT de charger src/push ---
// (les exports de web-push sont scellés: on injecte un faux module dans require.cache)
let comportement = 'ok'; // 'ok' | '410' | '404' | '500'
const envois = [];
const webpushPath = require.resolve('web-push');
require.cache[webpushPath] = {
  id: webpushPath, filename: webpushPath, loaded: true, children: [], paths: [],
  exports: {
    setVapidDetails: () => {},
    generateVAPIDKeys: () => ({ publicKey: 'dev-pub', privateKey: 'dev-priv' }),
    sendNotification: async (sub, payload) => {
      if (comportement === 'ok') { envois.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) }); return {}; }
      const err = new Error('gone'); err.statusCode = Number(comportement); throw err;
    },
  },
};

const { db } = require('../src/db');
const push = require('../src/push');

(async () => {
  console.log('=== TEST UNIT PUSH (envoyerTous + notifierInscriptionAmi + notifierMatchLance, mock web-push) ===\n');

  // 2 comptes abonnés (compte_id est NOT NULL dans le schéma: pas de subscription anonyme possible)
  const c1 = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt) VALUES ((SELECT MIN(id) FROM club), 'Testeur1', 't1@x.fr', 'h', 's')").run();
  const c2 = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt) VALUES ((SELECT MIN(id) FROM club), 'Testeur2', 't2@x.fr', 'h', 's')").run();
  db.prepare("INSERT INTO push_subscription (compte_id, endpoint, keys_json) VALUES (?, 'https://push.example/ep1', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(c1.lastInsertRowid);
  db.prepare("INSERT INTO push_subscription (compte_id, endpoint, keys_json) VALUES (?, 'https://push.example/ep2', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(c2.lastInsertRowid);

  // --- envoi "inscriptions ouvertes" ---
  const n = await push.envoyerTous({
    title: '🎱 Nouveau tournoi — inscriptions ouvertes',
    body: 'Le tournoi « RB » est créé, les inscriptions sont ouvertes !',
    url: '/tournoi.html',
    tag: 'tournoi-1',
  });
  check('envoyerTous renvoie le nb d\'envois (2 abonnés)', n === 2, `n=${n}`);
  check('2 notifications envoyées avec le bon payload', envois.length === 2 && envois.every(e => e.payload.title.includes('inscriptions ouvertes') && e.payload.url === '/tournoi.html'), JSON.stringify(envois.map(e => e.payload.title)));
  check('payload contient le tag', envois.every(e => e.payload.tag === 'tournoi-1'), '');
  const endpoints = envois.map(e => e.endpoint).sort();
  check('envoyé aux 2 bons endpoints', endpoints.join(',') === 'https://push.example/ep1,https://push.example/ep2', endpoints.join(','));

  // --- endpoint mort (410) -> subscription supprimée ---
  comportement = '410';
  const n2 = await push.envoyerTous({ title: 'x', body: 'y', url: '/', tag: 't' });
  const restants = db.prepare('SELECT endpoint FROM push_subscription ORDER BY endpoint').all().map(r => r.endpoint);
  check('410 -> 0 envoi et subscriptions mortes supprimées', n2 === 0 && restants.length === 0, `n=${n2} restants=${restants}`);

  // --- erreur 500 -> PAS de suppression ---
  db.prepare("INSERT INTO push_subscription (compte_id, endpoint, keys_json) VALUES (?, 'https://push.example/ep3', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(c1.lastInsertRowid);
  comportement = '500';
  const n3 = await push.envoyerTous({ title: 'x', body: 'y', url: '/', tag: 't' });
  check('500 -> subscription conservée (pas 404/410)', n3 === 0 && db.prepare("SELECT COUNT(*) c FROM push_subscription WHERE endpoint = 'https://push.example/ep3'").get().c === 1, `n=${n3}`);

  // --- 404 -> suppression aussi ---
  comportement = '404';
  await push.envoyerTous({ title: 'x', body: 'y', url: '/', tag: 't' });
  check('404 -> subscription supprimée', db.prepare("SELECT COUNT(*) c FROM push_subscription WHERE endpoint = 'https://push.example/ep3'").get().c === 0, '');

  // --- aucune subscription -> 0, pas d'erreur ---
  db.prepare('DELETE FROM push_subscription').run();
  comportement = 'ok';
  const n4 = await push.envoyerTous({ title: 'x', body: 'y', url: '/', tag: 't' });
  check('sans aucune subscription -> 0 sans crash', n4 === 0, `n=${n4}`);

  // --- notifierInscriptionAmi: pref "notification inscription amis" + relation ami ---
  console.log('\n--- notifierInscriptionAmi ---');
  const c3 = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt) VALUES ((SELECT MIN(id) FROM club), 'Testeur3', 't3@x.fr', 'h', 's')").run(); // ami de c1, pref active
  const c4 = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt) VALUES ((SELECT MIN(id) FROM club), 'Testeur4', 't4@x.fr', 'h', 's')").run(); // ami de c1, pref désactivée
  const c5 = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt) VALUES ((SELECT MIN(id) FROM club), 'Testeur5', 't5@x.fr', 'h', 's')").run(); // pas ami de c1
  db.prepare('UPDATE compte SET notif_amis_inscription = 0 WHERE id = ?').run(c4.lastInsertRowid);
  db.prepare('INSERT INTO ami (compte_id, ami_compte_id) VALUES (?, ?)').run(c3.lastInsertRowid, c1.lastInsertRowid);
  db.prepare('INSERT INTO ami (compte_id, ami_compte_id) VALUES (?, ?)').run(c4.lastInsertRowid, c1.lastInsertRowid);
  db.prepare('INSERT INTO ami (compte_id, ami_compte_id) VALUES (?, ?)').run(c5.lastInsertRowid, c2.lastInsertRowid); // ami de c2, pas de c1
  db.prepare("INSERT INTO push_subscription (compte_id, endpoint, keys_json) VALUES (?, 'https://push.example/epA', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(c3.lastInsertRowid);
  db.prepare("INSERT INTO push_subscription (compte_id, endpoint, keys_json) VALUES (?, 'https://push.example/epB', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(c4.lastInsertRowid);
  db.prepare("INSERT INTO push_subscription (compte_id, endpoint, keys_json) VALUES (?, 'https://push.example/epC', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(c5.lastInsertRowid);
  envois.length = 0;
  const nAmi = await push.notifierInscriptionAmi(c1.lastInsertRowid, 'Testeur1', 'Tournoi RB');
  check('inscription ami: envoyé seulement à l\'ami avec la pref active', nAmi === 1 && envois.length === 1 && envois[0].endpoint === 'https://push.example/epA', `n=${nAmi} endpoints=${envois.map(e => e.endpoint).join(',')}`);
  check('payload inscription ami correct', envois[0] && envois[0].payload.title.includes('ami') && envois[0].payload.body.includes('Testeur1') && envois[0].payload.body.includes('Tournoi RB') && envois[0].payload.url === '/tournoi.html', JSON.stringify(envois[0] && envois[0].payload));
  // pref réactivée -> les 2 amis de c1 notifiés (c5 toujours exclu: pas ami de c1)
  db.prepare('UPDATE compte SET notif_amis_inscription = 1 WHERE id = ?').run(c4.lastInsertRowid);
  envois.length = 0;
  const nAmi2 = await push.notifierInscriptionAmi(c1.lastInsertRowid, 'Testeur1', 'Tournoi RB');
  check('pref réactivée -> les 2 amis notifiés, le non-ami exclu', nAmi2 === 2 && envois.every(e => e.endpoint !== 'https://push.example/epC'), `n=${nAmi2}`);
  // personne ne m'a en ami -> 0 envoi sans crash
  envois.length = 0;
  const nAmi3 = await push.notifierInscriptionAmi(c5.lastInsertRowid, 'Testeur5', 'Tournoi RB');
  check('aucun ami -> 0 envoi sans crash', nAmi3 === 0 && envois.length === 0, `n=${nAmi3}`);

  // --- notifierMatchLance: joueurs + amis, pref "notification match d'un ami" ---
  console.log('\n--- notifierMatchLance ---');
  const tr = db.prepare("INSERT INTO tournoi (nom, regle, taille, format) VALUES ('Tournoi Test', 'blackball', 8, 'simple')").run();
  const cA = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt) VALUES ((SELECT MIN(id) FROM club), 'JoueurA', 'ja@x.fr', 'h', 's')").run();
  const cB = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt) VALUES ((SELECT MIN(id) FROM club), 'JoueurB', 'jb@x.fr', 'h', 's')").run();
  const c6 = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt) VALUES ((SELECT MIN(id) FROM club), 'AmiMatch1', 'am1@x.fr', 'h', 's')").run(); // ami de JoueurA, pref match active
  const c7 = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt) VALUES ((SELECT MIN(id) FROM club), 'AmiMatch2', 'am2@x.fr', 'h', 's')").run(); // ami de JoueurA, pref match désactivée
  db.prepare('UPDATE compte SET notif_amis_match = 0 WHERE id = ?').run(c7.lastInsertRowid);
  const jA = db.prepare("INSERT INTO joueur (tournoi_id, pseudo, compte_id) VALUES (?, 'JoueurA', ?)").run(tr.lastInsertRowid, cA.lastInsertRowid);
  const jB = db.prepare("INSERT INTO joueur (tournoi_id, pseudo, compte_id) VALUES (?, 'JoueurB', ?)").run(tr.lastInsertRowid, cB.lastInsertRowid);
  db.prepare('INSERT INTO ami (compte_id, ami_compte_id) VALUES (?, ?)').run(c6.lastInsertRowid, cA.lastInsertRowid);
  db.prepare('INSERT INTO ami (compte_id, ami_compte_id) VALUES (?, ?)').run(c7.lastInsertRowid, cA.lastInsertRowid);
  db.prepare("INSERT INTO push_subscription (compte_id, endpoint, keys_json) VALUES (?, 'https://push.example/epJA', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(cA.lastInsertRowid);
  db.prepare("INSERT INTO push_subscription (compte_id, endpoint, keys_json) VALUES (?, 'https://push.example/epJB', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(cB.lastInsertRowid);
  db.prepare("INSERT INTO push_subscription (compte_id, endpoint, keys_json) VALUES (?, 'https://push.example/epM1', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(c6.lastInsertRowid);
  db.prepare("INSERT INTO push_subscription (compte_id, endpoint, keys_json) VALUES (?, 'https://push.example/epM2', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(c7.lastInsertRowid);
  envois.length = 0;
  const mTest = { id: 999, joueur1_id: jA.lastInsertRowid, joueur2_id: jB.lastInsertRowid };
  await push.notifierMatchLance(mTest, 'JoueurA', 'JoueurB', 2, 'wb1-001');
  check('match lancé: 3 envois (2 joueurs + ami pref active)', envois.length === 3, `envois=${envois.map(e => e.endpoint).join(',')}`);
  check('joueurs: payload « À toi de jouer »', envois.filter(e => ['https://push.example/epJA', 'https://push.example/epJB'].includes(e.endpoint)).every(e => e.payload.title.includes('À toi de jouer')), JSON.stringify(envois.map(e => e.payload.title)));
  const envoiAmi = envois.find(e => e.endpoint === 'https://push.example/epM1');
  check('ami pref active: payload « Match d\'un ami en cours » + lien match', envoiAmi && envoiAmi.payload.title.includes("Match d'un ami") && envoiAmi.payload.url === '/match.html?id=999', JSON.stringify(envoiAmi && envoiAmi.payload));
  check('ami pref match désactivée: exclu', envois.every(e => e.endpoint !== 'https://push.example/epM2'), envois.map(e => e.endpoint).join(','));
  // pref réactivée -> l'ami est notifié aussi
  db.prepare('UPDATE compte SET notif_amis_match = 1 WHERE id = ?').run(c7.lastInsertRowid);
  envois.length = 0;
  await push.notifierMatchLance(mTest, 'JoueurA', 'JoueurB', 2, 'wb1-001');
  check('pref match réactivée -> 4 envois (ami inclus)', envois.length === 4 && envois.some(e => e.endpoint === 'https://push.example/epM2'), `envois=${envois.length}`);

  // --- suivi par pseudo (ami sans compte): match + inscription + dédoublonnage + fix NOT IN NULL ---
  console.log('\n--- suivi par pseudo (ami sans compte) ---');
  const cF = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt) VALUES ((SELECT MIN(id) FROM club), 'SuiveurP', 'sp@x.fr', 'h', 's')").run();
  db.prepare("INSERT INTO push_subscription (compte_id, endpoint, keys_json) VALUES (?, 'https://push.example/epF', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(cF.lastInsertRowid);
  db.prepare("INSERT INTO ami_pseudo (compte_id, pseudo) VALUES (?, 'GhostAnon')").run(cF.lastInsertRowid);
  const jG = db.prepare("INSERT INTO joueur (tournoi_id, pseudo) VALUES (?, 'GhostAnon')").run(tr.lastInsertRowid); // joueur anonyme: aucun compte
  envois.length = 0;
  await push.notifierMatchLance({ id: 1000, joueur1_id: jA.lastInsertRowid, joueur2_id: jG.lastInsertRowid }, 'JoueurA', 'GhostAnon', 3, 'wb1-002');
  // joueurs: epJA (GhostAnon anonyme, pas d'abonnement) ; amis: epM1+epM2 (compte de JoueurA) + epF (suit le pseudo)
  // NB: avant le fix NOT EXISTS, un adversaire anonyme annulait TOUTES les notifs amis (NOT IN empoisonné par NULL)
  check('adversaire anonyme: joueur + 2 amis par compte + suiveur du pseudo notifiés (4)', envois.length === 4, `envois=${envois.map(e => e.endpoint).join(',')}`);
  const envoiF = envois.find(e => e.endpoint === 'https://push.example/epF');
  check('suiveur du pseudo: payload « Match d\'un ami en cours » + lien match', envoiF && envoiF.payload.title.includes("Match d'un ami") && envoiF.payload.url === '/match.html?id=1000', JSON.stringify(envoiF && envoiF.payload));
  // c6 est ami du compte JoueurA ET suit le pseudo GhostAnon -> un seul envoi (dédoublonné)
  db.prepare("INSERT INTO ami_pseudo (compte_id, pseudo) VALUES (?, 'GhostAnon')").run(c6.lastInsertRowid);
  envois.length = 0;
  await push.notifierMatchLance({ id: 1001, joueur1_id: jA.lastInsertRowid, joueur2_id: jG.lastInsertRowid }, 'JoueurA', 'GhostAnon', 3, 'wb1-003');
  check('compte ami ET suiveur du même pseudo -> 1 seul envoi (dédup)', envois.length === 4, `envois=${envois.length}`);
  db.prepare("DELETE FROM ami_pseudo WHERE compte_id = ? AND pseudo = 'GhostAnon'").run(c6.lastInsertRowid);
  // inscription d'un joueur anonyme sous un pseudo suivi
  envois.length = 0;
  const nInsP = await push.notifierInscriptionAmi(null, 'GhostAnon', 'Tournoi Test');
  check('inscription anonyme sous pseudo suivi -> 1 envoi (compteId null)', nInsP === 1 && envois[0].endpoint === 'https://push.example/epF', `n=${nInsP} endpoints=${envois.map(e => e.endpoint).join(',')}`);
  check('payload inscription pseudo correct (tag p-)', envois[0] && envois[0].payload.body.includes('GhostAnon') && envois[0].payload.url === '/tournoi.html' && envois[0].payload.tag.startsWith('ami-inscription-p-'), JSON.stringify(envois[0] && envois[0].payload));
  // pref inscription désactivée -> 0 envoi
  db.prepare('UPDATE compte SET notif_amis_inscription = 0 WHERE id = ?').run(cF.lastInsertRowid);
  envois.length = 0;
  const nInsP2 = await push.notifierInscriptionAmi(null, 'GhostAnon', 'Tournoi Test');
  check('pref inscription désactivée -> 0 envoi', nInsP2 === 0, `n=${nInsP2}`);
  db.prepare('UPDATE compte SET notif_amis_inscription = 1 WHERE id = ?').run(cF.lastInsertRowid);

  // --- i18n par destinataire: chaque push part dans la langue du compte (compte.lang, defaut fr) ---
  console.log('\n--- i18n par destinataire (compte.lang) ---');
  const cAnglo = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt, lang) VALUES ((SELECT MIN(id) FROM club), 'Anglo', 'en@x.fr', 'h', 's', 'en')").run();
  db.prepare("INSERT INTO push_subscription (compte_id, endpoint, keys_json) VALUES (?, 'https://push.example/epEN', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(cAnglo.lastInsertRowid);
  envois.length = 0;
  const nTous = await push.envoyerTous({ title: 'FR', body: 'fr', url: '/', tag: 't' }, null, { title: 'EN', body: 'en', url: '/', tag: 't' });
  const envoiEN = envois.find(e => e.endpoint === 'https://push.example/epEN');
  check('envoyerTous bilingue: compte "en" reçoit EN, les autres FR (9 envois)', nTous === 9 && envois.length === 9 && envoiEN && envoiEN.payload.title === 'EN' && envois.filter(e => e.endpoint !== 'https://push.example/epEN').every(e => e.payload.title === 'FR'), `n=${nTous} envois=${envois.map(e => e.endpoint + ':' + e.payload.title).join(',')}`);
  // test manuel: langue stockee prioritaire sur le header X-Lang, url vers /parametres.html
  const rTestEN = await push.envoyerTest(cAnglo.lastInsertRowid, 'fr');
  const envoiTestEN = envois.find(e => e.endpoint === 'https://push.example/epEN' && e.payload.tag.startsWith('test-'));
  check('envoyerTest: langue stockee "en" prioritaire sur le hint fr, payload anglais + /parametres.html', rTestEN.envoyes === 1 && envoiTestEN && envoiTestEN.payload.title.includes('Notification test') && envoiTestEN.payload.url === '/parametres.html', JSON.stringify(envoiTestEN && envoiTestEN.payload));
  const rTestHint = await push.envoyerTest(c3.lastInsertRowid, 'en'); // c3 sans lang -> repli sur le hint X-Lang "en"
  const envoiTestHint = envois.find(e => e.endpoint === 'https://push.example/epA' && e.payload.tag.startsWith('test-'));
  check('envoyerTest: compte sans lang -> repli sur le hint (X-Lang en)', rTestHint.envoyes === 1 && envoiTestHint && envoiTestHint.payload.title.includes('Notification test'), JSON.stringify(envoiTestHint && envoiTestHint.payload));
  // match d'un ami: payload selon la langue du destinataire
  db.prepare("UPDATE compte SET lang = 'en' WHERE id = ?").run(c6.lastInsertRowid); // epM1 (ami de JoueurA) passe en anglais
  envois.length = 0;
  await push.notifierMatchLance({ id: 1002, joueur1_id: jA.lastInsertRowid, joueur2_id: jB.lastInsertRowid }, 'JoueurA', 'JoueurB', 2, 'wb1-004');
  const envoiAmiEN = envois.find(e => e.endpoint === 'https://push.example/epM1');
  const envoiAmiFR = envois.find(e => e.endpoint === 'https://push.example/epM2');
  check('notifierMatchLance: ami "en" reçoit "A friend\'s match is live", ami fr reste en français', envoiAmiEN && envoiAmiEN.payload.title.includes("A friend's match") && envoiAmiFR && envoiAmiFR.payload.title.includes("Match d'un ami"), `epM1=${envoiAmiEN && envoiAmiEN.payload.title} epM2=${envoiAmiFR && envoiAmiFR.payload.title}`);
  db.prepare('UPDATE compte SET lang = NULL WHERE id = ?').run(c6.lastInsertRowid);

  // --- i18n étendu: espagnol / allemand (payloads par langue du compte) ---
  console.log('\n--- i18n étendu (es/de) ---');
  const cEs = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt, lang) VALUES ((SELECT MIN(id) FROM club), 'Hispano', 'es@x.fr', 'h', 's', 'es')").run();
  db.prepare("INSERT INTO push_subscription (compte_id, endpoint, keys_json) VALUES (?, 'https://push.example/epES', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(cEs.lastInsertRowid);
  envois.length = 0;
  const nTous5 = await push.envoyerTous({ title: 'FR', body: 'fr', url: '/', tag: 't5' }, null, { en: { title: 'EN', body: 'en', url: '/', tag: 't5' }, es: { title: 'ES', body: 'es', url: '/', tag: 't5' }, it: { title: 'IT', body: 'it', url: '/', tag: 't5' }, de: { title: 'DE', body: 'de', url: '/', tag: 't5' } });
  const envoiES = envois.find(e => e.endpoint === 'https://push.example/epES');
  const envoiEN5 = envois.find(e => e.endpoint === 'https://push.example/epEN');
  check('envoyerTous 5 langues: compte "es" reçoit ES, "en" reçoit EN, les autres FR (10 envois)', nTous5 === 10 && envois.length === 10 && envoiES && envoiES.payload.title === 'ES' && envoiEN5 && envoiEN5.payload.title === 'EN' && envois.filter(e => !['https://push.example/epES', 'https://push.example/epEN'].includes(e.endpoint)).every(e => e.payload.title === 'FR'), `n=${nTous5} envois=${envois.map(e => e.endpoint + ':' + e.payload.title).join(',')}`);
  const rTestES = await push.envoyerTest(cEs.lastInsertRowid, 'fr');
  const envoiTestES = envois.find(e => e.endpoint === 'https://push.example/epES' && e.payload.tag.startsWith('test-'));
  check('envoyerTest: compte "es" -> payload espagnol + /parametres.html', rTestES.envoyes === 1 && envoiTestES && envoiTestES.payload.title.includes('Notificación de prueba') && envoiTestES.payload.url === '/parametres.html', JSON.stringify(envoiTestES && envoiTestES.payload));
  const cDe = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt, lang) VALUES ((SELECT MIN(id) FROM club), 'Deutsche', 'de@x.fr', 'h', 's', 'de')").run();
  db.prepare("INSERT INTO push_subscription (compte_id, endpoint, keys_json) VALUES (?, 'https://push.example/epDE', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(cDe.lastInsertRowid);
  db.prepare('INSERT INTO ami (compte_id, ami_compte_id) VALUES (?, ?)').run(cDe.lastInsertRowid, cA.lastInsertRowid);
  envois.length = 0;
  await push.notifierMatchLance({ id: 1003, joueur1_id: jA.lastInsertRowid, joueur2_id: jB.lastInsertRowid }, 'JoueurA', 'JoueurB', 3, 'wb1-005');
  const envoiAmiDE = envois.find(e => e.endpoint === 'https://push.example/epDE');
  check('notifierMatchLance: ami "de" reçoit « Spiel eines Freundes läuft »', envoiAmiDE && envoiAmiDE.payload.title.includes('Spiel eines Freundes läuft') && envoiAmiDE.payload.url === '/match.html?id=1003', `epDE=${envoiAmiDE && envoiAmiDE.payload.title}`);



  // --- 17s: les URLs des notifications portent le club (étanchéité multi-club PWA) ---
  console.log('\n--- 17s: URLs des notifications portant le club ---');
  const cl17s = db.prepare("INSERT INTO club (slug, nom) VALUES ('test17s', 'Club 17s')").run();
  const tr17s = db.prepare("INSERT INTO tournoi (nom, regle, taille, format, club_id) VALUES ('Tournoi 17s', 'blackball', 8, 'simple', ?)").run(cl17s.lastInsertRowid);
  const cJ17s = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt) VALUES (?, 'Joueur17s', 'j17s@x.fr', 'h', 's')").run(cl17s.lastInsertRowid);
  const j17s = db.prepare("INSERT INTO joueur (tournoi_id, pseudo, compte_id) VALUES (?, 'Joueur17s', ?)").run(tr17s.lastInsertRowid, cJ17s.lastInsertRowid);
  db.prepare("INSERT INTO push_subscription (compte_id, club_id, endpoint, keys_json) VALUES (?, ?, 'https://push.example/ep17s', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(cJ17s.lastInsertRowid, cl17s.lastInsertRowid);
  envois.length = 0;
  await push.notifierMatchLance({ id: 2001, joueur1_id: j17s.lastInsertRowid, joueur2_id: jB.lastInsertRowid }, 'Joueur17s', 'JoueurB', 2, 'wb1-017');
  check('17s: notifierMatchLance porte le club du tournoi dans l URL', envois.length === 2 && envois.every(e => e.payload.url === '/match.html?id=2001&club=test17s'), JSON.stringify(envois.map(e => e.payload.url)));
  envois.length = 0;
  const nTous17s = await push.envoyerTous({ title: 'FR17s', body: 'b17s', url: '/', tag: 't17s' }, cl17s.lastInsertRowid, { en: { title: 'EN17s', body: 'be17s', url: '/', tag: 't17s' } });
  check('17s: envoyerTous porte le club dans l URL (fr + fr traduit)', nTous17s === 1 && envois.length === 1 && envois[0].payload.url === '/?club=test17s', JSON.stringify(envois.map(e => e.payload.url)));
  envois.length = 0;
  const rTest17s = await push.envoyerTest(cJ17s.lastInsertRowid, 'fr');
  check('17s: envoyerTest porte le club de la souscription', rTest17s.envoyes === 1 && envois.length === 1 && envois[0].payload.url === '/parametres.html?club=test17s', JSON.stringify(envois.map(e => e.payload.url)));

  // --- 82. envoyerAdminsClub : seuls les ADMINS du club recoivent ---
  envois.length = 0;
  const clubId82 = db.prepare('SELECT MIN(id) id FROM club').get().id;
  const c82a = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt) VALUES (?, 'User82', 'u82@x.fr', 'h', 's')").run(clubId82);
  const c82b = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt, role) VALUES (?, 'Admin82', 'a82@x.fr', 'h', 's', 'admin')").run(clubId82);
  const c82c = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt) VALUES (?, 'Op82', 'o82@x.fr', 'h', 's')").run(clubId82);
  const c82d = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt) VALUES (?, 'ClubAdm82', 'ca82@x.fr', 'h', 's')").run(clubId82);
  for (const cid of [c82a, c82b, c82c, c82d].map(x => Number(x.lastInsertRowid))) {
    db.prepare("INSERT INTO push_subscription (compte_id, club_id, endpoint, keys_json) VALUES (?, ?, ?, '{\"p256dh\":\"k\",\"auth\":\"a\"}')")
      .run(cid, clubId82, 'https://push.example/adm-' + cid);
  }
  db.prepare("INSERT INTO compte_club (compte_id, club_id, role) VALUES (?, ?, 'operateur')").run(Number(c82c.lastInsertRowid), clubId82);
  db.prepare("INSERT INTO compte_club (compte_id, club_id, role) VALUES (?, ?, 'admin')").run(Number(c82d.lastInsertRowid), clubId82);
  const n82 = await push.envoyerAdminsClub({ title: 'alerte test', body: 'match long', url: '/admin-tournoi.html', tag: 'alerte-test' }, clubId82);
  const eps82 = envois.map(e => e.endpoint).sort();
  const attendu82 = ['https://push.example/adm-' + c82b.lastInsertRowid, 'https://push.example/adm-' + c82d.lastInsertRowid].sort();
  check('82: envoyerAdminsClub envoie UNIQUEMENT aux admins du club (admin global + compte_club admin), pas au user ni a l operateur', n82 === 2 && eps82.join(',') === attendu82.join(','), `n=${n82} eps=${eps82}`);
  check('82: payload alerte porte tag + url scoreboard', envois.every(e => e.payload.tag === 'alerte-test' && e.payload.url.includes('/admin-tournoi.html')), JSON.stringify(envois.map(e => e.payload.url)));
  db.prepare("UPDATE compte SET lang = 'en' WHERE id = ?").run(Number(c82d.lastInsertRowid));
  envois.length = 0;
  await push.envoyerAdminsClub({ title: 'fr title', body: 'fr body', url: '/x', tag: 't82' }, clubId82, { en: { title: 'en title', body: 'en body', url: '/x', tag: 't82' } });
  const en82 = envois.find(e => e.endpoint === 'https://push.example/adm-' + c82d.lastInsertRowid);
  check('82: traduction selon compte.lang du destinataire', !!(en82 && en82.payload.title === 'en title'), JSON.stringify(envois.map(e => [e.endpoint, e.payload.title])));

  // --- 116. icône du club dans la notif push ---
  envois.length = 0;
  comportement = 'ok';
  const clubId116 = db.prepare('SELECT MIN(id) id FROM club').get().id;
  const slug116 = db.prepare('SELECT slug FROM club WHERE id = ?').get(clubId116).slug;
  db.prepare('UPDATE push_subscription SET club_id = ? WHERE club_id IS NULL').run(clubId116);
  const png1x1_116 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  db.prepare('UPDATE club SET theme_json = ? WHERE id = ?').run(JSON.stringify({ icone: png1x1_116 }), clubId116);
  await push.envoyerTous({ title: 't116', body: 'b', url: '/tournoi.html', tag: 'x116' }, clubId116);
  check('116: club AVEC icône raster -> payload.icon = badge = /icone-<slug>.png', envois.length > 0 && envois.every(e => e.payload.icon === '/icone-' + slug116 + '.png' && e.payload.badge === '/icone-' + slug116 + '.png'), JSON.stringify(envois.map(e => e.payload.icon)));
  db.prepare('UPDATE club SET theme_json = NULL WHERE id = ?').run(clubId116);
  envois.length = 0;
  await push.envoyerTous({ title: 't116b', body: 'b', url: '/tournoi.html', tag: 'x116b' }, clubId116);
  check('116: club SANS icône -> payload.icon = badge = /icon-192.png (générique direct, pas de 302)', envois.length > 0 && envois.every(e => e.payload.icon === '/icon-192.png' && e.payload.badge === '/icon-192.png'), JSON.stringify(envois.map(e => e.payload.icon)));
  envois.length = 0;
  await push.envoyerTous({ title: 't116c', body: 'b', url: '/', tag: 'x116c' }, null);
  check('116: clubId null -> icône générique /icon-192.png', envois.length > 0 && envois.every(e => e.payload.icon === '/icon-192.png'), JSON.stringify(envois.map(e => e.payload.icon)));

  // --- rappel de paiement (prod) : push ciblé au compte d'un inscrit non payé ---
  comportement = 'ok'; envois.length = 0;
  const club161 = db.prepare("INSERT INTO club (slug, nom) VALUES ('club161', 'Club 161')").run();
  const c161p = db.prepare("INSERT INTO compte (club_id, pseudo, email, pass_hash, salt, lang) VALUES (?, 'Payeur161', 'p161@x.fr', 'h', 's', 'en')").run(club161.lastInsertRowid);
  db.prepare("INSERT INTO push_subscription (compte_id, club_id, endpoint, keys_json) VALUES (?, ?, 'https://push.example/ep161', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(c161p.lastInsertRowid, club161.lastInsertRowid);
  const n161p = await push.notifierRappelPaiement(c161p.lastInsertRowid, 'Tournoi 161', 161, club161.lastInsertRowid);
  check('rappel paiement: 1 envoi, payload EN (compte.lang=en) « Payment reminder », tag rappel-paiement-161, url /tournoi.html', n161p === 1 && envois.length === 1 && envois[0].payload.title.includes('Payment reminder') && envois[0].payload.tag === 'rappel-paiement-161' && envois[0].payload.url === '/tournoi.html', JSON.stringify(envois[0] && envois[0].payload));
  envois.length = 0;
  db.prepare("UPDATE compte SET lang = 'fr' WHERE id = ?").run(c161p.lastInsertRowid);
  const n161p2 = await push.notifierRappelPaiement(c161p.lastInsertRowid, 'Tournoi 161', 161, club161.lastInsertRowid);
  check('rappel paiement: FR par défaut, tag identique, body mentionne le tournoi', n161p2 === 1 && envois[0].payload.title.includes('Rappel de paiement') && envois[0].payload.tag === 'rappel-paiement-161' && envois[0].payload.body.includes('Tournoi 161'), JSON.stringify(envois[0] && envois[0].payload));

  // --- 173 (ROADMAP 170): opt-out push PAR CLUB (push_mute) ---
  console.log('\n--- 173 push_mute (opt-out par club) ---');
  db.prepare('UPDATE tournoi SET club_id = (SELECT MIN(id) FROM club) WHERE id = ?').run(tr.lastInsertRowid); // club explicite pour le filtre 173
  const club173 = db.prepare('SELECT club_id FROM tournoi WHERE id = ?').get(tr.lastInsertRowid).club_id;
  db.prepare('INSERT OR IGNORE INTO push_mute (compte_id, club_id) VALUES (?, ?)').run(cA.lastInsertRowid, club173);
  envois.length = 0;
  await push.notifierMatchLance(mTest, 'JoueurA', 'JoueurB', 2, 'wb1-001');
  check('173: joueur en push_mute sur le club du match -> EXCLU de notifierMatchLance (epJA absent, epJB/epM1 reçus)', envois.every(e => e.endpoint !== 'https://push.example/epJA') && envois.some(e => e.endpoint === 'https://push.example/epJB'), envois.map(e => e.endpoint).join(','));
  db.prepare("INSERT INTO push_subscription (compte_id, club_id, endpoint, keys_json) VALUES (?, ?, 'https://push.example/epClub173', '{\"p256dh\":\"k\",\"auth\":\"a\"}')").run(cA.lastInsertRowid, club173);
  envois.length = 0;
  await push.envoyerTous({ title: 'x', body: 'y', url: '/', tag: 't173' }, club173);
  check('173: envoyerTous(club) -> compte muet sur CE club exclu (epClub173 absent)', !envois.some(e => e.endpoint === 'https://push.example/epClub173'), envois.map(e => e.endpoint).join(','));
  db.prepare('DELETE FROM push_mute WHERE compte_id = ? AND club_id = ?').run(cA.lastInsertRowid, club173);
  envois.length = 0;
  await push.envoyerTous({ title: 'x', body: 'y', url: '/', tag: 't173b' }, club173);
  check('173: mute supprimé -> epClub173 reçoit à nouveau', envois.some(e => e.endpoint === 'https://push.example/epClub173'), envois.map(e => e.endpoint).join(','));

  db.close();
  for (const ext of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB_PATH + ext); } catch (e) {} }
  console.log(`\n=== ${passed} OK / ${failed} ÉCHEC ===`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('ERREUR FATALE', e); process.exit(2); });
