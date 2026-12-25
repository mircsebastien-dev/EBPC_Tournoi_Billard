// 309. Résolution du club courant (req.club) extraite de server.js — AUCUN changement fonctionnel.
// Contrat conservé : X-Club / ?club= explicites (404 « Club inconnu » si slug inconnu, sauf « plateforme »),
// sinon sous-domaine club-<slug>.hote, sinon club par défaut.
// server.js : const { clubDepuisHote20, middleware: clubCourant309 } =
//   require('./middleware/club')({ clubParSlug, clubParDefaut }); app.use(clubCourant309);
module.exports = function clubMiddleware309({ clubParSlug, clubParDefaut }) {
  function clubDepuisHote20(host) {
    if (!host) return null;
    const labels = String(host).split(':')[0].toLowerCase().split('.').filter(Boolean);
    if (labels.length < 3) return null;
    const premier = labels[0];
    if (premier === 'www' || !/^[a-z0-9][a-z0-9-]{1,29}$/.test(premier)) return null;
    return clubParSlug(premier);
  }

  function clubCourant309(req, res, next) {
    const slug = String(req.headers['x-club'] || req.query.club || '').trim();
    let club = null;
    if (slug === 'plateforme') { club = null; } // 226: slug réservé marque plateforme (The Pool Corner), jamais un club -> pas de 404, req.club = défaut
    else if (slug) {
      club = clubParSlug(slug);
      if (!club) return res.status(404).json({ error: `Club inconnu « ${slug} »` }); // contrat historique: slug EXPLICITE inconnu -> 404
    } else {
      club = clubDepuisHote20(req.headers.host); // 20. sous-domaine (dmo.ebpc-....fly.dev -> dmo)
    }
    req.club = club || clubParDefaut();
    next();
  }

  return { clubDepuisHote20, middleware: clubCourant309 };
};
