// Cliente mínimo REST para Apify (sin dependencias nuevas: usa fetch nativo
// de Node 18+, ya usado en el resto del proyecto).

const APIFY_API_TOKEN = process.env.APIFY_API_TOKEN;

async function runActorSync(actorId, input) {
  if (!APIFY_API_TOKEN) {
    throw new Error(
      'Falta APIFY_API_TOKEN en el entorno. Crear cuenta en apify.com, generar un token en Settings > Integrations, y ponerlo en .env (no lo pida ni lo genere un agente por usted).'
    );
  }

  const url = `https://api.apify.com/v2/acts/${actorId}/run-sync-get-dataset-items?token=${APIFY_API_TOKEN}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Apify actor ${actorId} failed: ${res.status} ${text.slice(0, 300)}`);
  }

  return res.json();
}

module.exports = { runActorSync };
