#!/usr/bin/env node
// Worker de prospección por señal de contratación: busca pymes publicando
// vacantes de "soporte/atención por WhatsApp" (US/MX/BR/CO) vía Google Search
// (Apify), no scrapea Indeed/Computrabajo directo -> menor riesgo de ToS/ban.
//
// Uso:
//   APIFY_API_TOKEN=xxx node run.js
//   LEADGEN_MAX_QUERIES=5 node run.js   (controla gasto por corrida)
//
// Salida: output/leads-whatsapp-signal.csv (append), output/seen-urls.json

require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const fs = require('fs');
const path = require('path');
const { runActorSync } = require('./apifyClient');
const dedup = require('./dedupTracker');
const {
  KEYWORDS,
  COUNTRIES,
  GOOGLE_SEARCH_ACTOR,
  INDEED_DIRECT_ACTOR,
  INDEED_DIRECT_COUNTRY,
  RESULTS_PER_QUERY,
  buildOutreachMessage,
} = require('./config');

// Forma de input asumida para khadinakbar~jobs-scraper (actor de tercero, no
// mantenido por Apify) -- VERIFICAR contra la pestaña "Input" del actor en
// apify.com antes de la primera corrida real. Si los nombres de campo
// cambiaron, ajustar solo esto.
function buildIndeedDirectInput(keyword) {
  return {
    query: keyword,
    location: 'United States',
    platforms: ['indeed'],
    maxItems: RESULTS_PER_QUERY,
  };
}

// Mapeo defensivo: un actor de tercero puede nombrar los campos distinto
// (company vs companyName, url vs jobUrl). Probamos variantes conocidas.
function mapIndeedItem(item) {
  const company = item.company || item.companyName || item.company_name || null;
  const url = item.url || item.jobUrl || item.link || null;
  const title = item.title || item.jobTitle || '';
  const description = item.description || item.snippet || '';
  return { title, url, description, company };
}

const CSV_PATH = path.join(__dirname, 'output', 'leads-whatsapp-signal.csv');
const CURSOR_PATH = path.join(__dirname, 'output', 'cursor.json');
const MAX_QUERIES = parseInt(process.env.LEADGEN_MAX_QUERIES || '10', 10);
const SLEEP_MS_BETWEEN_QUERIES = 2000; // rate-limit propio, no solo del board

function buildQueryList() {
  const queries = [];
  for (const country of COUNTRIES) {
    const isIndeedDirect = country.code === INDEED_DIRECT_COUNTRY;
    for (const kw of KEYWORDS) {
      if (isIndeedDirect) {
        queries.push({
          mode: 'indeed-direct',
          country: country.code,
          countryName: country.name,
          keyword: kw,
        });
      } else {
        const siteFilter = country.sites.map((s) => `site:${s}`).join(' OR ');
        queries.push({
          mode: 'google-search',
          country: country.code,
          countryName: country.name,
          keyword: kw,
          q: `(${siteFilter}) "${kw}"`,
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
  const header = 'score,country,keyword,title,url,snippet,outreach_message,source,confidence,verified_date\n';
  const lines = rows.map((r) =>
    [r.score, r.country, r.keyword, r.title, r.url, r.snippet, r.outreach_message, r.source, r.confidence, r.verified_date]
      .map(csvEscape)
      .join(',')
  );
  fs.appendFileSync(CSV_PATH, (isNew ? header : '') + lines.join('\n') + (lines.length ? '\n' : ''));
}

function guessCompanyFromSnippet(title, snippet) {
  // Heurística simple -- en la mayoría de los job boards el título trae
  // "Puesto - Empresa" o "Empresa busca Puesto". No es perfecto: revisar a mano.
  const dashSplit = title.split(/[-|–]/).map((s) => s.trim());
  if (dashSplit.length > 1) return dashSplit[dashSplit.length - 1];
  return null;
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
    const label = query.mode === 'indeed-direct' ? `Indeed directo` : query.q;
    console.log(`  -> [${query.country}] "${query.keyword}" (${label})`);
    try {
      let results = [];
      let source;

      if (query.mode === 'indeed-direct') {
        const items = await runActorSync(INDEED_DIRECT_ACTOR, buildIndeedDirectInput(query.keyword));
        results = items.map(mapIndeedItem).filter((r) => r.url);
        source = 'indeed-direct(apify)';
      } else {
        const items = await runActorSync(GOOGLE_SEARCH_ACTOR, {
          queries: query.q,
          resultsPerPage: RESULTS_PER_QUERY,
          maxPagesPerQuery: 1,
        });
        results = (items[0]?.organicResults || items[0]?.results || items)
          .filter((r) => r && r.url)
          .slice(0, RESULTS_PER_QUERY);
        source = 'google-search-scraper(apify)';
      }

      const freshUrls = dedup.filterNew(seen, results.map((r) => r.url));
      const freshResults = results.filter((r) => freshUrls.includes(r.url));

      for (const r of freshResults) {
        const companyGuess = r.company || guessCompanyFromSnippet(r.title || '', r.description || '');
        newRows.push({
          score: 'Hot',
          country: query.country,
          keyword: query.keyword,
          title: r.title || '',
          url: r.url,
          snippet: r.description || '',
          outreach_message: buildOutreachMessage({ companyGuess, countryName: query.countryName }),
          source,
          confidence: companyGuess ? (r.company ? 'High' : 'Medium') : 'Low',
          verified_date: new Date().toISOString().slice(0, 10),
        });
      }

      dedup.markSeen(seen, freshUrls);
    } catch (err) {
      console.error(`  ERROR en query "${query.keyword}" [${query.country}]: ${err.message}`);
    }

    await sleep(SLEEP_MS_BETWEEN_QUERIES);
  }

  if (newRows.length) {
    appendCsvRows(newRows);
    console.log(`\n${newRows.length} leads nuevos agregados a ${CSV_PATH}`);
  } else {
    console.log('\nSin leads nuevos esta corrida (todo ya visto, o sin resultados).');
  }

  dedup.save(seen);
  saveCursor(cursor);
}

main().catch((err) => {
  console.error('Fallo el worker:', err);
  process.exit(1);
});
