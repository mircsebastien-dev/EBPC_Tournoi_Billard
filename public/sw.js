// Service worker PWA : reçoit les push et affiche la notification, clic -> ouvre le match
// 175 (ROADMAP 29): cache hors ligne. App shell en precache ; API GET en network-first avec repli sur le cache
// (puis 503 JSON {offline:true} si rien en cache) ; assets en cache-first avec revalidation. Le flux SSE
// /api/events et /sw.js lui-même ne sont JAMAIS interceptés. Les mutations (POST/PUT/DELETE) ne passent pas
// par le SW : elles sont mises en file côté client (common.js apiHorsLigne, X-HL-Id) et rejouées en ligne.
// 183: version de cache bumpée à chaque livraison front (sinon le cache-first sert l'ancien shell indéfiniment)
const SW_CACHE_175 = 'tpc-app-v279';
const SW_CACHE_API_175 = 'tpc-api-v279';
const SHELL_175 = ['/', '/index.html', '/match.html', '/tableau.html', '/tv.html', '/suivi.html', '/tournoi.html', '/joueur.html', '/joueurs.html', '/dispos.html', '/stats.html', '/classement.html', '/historique.html', '/leclub.html', '/aide.html', '/confidentialite.html', '/compte.html', '/parametres.html', '/connexion.html', '/inscription.html', '/oubli.html', '/reinit.html', '/amis.html', '/mes-matchs.html', '/defis.html', '/annuaire.html', '/agent.html', '/pronos.html', '/classement-pronos.html', '/quiz.html', '/clubs.html', '/embed.html', '/admin.html', '/admin-tournoi.html', '/admin-historique.html', '/admin-journal.html', '/admin-comptes.html', '/admin-data.html', '/admin-apparence.html', '/admin-actu.html', '/admin-aide.html', '/console.html', '/super-clubs.html', '/super-comptes.html', '/super-base.html', '/super-kpi.html', '/super-journal.html', '/common.js', '/admin-common.js', '/compte-vues.js', '/push-client.js', '/style.css', '/favicon.svg', '/favicon-plateforme.svg', '/logo-plateforme.svg', '/logo-plateforme-clair.svg', '/icon-plateforme-192.png', '/icon-plateforme-512.png', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/manifest.webmanifest', '/fonts/orbitron-latin.woff2', '/fonts/rajdhani-latin-700.woff2', '/fonts/audiowide-latin.woff2']; // 235: polices scoreboard en precache (hors ligne OK)
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SW_CACHE_175).then((c) => Promise.all(SHELL_175.map((u) => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== SW_CACHE_175 && k !== SW_CACHE_API_175).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return; // 175: les mutations vont au réseau (file d'attente client, 154)
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/api/events' || url.pathname.endsWith('/sse') || url.pathname === '/sw.js') return; // 262: TOUS les flux SSE (/api/events, /api/agent/sse, …) et le SW lui-même : jamais interceptés — un SW qui cache.put() un flux infini peut bloquer les events, ce qui figeait le panneau agent
  if (url.pathname.startsWith('/api/')) {
    e.respondWith((async () => {
      const cache = await caches.open(SW_CACHE_API_175);
      try {
        const res = await fetch(req);
        if (res && res.ok) { try { await cache.put(req, res.clone()); } catch {} }
        return res;
      } catch (err) {
        const hit = await cache.match(req);
        if (hit) return hit;
        return new Response(JSON.stringify({ error: 'Hors ligne', offline: true }), { status: 503, headers: { 'Content-Type': 'application/json' } });
      }
    })());
    return;
  }
  e.respondWith((async () => {
    const cache = await caches.open(SW_CACHE_175);
    if (req.mode === 'navigate') { // 229: pages HTML en network-first — JAMAIS de shell périmé servi quand en ligne (cause racine du « nullnull » persistant : vieux SW en cache-first)
      try {
        const res = await fetch(req);
        if (res && res.ok) { try { await cache.put(req, res.clone()); } catch {} }
        return res;
      } catch (err) {
        const hit = await cache.match(req);
        if (hit) return hit;
        const shell = await cache.match('/index.html');
        if (shell) return shell;
        return Response.error();
      }
    }
    const hit = await cache.match(req); // assets : cache-first + revalidation en fond
    if (hit) { fetch(req).then((res) => { if (res && res.ok) cache.put(req, res.clone()).catch(() => {}); }).catch(() => {}); return hit; }
    try {
      const res = await fetch(req);
      if (res && res.ok) { try { await cache.put(req, res.clone()); } catch {} }
      return res;
    } catch (err) {
      return Response.error();
    }
  })());
});

self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { title: 'The Pool Corner', body: e.data ? e.data.text() : '' }; }
  const title = data.title || 'The Pool Corner';
  const options = {
    body: data.body || '',
    icon: data.icon || '/icon-192.png', // 116: icône du club envoyée par le serveur dans le payload, repli icône générique
    badge: data.badge || '/icon-192.png',
    tag: data.tag || 'pcb',
    renotify: true,
    data: { url: data.url || '/' },
  };
  e.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  // URL absolue de la card du match (payload.url = /match.html?id=... ; 17s: + &club=<slug>)
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  // 17s: avec 2 apps installées du même site (une par club), le club du payload désigne la fenêtre
  // à naviguer : on ne navigue JAMAIS la fenêtre d un autre club (elle garde son contexte intact)
  const club17s = new URL(url).searchParams.get('club');
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // 322: ordre de navigation — fenêtre du MÊME club d'abord, puis fenêtre SANS club (hub/accueil : navigable),
    // JAMAIS une fenêtre d'un autre club (17s), puis openWindow(url) en dernier recours avant la home
    const memeClub322 = [], sansClub322 = [];
    for (const c of wins) {
      if (!c.url.startsWith(self.location.origin)) continue;
      let clubFenetre = null;
      try { clubFenetre = new URL(c.url).searchParams.get('club'); } catch (err) {}
      if (club17s && clubFenetre === club17s) memeClub322.push(c);
      else if (!club17s || !clubFenetre) sansClub322.push(c); // hub / accueil (pas de club)
    }
    for (const c of memeClub322.concat(sansClub322)) {
      try { if (c.navigate) await c.navigate(url); } catch (err) {}
      try { await c.focus(); } catch (err) {}
      return;
    }
    // sinon: ouvre une nouvelle fenêtre sur l URL du club (repli: accueil si openWindow échoue, ex. iOS)
    try { await self.clients.openWindow(url); }
    catch (err) { try { await self.clients.openWindow(self.location.origin + '/'); } catch (e2) {} }
  })());
});
