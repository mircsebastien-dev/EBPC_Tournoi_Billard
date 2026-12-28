// 240 — Agent LLM du club (chatbot admin, ROADMAP « chatbot assistance admins club »)
// - provider abstrait par env : LLM_PROVIDER=mistral|groq|openrouter|ollama|gemini|stub|off
//   (clé via LLM_API_KEY ou MISTRAL_API_KEY/GROQ_API_KEY/OPENROUTER_API_KEY/GEMINI_API_KEY ; LLM_MODEL sinon défaut par provider)
// - stub = déterministe, AUCUN réseau -> utilisé en CI (LLM_PROVIDER=stub dans tests.yml)
// - tools en deux familles : lecture (exécutés dans la boucle) et action (JAMAIS exécutés seuls :
//   proposés en « propositions cliquables » ; exécutés via POST /api/agent/exec après clic admin, audités)
const crypto = require('crypto');
const { db, logAudit, quotasClub } = require('./db');
const M = require('./matchs');
const bracket = require('./bracket');

function err240(status, message) { const e = new Error(message); e.status = status; return e; }

function parseArgs240(raw) { // 242: parse robuste des arguments de tool_call — les LLM entourent parfois le JSON de texte ou de balises ```json
  if (raw == null) return { args: {}, ok: true };
  if (typeof raw === 'object') return { args: raw, ok: true };
  let s = String(raw).trim();
  if (!s) return { args: {}, ok: true };
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  try { const v = JSON.parse(s); return { args: (v && typeof v === 'object') ? v : {}, ok: true }; } catch (e) {}
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) { try { const v = JSON.parse(s.slice(a, b + 1)); return { args: (v && typeof v === 'object') ? v : {}, ok: true }; } catch (e) {} }
  return { args: {}, ok: false };
}

// ---------- provider LLM (OpenAI-compatible chat/completions + tools) ----------
const PROVIDERS_240 = {
  mistral: { base: 'https://api.mistral.ai/v1', model: 'mistral-small-latest', keyEnv: ['LLM_API_KEY', 'MISTRAL_API_KEY'] },
  groq: { base: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', keyEnv: ['LLM_API_KEY', 'GROQ_API_KEY'] },
  openrouter: { base: 'https://openrouter.ai/api/v1', model: 'mistralai/mistral-small-3.1-24b-instruct:free', keyEnv: ['LLM_API_KEY', 'OPENROUTER_API_KEY'] },
  gemini: { base: 'https://generativelanguage.googleapis.com/v1beta/openai/', model: 'gemini-3.8-flash', keyEnv: ['LLM_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY'] },
  ollama: { base: (process.env.OLLAMA_BASE || 'http://localhost:11434') + '/v1', model: 'mistral-small', keyEnv: [] },
};
function llmConfig240() {
  const provider = String(process.env.LLM_PROVIDER || 'mistral').trim().toLowerCase();
  const conf = PROVIDERS_240[provider] || PROVIDERS_240.mistral;
  const key = (process.env.LLM_API_KEY || conf.keyEnv.map(e => process.env[e]).find(Boolean) || '').trim();
  return { provider, base: conf.base, model: String(process.env.LLM_MODEL || conf.model).trim(), key };
}
async function callLLM240(messages, tools, ctx) { // 248: ctx transmis au stub (club courant)
  const { provider, base, model, key } = llmConfig240();
  if (provider === 'off') throw err240(503, 'LLM désactivé sur ce serveur (LLM_PROVIDER=off)');
  if (provider === 'stub') return callStub240(messages, ctx); // 248
  if (!key) throw err240(503, 'Clé LLM absente (LLM_API_KEY / ' + provider + ') — agent indisponible');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch(base + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
      body: JSON.stringify({ model, messages, tools, tool_choice: 'auto', temperature: 0.2, max_tokens: 1200 }),
      signal: ctl.signal,
    });
    clearTimeout(timer);
    if (r.status === 402) throw err240(503, 'Crédits LLM insuffisants (' + provider + ' / ' + model + ', HTTP 402) — active la facturation prépayée ou passe sur un provider gratuit (Groq, OpenRouter :free, Gemini), voir docs/GUIDE_LLM.md'); // 244
    if (r.status === 429) throw err240(503, 'Limite de débit LLM atteinte (' + provider + ' / ' + model + ', HTTP 429) — réessaie dans quelques secondes'); // 244
    if (!r.ok) { const t = await r.text().catch(() => ''); throw err240(502, 'LLM indisponible (HTTP ' + r.status + ') ' + t.slice(0, 120)); }
    let j; try { j = await r.json(); } catch (e) { throw err240(502, 'Réponse LLM non JSON (HTTP ' + r.status + ')'); } // 242
    const msg = j && j.choices && j.choices[0] && j.choices[0].message;
    if (!msg) throw err240(502, 'Réponse LLM illisible');
    return { content: msg.content || '', tool_calls: msg.tool_calls || null, usage: (j.usage && Number.isFinite(j.usage.prompt_tokens)) ? (j.usage.prompt_tokens || 0) + (j.usage.completion_tokens || 0) : 0 }; // 260: tokens consommés
  } catch (e) {
    clearTimeout(timer);
    if (e.status) throw e;
    throw err240(502, 'LLM injoignable (' + (e.message || 'réseau') + ')');
  }
}

// ---------- stub déterministe (CI) ----------
function matchStub240(ref) { // 245: résout id numérique ou code (wb1-002) — stub global (test/CI, sans scoping club)
  const brut = String(ref || '').trim().replace(/^#/, '');
  if (/^\d+$/.test(brut)) return M.matchById(Number(brut));
  const cm = brut.match(/^([a-z]+)(\d+)-0*(\d+)$/i);
  if (cm) return db.prepare('SELECT * FROM match WHERE UPPER(bracket) = ? AND tour = ? AND position = ? ORDER BY id DESC LIMIT 1').get(cm[1].toUpperCase(), Number(cm[2]), Number(cm[3]));
  return null;
}
function dateDans272(jours) { // 272: date réelle à 20:00 locale (aujourd’hui si 20h pas encore passé, sinon jour suivant)
  const d = new Date(); d.setHours(20, 0, 0, 0); d.setDate(d.getDate() + jours);
  if (jours === 0 && d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} 20:00`;
}

function tableMd281(content) { // 281: résultat d'outil JSON (liste d'objets) -> tableau Markdown pour le stub
  try {
    const d = JSON.parse(String(content));
    let rows = null, titre = '';
    if (Array.isArray(d)) rows = d;
    else if (d && Array.isArray(d.matchs_liste)) { rows = d.matchs_liste; if (d.tournoi) titre = `Tournoi « ${d.tournoi.nom} » (${d.inscrits} inscrits, ${d.payes} payés) :\n\n`; }
    if (!rows || !rows.length) return null;
    const keys = [...new Set(rows.flatMap(r => Object.keys(r)))];
    const head = '| ' + keys.join(' | ') + ' |';
    const sep = '| ' + keys.map(() => '---').join(' | ') + ' |';
    const body = rows.map(r => '| ' + keys.map(k => String(r[k] == null ? '' : r[k])).join(' | ') + ' |').join('\n');
    return titre + head + '\n' + sep + '\n' + body;
  } catch (e) { return null; }
}

function callStub240(messages, ctx) { // 248: ctx.club = club courant
  const last = [...messages].reverse().find(m => m.role === 'user');
  const raw = String((last && last.content) || '');
  const txt = raw.toLowerCase();
  const lastTool = [...messages].reverse().find(m => m.role === 'tool');
  // 329: correction SANS match désigné (ou relance 328 "propose la suite" après une correction) :
  // après lire_etat, renvoyer le tableau + UNE proposition cliquable par match (inverser le vainqueur, motif renseigné)
  const mm329 = txt.match(/match\s*#?\s*((?:wb|lb|f)\d+-\d{3}|\d{1,6})/i); // 335: une ref de match = code (wb1-002) ou id numérique — « match en cours » ne capture plus rien
  if (lastTool && String(lastTool.content || '') && !/^PROPOSITION/.test(String(lastTool.content)) && /(corrig|modif|sais[ie]|score|propose la suite)/.test(txt) && (!mm329 || /propose la suite/i.test(txt))) {
    try {
      const etat329 = JSON.parse(lastTool.content);
      // 329 + 333 : UNIQUEMENT les matchs EN COURS sont proposés ici (terminé/forfait corrigeables uniquement via clic explicite sur le code, branche 330) ; byes exclus (j1/j2 renseignés)
      const matchs329 = (etat329.matchs_liste || []).filter(m => m.etat === 'en_cours' && m.j1 && m.j2).slice(0, 4);
      if (matchs329.length) {
        const calls329 = matchs329.map(m => {
          const sc = String(m.score || '0-0').split('-').map(Number);
          return { id: 'stub329-' + m.code, type: 'function', function: { name: 'corriger_match', arguments: JSON.stringify({ match_id: m.code, score1: sc[0] || 0, score2: sc[1] || 0, inverser: true, motif: 'inversion du vainqueur (clic admin)' }) } };
        });
        const tab329 = tableMd281(JSON.stringify({ matchs_liste: matchs329.map(m => ({ code: m.code, score: m.score, j1: m.j1, j2: m.j2 })) })); // 334: tableau UNIQUEMENT sur les matchs filtrés (en cours, vrais joueurs) — jamais terminés/prêts/byes
        return { content: 'Voici les matchs en cours :\n\n' + (tab329 || String(lastTool.content).slice(0, 800)) + '\n\nClique sur une correction (rien à saisir) :', tool_calls: calls329 };
      }
    } catch (e) {}
  }
 // 250: après un outil de LECTURE, le stub répond avec le résultat (sinon la boucle ré-appelle l'outil en boucle)
  if (lastTool && String(lastTool.content || '').length && !/^PROPOSITION/.test(String(lastTool.content))) { const tbl281 = tableMd281(lastTool.content); return { content: tbl281 ? 'Voici le résultat :\n\n' + tbl281 : 'Voici le résultat : ' + String(lastTool.content).slice(0, 900), tool_calls: null }; } // 281: liste JSON -> tableau Markdown
  const call = (name, args) => ({ content: '', tool_calls: [{ id: 'stub-' + name, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
  if (/propose la suite/i.test(txt)) { // 328: relance après exec -> étape suivante selon l'action exécutée
    if (/cr[eé]er le tournoi|cr[eé]e?r?\s+(un\s+)?tournoi/i.test(raw)) return call('faire_tirage', {}); // après création d'un tournoi -> proposer le tirage
    if (/corriger le match|forfait|rouvrir|suspendre/i.test(raw)) return call('lire_etat', {}); // 329: après une correction -> relire l'état pour enchaîner les chips restantes
    return { content: '✅ Action exécutée. Tu peux continuer en langage naturel, ou cliquer sur une proposition.', tool_calls: null };
  }
  if (/dispo/.test(txt)) return call('lire_dispos', {}); // 260
  if (/actus?|news/.test(txt)) { // 260
    if (/publie|ajoute|cr[ée]e?r? une actu/.test(txt)) {
      const a = raw.match(/«\s*([^»]+)\s*»/) || raw.match(/actu\s+(.+)/i);
      return call('publier_actu', { texte: a ? a[1].trim().slice(0, 500) : '' });
    }
    return call('lire_actus', {});
  }
  if (/r[eé]cap|r[eé]sum|dernier tour/.test(txt) && /tour|actu|publi/.test(txt)) return call('recap_tour', {}); // 276: « récap du tour » -> actu auto
  if (/termin(e|er)/.test(txt) && /tournoi/.test(txt)) { const c260 = txt.match(/champion\s*#?(\d+)/); const t270 = txt.match(/tournoi\s*#?(\d+)/); const a270 = {}; if (t270) a270.tournoi_id = Number(t270[1]); if (c260) a270.champion_id = Number(c260[1]); return call('terminer_tournoi', a270); } // 260 + 270: tournoi_id UNIQUEMENT si explicitement cité (sinon l'actif)
  if (/cr[ée]e?r?\s+(un\s+)?tournoi/.test(txt) || /nouveau tournoi/.test(txt)) {
    const t = txt.match(/(\d+)\s*joueurs?/);
    const nom = raw.match(/«\s*([^»]+)\s*»/) || raw.match(/"\s*([^"]+)\s*"/) || txt.match(/tournoi\s+([a-z0-9\- ]{3,40})/);
    let nomV = nom ? nom[1].trim() : '';
    if (/^(aujourd|demain|ce soir|ce midi)/i.test(nomV)) nomV = ''; // 272: un mot de date n'est pas un nom de tournoi
    let dh272 = null; // 272: date relative -> date réelle AAAA-MM-JJ 20:00 (jamais devinée, jamais passée)
    if (/aujourd['’]hui|ce soir/i.test(txt)) dh272 = dateDans272(0);
    else if (/demain/i.test(txt)) dh272 = dateDans272(1);
    else {
      const jj = txt.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
      const iso = txt.match(/(\d{4}-\d{2}-\d{2})/);
      if (jj) { const d0 = new Date(); let y = jj[3] ? Number(jj[3]) : d0.getFullYear(); if (y < 100) y += 2000; dh272 = y + '-' + String(jj[2]).padStart(2, '0') + '-' + String(jj[1]).padStart(2, '0') + ' 20:00'; }
      else if (iso) dh272 = iso[1] + ' 20:00';
    }
    const a272 = { nom: nomV, regle: /ultimate/.test(txt) ? 'ultimate' : 'blackball', taille: t ? Number(t[1]) : 16, format: /double/.test(txt) ? 'double' : 'simple', nb_tables: 8 };
    if (dh272) a272.date_heure = dh272;
    return call('creer_tournoi', a272);
  }
  if (/tirage/.test(txt)) return call('faire_tirage', {});
  if (/d[eé]sinscri|supprime(r)? le joueur|retire le joueur|enl[eè]ve le joueur/.test(txt)) { const p261d = raw.match(/(?:joueur|par)\s+([A-Za-z0-9_\-.]{2,30})/i) || raw.match(/\b([A-Za-z][A-Za-z0-9_\-.]{2,30})\s*$/); return call('desinscrire_joueur', { joueur: p261d ? p261d[1] : '' }); } // 261: AVANT /inscri/ (« désinscris » contient « inscris »)
  if (/liste.*joueurs|joueurs du tournoi|voir les joueurs/.test(txt)) return call('lire_joueurs', {}); // 281: « liste des joueurs » -> lire_joueurs (AVANT /inscri[st]/ : « inscrits » contient « inscri »)
  if (/inscri[st]/.test(txt)) { const p = raw.match(/inscri[st].{0,20}?([A-Za-z0-9_\-.]{2,30})/); return call('inscrire_joueur', { pseudo: p ? p[1] : '' }); } // 252: extraction depuis raw -> casse conservée
  if (/d[eé]tail|tous les matchs|liste des matchs/.test(txt)) return call('lire_etat', {}); // 252
  if (/cherche|matchs? (de|du|d'un) /.test(txt)) { // 250 + 252: extraction depuis raw (casse conservée)
    const p = raw.match(/joueur\s+([A-Za-z0-9_\-.]{2,30})/i) || raw.match(/\bde\s+([A-Za-z0-9_\-.]{2,30})/i) || raw.match(/d'un\s+([A-Za-z0-9_\-.]{2,30})/i);
    if (/matchs? (de|du|d'un) /.test(txt)) return call('lire_matchs_joueur', { pseudo: p ? p[1] : '' }); // 250
    return call('lire_joueurs', { pseudo: p ? p[1] : '' }); // 252: « cherche le joueur X » -> lire_joueurs avec filtre pseudo
  }
  const mm = txt.match(/match\s*#?\s*((?:wb|lb|f)\d+-\d{3}|\d{1,6})/i); // 245 + 335: id (12) ou code affiché (wb1-002) — « match en cours » ne capture plus rien
  // 261: saisie live + gestion joueurs avancée
  const mmRef261 = mm ? (/^\d+$/.test(mm[1]) ? Number(mm[1]) : mm[1]) : null;
  if (/(modif|corrig|sais[ie]|score)/.test(txt) && !mm) return call('lire_etat', {}); // 282: « modifier le score » sans match désigné -> lire_etat : la réponse liste les matchs en tableau pour choisir le code (wb1-002)
  const joueurDeMatchStub261 = (txtRaw, m) => { if (!m) return ''; for (const jid of [m.joueur1_id, m.joueur2_id]) { if (jid == null) continue; const p = (M.pseudo(jid) || ''); if (p && txtRaw.toLowerCase().includes(p.toLowerCase())) return String(jid); } const hid = txtRaw.match(/#(\d+)/); return hid ? hid[1] : ''; };
  if (/remplac/.test(txt)) { const a = raw.match(/remplac\w*\s+([A-Za-z0-9_\-.]{2,30})\s+par\s+([A-Za-z0-9_\-.]{2,30})/i); return call('remplacer_joueur', { joueur: a ? a[1] : '', nouveau_pseudo: a ? a[2] : '' }); }
  if (/renomm/.test(txt)) { const a = raw.match(/renomm\w*\s+([A-Za-z0-9_\-.]{2,30})\s+(?:en|vers)\s+([A-Za-z0-9_\-.]{2,30})/i); return call('renommer_joueur', { joueur: a ? a[1] : '', nouveau_pseudo: a ? a[2] : '' }); }
  if (/(paye|payé|paiement|statut)/.test(txt) && !/match/.test(txt)) { const p = raw.match(/joueur\s+([A-Za-z0-9_\-.]{2,30})/i) || raw.match(/\b(?:de|du)\s+([A-Za-z0-9_\-.]{2,30})/i) || raw.match(/^([A-Za-z0-9_\-.]{2,30})\s+(?:est\s+)?(?:paye|payé|en attente|inscrit|absent)/i); return call('statut_joueur', { joueur: p ? p[1] : '', statut: /paye|payé/.test(txt) ? 'paye' : (/inscrit/.test(txt) ? 'inscrit' : (/absent/.test(txt) ? 'absent' : 'en_attente')) }); }
  if (/bande/.test(txt) && mm) { const m = matchStub240(mm[1]); return call('saisir_bande', { match_id: mmRef261, joueur: joueurDeMatchStub261(raw, m) }); }
  if (/retir|enl[eè]ve une manche|annule une manche/.test(txt) && mm) { const m = matchStub240(mm[1]); return call('retirer_manche', { match_id: mmRef261, joueur: joueurDeMatchStub261(raw, m) }); }
  if (/run\s?out|casse ferme|reprise ferme/.test(txt) && mm) { const m = matchStub240(mm[1]); return call('saisir_runout', { match_id: mmRef261, joueur: joueurDeMatchStub261(raw, m), kind: /casse/.test(txt) && !/reprise/.test(txt) ? 'casse' : 'reprise' }); }
  if (/manche/.test(txt) && mm) { const m = matchStub240(mm[1]); return call('saisir_manche', { match_id: mmRef261, joueur: joueurDeMatchStub261(raw, m) }); }

  if (/corrig/.test(txt) && mm) {
    const sc = txt.slice(txt.indexOf(mm[0])).match(/(\d+)\s*[-–]\s*(\d+)/); // 245: score lu APRÈS la réf du match (sinon « wb1-002 » fausse le score)
    const mo = txt.match(/motif\s+["«]?\s*([^"»]+)/);
    const m = matchStub240(mm[1]); // 245
    const scApres330 = txt.slice(txt.indexOf(mm[0]) + mm[0].length).match(/(\d+)\s*[-\u2013]\s*(\d+)/); // 330: score lu APRÈS le code (sinon le code wb3-001 donne « 3-001 »)
    if (!scApres330 && !/invers/.test(txt) && m) { // 330: code cliqué sans score -> chips d'action (inverser avec le score ACTUEL + forfait de chaque joueur), jamais de reset 0-0
      const calls330 = [{ id: 'stub330-inv', type: 'function', function: { name: 'corriger_match', arguments: JSON.stringify({ match_id: mmRef261, score1: m.score1, score2: m.score2, manches: m.manches, inverser: true, motif: 'inversion du vainqueur (clic admin)' }) } }];
      for (const jid of [m.joueur1_id, m.joueur2_id]) if (jid != null) calls330.push({ id: 'stub330-f' + jid, type: 'function', function: { name: 'forfait_match', arguments: JSON.stringify({ match_id: mmRef261, joueur: M.pseudo(jid) }) } });
      calls330.push({ id: 'stub331-saisie', type: 'function', function: { name: 'corriger_match', arguments: JSON.stringify({ match_id: mmRef261, saisie: true }) } }); // 331: chip « modifier le score » -> pré-remplit l'input côté front (jamais exécutée)
      return { content: `Match ${mm[1]} : ${m.score1}-${m.score2}, ${m.etat}${m.gagnant_id ? ', gagnant ' + (M.pseudo(m.gagnant_id) || m.gagnant_id) : ''} — choisis une action (rien à saisir) :`, tool_calls: calls330 };
    }
    const args = { match_id: /^\d+$/.test(mm[1]) ? Number(mm[1]) : mm[1], score1: sc ? Number(sc[1]) : 0, score2: sc ? Number(sc[2]) : 0, motif: mo ? mo[1].trim() : '' }; // 245
    if (m) { args.manches = m.manches; if (/invers/.test(txt)) { args.inverser = true; args.gagnant_id = (m.gagnant_id === m.joueur1_id ? m.joueur2_id : m.joueur1_id); } } // 249
    return call('corriger_match', args);
  }
  if (/(forfait|abandon)/.test(txt) && mm) { const m = matchStub240(mm[1]); const fj263 = joueurDeMatchStub261(raw, m); return call('forfait_match', { match_id: /^\d+$/.test(mm[1]) ? Number(mm[1]) : mm[1], joueur: fj263 || (m ? String(m.joueur2_id || m.joueur1_id) : '') }); } // 245 + 263: joueur = pseudo/#id réellement cité (jamais un id inventé)
  if (/rouvrir/.test(txt) && mm) return call('rouvrir_match', { match_id: /^\d+$/.test(mm[1]) ? Number(mm[1]) : mm[1] }); // 245
  if (/suspendre/.test(txt) && mm) return call('suspendre_match', { match_id: /^\d+$/.test(mm[1]) ? Number(mm[1]) : mm[1] }); // 245
  if (/lancer/.test(txt) && mm) return call('lancer_match', { match_id: /^\d+$/.test(mm[1]) ? Number(mm[1]) : mm[1] }); // 245
  if (/en cours|pr[eê]ts? à lancer|quels matchs/.test(txt)) return call('lire_etat', {}); // 281: « matchs en cours » -> lire_etat (matchs_liste rendu en tableau)
  // lecture par défaut : résumé de l'état du club
  return { content: resumeClub240(ctx && ctx.club ? ctx.club.id : null), tool_calls: null }; // 248
}
function resumeClub240(clubId) { // 248: club courant passé par la boucle (avant: MIN(id) FROM club -> réponse du 1er club, faux « aucun tournoi actif » en multi-club)
  const cid = clubId || db.prepare('SELECT MIN(id) c FROM club').get().c;
  const t = db.prepare("SELECT * FROM tournoi WHERE club_id = ? AND statut IN ('inscription','en_cours') ORDER BY id DESC LIMIT 1").get(cid);
  if (!t) return 'Aucun tournoi actif pour le moment.';
  const nbJ = db.prepare('SELECT COUNT(*) c FROM joueur WHERE tournoi_id = ?').get(t.id).c;
  const nbP = db.prepare("SELECT COUNT(*) c FROM joueur WHERE tournoi_id = ? AND statut = 'paye'").get(t.id).c;
  const ms = db.prepare('SELECT etat, COUNT(*) c FROM match WHERE tournoi_id = ? GROUP BY etat').all(t.id);
  return `Tournoi #${t.id} « ${t.nom} » (${t.regle}, ${t.taille} joueurs max, statut ${t.statut}) : ${nbJ} inscrits (${nbP} payés), matchs ${ms.map(x => x.etat + '=' + x.c).join(', ') || 'aucun'}.`;
}

// ---------- contexte club ----------
function tournoiActifAgent240(clubId, tournoiId) {
  if (tournoiId != null) {
    const t = db.prepare('SELECT * FROM tournoi WHERE id = ? AND club_id = ?').get(Number(tournoiId), clubId);
    if (!t) { // 270: 404 enrichi avec l'id/nom du tournoi actif du club (évite que le LLM devine un id, ex. « terminer_tournoi {tournoi_id:1} »)
      const a270 = db.prepare("SELECT id, nom FROM tournoi WHERE club_id = ? AND statut IN ('en_cours','inscription') ORDER BY id DESC LIMIT 1").get(clubId);
      throw err240(404, 'Tournoi introuvable dans ce club' + (a270 ? ' — actif de ce club : #' + a270.id + ' « ' + a270.nom + ' » (omets tournoi_id pour viser l’actif)' : ''));
    }
    return t;
  }
  const t = db.prepare("SELECT * FROM tournoi WHERE club_id = ? AND statut = 'en_cours' ORDER BY id DESC LIMIT 1").get(clubId)
    || db.prepare("SELECT * FROM tournoi WHERE club_id = ? AND statut = 'inscription' ORDER BY id DESC LIMIT 1").get(clubId);
  if (!t) throw err240(404, 'Aucun tournoi actif dans ce club');
  return t;
}
function matchDuClubAgent240(clubId, ref) { // 245: accepte l'id numérique OU le code affiché (ex. wb1-002) ; tournoi actif préféré ; isolation club conservée
  const brut = String(ref == null ? '' : ref).trim().replace(/^#/, '');
  let m = null;
  if (/^\d+$/.test(brut)) {
    m = db.prepare('SELECT m.*, t.club_id AS t_club_id, t.statut AS t_statut, t.id AS tournoi_id2 FROM match m JOIN tournoi t ON t.id = m.tournoi_id WHERE m.id = ?').get(Number(brut));
    if (m && m.t_club_id !== clubId && m.t_statut !== 'amical') m = null;
  } else {
    const cm = brut.match(/^([a-z]+)(\d+)-0*(\d+)$/i);
    if (cm) m = db.prepare(`SELECT m.*, t.club_id AS t_club_id, t.statut AS t_statut, t.id AS tournoi_id2 FROM match m JOIN tournoi t ON t.id = m.tournoi_id
      WHERE t.club_id = ? AND UPPER(m.bracket) = ? AND m.tour = ? AND m.position = ?
      ORDER BY (t.statut = 'en_cours') DESC, (t.statut = 'inscription') DESC, t.id DESC, m.id LIMIT 1`).get(clubId, cm[1].toUpperCase(), Number(cm[2]), Number(cm[3]));
  }
  if (!m) throw err240(404, 'Match introuvable dans ce club — indique le code affiché (ex. wb1-002) ou l’id numérique');
  return m;
}
function distancesMap240(tournoiId) {
  const map = new Map();
  for (const r of db.prepare('SELECT round, manches FROM distance_round WHERE tournoi_id = ?').all(tournoiId)) map.set(r.round, r.manches);
  return map;
}
function cleanPseudo240(v) { return String(v || '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 40); }
// ---------- 261: helpers saisie live + gestion joueurs ----------
function joueurClubAgent261(clubId, ref) { // 261: joueur d’un tournoi DU CLUB, par id (#12) ou pseudo (insensible à la casse)
  const brut = String(ref == null ? '' : ref).trim();
  let j = null;
  if (/^\d+$/.test(brut)) j = db.prepare('SELECT j.* FROM joueur j JOIN tournoi t ON t.id = j.tournoi_id WHERE j.id = ? AND t.club_id = ?').get(Number(brut), clubId);
  else if (brut) j = db.prepare('SELECT j.* FROM joueur j JOIN tournoi t ON t.id = j.tournoi_id WHERE t.club_id = ? AND j.pseudo = ? COLLATE NOCASE ORDER BY j.id DESC LIMIT 1').get(clubId, brut);
  if (!j) throw err240(404, 'Joueur introuvable dans ce club — id (#12) ou pseudo attendu');
  return j;
}
function joueurDuMatchAgent261(m, ref) { // 261: joueur DU MATCH par id (#12) ou pseudo (partiel, insensible à la casse)
  const brut = String(ref == null ? '' : ref).trim();
  if (/^\d+$/.test(brut)) return Number(brut);
  const lp = brut.toLowerCase();
  for (const jid of [m.joueur1_id, m.joueur2_id]) {
    if (jid == null) continue;
    const p = (M.pseudo(jid) || '').toLowerCase();
    if (p && (p === lp || p.includes(lp))) return jid;
  }
  throw err240(400, 'Joueur « ' + brut + ' » introuvable dans ce match (' + (M.pseudo(m.joueur1_id) || 'blanc') + ' vs ' + (M.pseudo(m.joueur2_id) || 'blanc') + ')');
}
function tournoiDeJoueur261(j) { return db.prepare('SELECT * FROM tournoi WHERE id = ?').get(j.tournoi_id); }


// ---------- tools ----------
// action: true = JAMAIS exécuté dans la boucle -> proposition cliquable (exec via /api/agent/exec, admin requis)
const TOOLS240 = [
  { name: 'lire_etat', action: false, danger: false,
    description: 'Résumé du tournoi actif du club : statut, inscrits/payés, matchs par état, prochain match à lancer.',
    parameters: { type: 'object', properties: { tournoi_id: { type: 'number' } } },
    run(club, compte, args) {
      const t = tournoiActifAgent240(club.id, args.tournoi_id);
      const joueurs = db.prepare('SELECT id, pseudo, statut FROM joueur WHERE tournoi_id = ? ORDER BY id').all(t.id);
      const ms = db.prepare(`SELECT m.id, m.bracket, m.tour, m.position, m.etat, m.score1, m.score2, m.manches, m.table_id, m.joueur1_id, m.joueur2_id, j1.pseudo AS j1p, j2.pseudo AS j2p FROM match m LEFT JOIN joueur j1 ON j1.id = m.joueur1_id LEFT JOIN joueur j2 ON j2.id = m.joueur2_id WHERE m.tournoi_id = ? ORDER BY m.id`).all(t.id); // 252: pseudos joints
      const prochain = M.prochainMatchAuto(t.id);
      return JSON.stringify({
        tournoi: { id: t.id, nom: t.nom, regle: t.regle, taille: t.taille, format: t.format, statut: t.statut, date_heure: t.date_heure, lieu: t.lieu },
        inscrits: joueurs.length, payes: joueurs.filter(j => j.statut === 'paye').length,
        matchs: ms.reduce((a, m) => { a[m.etat] = (a[m.etat] || 0) + 1; return a; }, {}),
        matchs_liste: ms.slice(0, 30).map(m => ({ id: m.id, code: (m.bracket || '').toLowerCase() + m.tour + '-' + String(m.position).padStart(3, '0'), etat: m.etat, score: m.score1 + '-' + m.score2, j1: m.j1p || m.joueur1_id, j2: m.j2p || m.joueur2_id, table: m.table_id != null ? M.tableNumero(m.table_id) : null })), // 252: pseudos + NUMÉRO de table (pas l'id interne)
        prochain_match_id: prochain ? prochain.id : null,
      });
    } },
  { name: 'lire_joueurs', action: false, danger: false,
    description: 'Liste des joueurs inscrits au tournoi actif (id, pseudo, statut de paiement). Filtre par pseudo si fourni (partiel, insensible à la casse).',
    parameters: { type: 'object', properties: { pseudo: { type: 'string', description: 'pseudo partiel, insensible à la casse' }, tournoi_id: { type: 'number' } } },
    run(club, compte, args) {
      const t = tournoiActifAgent240(club.id, args.tournoi_id);
      const rows = db.prepare('SELECT id, pseudo, statut FROM joueur WHERE tournoi_id = ? ORDER BY id').all(t.id);
      const p = cleanPseudo240(args.pseudo); // 252: filtre pseudo insensible à la casse
      return JSON.stringify(p ? rows.filter(j => (j.pseudo || '').toLowerCase().includes(p.toLowerCase())) : rows);
    } },
  { name: 'lire_matchs_joueur', action: false, danger: false, // 250: chercher les matchs d'un joueur par pseudo (codes + pseudos, pas des ids)
    description: 'Liste les matchs du tournoi actif, avec code (wb1-002), etat, score et PSEUDOS des 2 joueurs. Filtre par pseudo si fourni.',
    parameters: { type: 'object', properties: { pseudo: { type: 'string', description: 'pseudo (partiel ok, insensible à la casse)' }, tournoi_id: { type: 'number' } } },
    run(club, compte, args) {
      const t = tournoiActifAgent240(club.id, args.tournoi_id);
      const p = cleanPseudo240(args.pseudo);
      let rows = db.prepare(`SELECT m.id, m.bracket, m.tour, m.position, m.etat, m.score1, m.score2, m.manches, m.table_id,
          j1.id AS j1_id, j1.pseudo AS j1p, j2.id AS j2_id, j2.pseudo AS j2p
        FROM match m LEFT JOIN joueur j1 ON j1.id = m.joueur1_id LEFT JOIN joueur j2 ON j2.id = m.joueur2_id
        WHERE m.tournoi_id = ? ORDER BY m.tour, m.position`).all(t.id);
      if (p) { const lp = p.toLowerCase(); rows = rows.filter(m => (m.j1p || '').toLowerCase().includes(lp) || (m.j2p || '').toLowerCase().includes(lp)); }
      return JSON.stringify(rows.map(m => ({ code: (m.bracket || '').toLowerCase() + m.tour + '-' + String(m.position).padStart(3, '0'), id: m.id, etat: m.etat, score: m.score1 + '-' + m.score2, j1: m.j1p, j2: m.j2p, table: m.table_id != null ? M.tableNumero(m.table_id) : null }))); // 252: NUMÉRO de table
    } },
  { name: 'lire_dispos', action: false, danger: false, // 260
    description: 'Liste les annonces « disponible pour jouer » non expirées du club (pseudo, créneau, message).',
    parameters: { type: 'object', properties: {} },
    run(club) {
      return JSON.stringify(db.prepare(`SELECT id, pseudo, message, debut, fin FROM disponibilite WHERE club_id = ? AND expire_at > datetime('now') ORDER BY debut LIMIT 20`).all(club.id));
    } },
  { name: 'lire_actus', action: false, danger: false, // 260
    description: 'Dernières actus (news) publiées par le club (texte, épinglée ou non).',
    parameters: { type: 'object', properties: {} },
    run(club) {
      return JSON.stringify(db.prepare('SELECT id, texte, epingle, created_at FROM actu WHERE club_id = ? ORDER BY id DESC LIMIT 10').all(club.id));
    } },
  { name: 'publier_actu', action: true, danger: false, // 260: action -> proposition cliquable
    description: 'Publie une actu (news) sur la page publique du club. Demande le texte si absent.',
    parameters: { type: 'object', properties: { texte: { type: 'string', description: 'texte de l’actu (500 car max)' }, epingle: { type: 'boolean', description: 'épingler en tête' } } },
    run(club, compte, args) {
      const texte = String(args.texte || '').trim().slice(0, 500);
      if (!texte) throw err240(400, 'texte requis');
      const r = db.prepare('INSERT INTO actu (club_id, texte, epingle) VALUES (?, ?, ?)').run(club.id, texte, args.epingle ? 1 : 0);
      logAudit('agent_action', `agent -> publier_actu club ${club.id}`, { texte: texte.slice(0, 80) }, { id: Number(r.lastInsertRowid), epingle: !!args.epingle }, club.id, compte ? compte.pseudo : null);
      return `Actu publiée (#${r.lastInsertRowid})${args.epingle ? ' 📌 épinglée' : ''} : ${texte.slice(0, 120)}`;
    } },
  { name: 'recap_tour', action: true, danger: false, // 276: actu auto récapitulative des derniers matchs terminés du tournoi actif
    description: 'Publie une actu récapitulative des derniers matchs terminés du tournoi actif (codes, scores, vainqueurs).',
    parameters: { type: 'object', properties: { tournoi_id: { type: 'number' } } },
    run(club, compte, args) {
      const t = tournoiActifAgent240(club.id, args.tournoi_id);
      const rows = db.prepare(`SELECT m.bracket, m.tour, m.position, m.score1, m.score2, m.etat, j1.pseudo p1, j2.pseudo p2,
        CASE WHEN m.gagnant_id = m.joueur1_id THEN j1.pseudo WHEN m.gagnant_id = m.joueur2_id THEN j2.pseudo ELSE NULL END AS gagnant
        FROM match m LEFT JOIN joueur j1 ON j1.id = m.joueur1_id LEFT JOIN joueur j2 ON j2.id = m.joueur2_id
        WHERE m.tournoi_id = ? AND m.etat IN ('termine','forfait') AND m.joueur1_id IS NOT NULL AND m.joueur2_id IS NOT NULL
        ORDER BY m.ended_at DESC, m.id DESC LIMIT 6`).all(t.id);
      if (!rows.length) throw err240(409, 'Aucun match terminé pour l’instant — attends la fin d’un tour');
      const code = (m) => `${m.bracket.toLowerCase()}${m.tour}-${String(m.position).padStart(3, '0')}`;
      const texte = '🏆 Récap — « ' + t.nom + ' » :\n\n| Match | Score | Vainqueur |\n|---|---|---|\n' + rows.map(m => `| ${code(m)} | ${m.p1} ${m.score1}-${m.score2} ${m.p2}${m.etat === 'forfait' ? ' (forfait)' : ''} | ${m.gagnant || '…'} |`).join('\n'); // 282: récap en tableau Markdown -> rendu <table> pro partout où les actus s'affichent
      const r = db.prepare('INSERT INTO actu (club_id, texte, epingle) VALUES (?, ?, 0)').run(club.id, texte);
      logAudit('agent_action', `agent -> recap_tour club ${club.id}`, { tournoi: t.id }, { actu: Number(r.lastInsertRowid) }, club.id, compte ? compte.pseudo : null);
      return `Actu récap publiée (#${r.lastInsertRowid}) :\n${texte.slice(0, 400)}`;
    } },
  { name: 'terminer_tournoi', action: true, danger: true, // 260: coupe nette (comme POST /api/admin/terminer), proposition cliquable
    description: 'Termine le tournoi ACTIF maintenant (omets tournoi_id) ou un tournoi désigné : matchs non décidés -> terminés, champion = champion_id si fourni. À n’utiliser que si l’admin le demande explicitement.',
    parameters: { type: 'object', properties: { tournoi_id: { type: 'number' },       champion_id: { description: 'champion désigné : id (#N) OU pseudo (optionnel)' } } }, // 263
    run(club, compte, args) {
      const t = tournoiActifAgent240(club.id, args.tournoi_id);
      if (!t || t.statut === 'termine') throw err240(409, 'Aucun tournoi actif à terminer');
      if (t.statut !== 'en_cours') throw err240(409, 'Le tournoi est encore en phase inscriptions — fais le tirage d’abord');
      const { couperTournoiNet } = require('./server'); // lazy : server.js a déjà chargé agent.js au démarrage
      let champ263 = null; // 263: champion par id #N ou par pseudo
      if (args.champion_id != null && args.champion_id !== '') champ263 = /^\d+$/.test(String(args.champion_id)) ? Number(args.champion_id) : joueurClubAgent261(club.id, args.champion_id).id;
      couperTournoiNet({ club, compte, superZone: false }, t, champ263, 'agent_terminer_tournoi_260');
      return `Tournoi #${t.id} « ${t.nom} » terminé${champ263 ? ' — champion désigné #' + champ263 : ''}.`;
    } },
  { name: 'creer_tournoi', action: true, danger: false,
    description: 'Crée un tournoi (inscriptions ouvertes). Demande taille/règle/format s’ils manquent.',
    parameters: { type: 'object', properties: {
      nom: { type: 'string', description: 'nom du tournoi (optionnel)' },
      regle: { type: 'string', enum: ['blackball', 'ultimate'] },
      taille: { type: 'number', enum: [16, 32, 64, 128], description: 'taille max du tableau' },
      format: { type: 'string', enum: ['simple', 'double'] },
      nb_tables: { type: 'number', description: 'nb de tables (défaut 8)' },
      dko_tours: { type: 'number', description: 'tours de loser bracket si format=double (1-3)' },
      date_heure: { type: 'string', description: 'AAAA-MM-JJ HH:MM (optionnel)' },
      lieu: { type: 'string', description: 'adresse/lieu (optionnel, défaut = adresse du club)' },
    }, required: ['taille'] },
    run(club, compte, args) {
      const regle = args.regle === 'ultimate' ? 'ultimate' : 'blackball';
      if (![16, 32, 64, 128].includes(Number(args.taille))) throw err240(400, 'taille invalide (16/32/64/128)');
      const taille = Number(args.taille);
      const format = args.format === 'double' ? 'double' : 'simple';
      const k = format === 'double' ? Math.min(3, Math.max(1, Number(args.dko_tours) || 1)) : 0;
      const nbTables = Math.max(1, Math.min(16, Math.floor(Number(args.nb_tables) || 8)));
      const nom = String(args.nom || '').trim().slice(0, 80) || ('Tournoi ' + club.nom);
      const q = quotasClub(club);
      if (q.tournois_actifs > 0) {
        const nA = db.prepare("SELECT COUNT(*) c FROM tournoi WHERE club_id = ? AND statut IN ('inscription','en_cours')").get(club.id).c;
        if (nA >= q.tournois_actifs) throw err240(409, `Quota de tournois actifs atteint (${q.tournois_actifs} max)`);
      }
      let dateH; // 272: date passée ou invalide REFUSÉE (fin du bug « aujourd’hui » -> 2024-06-14 inventé)
      if (typeof args.date_heure === 'string' && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(args.date_heure)) {
        const brut272 = args.date_heure.replace('T', ' ').slice(0, 16);
        const ts272 = Date.parse(brut272.replace(' ', 'T')); // heure locale, comme la saisie admin
        if (isNaN(ts272) || ts272 <= Date.now()) throw err240(400, 'date_heure invalide ou passée (' + brut272 + ') — attendu AAAA-MM-JJ HH:MM dans le futur, ex. aujourd’hui 20:00');
        dateH = brut272;
      } else dateH = bracket.prochainMardi20h();
      const lieu = String(args.lieu || '').trim().slice(0, 200);
      const info = db.prepare(`INSERT INTO tournoi (club_id, nom, regle, taille, format, dko_tours, tetes_de_serie, nb_tables, ajustement_auto, seuil_distance, distance_speciale, date_heure, lieu, zone_tables, consolante_tours, evenement, categorie, rating_officiel, rating_min, validation_requise, statut)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?, 1, 'jamais', 3, ?, ?, NULL, 0, '', '', 1, 0, 0, 'inscription')`)
        .run(club.id, nom, regle, taille, format, k, nbTables, dateH, lieu || null);
      const t = db.prepare('SELECT * FROM tournoi WHERE id = ?').get(Number(info.lastInsertRowid));
      for (let i = 1; i <= t.nb_tables; i++) db.prepare('INSERT INTO table_billard (tournoi_id, numero) VALUES (?, ?)').run(t.id, i);
      const rounds = bracket.listeRounds(t.taille, t.format, t.dko_tours);
      const def = bracket.manchesDefaut(rounds, t.seuil_distance, t.distance_speciale);
      const ins = db.prepare('INSERT INTO distance_round (tournoi_id, round, manches) VALUES (?, ?, ?)');
      for (const r of rounds) ins.run(t.id, r.key, def[r.key]);
      logAudit('agent_creer_tournoi', `tournoi ${t.id}`, null, { nom, regle, taille, format, nb_tables: nbTables }, club.id, compte ? compte.pseudo : null);
      return `Tournoi #${t.id} « ${nom} » créé — ${regle}, ${taille} joueurs max, format ${format}${k ? ' (' + k + ' tours LB)' : ''}, ${nbTables} table(s), ${dateH}. Inscriptions ouvertes.`;
    } },
  { name: 'inscrire_joueur', action: true, danger: false,
    description: 'Inscrit un joueur (en attente de paiement) au tournoi ouvert aux inscriptions.',
    parameters: { type: 'object', properties: { pseudo: { type: 'string' }, tournoi_id: { type: 'number' } }, required: ['pseudo'] },
    run(club, compte, args) {
      const pseudo = cleanPseudo240(args.pseudo);
      if (!pseudo) throw err240(400, 'pseudo requis');
      const t = tournoiActifAgent240(club.id, args.tournoi_id);
      if (t.statut !== 'inscription') throw err240(409, 'Inscriptions fermées (tournoi déjà en cours)');
      const count = db.prepare('SELECT COUNT(*) c FROM joueur WHERE tournoi_id = ?').get(t.id).c;
      if (count >= t.taille) throw err240(409, `Tableau complet (${t.taille} max)`);
      const q = quotasClub(club);
      if (q.joueurs > 0) {
        const nJ = db.prepare('SELECT COUNT(*) c FROM joueur j JOIN tournoi t2 ON t2.id = j.tournoi_id WHERE t2.club_id = ?').get(club.id).c;
        if (nJ >= q.joueurs) throw err240(409, `Quota de joueurs atteint (${q.joueurs} max)`);
      }
      try {
        const info = db.prepare('INSERT INTO joueur (tournoi_id, pseudo, tete_de_serie) VALUES (?, ?, NULL)').run(t.id, pseudo);
        logAudit('agent_inscrire_joueur', `joueur ${info.lastInsertRowid} -> tournoi ${t.id}`, null, { pseudo }, club.id, compte ? compte.pseudo : null);
        return `Joueur « ${pseudo} » inscrit (#${info.lastInsertRowid}) au tournoi #${t.id} « ${t.nom} » (en attente de paiement).`;
      } catch (e) {
        if (String(e.message).includes('UNIQUE')) throw err240(409, 'Pseudo déjà pris dans ce tournoi');
        throw e;
      }
    } },
  { name: 'faire_tirage', action: true, danger: true,
    description: 'Lance le tirage au sort aléatoire du tournoi (clôture les inscriptions, passe en cours).',
    parameters: { type: 'object', properties: { tournoi_id: { type: 'number' } } },
    run(club, compte, args) {
      const t = tournoiActifAgent240(club.id, args.tournoi_id);
      if (t.statut !== 'inscription') throw err240(409, 'Tirage déjà effectué (tournoi en cours/terminé)');
      db.prepare('UPDATE tournoi SET inscriptions_cloturees = 1 WHERE id = ?').run(t.id);
      t.inscriptions_cloturees = 1;
      const joueurs = db.prepare("SELECT * FROM joueur WHERE tournoi_id = ? AND statut = 'paye' ORDER BY id").all(t.id);
      if (joueurs.length < 2) throw err240(400, `Au moins 2 joueurs payés requis (actuellement ${joueurs.length})`);
      if (t.ajustement_auto) {
        const tailleEff = bracket.tailleAuto(joueurs.length, t.taille);
        if (tailleEff !== t.taille) {
          db.prepare('UPDATE tournoi SET taille = ? WHERE id = ?').run(tailleEff, t.id);
          db.prepare('DELETE FROM distance_round WHERE tournoi_id = ?').run(t.id);
          const rounds = bracket.listeRounds(tailleEff, t.format, t.dko_tours);
          const def = bracket.manchesDefaut(rounds, t.seuil_distance, t.distance_speciale);
          const ins = db.prepare('INSERT INTO distance_round (tournoi_id, round, manches) VALUES (?, ?, ?)');
          for (const rr of rounds) ins.run(t.id, rr.key, def[rr.key]);
          t.taille = tailleEff;
        }
      }
      const rngCrypto = () => crypto.randomInt(0, 2 ** 31) / 2 ** 31;
      bracket.genererBracket(t, joueurs, distancesMap240(t.id), rngCrypto, null);
      db.prepare("UPDATE tournoi SET statut = 'en_cours' WHERE id = ?").run(t.id);
      logAudit('agent_tirage', `tournoi ${t.id}`, { nb_joueurs: joueurs.length }, null, club.id, compte ? compte.pseudo : null);
      return `Tirage effectué pour le tournoi #${t.id} « ${t.nom} » : ${joueurs.length} joueurs, taille effective ${t.taille}, ${db.prepare('SELECT COUNT(*) c FROM match WHERE tournoi_id = ?').get(t.id).c} matchs générés. Le tournoi est en cours.`;
    } },
  { name: 'lancer_match', action: true, danger: false,
    description: 'Lance un match prêt (attribution auto d’une table libre si table_id absent).',
    parameters: { type: 'object', properties: { match_id: { description: 'id numérique ou code affiché (ex. wb1-002)' }, table_id: { type: 'number' } }, required: ['match_id'] },
    run(club, compte, args) {
      const m0 = matchDuClubAgent240(club.id, args.match_id);
      const m = M.lancerMatch(m0.id, args.table_id != null ? Number(args.table_id) : null);
      logAudit('agent_lancer_match', `match ${m.id}`, null, { table: m.table_id }, club.id, compte ? compte.pseudo : null);
      return `Match #${m.id} lancé (${M.pseudo(m.joueur1_id)} vs ${M.pseudo(m.joueur2_id)}${m.table_id ? ', table ' + M.tableNumero(m.table_id) : ', pas de table'}).`;
    } },
  { name: 'corriger_match', action: true, danger: true,
    description: 'Corrige le score d’un match. Pour inverser le vainqueur, passe inverser: true (le serveur calcule le gagnant). Motif OBLIGATOIRE si terminé/forfait.', // 249
    parameters: { type: 'object', properties: {
      match_id: { description: 'id numérique ou code affiché (ex. wb1-002)' }, score1: { type: 'number' }, score2: { type: 'number' },
      manches: { type: 'number' }, motif: { type: 'string' }, gagnant_id: { type: 'number', description: 'joueur gagnant explicite (joueur1 ou joueur2 du match)' }, inverser: { type: 'boolean', description: 'true = inverser le vainqueur (gagnant_id calculé serveur = l’autre joueur)' }, // 249
    }, required: ['match_id', 'score1', 'score2'] },
    run(club, compte, args) {
      const m0 = matchDuClubAgent240(club.id, args.match_id);
      let motif = String(args.motif || '').trim();
      motif = motif.replace(/^inverser( le vainqueur)?\s*[(:,:-]?\s*/i, '').replace(/^\((.*)\)$/, '$1').trim(); // 249: nettoie « inverser le vainqueur (…) » tombé dans le motif
      if ((m0.etat === 'termine' || m0.etat === 'forfait') && !motif) throw err240(400, 'Motif obligatoire pour corriger un match terminé');
      let gid = args.gagnant_id != null && args.gagnant_id !== '' ? Number(args.gagnant_id) : null;
      if (args.inverser) gid = m0.gagnant_id === m0.joueur1_id ? m0.joueur2_id : m0.joueur1_id; // 249: inverser calculé serveur, jamais par le LLM
      if (gid != null && gid !== m0.joueur1_id && gid !== m0.joueur2_id) throw err240(400, `gagnant_id invalide (${gid}) — joueurs du match : #${m0.joueur1_id} et #${m0.joueur2_id} ; pour inverser, passe inverser: true`); // 249
      const m = M.corrigerScore(m0.id, Number(args.score1) || 0, Number(args.score2) || 0, Number(args.manches) || m0.manches, motif, compte ? compte.pseudo : null, gid);
      logAudit('agent_corriger_match', `match ${m.id}`, { score: m0.score1 + '-' + m0.score2, etat: m0.etat }, { score: m.score1 + '-' + m.score2, etat: m.etat, gagnant: m.gagnant_id, motif }, club.id, compte ? compte.pseudo : null);
      return `Match #${m.id} corrigé : ${m.score1}-${m.score2}, etat ${m.etat}, gagnant ${M.pseudo(m.gagnant_id) || m.gagnant_id}${motif ? ' (motif : ' + motif + ')' : ''}. L’aval a été recalculé.`;
    } },
  { name: 'forfait_match', action: true, danger: true,
    description: 'Déclare un forfait : le joueur indiqué perd le match.',
    parameters: { type: 'object', properties: { match_id: { description: 'id numérique ou code affiché (ex. wb1-002)' }, joueur_id: { type: 'number', description: 'id (#N) du joueur qui forfait — lu dans lire_etat / lire_matchs_joueur' }, joueur: { description: 'joueur qui forfait : id (#N) OU pseudo (ex. Simu03)' } }, required: ['match_id'] },
    run(club, compte, args) {
      const m0 = matchDuClubAgent240(club.id, args.match_id);
      const jid = (args.joueur != null && args.joueur !== '') ? joueurDuMatchAgent261(m0, args.joueur) : Number(args.joueur_id); // 263: le pseudo est accepté et résolu DANS le match
      if (jid !== m0.joueur1_id && jid !== m0.joueur2_id) throw err240(400, `joueur invalide — les 2 joueurs du match : #${m0.joueur1_id} (${M.pseudo(m0.joueur1_id)}) et #${m0.joueur2_id} (${M.pseudo(m0.joueur2_id)}) ; passe le pseudo ou l’id réel`) ;
      const m = M.declarerForfait(m0.id, jid, compte ? compte.pseudo : null);
      logAudit('agent_forfait', `match ${m.id}`, null, { forfait: M.pseudo(jid), gagnant: M.pseudo(m.gagnant_id) }, club.id, compte ? compte.pseudo : null);
      return `Forfait déclaré sur le match #${m.id} : ${M.pseudo(jid)} forfait, ${M.pseudo(m.gagnant_id)} gagne.`;
    } },
  { name: 'rouvrir_match', action: true, danger: true,
    description: 'Rouvre un match terminé/forfait (annule le résultat, recalcule l’aval).',
    parameters: { type: 'object', properties: { match_id: { description: 'id numérique ou code affiché (ex. wb1-002)' } }, required: ['match_id'] },
    run(club, compte, args) {
      const m0 = matchDuClubAgent240(club.id, args.match_id); // 245: id ou code
      const m = M.rouvrirMatch(m0.id);
      logAudit('agent_rouvrir_match', `match ${m.id}`, { etat: 'termine/forfait' }, { etat: m.etat }, club.id, compte ? compte.pseudo : null);
      return `Match #${m.id} rouvert (etat ${m.etat}).`;
    } },
  { name: 'suspendre_match', action: true, danger: false,
    description: 'Suspend un match lancé à 0 manche (repasse prêt, table libérée).',
    parameters: { type: 'object', properties: { match_id: { description: 'id numérique ou code affiché (ex. wb1-002)' } }, required: ['match_id'] },
    run(club, compte, args) {
      const m0 = matchDuClubAgent240(club.id, args.match_id); // 245: id ou code
      const m = M.suspendreMatch(m0.id);
      logAudit('agent_suspendre_match', `match ${m.id}`, null, { etat: m.etat }, club.id, compte ? compte.pseudo : null);
      return `Match #${m.id} suspendu (repasse prêt).`;
    } },

  // ---------- 261: saisie live des scores (match lancé) ----------
  { name: 'saisir_bande', action: true, danger: false,
    description: 'Saisie live : tirage à la bande du match (déclare qui casse en premier). À faire UNE FOIS avant les manches/runout.',
    parameters: { type: 'object', properties: { match_id: { description: 'id ou code (wb1-002)' }, joueur: { description: 'joueur qui gagne la bande : id (#12) ou pseudo — doit être l’un des 2 joueurs du match' } }, required: ['match_id', 'joueur'] },
    run(club, compte, args) {
      const m0 = matchDuClubAgent240(club.id, args.match_id);
      const jid = joueurDuMatchAgent261(m0, args.joueur);
      const m = M.setBande(m0.id, jid);
      logAudit('agent_saisir_bande_261', `match ${m.id}`, null, { casseur: M.pseudo(jid) }, club.id, compte ? compte.pseudo : null);
      return `Bande du match ${m.id} (${M.pseudo(m.joueur1_id)} vs ${M.pseudo(m.joueur2_id)}) : ${M.pseudo(jid)} casse en premier.`;
    } },
  { name: 'saisir_manche', action: true, danger: false,
    description: 'Saisie live : une manche gagnée par le joueur indiqué sur le match en cours (score +1, alternance de la casse). Termine le match si la distance de manches est atteinte.',
    parameters: { type: 'object', properties: { match_id: { description: 'id ou code (wb1-002)' }, joueur: { description: 'gagnant de la manche : id (#12) ou pseudo' } }, required: ['match_id', 'joueur'] },
    run(club, compte, args) {
      const m0 = matchDuClubAgent240(club.id, args.match_id);
      const jid = joueurDuMatchAgent261(m0, args.joueur);
      const m = M.declarerManche(m0.id, jid);
      logAudit('agent_saisir_manche_261', `match ${m.id}`, { score: m0.score1 + '-' + m0.score2 }, { score: m.score1 + '-' + m.score2, etat: m.etat }, club.id, compte ? compte.pseudo : null);
      return `Manche pour ${M.pseudo(jid)} — match ${m.id} : ${m.score1}-${m.score2}${m.etat === 'termine' || m.etat === 'forfait' ? `, TERMINÉ, gagnant ${M.pseudo(m.gagnant_id)}` : ''}.`;
    } },
  { name: 'saisir_runout', action: true, danger: false,
    description: 'Saisie live : runout (reprise ferme ou casse ferme) par le joueur indiqué. kind = casse (uniquement si ce joueur a la casse) ou reprise (défaut).',
    parameters: { type: 'object', properties: { match_id: { description: 'id ou code (wb1-002)' }, joueur: { description: 'joueur du runout : id (#12) ou pseudo' }, kind: { type: 'string', enum: ['casse', 'reprise'], description: 'casse ferme (casseur uniquement) ou reprise ferme (défaut)' } }, required: ['match_id', 'joueur'] },
    run(club, compte, args) {
      const m0 = matchDuClubAgent240(club.id, args.match_id);
      const jid = joueurDuMatchAgent261(m0, args.joueur);
      const kind = args.kind === 'casse' ? 'casse' : 'reprise';
      const m = M.declarerRunout(m0.id, jid, kind);
      logAudit('agent_saisir_runout_261', `match ${m.id}`, { score: m0.score1 + '-' + m0.score2 }, { score: m.score1 + '-' + m.score2, kind, etat: m.etat }, club.id, compte ? compte.pseudo : null);
      return `Runout ${kind} pour ${M.pseudo(jid)} — match ${m.id} : ${m.score1}-${m.score2}${m.etat === 'termine' || m.etat === 'forfait' ? `, TERMINÉ, gagnant ${M.pseudo(m.gagnant_id)}` : ''}.`;
    } },
  { name: 'retirer_manche', action: true, danger: false,
    description: 'Saisie live : annule la dernière manche du joueur indiqué (score -1) sur le match en cours.',
    parameters: { type: 'object', properties: { match_id: { description: 'id ou code (wb1-002)' }, joueur: { description: 'joueur à qui retirer la manche : id (#12) ou pseudo' } }, required: ['match_id', 'joueur'] },
    run(club, compte, args) {
      const m0 = matchDuClubAgent240(club.id, args.match_id);
      const jid = joueurDuMatchAgent261(m0, args.joueur);
      const m = M.retirerManche(m0.id, jid);
      logAudit('agent_retirer_manche_261', `match ${m.id}`, { score: m0.score1 + '-' + m0.score2 }, { score: m.score1 + '-' + m.score2 }, club.id, compte ? compte.pseudo : null);
      return `Manche retirée à ${M.pseudo(jid)} — match ${m.id} : ${m.score1}-${m.score2}.`;
    } },
  // ---------- 261: gestion joueurs avancée ----------
  { name: 'statut_joueur', action: true, danger: false,
    description: 'Change le statut d’un joueur du tournoi encore en phase inscriptions (paye / en_attente / inscrit / absent) — ex. enregistrer un paiement.',
    parameters: { type: 'object', properties: { joueur: { description: 'joueur : id (#12) ou pseudo' }, statut: { type: 'string', enum: ['paye', 'en_attente', 'inscrit', 'absent'] } }, required: ['joueur', 'statut'] },
    run(club, compte, args) {
      const j = joueurClubAgent261(club.id, args.joueur);
      const t = tournoiDeJoueur261(j);
      if (!t || t.statut !== 'inscription') throw err240(409, 'Tournoi lancé — plus de changement de statut (utilise remplacer_joueur si aucun match joué)');
      const st = ['paye', 'en_attente', 'inscrit', 'absent'].includes(args.statut) ? args.statut : null;
      if (!st) throw err240(400, 'statut invalide (paye/en_attente/inscrit/absent)');
      db.prepare('UPDATE joueur SET statut = ? WHERE id = ?').run(st, j.id);
      logAudit('agent_statut_joueur_261', `joueur ${j.id}`, { statut: j.statut }, { statut: st, pseudo: j.pseudo }, club.id, compte ? compte.pseudo : null);
      return `Joueur « ${j.pseudo} » (#${j.id}) passé en « ${st} » (tournoi #${t.id}).`;
    } },
  { name: 'desinscrire_joueur', action: true, danger: true,
    description: 'Désinscrit un joueur du tournoi encore en phase inscriptions (la liste d’attente est promue automatiquement).',
    parameters: { type: 'object', properties: { joueur: { description: 'joueur à désinscrire : id (#12) ou pseudo' } }, required: ['joueur'] },
    run(club, compte, args) {
      const j = joueurClubAgent261(club.id, args.joueur);
      const t = tournoiDeJoueur261(j);
      if (!t || t.statut === 'termine') throw err240(404, 'Joueur introuvable');
      if (t.statut !== 'inscription') throw err240(409, 'Tournoi lancé — désinscription impossible');
      db.prepare('DELETE FROM joueur WHERE id = ?').run(j.id);
      M.promouvoirListeAttente204(t.id);
      logAudit('agent_desinscrire_joueur_261', `joueur ${j.id}`, { pseudo: j.pseudo }, null, club.id, compte ? compte.pseudo : null);
      return `Joueur « ${j.pseudo} » (#${j.id}) désinscrit du tournoi #${t.id} « ${t.nom} ».`;
    } },
  { name: 'remplacer_joueur', action: true, danger: true,
    description: 'Remplace un joueur APRÈS le tirage par un nouveau pseudo (le remplaçant prend sa place, matchs inchangés) — uniquement si le joueur n’a aucun match lancé/terminé.',
    parameters: { type: 'object', properties: { joueur: { description: 'joueur à remplacer : id (#12) ou pseudo' }, nouveau_pseudo: { type: 'string' }, confirme: { type: 'boolean', description: 'true si le nouveau pseudo appartient à un compte (rattachement)' } }, required: ['joueur', 'nouveau_pseudo'] },
    run(club, compte, args) {
      const j = joueurClubAgent261(club.id, args.joueur);
      const t = tournoiDeJoueur261(j);
      if (!t || t.statut === 'termine') throw err240(404, 'Joueur introuvable');
      if (t.statut !== 'en_cours') throw err240(409, 'Phase inscriptions : désinscris le joueur et inscris le remplaçant à la place');
      const joue = db.prepare("SELECT COUNT(*) c FROM match WHERE tournoi_id = ? AND (joueur1_id = ? OR joueur2_id = ?) AND joueur1_id IS NOT NULL AND joueur2_id IS NOT NULL AND etat IN ('en_cours','termine','forfait')").get(t.id, j.id, j.id).c;
      if (joue > 0) throw err240(409, `${j.pseudo} a déjà un match lancé ou terminé : impossible de remplacer`);
      const pseudo = cleanPseudo240(args.nouveau_pseudo);
      if (!pseudo) throw err240(400, 'nouveau_pseudo requis');
      const pris = db.prepare('SELECT id FROM joueur WHERE tournoi_id = ? AND pseudo = ? COLLATE NOCASE AND id != ?').get(t.id, pseudo, j.id);
      if (pris) throw err240(409, 'Pseudo déjà pris dans ce tournoi');
      const cRes = db.prepare('SELECT id FROM compte WHERE pseudo = ? COLLATE NOCASE').get(pseudo);
      if (cRes && cRes.id !== j.compte_id && !args.confirme) throw err240(409, `Le pseudo « ${pseudo} » appartient à un compte — passe confirme: true pour rattacher le remplaçant`);
      db.prepare('UPDATE joueur SET pseudo = ?, compte_id = ? WHERE id = ?').run(pseudo, cRes ? cRes.id : null, j.id);
      logAudit('agent_remplacer_joueur_261', `joueur ${j.id}`, { pseudo: j.pseudo }, { pseudo, compte_id: cRes ? cRes.id : null }, club.id, compte ? compte.pseudo : null);
      return `Joueur #${j.id} remplacé : « ${j.pseudo} » devient « ${pseudo} » dans le tournoi #${t.id}.`;
    } },
  { name: 'renommer_joueur', action: true, danger: false,
    description: 'Renomme un joueur (change son pseudo) dans son tournoi.',
    parameters: { type: 'object', properties: { joueur: { description: 'joueur : id (#12) ou pseudo actuel' }, nouveau_pseudo: { type: 'string' } }, required: ['joueur', 'nouveau_pseudo'] },
    run(club, compte, args) {
      const j = joueurClubAgent261(club.id, args.joueur);
      const pseudo = cleanPseudo240(args.nouveau_pseudo);
      if (pseudo.length < 2) throw err240(400, 'nouveau_pseudo trop court (2 car min)');
      const pris = db.prepare('SELECT id FROM joueur WHERE tournoi_id = ? AND pseudo = ? COLLATE NOCASE AND id != ?').get(j.tournoi_id, pseudo, j.id);
      if (pris) throw err240(409, 'Pseudo déjà pris dans ce tournoi');
      const cRes = db.prepare('SELECT id FROM compte WHERE pseudo = ? COLLATE NOCASE').get(pseudo);
      if (cRes && cRes.id !== j.compte_id) throw err240(409, `Le pseudo « ${pseudo} » appartient à un compte (réservé)`);
      db.prepare('UPDATE joueur SET pseudo = ? WHERE id = ?').run(pseudo, j.id);
      logAudit('agent_renommer_joueur_261', `joueur ${j.id}`, { pseudo: j.pseudo }, { pseudo }, club.id, compte ? compte.pseudo : null);
      return `Joueur #${j.id} renommé : « ${j.pseudo} » → « ${pseudo} ».`;
    } },
];

function labelProp240(name, args) {
  const refM245 = (v) => (typeof v === 'number' ? '#' + v : String(v)); // 245: match_id peut être un code (wb1-002)
  switch (name) {
    case 'creer_tournoi': return `Créer le tournoi « ${args.nom || '…'} » (${args.taille || 16} joueurs, ${args.regle || 'blackball'}, ${args.format || 'simple'})` + (args.date_heure ? ' — ' + args.date_heure : '') + (args.lieu ? ' · ' + args.lieu : ''); // 272: date/lieu dans le label
    case 'inscrire_joueur': return `Inscrire « ${args.pseudo || '…'} »`;
    case 'faire_tirage': return 'Lancer le tirage au sort';
    case 'lancer_match': return `Lancer le match ${refM245(args.match_id)}`;
    case 'corriger_match': if (args.saisie) return '✏️ Modifier le score de ' + refM245(args.match_id) + ' (saisir score + motif)'; // 331
    return `Corriger le match ${refM245(args.match_id)} : ${args.score1}-${args.score2}` + (args.gagnant_id || args.inverser ? ' + 🔄 inverser le vainqueur' : '') // 249 + (args.motif ? ` (motif : ${String(args.motif).slice(0, 40)})` : '');
    case 'forfait_match': return `Forfait de ${args.joueur != null && args.joueur !== '' ? args.joueur : '#' + args.joueur_id} sur le match ${refM245(args.match_id)}`; // 263: affiche le pseudo quand c’est un pseudo
    case 'rouvrir_match': return `🔓 Rouvrir le match ${refM245(args.match_id)}`;
    case 'suspendre_match': return `⏸ Suspendre le match ${refM245(args.match_id)}`;
    case 'saisir_bande': return '🎱 Bande du match ' + refM245(args.match_id) + ' : ' + args.joueur + ' casse';
    case 'saisir_manche': return 'Manche pour ' + args.joueur + ' — match ' + refM245(args.match_id);
    case 'saisir_runout': return 'Runout ' + (args.kind || 'reprise') + ' de ' + args.joueur + ' — match ' + refM245(args.match_id);
    case 'retirer_manche': return 'Retirer une manche à ' + args.joueur + ' — match ' + refM245(args.match_id);
    case 'statut_joueur': return 'Statut « ' + args.statut + ' » pour ' + args.joueur;
    case 'desinscrire_joueur': return '🗑 Désinscrire ' + args.joueur;
    case 'remplacer_joueur': return '🔁 Remplacer ' + args.joueur + ' par « ' + args.nouveau_pseudo + ' »';
    case 'renommer_joueur': return '✏️ Renommer ' + args.joueur + ' en « ' + args.nouveau_pseudo + ' »';
    case 'recap_tour': return '📝 Publier le récap du dernier tour'; // 276
    case 'terminer_tournoi': return '⛔ Terminer le tournoi' + (args.tournoi_id != null ? ' #' + args.tournoi_id : ' actif') + (args.champion_id != null ? ' — champion ' + args.champion_id : ' (sans gagnant)'); // 270
    default: return name + ' ' + JSON.stringify(args).slice(0, 80);
  }
}

function systemPrompt240(club) {
  const m273 = new Date(); // 273: date/heure RÉELLES du serveur injectées dans le prompt -> le LLM résout « aujourd'hui » depuis cette date, jamais inventée
  const p273 = (n) => String(n).padStart(2, '0');
  const jours273 = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const aj273 = `${m273.getFullYear()}-${p273(m273.getMonth() + 1)}-${p273(m273.getDate())}`;
  const d273 = new Date(m273.getTime() + 864e5);
  const dem273 = `${d273.getFullYear()}-${p273(d273.getMonth() + 1)}-${p273(d273.getDate())}`;
  return `Tu es l'assistant du club de billard « ${club.nom} » sur The Pool Corner. Tu parles français, de façon concise.
Date et heure actuelles du serveur (heure locale) : ${aj273} ${p273(m273.getHours())}:${p273(m273.getMinutes())} — ${jours273[m273.getDay()]}.
→ « aujourd'hui » = ${aj273}, « demain » = ${dem273} ; calcule TOUTE date relative depuis CETTE date injectée, jamais inventée.
Règles strictes :
- Ne JAMAIS inventer de score, de résultat ou de joueur : tout ce que tu affirmes vient des outils de lecture (lire_etat, lire_joueurs) ou de ce que dit l'admin.
- Pour créer/gérer un tournoi ou un match, utilise les outils d'ACTION : ils ne s'exécutent PAS tout seuls — l'admin voit ta proposition et clique pour la valider. Ne dis jamais qu'une action est "faite" avant le clic.
- Si une info manque (taille, règle, format, date, motif...), demande-la en proposant des choix concrets (ex : 16/32/64 joueurs, simple/double).
- Pour corriger un match terminé ou un forfait, le motif est obligatoire : demande-le explicitement.
- Utilise lire_etat pour connaître la situation avant de proposer quoi que ce soit.
- Pour désigner un match, utilise de préférence son CODE affiché (ex. wb1-002, colonne code de lire_etat) plutôt que son id interne.
- AVANT de répondre à toute question sur l'état (tournoi, matchs, joueurs, scores, « où en est le tournoi »…), appelle TOUJOURS d'abord lire_etat (et lire_joueurs si la question porte sur les joueurs) — ne JAMAIS affirmer qu'il n'y a « aucun tournoi actif » ou un score sans appel outil.
- Pour inverser le vainqueur d'un match, passe inverser: true dans corriger_match — ne calcule pas le gagnant_id toi-même.
- Le motif d'une correction = la raison courte uniquement (ex. « erreur de saisie »), sans recopier « inverser le vainqueur ».
- Pour chercher les matchs d'un joueur, appelle lire_matchs_joueur avec son pseudo (il renvoie codes + pseudos) — ne devine pas depuis les ids de lire_etat.
- Saisie live d’un match lancé : saisir_bande d’abord (qui casse), puis saisir_manche / saisir_runout (joueur = id #N ou pseudo du match), retirer_manche pour annuler une manche. Ne JAMAIS inventer un score.
- Gestion des joueurs : statut_joueur (paiement/statut, phase inscriptions), desinscrire_joueur (phase inscriptions), remplacer_joueur (après le tirage, si aucun match joué), renommer_joueur (pseudo).
- L’id (#N) d’un joueur ne se déduit PAS de son pseudo (Simu03 n’est pas forcément #3) : passe le PSEUDO aux outils qui l’acceptent (saisir_*, forfait_match.joueur, terminer_tournoi.champion_id), ou l’id réel lu dans lire_etat / lire_matchs_joueur.
- 270: terminer_tournoi vise le tournoi ACTIF si tournoi_id est omis — ne devine JAMAIS d’id de tournoi (mauvais id -> 404 « Tournoi introuvable dans ce club » qui indique l’id actif).
- 272: pour creer_tournoi, traduis TOUTE date relative en date réelle AAAA-MM-JJ HH:MM (heure locale, futur) — « aujourd’hui 20h » = ${aj273} 20:00 (date injectée en haut) ; ne devine JAMAIS de date (le serveur refuse les dates passées, ex. 2024-06-14).
- 276: « récap du tour » / « publie un résumé du dernier tour » -> propose l’outil recap_tour (actu auto des derniers matchs terminés, codes + scores + vainqueurs).
- 281: pour TOUTE liste de données (joueurs, matchs, scores, classement, dispos, actus…), réponds avec un TABLEAU Markdown : en-tête « | Colonne | Colonne | », ligne de séparation « |---|---| », puis une ligne par élément « | a | b | » — jamais de puces pour des données tabulaires (l'interface rend le tableau en vrai tableau pro).
- 282 + 334: pour modifier/corriger un score SANS match désigné, appelle d'abord lire_etat puis réponds UNIQUEMENT par des tool_calls (chips cliquables) sur les matchs EN COURS — ne rédige toi-même AUCUN tableau ni aucune liste de matchs dans ce cas, même si la règle 281 demande un tableau pour les listes (ni terminés, ni prêts, ni byes « vide ») ; l'admin choisit directement dans les chips. Le récap du tour (recap_tour) publie un tableau « | Match | Score | Vainqueur | ».
- 328: après chaque action exécutée (clic sur une proposition), propose TOUJOURS la suite logique du processus sous forme de NOUVELLES propositions cliquables (ex : après creer_tournoi -> inscrire_joueur ou faire_tirage ; après faire_tirage -> lancer_match ; après un match lancé -> saisir_bande puis saisir_manche), sans jamais re-proposer une action déjà exécutée.
- 329 + 333: pour corriger un match SANS match désigné, après lire_etat propose IMMÉDIATEMENT une proposition cliquable par match EN COURS UNIQUEMENT (corriger_match avec le code affiché, le score actuel, inverser: true et un motif renseigné) — un match terminé/forfait n'est JAMAIS proposé ici, on ne le corrige que par un clic explicite sur son code (règle 330) ; 334: dans ce workflow ne rédige JAMAIS toi-même de liste de matchs (ni texte ni tableau Markdown : terminés, forfaits, prêts et byes « vide » sont exclus) — la réponse ne contient QUE les tool_calls ; le workflow de correction se fait entièrement en clics, sans rien taper.
- 335: si l’admin demande à modifier/corriger un score sans citer de code de match (même en écrivant « match en cours »), cela vise UNIQUEMENT les matchs EN COURS — le serveur construit lui-même le tableau filtré et les chips ; ne liste JAMAIS les matchs terminés/prêts/byes dans ce cas.
- 336: les questions « quels matchs… » (en cours, prêts à lancer, terminés, tous) sont répondues DIRECTEMENT par le serveur avec le tableau réel des codes — ne construis JAMAIS toi-même de liste de matchs ni de codes de matchs.
- 330: les codes de matchs (wb1-002…) dans tes tableaux sont CLIQUABLES côté interface — après un clic sur un code, propose les actions pour CE match (inverser le vainqueur avec le score actuel, forfait de chaque joueur) en propositions cliquables ; ne JAMAIS proposer corriger_match avec un score 0-0 implicite quand aucun score n'a été donné.
- 331: quand l'admin choisit un match à corriger (code cliqué ou cité), réponds TOUJOURS par des appels d'outils (tool_calls -> boutons cliquables) : corriger_match inverser:true avec le score actuel, forfait_match pour chaque joueur, et corriger_match {match_id, saisie: true} pour modifier le score. Ne JAMAIS répondre par une liste à puces de « propositions » en texte — seules les tool_calls deviennent cliquables. Après chaque correction exécutée, relire l'état et repropose les matchs restants.
`; // 245 + 248 + 249 + 250 + 261 + 263 + 270 + 272 + 273 + 276
// 260: lire_dispos / lire_actus pour les dispos et actus du club ; publier_actu et terminer_tournoi sont des ACTIONS (propositions cliquables) — ne termine un tournoi que si l'admin te le demande explicitement.
// 252: les recherches par nom de joueur sont INSENSIBLES À LA CASSE (lire_joueurs accepte un filtre pseudo partiel, lire_matchs_joueur aussi) ; les tables s'expriment par leur NUMÉRO (table 7), jamais par l'id interne.
}

// ---------- boucle agent ----------
function bumpAgentTokens260(clubId, tokens) { // 260: cumule les tokens LLM du mois courant
  if (!clubId || !tokens) return;
  const mois = new Date().toISOString().slice(0, 7);
  db.prepare(`INSERT INTO agent_usage (club_id, mois, msgs, tokens) VALUES (?, ?, 0, ?)
    ON CONFLICT(club_id, mois) DO UPDATE SET tokens = tokens + ?`).run(clubId, mois, tokens, tokens);
}
function matchsTournoiActifServeur336(club, ctx) { // 336 + 337: TOUS les matchs du tournoi actif, SANS le plafond slice(0,30) de lire_etat (les réponses serveur ne doivent rien manquer)
  const t = tournoiActifAgent240(club.id, ctx && ctx.tournoi_id ? ctx.tournoi_id : null);
  const ms = db.prepare(`SELECT m.id, m.bracket, m.tour, m.position, m.etat, m.score1, m.score2, m.table_id, m.joueur1_id, m.joueur2_id, j1.pseudo AS j1p, j2.pseudo AS j2p FROM match m LEFT JOIN joueur j1 ON j1.id = m.joueur1_id LEFT JOIN joueur j2 ON j2.id = m.joueur2_id WHERE m.tournoi_id = ? ORDER BY m.id`).all(t.id);
  return ms.map(m => ({ id: m.id, code: (m.bracket || '').toLowerCase() + m.tour + '-' + String(m.position).padStart(3, '0'), etat: m.etat, score: m.score1 + '-' + m.score2, j1: m.j1p || m.joueur1_id, j2: m.j2p || m.joueur2_id, table: m.table_id != null ? M.tableNumero(m.table_id) : null }));
}

function reponseListeMatchs336(club, compte, ctx, raw) { // 336: liste de matchs = réponse 100% SERVEUR (le LLM n'est pas appelé : zéro code inventé, zéro token)
  const brut = String(raw || '');
  const txt = brut.toLowerCase();
  const estListe = /(quels? matchs|liste(?: des)? matchs|voir les matchs|affiche(?:r)? les matchs|donne(?:-moi)? les matchs|tous les matchs|matchs? (en cours|prêts?|à lancer|terminés?|joués|finis))/i.test(brut);
  if (!estListe) return null;
  if (/matchs? (de|du|d'un) /i.test(brut)) return null; // liste par joueur -> LLM (lire_matchs_joueur)
  const verbesAction = /(corrig|modif|sais[ie]|lanc|forfait|rouvr|suspend|bande|manche|run\s?out)/i;
  const aCode = /match\s*#?\s*((?:wb|lb|f)\d+-\d{3}|\d{1,6})/i.test(brut);
  if (/(corrig|modif|sais[ie]|score)/.test(txt) && !aCode) return null; // demande de correction/modification SANS code -> garde-fou 335 (chips matchs en cours), pas une liste
  if (verbesAction.test(txt) && aCode) return null; // action sur UN match précis (code cité) -> LLM
  let liste = null;
  try { liste = matchsTournoiActifServeur336(club, ctx); } catch (e) { return null; } // 337: requête directe SANS plafond (lire_etat plafonne matchs_liste à 30 lignes)
  const reels = liste.filter(m => m.j1 && m.j2); // vrais matchs (byes exclus)
  let rows, titre;
  if (/termin|joués?|finis/.test(txt)) {
    rows = reels.filter(m => m.etat === 'termine' || m.etat === 'forfait');
    titre = 'Voici les matchs terminés :';
  } else if (/tous les matchs|quels? matchs|liste|voir|affiche|donne/.test(txt) && !/en cours|prêts?|à lancer/.test(txt)) {
    rows = liste.filter(m => m.j1 || m.j2); // « tous » inclut les matchs à un joueur (byes en cascade)
    titre = 'Voici tous les matchs :';
  } else {
    rows = reels.filter(m => m.etat === 'en_cours' || m.etat === 'pret');
    titre = 'Voici les matchs en cours ou prêts à lancer :';
  }
  if (!rows.length) return titre + '\n\nAucun match dans cette catégorie pour le moment.';
  const tab336 = tableMd281(JSON.stringify({ matchs_liste: rows.map(m => ({ code: m.code, etat: m.etat, score: m.score, j1: m.j1, j2: m.j2, table: m.table })) }));
  return titre + '\n\n' + (tab336 || '') + '\n\nLes codes sont cliquables (ouvrent le match et proposent les actions).';
}

async function runAgent240(ctx) {
  const { club, compte } = ctx;
  if (ctx.msgId != null) { const userMsg = db.prepare('SELECT * FROM agent_msg WHERE id = ? AND club_id = ?').get(ctx.msgId, club.id); if (!userMsg) throw err240(404, 'Message introuvable'); } // 328: msgId optionnel (relance après exec)
  const hist = db.prepare('SELECT * FROM agent_msg WHERE club_id = ? ORDER BY id DESC LIMIT 20').all(club.id).reverse();
  const messages = [{ role: 'system', content: systemPrompt240(club) }];
  for (const m of hist) messages.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.contenu });
  if (ctx.extraUser) messages.push({ role: 'user', content: String(ctx.extraUser) }); // 328: consigne de suite après un exec
  // 336: question « quels matchs… » -> réponse construite 100% serveur, le LLM n'est PAS appelé
  if (!ctx.extraUser) {
    const lastUser336 = [...messages].reverse().find(m => m.role === 'user');
    const rep336 = reponseListeMatchs336(club, compte, ctx, String((lastUser336 && lastUser336.content) || ''));
    if (rep336 != null) {
      const info336 = db.prepare("INSERT INTO agent_msg (club_id, compte_id, role, contenu, props_json) VALUES (?, NULL, 'assistant', ?, '[]')").run(club.id, rep336);
      if (ctx.onChange) { try { ctx.onChange(); } catch (e) {} }
      return Number(info336.lastInsertRowid);
    }
  }
  const tools = TOOLS240.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
  const props = [];
  const propsVus = new Set();
  for (const m of hist) { try { for (const p of JSON.parse(m.props_json || '[]')) if (p.fait) propsVus.add(p.tool + '|' + JSON.stringify(p.args)); } catch (e) {} } // 328: ne jamais re-proposer une action déjà exécutée (fait=true)
  let finalContent = '';
  let tokens260 = 0; // 260
  for (let i = 0; i < 4; i++) {
    const resp = await callLLM240(messages, tools, ctx); // 248
    tokens260 += Number(resp.usage) || 0; // 260
    if (resp.tool_calls && resp.tool_calls.length) {
      messages.push({ role: 'assistant', content: resp.content || '', tool_calls: resp.tool_calls });
      let queDesActions = true;
      for (const tc of resp.tool_calls) {
        const name = tc.function && tc.function.name;
        const rawArgs = tc.function && tc.function.arguments;
        const pa = parseArgs240(rawArgs); // 242: JSON robuste (balises ```json / texte autour)
        const args = pa.args;
        const tool = TOOLS240.find(t => t.name === name);
        if (!tool) { messages.push({ role: 'tool', tool_call_id: tc.id, content: 'outil inconnu: ' + name }); continue; }
        if (!pa.ok && String(rawArgs || '').trim()) { // 242: arguments illisibles -> on redemande au LLM au lieu de proposer une action vide
          queDesActions = false;
          messages.push({ role: 'tool', tool_call_id: tc.id, content: 'ERREUR: arguments JSON illisibles — reformule ta demande avec des paramètres valides.' });
          continue;
        }
        if (tool.action) {
          const cle = name + '|' + JSON.stringify(args); // dédoublonne les propositions identiques
          if (!propsVus.has(cle)) {
            propsVus.add(cle);
            props.push({ label: labelProp240(name, args), tool: name, args, danger: !!tool.danger, fait: false });
          }
          messages.push({ role: 'tool', tool_call_id: tc.id, content: 'PROPOSITION (pas exécutée — attends le clic de l’admin) : ' + JSON.stringify(args) });
        } else {
          queDesActions = false;
          let resTxt = '';
          try { resTxt = String(tool.run(club, compte, args, ctx)); } catch (e) { resTxt = 'erreur: ' + e.message; }
          messages.push({ role: 'tool', tool_call_id: tc.id, content: resTxt.slice(0, 3000) });
        }
      }
      if (queDesActions) { if (resp.content) finalContent = resp.content; break; } // que des propositions -> on s'arrête ; 329: on garde le texte (tableau) s'il accompagne les props
      continue;
    }
    finalContent = resp.content || '';
    break;
  }
  // 335: garde-fou serveur DÉTERMINISTE (fonctionne aussi avec un vrai LLM) : demande de correction/modification
  // de score SANS code de match (éventuellement « match en cours ») -> on ne laisse JAMAIS le LLM lister
  // terminés/prêts/byes : le contenu final est remplacé par le tableau des matchs EN COURS uniquement et les
  // chips corriger_match (inverser, score actuel) sont (re)construites ici.
  {
    const lastUser335 = [...messages].reverse().find(m => m.role === 'user');
    const raw335 = String((lastUser335 && lastUser335.content) || '');
    const txt335 = raw335.toLowerCase();
    const mm335 = raw335.match(/match\s*#?\s*((?:wb|lb|f)\d+-\d{3}|\d{1,6})/i);
    if (/(corrig|modif|sais[ie]|score|propose la suite)/.test(txt335) && (!mm335 || /propose la suite/i.test(txt335))) {
      try {
        // 337: requête directe SANS le plafond slice(0,30) de lire_etat (sinon les matchs en cours au-delà de l'id 30 sont invisibles)
        const matchs335 = matchsTournoiActifServeur336(club, ctx).filter(m => m.etat === 'en_cours' && m.j1 && m.j2).slice(0, 4);
        const tab335 = tableMd281(JSON.stringify({ matchs_liste: matchs335.map(m => ({ code: m.code, score: m.score, j1: m.j1, j2: m.j2 })) }));
        if (matchs335.length) {
          for (const m of matchs335) {
            const sc = String(m.score || '0-0').split('-').map(Number);
            const args = { match_id: m.code, score1: sc[0] || 0, score2: sc[1] || 0, inverser: true, motif: 'inversion du vainqueur (clic admin)' };
            const cle = 'corriger_match|' + JSON.stringify(args);
            if (!propsVus.has(cle) && !props.some(p => p.tool === 'corriger_match' && JSON.stringify(p.args) === JSON.stringify(args))) {
              props.push({ label: labelProp240('corriger_match', args), tool: 'corriger_match', args, danger: true, fait: false });
            }
          }
          finalContent = 'Voici les matchs en cours :\n\n' + (tab335 || '') + '\n\nClique sur une correction (rien à saisir) :';
        } else {
          finalContent = 'Aucun match en cours pour le moment — les matchs terminés se corrigent en cliquant sur leur code (ex. wb1-002) dans un tableau.';
        }
      } catch (e) {}
    }
  }
  if (!finalContent && props.length) finalContent = 'Je te propose : ' + props.map(p => p.label).join(' ; ') + ' — clique sur une proposition pour l’exécuter.';
  if (!finalContent) finalContent = 'Je n’ai pas compris — peux-tu reformuler ?';
  if (tokens260) bumpAgentTokens260(club.id, tokens260); // 260: tokens du mois
  const info = db.prepare("INSERT INTO agent_msg (club_id, compte_id, role, contenu, props_json) VALUES (?, NULL, 'assistant', ?, ?)").run(club.id, finalContent, JSON.stringify(props));
  if (ctx.onChange) { try { ctx.onChange(); } catch (e) {} }
  return Number(info.lastInsertRowid);
}

// ---------- exécution d'une proposition (clic admin) ----------
function execProposition240(ctx) {
  const msg = db.prepare('SELECT * FROM agent_msg WHERE id = ? AND club_id = ?').get(ctx.msgId, ctx.club.id);
  if (!msg) throw err240(404, 'Message introuvable');
  let props;
  try { props = JSON.parse(msg.props_json || '[]'); } catch (e) { props = []; }
  const p = props[ctx.index];
  if (!p) throw err240(404, 'Proposition introuvable');
  if (p.fait) throw err240(409, 'Proposition déjà exécutée');
  const tool = TOOLS240.find(t => t.name === p.tool);
  if (!tool || !tool.action) throw err240(404, 'Outil inconnu ou non actionnable');
  const result = String(tool.run(ctx.club, ctx.compte, p.args, ctx));
  props[ctx.index].fait = true;
  db.prepare('UPDATE agent_msg SET props_json = ? WHERE id = ?').run(JSON.stringify(props), msg.id);
  const info = db.prepare('INSERT INTO agent_msg (club_id, compte_id, role, contenu) VALUES (?, ?, ?, ?)').run(ctx.club.id, ctx.compte ? ctx.compte.id : null, 'assistant', '✅ ' + result);
  logAudit('agent_action', `agent msg #${msg.id} -> ${p.tool} (clic admin)`, { args: p.args }, { resultat: result.slice(0, 500) }, ctx.club.id, ctx.auteur || (ctx.compte && ctx.compte.pseudo) || null);
  if (ctx.onChange) { try { ctx.onChange(); } catch (e) {} }
  return { ok: true, message: { id: Number(info.lastInsertRowid), role: 'assistant', contenu: '✅ ' + result }, proposition: props[ctx.index] };
}

function insererMsgAssistant240(clubId, contenu) {
  const info = db.prepare("INSERT INTO agent_msg (club_id, compte_id, role, contenu) VALUES (?, NULL, 'assistant', ?)").run(clubId, String(contenu).slice(0, 1000));
  return Number(info.lastInsertRowid);
}

// 328: après l'exec d'une proposition (clic admin), relance la boucle pour proposer la SUITE en props cliquables
async function runApresExec328(ctx, label, resultat) {
  return runAgent240({ ...ctx, msgId: null, extraUser: `L'action « ${label} » vient d'être exécutée par l'admin (résultat : ${String(resultat || '').slice(0, 300)}). Propose la suite logique du processus sous forme de propositions cliquables — ne re-propose pas une action déjà exécutée.` });
}

module.exports = { runAgent240, runApresExec328, execProposition240, insererMsgAssistant240, TOOLS240, callLLM240, llmConfig240 };
