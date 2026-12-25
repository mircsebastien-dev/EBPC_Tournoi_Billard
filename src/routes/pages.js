// 315. Routeur pages/assets (5 routes hors /api/ : /manifest-plateforme.webmanifest, /manifest.webmanifest,
// /manifest-:slug17t.webmanifest, /icone-:slug17t.png, /splash/:slug17t/:dim17t) extrait de server.js —
// AUCUN changement fonctionnel. Chemins complets conservés.
// Montage à la racine à la place de la 1re route page, AVANT le middleware 115 (.html avec splash injecté)
// et avant express.static (public/manifest.webmanifest existe en statique : la route dynamique doit rester
// prioritaire). clubDepuisHote20 (const de server.js) est remontée avant le montage.
// Modules en require directs : express, ../db (clubParSlug + clubParDefaut) ; le reste en deps explicites :
//   app.use(require('./routes/pages')({ ACCENT_PLATEFORME_226, clubDepuisHote20, decoderPng17q, encoderPng17q, iconeClub17o, manifestePlateforme226, plateformeIcone226, themeDuClub }));
const express = require('express');
const { clubParSlug, clubParDefaut } = require('../db');

module.exports = function pagesRoutes315({ ACCENT_PLATEFORME_226, clubDepuisHote20, decoderPng17q, encoderPng17q, iconeClub17o, manifestePlateforme226, plateformeIcone226, themeDuClub }) {
  const router = express.Router();

  router.get('/manifest-plateforme.webmanifest', (req, res) => { // 226: chemin dédié hub (Safari/iOS retire la query des liens d installation)
    res.setHeader('Content-Type', 'application/manifest+json');
    res.setHeader('Cache-Control', 'no-store');
    res.send(JSON.stringify(manifestePlateforme226()));
  });

  router.get('/manifest.webmanifest', (req, res) => {
    const slug17o = String(req.query.club || '').trim();
    const hostClub17o = clubDepuisHote20(req.headers.host); // 20. sous-domaine
    const club17o = slug17o ? (clubParSlug(slug17o) || clubParDefaut()) : hostClub17o; // 226: aucun club explicite (hub) -> manifeste PLATEFORME
    if (!club17o) { res.setHeader('Content-Type', 'application/manifest+json'); res.setHeader('Cache-Control', 'no-store'); res.send(JSON.stringify(manifestePlateforme226())); return; }
    const th17o = themeDuClub(club17o);
    const ic17o = iconeClub17o(club17o); // 17o: icône PNG du club, sinon icône générique de l app
    res.setHeader('Content-Type', 'application/manifest+json');
    res.setHeader('Cache-Control', 'no-store'); // fraîche au moment de l installation (changement de logo vite répercuté)
    res.send(JSON.stringify({
      name: club17o.nom + ' — Tournois',
      short_name: club17o.nom.slice(0, 12),
      description: th17o.description ? th17o.description.slice(0, 200) : 'Tournois de billard — tableaux, scores en direct, notifications',
      start_url: '/?club=' + encodeURIComponent(club17o.slug), // 20a: accueil = hub plateforme, chaque install (même le club par défaut) démarre sur SON club
      scope: '/',
      display: 'standalone',
      background_color: th17o.accent, // 17q: écran de lancement Android aux couleurs du club (Chrome compose le splash depuis le manifeste)
      theme_color: th17o.accent, // 17o: barre d état du téléphone aux couleurs du club
      icons: [
        { src: ic17o ? '/icone-' + encodeURIComponent(club17o.slug) + '.png' : '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' }, // 17t: chemin par club, jamais de query (iOS la retire)
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      ],
    }));
  });

  router.get('/manifest-:slug17t.webmanifest', (req, res) => {
    if (String(req.params.slug17t || '').trim() === 'plateforme') { res.setHeader('Content-Type', 'application/manifest+json'); res.setHeader('Cache-Control', 'no-store'); res.send(JSON.stringify(manifestePlateforme226())); return; } // 226: chemin plateforme
    const club17t = clubParSlug(String(req.params.slug17t || '').trim()) || clubParDefaut();
    const th17t = themeDuClub(club17t);
    const ic17t = iconeClub17o(club17t); // 17o: icône PNG du club, sinon icône générique de l app
    res.setHeader('Content-Type', 'application/manifest+json');
    res.setHeader('Cache-Control', 'no-store'); // fraîche au moment de l installation (changement de logo vite répercuté)
    res.send(JSON.stringify({
      name: club17t.nom + ' — Tournois',
      short_name: club17t.nom.slice(0, 12),
      description: th17t.description ? th17t.description.slice(0, 200) : 'Tournois de billard — tableaux, scores en direct, notifications',
      start_url: '/?club=' + encodeURIComponent(club17t.slug), // 20a: idem route ?club= : même le club par défaut démarre sur SON club
      scope: '/',
      display: 'standalone',
      background_color: th17t.accent, // 17q: écran de lancement Android aux couleurs du club (Chrome compose le splash depuis le manifeste)
      theme_color: th17t.accent, // 17o: barre d état du téléphone aux couleurs du club
      icons: [
        { src: ic17t ? '/icone-' + encodeURIComponent(club17t.slug) + '.png' : '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' }, // 17t: chemin par club, jamais de query (iOS la retire)
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      ],
    }));
  });

  router.get('/icone-:slug17t.png', (req, res) => {
    const cl274 = clubParSlug(String(req.params.slug17t || '').trim()); // 274: slug inconnu/inactif -> PAS de repli sur le club par défaut (sinon logo EBPC sur les notifs des autres clubs) -> générique
    const ic17t = cl274 ? iconeClub17o(cl274) : null;
    if (!ic17t) return res.redirect(302, '/icon-192.png'); // pas d icône -> générique de l app (jamais 204 : iOS et Android n aiment pas)
    res.setHeader('Content-Type', ic17t.type);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(ic17t.donnees);
  });

  router.get('/splash/:slug17t/:dim17t', (req, res) => {
    const dm17t = String(req.params.dim17t || '');
    const px17t = dm17t.endsWith('.png') ? dm17t.slice(0, -4).split('x') : [];
    const w17q = Number(px17t[0]), h17q = Number(px17t[1]);
    if (!Number.isInteger(w17q) || !Number.isInteger(h17q) || w17q < 320 || w17q > 3000 || h17q < 480 || h17q > 3500)
      return res.status(400).json({ error: 'Dimensions invalides (attendu : w entre 320 et 3000, h entre 480 et 3500)' });
    const slug17tP = String(req.params.slug17t || '').trim();
    const club17t = slug17tP === 'plateforme' ? null : (clubParSlug(slug17tP) || clubParDefaut()); // 226: slug 'plateforme' -> splash plateforme cuivre
    const th17q = club17t ? themeDuClub(club17t) : { accent: ACCENT_PLATEFORME_226 };
    const hexS17t = String(th17q.accent || '');
    const fond17q = (hexS17t.length === 7 && hexS17t[0] === '#') ? [parseInt(hexS17t.slice(1, 3), 16), parseInt(hexS17t.slice(3, 5), 16), parseInt(hexS17t.slice(5, 7), 16)] : [230, 59, 122];
    const ic17q = club17t ? iconeClub17o(club17t) : plateformeIcone226(); // 226
    const pngSrc17q = ic17q && ic17q.type === 'image/png' ? decoderPng17q(ic17q.donnees) : null; // JPEG : pas de décodeur -> fond seul
    const rgba17q = Buffer.alloc(w17q * h17q * 4);
    for (let i = 0; i < w17q * h17q; i++) { rgba17q[i * 4] = fond17q[0]; rgba17q[i * 4 + 1] = fond17q[1]; rgba17q[i * 4 + 2] = fond17q[2]; rgba17q[i * 4 + 3] = 255; }
    if (pngSrc17q) {
      const cible17q = Math.round(w17q * 0.45);
      const x017q = Math.round((w17q - cible17q) / 2), y017q = Math.round((h17q - cible17q) / 2);
      for (let dy17q = 0; dy17q < cible17q; dy17q++) for (let dx17q = 0; dx17q < cible17q; dx17q++) {
        const sx17q = Math.min(pngSrc17q.w - 1, Math.floor(dx17q * pngSrc17q.w / cible17q));
        const sy17q = Math.min(pngSrc17q.h - 1, Math.floor(dy17q * pngSrc17q.h / cible17q));
        const s17q = (sy17q * pngSrc17q.w + sx17q) * 4;
        const al17q = pngSrc17q.rgba[s17q + 3] / 255;
        const d17q = ((y017q + dy17q) * w17q + x017q + dx17q) * 4;
        rgba17q[d17q] = Math.round(pngSrc17q.rgba[s17q] * al17q + fond17q[0] * (1 - al17q));
        rgba17q[d17q + 1] = Math.round(pngSrc17q.rgba[s17q + 1] * al17q + fond17q[1] * (1 - al17q));
        rgba17q[d17q + 2] = Math.round(pngSrc17q.rgba[s17q + 2] * al17q + fond17q[2] * (1 - al17q));
      }
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(encoderPng17q(w17q, h17q, rgba17q));
  });

  return router;
};
