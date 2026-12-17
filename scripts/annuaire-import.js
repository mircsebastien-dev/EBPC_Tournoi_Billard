// 237 : import de l'annuaire public des salles de billard (billard-passion.fr) -> data/annuaire.json
// Usage : node scripts/annuaire-import.js [chemin-csv]
//   - parse le CSV (region;departement;ville;nom;type_lieu;adresse;tel;email;tables;maps)
//   - marque actif=0 les salles "plus en activité / définitivement fermées" (adresse préfixée par la mention)
//   - flags : ffb / salle_commerciale (+ type_lieu brut conservé)
//   - disciplines : {blackball, americain, snooker, carambole, autres} avec nb de tables
//   - géocode chaque adresse via l'API Adresse officielle (data.gouv.fr), cache data/annuaire-cache.json
//     (rejouable : les adresses déjà en cache ne sont pas re-géocodées)
//   - dédoublonne sur (nom, ville, adresse) normalisés
// Le JSON produit est embarqué dans le repo et seedé au boot dans la table club_externe (src/db.js).
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = process.argv[2] || path.join(ROOT, 'data', 'annuaire-source.csv');
const OUT = path.join(ROOT, 'src', 'annuaire.json'); // 237: dans src/ pour être embarqué dans l'image Docker (data/ est exclu de .dockerignore)
const CACHE = path.join(ROOT, 'data', 'annuaire-cache.json');

function parseCsv(txt) {
  const lines = txt.split('\n').filter(l => l.trim());
  const rows = [];
  // parse CSV simple avec gestion des guillemets
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const cols = [];
    let cur = '', inQ = false;
    for (let k = 0; k < line.length; k++) {
      const ch = line[k];
      if (inQ) { if (ch === '"') { if (line[k + 1] === '"') { cur += '"'; k++; } else inQ = false; } else cur += ch; }
      else if (ch === '"') inQ = true;
      else if (ch === ';') { cols.push(cur); cur = ''; }
      else cur += ch;
    }
    cols.push(cur);
    if (cols.length >= 10) rows.push(cols.slice(0, 10));
  }
  return rows;
}

const DISC_MAP = [
  [/blackball/i, 'blackball'],
  [/billard am[eé]ricain|pool am[eé]ricain|american/i, 'americain'],
  [/snooker/i, 'snooker'],
  [/carambole|billard fran[cç]ais/i, 'carambole'],
];
function parseTables(t) {
  const d = { blackball: 0, americain: 0, snooker: 0, carambole: 0, autres: 0 };
  for (const part of String(t || '').split(';')) {
    const m = part.match(/(\d+)\s*(.+)/);
    if (!m) continue;
    const n = parseInt(m[1], 10);
    const label = m[2].trim();
    let hit = null;
    for (const [re, key] of DISC_MAP) if (re.test(label)) { hit = key; break; }
    d[hit || 'autres'] += n;
  }
  return d;
}

function parseType(t) {
  const low = String(t || '').toLowerCase();
  return {
    ffb: /ffb/.test(low) ? 1 : 0,
    salle_commerciale: /commerciale/.test(low) ? 1 : 0,
    type_lieu: String(t || '').trim().slice(0, 120),
  };
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const PREFIX_MORT = /^Le club ou la salle n['’]est plus en activit[eé] et\/ou a d[eé]finitivement ferm[eé],\s*/i;
const PREFIX_MODIF = /^La fiche du club ou la salle est en cours de modification,\s*/i;
async function geocodeGouv(queries, cache) {
  // essaie plusieurs formulations jusqu'à trouver une coordonnée
  for (const q0 of queries) {
    const key = norm(q0);
    if (cache[key]) return cache[key];
    const url = 'https://api-adresse.data.gouv.fr/search/?limit=1&q=' + encodeURIComponent(q0);
    for (let essai = 0; essai < 3; essai++) {
      try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 10000);
        const r = await fetch(url, { headers: { 'User-Agent': 'ThePoolCorner/1.0 (annuaire salles billard)', 'Accept': 'application/json' }, signal: ctl.signal });
        clearTimeout(t);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        const f = j && j.features && j.features[0];
        if (f && f.geometry && Array.isArray(f.geometry.coordinates) && f.properties && Number(f.properties.score) >= 0.3) {
          const lon = Number(f.geometry.coordinates[0]), lat = Number(f.geometry.coordinates[1]);
          const out = { lat, lon, label: f.properties.label ? String(f.properties.label).slice(0, 200) : '' };
          cache[key] = out;
          return out;
        }
        // score faible ou rien : essaie la formulation suivante (le cache mémorise aussi les échecs partiels)
        if (f) { cache[key] = null; }
        break;
      } catch (e) {
        if (essai === 2) { cache[key] = null; break; }
        await new Promise(r2 => setTimeout(r2, 800 * (essai + 1)));
      }
    }
  }
  return null;
}

(async () => {
  const txt = fs.readFileSync(SRC, 'utf8');
  const rows = parseCsv(txt);
  console.log('lignes parsées:', rows.length);
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch (e) {}
  const vu = new Set();
  const out = [];
  let morts = 0, sansGeo = 0;
  let i = 0;
  const CONC = 5;
  async function worker(queue) {
    while (queue.length) {
      const c = queue.shift();
      i++;
      const dead = PREFIX_MORT.test(c.adresse) || /plus en activit/i.test(c.adresse);
      if (dead) morts++;
      const adresse = c.adresse.replace(PREFIX_MORT, '').replace(PREFIX_MODIF, '').trim();
      const cpM = adresse.match(/\b(\d{5})\b/) || String(c.ville).match(/\b(\d{5})\b/);
      const cp = cpM ? cpM[1] : '';
      const ville = String(c.ville).replace(/\b\d{5}\b/, '').trim();
      const geo = await geocodeGouv([
        adresse + ', France',
        adresse + (cp ? ', ' + cp + ' ' + ville : '') + ', France',
        (cp ? cp + ' ' + ville : ville) + ', France',
      ], cache);
      if (!geo) sansGeo++;
      out.push({
        nom: c.nom.slice(0, 120),
        adresse: adresse.slice(0, 200),
        ville: (ville || c.ville).slice(0, 80),
        cp: cp,
        departement: c.departement.slice(0, 60),
        region: c.region.slice(0, 60),
        tel: c.tel.slice(0, 30),
        email: c.email.slice(0, 120),
        lat: geo ? geo.lat : null,
        lon: geo ? geo.lon : null,
        geocode_label: geo && geo.label ? geo.label : '',
        ffb: c.ffb,
        salle_commerciale: c.salle_commerciale,
        type_lieu: c.type_lieu,
        disciplines: c.disciplines,
        actif: dead ? 0 : 1,
        source: 'billard-passion.fr',
      });
      if (i % 50 === 0) { fs.writeFileSync(CACHE, JSON.stringify(cache)); console.log('  ' + i + '/' + rows.length + ' géocodées...'); }
    }
  }
  const queue = [];
  for (const r of rows) {
    const [region, departement, ville, nom, type_lieu, adresse, tel, email, tables, maps] = r;
    const { ffb, salle_commerciale, type_lieu: tl } = parseType(type_lieu);
    const c = { region, departement, ville, nom, adresse, tel, email, maps, ffb, salle_commerciale, type_lieu: tl, disciplines: parseTables(tables) };
    const key = norm(nom) + '|' + norm(ville) + '|' + norm(adresse);
    if (vu.has(key)) continue;
    vu.add(key);
    queue.push(c);
  }
  console.log('après dédoublonnage:', queue.length, '| morts marqués:', morts, '| sans géocode (à la fin):', sansGeo);
  await Promise.all(Array.from({ length: CONC }, () => worker(queue)));
  fs.writeFileSync(CACHE, JSON.stringify(cache));
  fs.writeFileSync(OUT, JSON.stringify({ source: 'billard-passion.fr', genere_le: new Date().toISOString().slice(0, 10), total: out.length, vivants: out.filter(c => c.actif).length, clubs: out }, null, 1));
  console.log('écrit:', OUT, '| total:', out.length, '| vivants:', out.filter(c => c.actif).length, '| morts:', out.filter(c => !c.actif).length, '| sans lat/lon:', out.filter(c => c.lat == null).length);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
