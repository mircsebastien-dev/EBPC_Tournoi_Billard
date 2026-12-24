// 304. Routeur du domaine comptes — point d'entrée canonique de l'architecture cible
// (src/routes/). La logique (scrypt, sessions cookie, handlers) reste dans src/comptes.js ;
// ce module ne fait que construire et retourner le Router monté par server.js :
//   app.use(require('./routes/comptes')({ baseUrl, tournoiActif, tournoiInscription19c, majEtBroadcast, vueMatch }));
// Les chemins COMPLETS (/api/compte/…, /api/comptes/recherche, /api/push/test) sont conservés
// dans le Router : montage à la racine, aucun changement d'URL ni d'ordre.
const { compteRoutes304 } = require('../comptes');

module.exports = compteRoutes304;
