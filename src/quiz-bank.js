// 318. Banque du quiz = concaténation des fichiers src/quiz-bank/*.js (base 290/293 + extensions 318, objectif 500+ questions).
// Chaque entrée : { cat, q, options[4], a (index bonne réponse 0-3), exp }.
// Régénérer cet index après ajout d’un fichier dans src/quiz-bank/ (readdir trié).
module.exports = [].concat(
  require('./quiz-bank/00-base.js'),
  require('./quiz-bank/10-regles-blackball.js'),
  require('./quiz-bank/11-regles-ultimate-fbep.js'),
  require('./quiz-bank/12-regles-8ball.js'),
  require('./quiz-bank/13-blackball-vs.js'),
  require('./quiz-bank/14-arbitrage-fautes.js'),
  require('./quiz-bank/15-autres-disciplines.js'),
  require('./quiz-bank/16-materiel.js'),
  require('./quiz-bank/17-technique.js'),
  require('./quiz-bank/18-histoire.js'),
  require('./quiz-bank/19-joueurs-competitions.js'),
  require('./quiz-bank/20-divers-records.js'),
);
