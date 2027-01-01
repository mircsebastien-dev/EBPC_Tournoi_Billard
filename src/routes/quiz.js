// 301. Routeur /api/quiz extrait de server.js — AUCUN changement fonctionnel.
// Factory à dépendances explicites : server.js monte
//   app.use('/api/quiz', require('./routes/quiz')({ db, logAuditReq }));
// (mêmes URL, mêmes réponses, même position dans la chaîne de middlewares).
const express = require('express');
const Q290 = require('../quiz');

module.exports = function quizRoutes301({ db, logAuditReq }) {
  const router = express.Router();

  function quizStats290(req) {
    const rows = db.prepare('SELECT jour, bonne FROM quiz_reponse WHERE compte_id = ? ORDER BY jour').all(req.compte.id); // 292: stats plateforme (tous clubs)
    const repondues = rows.length, correctes = rows.filter(r => r.bonne).length;
    const bonnes = new Set(rows.filter(r => r.bonne).map(r => r.jour));
    let serie = 0; const d = new Date();
    while (bonnes.has(d.toISOString().slice(0, 10))) { serie++; d.setUTCDate(d.getUTCDate() - 1); }
    return { repondues, correctes, pct: repondues ? Math.round(100 * correctes / repondues) : 0, serie };
  }

  router.get('/jour', (req, res) => {
    const jour = new Date().toISOString().slice(0, 10);
    const q = Q290.questionDuJour(jour, req.compte ? req.compte.id : null); // 339: options mélangées, graine = jour + compte
    const row = req.compte ? db.prepare('SELECT reponse, bonne FROM quiz_reponse WHERE compte_id = ? AND jour = ?').get(req.compte.id, jour) : null;
    res.json({
      jour, total: Q290.QUESTIONS.length, index: q.index,
      question: { cat: q.cat, q: q.q, options: q.options }, // JAMAIS la bonne réponse ici (sauf si déjà répondu)
      maReponse: row ? { reponse: row.reponse, bonne: !!row.bonne, bonneReponse: q.a, explication: q.exp } : null,
      stats: req.compte ? quizStats290(req) : null,
    });
  });

  router.post('/repondre', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Compte requis pour répondre au quiz' });
    const jour = new Date().toISOString().slice(0, 10);
    const q = Q290.questionDuJour(jour, req.compte ? req.compte.id : null); // 339: options mélangées, graine = jour + compte
    const reponse = Number(req.body && req.body.reponse);
    if (!Number.isInteger(reponse) || reponse < 0 || reponse >= q.options.length) return res.status(400).json({ error: 'reponse = index d’option requis (0..' + (q.options.length - 1) + ')' });
    const deja = db.prepare('SELECT reponse, bonne FROM quiz_reponse WHERE compte_id = ? AND jour = ?').get(req.compte.id, jour);
    if (deja) return res.json({ ok: true, dejaRepondu: true, bonne: !!deja.bonne, reponse: deja.reponse, bonneReponse: q.a, explication: q.exp, stats: quizStats290(req) });
    const bonne = reponse === q.a;
    db.prepare('INSERT INTO quiz_reponse (club_id, compte_id, jour, reponse, bonne) VALUES (?, ?, ?, ?, ?)').run(req.club.id, req.compte.id, jour, reponse, bonne ? 1 : 0);
    logAuditReq(req, 'quiz_reponse_290', `quiz ${jour} index ${q.index} bonne=${bonne ? 1 : 0}`, null, { reponse });
    res.json({ ok: true, dejaRepondu: false, bonne, reponse, bonneReponse: q.a, explication: q.exp, stats: quizStats290(req) });
  });

  return router;
};
