// 306. Routeur du domaine push — point d'entrée canonique (src/routes/).
// La logique Web Push (VAPID, abonnements, notifiers) reste dans src/push.js ;
// ce module ne fait que construire et retourner le Router monté par server.js :
//   app.use(require('./routes/push')({ vueMatch }));
// Chemins complets conservés (/api/push/vapid-public, /api/push/subscribe, /api/push/unsubscribe).
const { pushRoutes306 } = require('../push');

module.exports = pushRoutes306;
