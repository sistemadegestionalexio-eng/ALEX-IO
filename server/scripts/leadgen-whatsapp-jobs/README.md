# Leadgen: señal de contratación "soporte WhatsApp"

Busca pymes en US/MX/BR/CO que están publicando vacantes para un humano que
atienda WhatsApp (soporte, ventas, community manager). Es la señal de compra
más fuerte para ALEX IO: ya reconocieron el problema y ya tienen presupuesto
asignado para resolverlo con una persona -- el pitch es ofrecerles la versión
en IA, más barata y sin turnos.

No scrapea Indeed/Computrabajo/OCC/Catho directamente. Busca vía Google
Search (actor de Apify `apify/google-search-scraper`) con `site:` filters,
lo que evita pegarle directo a esos boards y bajar el riesgo de bloqueo.

## Setup

1. Crear cuenta en [apify.com](https://apify.com) (gratis para empezar) y
   generar un token en *Settings > Integrations*.
2. `cp .env.example .env` y pegar el token en `APIFY_API_TOKEN`.
3. Poner el número real del demo de ALEX IO en `ALEXIO_DEMO_WHATSAPP_NUMBER`.
4. Correr desde la carpeta `server/` del proyecto (para que encuentre
   `node_modules/dotenv` ya instalado ahí):
   ```
   node scripts/leadgen-whatsapp-jobs/run.js
   ```

## Qué hace cada corrida

- Toma hasta `LEADGEN_MAX_QUERIES` combinaciones país+keyword (rota con un
  cursor para no repetir siempre las mismas primero).
- Por cada una, pide a Apify los resultados de Google para
  `(site:board1 OR site:board2 ...) "keyword"`.
- Filtra URLs ya vistas (`output/seen-urls.json`).
- Para las nuevas, intenta adivinar el nombre de la empresa desde el título
  del resultado (heurística simple, no siempre acierta -- revisar a mano las
  de confianza "Low").
- Genera el mensaje de outreach (invita a probar ALEX IO en vivo, no es un
  pitch de venta) y lo agrega a `output/leads-whatsapp-signal.csv`.

## Costos

Cada query consume créditos de Apify (actor de Google Search). El plan free
alcanza para probar; para correr esto regularmente conviene un plan de pago
de Apify -- decisión y gasto del dueño, no se activa solo.

## Limitación conocida

La extracción de nombre de empresa/teléfono es heurística (regex sobre el
título del resultado de búsqueda), no un parser por sitio. Las filas con
confianza "Low" conviene revisarlas a mano antes de mandar el mensaje.
