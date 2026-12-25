// 310. Service d'audit extrait de server.js — AUCUN changement fonctionnel.
// logAuditReq(req, action, cible, avant, apres) : audit rattaché au club courant,
// sauf en zone super (req.superZone) où il n'est rattaché à aucun club ; auteur = pseudo du compte admin.
// server.js : require('./services')({ ..., auteurAdmin }) — auteurAdmin vient de src/middleware/auth.js.
const { logAudit } = require('../db');

module.exports = function createAuditServices310({ auteurAdmin }) {
  function logAuditReq(req, action, cible, avant, apres) { logAudit(action, cible, avant, apres, req && req.superZone ? null : (req && req.club ? req.club.id : undefined), auteurAdmin(req)); }

  return { logAuditReq };
};
