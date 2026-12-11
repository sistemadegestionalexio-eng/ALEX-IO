// Patrón prestado de career-ops/dedup-tracker.mjs: evita reprocesar la misma
// vacante/URL en cada corrida. Guarda un JSON plano { url: isoDateSeen }.

const fs = require('fs');
const path = require('path');

const STORE_PATH = path.join(__dirname, 'output', 'seen-urls.json');

function load() {
  if (!fs.existsSync(STORE_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function save(seen) {
  fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
  fs.writeFileSync(STORE_PATH, JSON.stringify(seen, null, 2));
}

function filterNew(seen, urls) {
  return urls.filter((u) => !seen[u]);
}

function markSeen(seen, urls) {
  const now = new Date().toISOString();
  for (const u of urls) seen[u] = now;
  return seen;
}

module.exports = { load, save, filterNew, markSeen };
