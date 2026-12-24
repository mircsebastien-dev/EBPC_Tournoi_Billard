// 307. Hub SSE de l'état du tournoi (/api/events) extrait de server.js — AUCUN changement fonctionnel.
// La factory retourne { router, broadcast, clients } : server.js monte le router à la place de
// l'ancien app.get('/api/events') et continue d'appeler broadcast(...) (majEtBroadcast) et
// d'itérer clients à l'arrêt propre (SIGTERM/SIGINT). Le sw exclut déjà /api/events (URL inchangée).
const express = require('express');

module.exports = function sseRoutes307() {
  const clients = new Set();
  function broadcast(event, data) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) {
      try { res.write(payload); } catch { clients.delete(res); }
    }
  }
  const router = express.Router();
  router.get('/api/events', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('event: hello\ndata: {}\n\n');
    clients.add(res);
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25000);
    req.on('close', () => { clearInterval(ping); clients.delete(res); });
  });
  return { router, broadcast, clients };
};
