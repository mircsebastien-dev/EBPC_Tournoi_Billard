// 310. Point d'entrée des services métier (src/services/) : compose audit + etat.
// server.js : const services310 = require('./services')({ broadcast, verifierAlertes82,
//   pointsParTournoi, themeDuClub, alertes82Seui, verifierTimeClocks298, auteurAdmin });
// puis destructure les noms (logAuditReq, etatGlobal, vueTournoiComplet, majEtBroadcast, …).
module.exports = function createServices310(deps) {
  return Object.assign({}, require('./audit')(deps), require('./etat')(deps));
};
