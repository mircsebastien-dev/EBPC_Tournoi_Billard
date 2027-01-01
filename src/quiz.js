// 290. Quiz du jour (éducatif, SANS classement). Banque dans src/quiz-bank.js (500+ questions depuis 318).
// Chaque question : { cat, q, options[4], a (index bonne réponse), exp (explication affichée après réponse) }
// questionDuJour('YYYY-MM-DD') : déterministe par jour — 292: même question pour TOUTE la plateforme (plus par club).

const QUESTIONS = require("./quiz-bank");


function hash290(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h;
}

// 339: PRNG déterministe (mulberry32) pour mélanger les options
function rng339(seed) {
  let t = seed >>> 0;
  return function () {
    t = (t + 0x6D2B79F5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// Question du jour, déterministe par (club, jour UTC) : tout le club a la même question.
// 292: quiz au niveau PLATEFORME : plus de clubId dans le hash, la question du jour est identique pour tous les clubs.
// 339: les 4 options sont MÉLANGÉES (Fisher-Yates, graine = hash du jour + compte) et `a` est recalculé :
// la bonne réponse n'est plus toujours l'option A. Déterministe par (jour, compte) -> /jour et /repondre cohérents.
function questionDuJour(jour, compteId) {
  const index = hash290('quiz290|' + jour) % QUESTIONS.length;
  const base = QUESTIONS[index];
  const rnd = rng339(hash290('quiz339|' + jour + '|' + (compteId != null ? String(compteId) : 'anon')));
  const ordre = [0, 1, 2, 3];
  for (let i = ordre.length - 1; i > 0; i--) { // Fisher-Yates
    const j = Math.floor(rnd() * (i + 1));
    const tmp = ordre[i]; ordre[i] = ordre[j]; ordre[j] = tmp;
  }
  const options = ordre.map(i => base.options[i]);
  const a = ordre.indexOf(base.a); // position de la bonne réponse après mélange
  return { index, cat: base.cat, q: base.q, options, a, exp: base.exp };
}

module.exports = { QUESTIONS, questionDuJour };
