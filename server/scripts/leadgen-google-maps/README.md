# Leadgen: señal de reputación "4+ estrellas sin web"

Busca negocios en US/MX/BR/CO con buena reputación en Google Maps (4+
estrellas) que NO tienen sitio web -- no-consumo clásico: el negocio es real
y bueno, simplemente nunca tuvo presencia digital. Pitch doble: VibeCloud les
resuelve la web, ALEX IO el WhatsApp.

Usa el actor oficial de Apify `compass/crawler-google-places` (mantenido por
Apify, 4.7★, el "estándar de facto" para Google Maps).

## Setup

1. Mismo token de Apify que `leadgen-whatsapp-jobs` (una sola cuenta sirve
   para los dos workers).
2. `cp .env.example .env` y completar token, número de WhatsApp demo, y URL
   de VibeCloud.
3. Correr desde `server/`:
   ```
   node scripts/leadgen-google-maps/run.js
   ```

## Qué hace cada corrida

- Toma hasta `LEADGEN_MAX_QUERIES` combinaciones ciudad+categoría (rota con
  cursor, igual que el otro worker).
- Pide a Apify los lugares de Google Maps para esa búsqueda.
- **Filtra nosotros mismos** (no vía input del actor, que no confirmamos que
  soporte rating mínimo): rating ≥ 4.0 Y sin campo `website`.
- Dedupea por `placeId` (`output/seen-places.json`).
- Genera el mensaje de outreach y lo agrega a `output/leads-google-maps.csv`.

## Antes de la primera corrida real

Los nombres de campo de input (`searchStringsArray`, `locationQuery`,
`maxCrawledPlacesPerSearch`) y de output (`totalScore`, `website`, `phone`,
`placeId`) son los documentados como estándar para este actor, pero
**conviene abrir la pestaña "Input" en apify.com/compass/crawler-google-places
antes de gastar créditos en una corrida grande**, por si cambiaron.

## Categorías y ciudades

Editables en `config.js` (`CATEGORIES`, `COUNTRIES[].cities`) -- los valores
por default son un punto de partida genérico, no una lista final.

## Costos

Compass cobra desde ~$1.50 USD por 1000 lugares scrapeados (verificar precio
actual en la página del actor). Cada combinación ciudad+categoría devuelve
hasta `MAX_PLACES_PER_SEARCH` lugares, de los cuales solo una fracción va a
calificar (4+ estrellas y sin web) -- es normal que la mayoría de las
corridas no produzcan leads nuevos en cada ciudad/categoría agotada.
