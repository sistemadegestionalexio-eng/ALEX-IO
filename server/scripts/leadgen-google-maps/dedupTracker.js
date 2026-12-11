// Mismo patrón que leadgen-whatsapp-jobs/dedupTracker.js, instancia propia
// (store separado) para no mezclar el estado de los dos workers.

const fs = require('fs');
const path = require('path');

const STORE_PATH = path.join(__dirname, 'output', 'seen-places.json');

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

function filterNew(seen, ids) {
  return ids.filter((id) => !seen[id]);
}

function markSeen(seen, ids) {
  const now = new Date().toISOString();
  for (const id of ids) seen[id] = now;
  return seen;
}

module.exports = { load, save, filterNew, markSeen };
