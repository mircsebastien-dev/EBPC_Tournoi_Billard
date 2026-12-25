// 290. Quiz du jour (éducatif, SANS classement). Banque dans src/quiz-bank.js (500+ questions depuis 318).
// Chaque question : { cat, q, options[4], a (index bonne réponse), exp (explication affichée après réponse) }
// questionDuJour('YYYY-MM-DD') : déterministe par jour — 292: même question pour TOUTE la plateforme (plus par club).

const QUESTIONS = require("./quiz-bank");


function hash290(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h;
}

// Question du jour, déterministe par (club, jour UTC) : tout le club a la même question.
// 292: quiz au niveau PLATEFORME : plus de clubId dans le hash, la question du jour est identique pour tous les clubs
function questionDuJour(jour) {
  const index = hash290('quiz290|' + jour) % QUESTIONS.length;
  return { index, ...QUESTIONS[index] };
}

module.exports = { QUESTIONS, questionDuJour };
