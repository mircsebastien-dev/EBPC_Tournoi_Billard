// 302. Routeur /api/agent extrait de server.js — AUCUN changement fonctionnel.
// Factory à dépendances explicites : server.js monte
//   app.use('/api/agent', require('./routes/agent')({ db, logAudit, logAuditReq, auteurAdmin, majEtBroadcast, estAdminSession, roleClubSession, verifierPinAdmin }));
// (mêmes URL, mêmes réponses, SSE identique, même position dans la chaîne de middlewares).
const express = require('express');
const agent240 = require('../agent');

module.exports = function agentRoutes302({ db, logAudit, logAuditReq, auteurAdmin, majEtBroadcast, estAdminSession, roleClubSession, verifierPinAdmin }) {
  const router = express.Router();

  function agentPeutAgir240(req) { // action agent = session admin (club d'origine ou super_admin) OU rôle club OU PIN valide (club/global)
    if (estAdminSession(req) && (req.compte.role === 'super_admin' || !req.club || req.compte.club_id === req.club.id)) return true;
    if (roleClubSession(req)) return true;
    return verifierPinAdmin(req, req.headers['x-admin-pin'] || (req.body && req.body.pin)).ok;
  }
  const agentRate240 = new Map(); // compteId -> [timestamps]
  const AGENT_RATE_MAX_250 = Math.max(1, Number(process.env.AGENT_RATE_MAX) || 10); // messages max par compte
  const AGENT_RATE_WINDOW_250 = Math.max(1000, Number(process.env.AGENT_RATE_WINDOW_MS) || 10 * 60 * 1000); // fenetre en ms
  // ---------- 260. Agent : SSE des messages + quota LLM mensuel par club ----------
  const clientsAgent260 = new Set();
  function broadcastAgent260(clubId) { for (const c of clientsAgent260) { if (c.clubId !== clubId) continue; try { c.res.write('event: agent\ndata: {"club":' + clubId + '}\n\n'); } catch {} } }
  function quotaAgent260(club) { // plafond mensuel de messages LLM du club (défaut 5000 ; 0 = illimité ; env AGENT_QUOTA_MSGS ; override club via quotas_json.agent_msgs)
    let parClub = null;
    try { parClub = JSON.parse(club.quotas_json || '{}').agent_msgs; } catch {}
    const envMax = Number(process.env.AGENT_QUOTA_MSGS);
    const max = (parClub != null && Number.isFinite(Number(parClub))) ? Math.max(0, Math.floor(Number(parClub)))
      : (Number.isFinite(envMax) && envMax >= 0 ? Math.floor(envMax) : 5000);
    const mois = new Date().toISOString().slice(0, 7); // AAAA-MM (UTC)
    const u = db.prepare('SELECT msgs, tokens FROM agent_usage WHERE club_id = ? AND mois = ?').get(club.id, mois) || { msgs: 0, tokens: 0 };
    return { max, mois, msgs: u.msgs || 0, tokens: u.tokens || 0 };
  }
  function bumpAgentUsage260(clubId, tokens) { // +1 message consommé ce mois-ci (+ tokens si connus)
    const mois = new Date().toISOString().slice(0, 7);
    const tk = Math.max(0, Math.floor(Number(tokens) || 0));
    db.prepare(`INSERT INTO agent_usage (club_id, mois, msgs, tokens) VALUES (?, ?, 1, ?)
      ON CONFLICT(club_id, mois) DO UPDATE SET msgs = msgs + 1, tokens = tokens + ?`).run(clubId, mois, tk, tk);
  }
  router.post('/message', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Compte requis pour parler à l’agent' });
    const q260 = quotaAgent260(req.club); // 260: quota LLM mensuel du club
    if (q260.max > 0 && q260.msgs >= q260.max) { logAuditReq(req, 'agent_quota_260', `club ${req.club.id}`, { mois: q260.mois, msgs: q260.msgs, max: q260.max }, null); return res.status(429).json({ error: `Quota LLM du club atteint pour ${q260.mois} (${q260.msgs}/${q260.max} messages) — attends le mois prochain ou relève le plafond (AGENT_QUOTA_MSGS / quotas_json.agent_msgs)`, quota: q260 }); }
    const maintenant = Date.now();
    const file = (agentRate240.get(req.compte.id) || []).filter(ts => maintenant - ts < AGENT_RATE_WINDOW_250);
    if (file.length >= AGENT_RATE_MAX_250) return res.status(429).json({ error: 'Trop de messages à l’agent, réessaie dans 10 min' });
    file.push(maintenant);
    agentRate240.set(req.compte.id, file);
    if (agentRate240.size > 5000) agentRate240.clear();
    const contenu = String((req.body && req.body.contenu) || '').trim().slice(0, 1000);
    if (!contenu) return res.status(400).json({ error: 'Message vide' });
    const info = db.prepare('INSERT INTO agent_msg (club_id, compte_id, role, contenu) VALUES (?, ?, ?, ?)').run(req.club.id, req.compte.id, 'user', contenu);
    bumpAgentUsage260(req.club.id, 0); // 260: +1 message consommé ce mois-ci
    broadcastAgent260(req.club.id); // 260: SSE
    const msgId = Number(info.lastInsertRowid);
    res.status(202).json({ ok: true, id: msgId });
    agent240.runAgent240({ club: req.club, compte: req.compte, msgId, onChange: () => { majEtBroadcast(); broadcastAgent260(req.club.id); } }).catch((e) => { // 260: SSE agent
      console.error('[AGENT]', e.message);
      agent240.insererMsgAssistant240(req.club.id, '⚠ Agent indisponible : ' + (e.message || 'erreur'));
      majEtBroadcast();
    });
  });
  router.get('/usage', (req, res) => { // 260: quota LLM consommé du club (mois courant) + provider/modèle (sans la clé)
    if (!req.compte) return res.status(401).json({ error: 'Compte requis' });
    const conf = agent240.llmConfig240();
    res.json({ ...quotaAgent260(req.club), provider: conf.provider, model: conf.model });
  });
  router.get('/sse', (req, res) => { // 260: SSE des nouveaux messages agent du club (remplace le polling)
    if (!req.compte) return res.status(401).json({ error: 'Compte requis' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('event: hello\ndata: {}\n\n');
    const entry = { res, clubId: req.club.id };
    clientsAgent260.add(entry);
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25000);
    req.on('close', () => { clearInterval(ping); clientsAgent260.delete(entry); });
  });
  router.get('/messages', (req, res) => {
    if (!req.compte) return res.status(401).json({ error: 'Compte requis' });
    const since = Number(req.query.since) || 0;
    const rows = db.prepare(`SELECT m.*, c.pseudo AS auteur_pseudo FROM agent_msg m LEFT JOIN compte c ON c.id = m.compte_id
      WHERE m.club_id = ? AND m.id > ? ORDER BY m.id LIMIT 100`).all(req.club.id, since);
    res.json({ messages: rows.map(r => ({
      id: r.id, role: r.role, contenu: r.contenu,
      props: (() => { try { return JSON.parse(r.props_json || '[]'); } catch (e) { return []; } })(),
      auteur: r.role === 'assistant' ? '🤖 Assistant' : (r.auteur_pseudo || 'compte #' + r.compte_id),
      created_at: r.created_at,
    })) });
  });
  router.post('/exec', (req, res) => { // exécute UNE proposition cliquée — admin du club requis, audité, la prop passe à fait=true
    if (!req.compte) return res.status(401).json({ error: 'Compte requis' });
    if (!agentPeutAgir240(req)) return res.status(403).json({ error: 'Admin du club requis pour exécuter une action de l’agent' });
    try {
      const out = agent240.execProposition240({ club: req.club, compte: req.compte, msgId: Number(req.body.msg_id), index: Number(req.body.index), auteur: auteurAdmin(req), onChange: () => { majEtBroadcast(); broadcastAgent260(req.club.id); } }); // 260: SSE
      agent240.runApresExec328({ club: req.club, compte: req.compte, onChange: () => { majEtBroadcast(); broadcastAgent260(req.club.id); } }, out.proposition.label || out.proposition.tool, String(out.message.contenu || '')).catch((e) => { console.error('[AGENT]', e.message); try { agent240.insererMsgAssistant240(req.club.id, '⚠️ Suite non proposée : ' + (e.message || 'erreur')); majEtBroadcast(); broadcastAgent260(req.club.id); } catch (e2) {} }); // 328: l'agent re-propose la suite en props cliquables après chaque exec
      res.json(out);
    } catch (e) {
      if (e.status !== 409) { try { agent240.insererMsgAssistant240(req.club.id, '⚠️ Proposition non exécutée : ' + (e.message || 'erreur') + ' — reformule ta demande.'); majEtBroadcast(); } catch (e2) {} } // 249: le LLM voit l'échec au prochain tour et peut re-proposer
      res.status(e.status || 500).json({ error: e.message || 'Erreur agent' });
    }
  });
  router.delete('/messages', (req, res) => { // 246: vider la conversation de l'agent du club (admin requis, auditée) pour en redémarrer une autre
    if (!req.compte) return res.status(401).json({ error: 'Compte requis' });
    if (!agentPeutAgir240(req)) return res.status(403).json({ error: 'Admin du club requis pour vider la conversation' });
    const info = db.prepare('DELETE FROM agent_msg WHERE club_id = ?').run(req.club.id);
    logAudit('agent_conversation_effacee', 'conversation agent', null, { supprimes: info.changes }, req.club.id, auteurAdmin(req));
    majEtBroadcast();
    broadcastAgent260(req.club.id); // 260: SSE
    res.json({ ok: true, supprimes: info.changes });
  });

  return router;
};
