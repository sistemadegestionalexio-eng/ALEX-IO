#!/usr/bin/env node
// Worker de prospección por señal de reputación: negocios con 4+ estrellas en
// Google Maps que NO tienen sitio web -- no-consumo clásico (reputación real,
// cero presencia digital). Pitch doble: VibeCloud (web) + ALEX IO (WhatsApp).
//
// Uso:
//   APIFY_API_TOKEN=xxx node run.js
//   LEADGEN_MAX_QUERIES=5 node run.js
//
// Salida: output/leads-google-maps.csv, output/seen-places.json

require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const fs = require('fs');
const path = require('path');
const { runActorSync } = require('./apifyClient');
const dedup = require('./dedupTracker');
const { MIN_RATING, CATEGORIES, COUNTRIES, GOOGLE_MAPS_ACTOR, MAX_PLACES_PER_SEARCH, buildOutreachMessage } = require('./config');

const CSV_PATH = path.join(__dirname, 'output', 'leads-google-maps.csv');
const CURSOR_PATH = path.join(__dirname, 'output', 'cursor.json');
const MAX_QUERIES = parseInt(process.env.LEADGEN_MAX_QUERIES || '5', 10);
const SLEEP_MS_BETWEEN_QUERIES = 2000;

function buildQueryList() {
  const queries = [];
  for (const country of COUNTRIES) {
    for (const city of country.cities) {
      for (const category of CATEGORIES) {
        queries.push({
          country: country.code,
          countryName: country.name,
          city,
          category,
          lang: country.lang,
        });
      }
    }
  }
  return queries;
}

function loadCursor() {
  if (!fs.existsSync(CURSOR_PATH)) return { index: 0 };
  try {
    return JSON.parse(fs.readFileSync(CURSOR_PATH, 'utf8'));
  } catch {
    return { index: 0 };
  }
}

function saveCursor(cursor) {
  fs.mkdirSync(path.dirname(CURSOR_PATH), { recursive: true });
  fs.writeFileSync(CURSOR_PATH, JSON.stringify(cursor, null, 2));
}

function csvEscape(value) {
  const s = String(value ?? '');
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function appendCsvRows(rows) {
  const isNew = !fs.existsSync(CSV_PATH);
  fs.mkdirSync(path.dirname(CSV_PATH), { recursive: true });
  const header = 'score,country,city,category,business,rating,reviews,phone,address,maps_url,outreach_message,source,confidence,verified_date\n';
  const lines = rows.map((r) =>
    [r.score, r.country, r.city, r.category, r.business, r.rating, r.reviews, r.phone, r.address, r.maps_url, r.outreach_message, r.source, r.confidence, r.verified_date]
      .map(csvEscape)
      .join(',')
  );
  fs.appendFileSync(CSV_PATH, (isNew ? header : '') + lines.join('\n') + (lines.length ? '\n' : ''));
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const allQueries = buildQueryList();
  const cursor = loadCursor();
  const seen = dedup.load();

  const batch = [];
  for (let i = 0; i < Math.min(MAX_QUERIES, allQueries.length); i++) {
    batch.push(allQueries[(cursor.index + i) % allQueries.length]);
  }
  cursor.index = (cursor.index + batch.length) % allQueries.length;

  console.log(`Corriendo ${batch.length} queries (de ${allQueries.length} totales)...`);

  const newRows = [];

  for (const query of batch) {
    console.log(`  -> [${query.country}] "${query.category}" en ${query.city}`);
    try {
      // Nombres de campo asumidos para compass~crawler-google-places --
      // verificar contra la pestaña "Input" del actor antes de la primera
      // corrida real (ver nota en config.js).
      const items = await runActorSync(GOOGLE_MAPS_ACTOR, {
        searchStringsArray: [query.category],
        locationQuery: query.city,
        maxCrawledPlacesPerSearch: MAX_PLACES_PER_SEARCH,
        language: query.lang,
      });

      // Filtro propio (no confiamos en un input param de rating que no
      // confirmamos que exista): 4+ estrellas Y sin sitio web.
      const qualified = items.filter((p) => {
        const rating = p.totalScore ?? p.rating ?? 0;
        const website = p.website || p.site || null;
        return rating >= MIN_RATING && !website;
      });

      const ids = qualified.map((p) => p.placeId || p.url);
      const freshIds = dedup.filterNew(seen, ids);
      const fresh = qualified.filter((p) => freshIds.includes(p.placeId || p.url));

      for (const p of fresh) {
        const businessName = p.title || p.name || '';
        const rating = p.totalScore ?? p.rating ?? null;
        newRows.push({
          score: 'Warm',
          country: query.country,
          city: query.city,
          category: query.category,
          business: businessName,
          rating: rating ?? '',
          reviews: p.reviewsCount ?? p.reviews ?? '',
          phone: p.phone || p.phoneUnformatted || '',
          address: p.address || '',
          maps_url: p.url || p.googleMapsUrl || '',
          outreach_message: buildOutreachMessage({ businessName, rating, category: query.category }),
          source: 'google-maps-scraper(apify)',
          confidence: p.phone ? 'Medium' : 'Low',
          verified_date: new Date().toISOString().slice(0, 10),
        });
      }

      dedup.markSeen(seen, freshIds);
    } catch (err) {
      console.error(`  ERROR en "${query.category}" [${query.city}]: ${err.message}`);
    }

    await sleep(SLEEP_MS_BETWEEN_QUERIES);
  }

  if (newRows.length) {
    appendCsvRows(newRows);
    console.log(`\n${newRows.length} leads nuevos agregados a ${CSV_PATH}`);
  } else {
    console.log('\nSin leads nuevos esta corrida (todo ya visto, o sin resultados calificados).');
  }

  dedup.save(seen);
  saveCursor(cursor);
}

main().catch((err) => {
  console.error('Fallo el worker:', err);
  process.exit(1);
});
