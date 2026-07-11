#!/usr/bin/env node
/**
 * Automatización de DNS de Cloudflare para el Protocolo Fénix.
 * Ver DISASTER_RECOVERY_PROTOCOL.md, Fase 0.4 (bajar el TTL en tiempos
 * de paz) y Fase 3/4 (cortar el DNS de verdad durante un incidente real,
 * sin depender de clickear el dashboard bajo presión).
 *
 * Variables de entorno requeridas (nunca hardcodeadas, nunca committeadas):
 *   CLOUDFLARE_API_TOKEN  - token con permiso Zone:DNS:Edit para el dominio
 *                           (Cloudflare Dashboard -> Perfil -> API Tokens ->
 *                           Create Token -> plantilla "Edit zone DNS")
 *   CLOUDFLARE_DOMAIN     - ej. alexio.online (se resuelve el Zone ID solo)
 *
 * Uso:
 *   node scripts/cloudflare-dns.js list
 *   node scripts/cloudflare-dns.js lower-ttl <nombre-record> [ttl-segundos]
 *   node scripts/cloudflare-dns.js update <nombre-record> <nuevo-valor> [--proxied|--no-proxied]
 *
 * Ejemplos:
 *   node scripts/cloudflare-dns.js lower-ttl alexio.online 300
 *   node scripts/cloudflare-dns.js lower-ttl api.alexio.online 300
 *   node scripts/cloudflare-dns.js update api.alexio.online 178.62.10.5
 */

const API_TOKEN = process.env.CLOUDFLARE_API_TOKEN;
const DOMAIN = process.env.CLOUDFLARE_DOMAIN;
const API_BASE = 'https://api.cloudflare.com/client/v4';

function requireEnv() {
    if (!API_TOKEN) {
        console.error('Falta CLOUDFLARE_API_TOKEN');
        process.exit(1);
    }
    if (!DOMAIN) {
        console.error('Falta CLOUDFLARE_DOMAIN (ej. alexio.online)');
        process.exit(1);
    }
}

async function cf(path, options = {}) {
    const res = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers: {
            'Authorization': `Bearer ${API_TOKEN}`,
            'Content-Type': 'application/json',
            ...(options.headers || {})
        }
    });
    const data = await res.json();
    if (!data.success) {
        console.error('[cloudflare-dns] Error de la API:', JSON.stringify(data.errors, null, 2));
        process.exit(1);
    }
    return data.result;
}

async function getZoneId() {
    const zones = await cf(`/zones?name=${encodeURIComponent(DOMAIN)}`);
    if (!zones.length) {
        console.error(`[cloudflare-dns] No se encontró una zona para ${DOMAIN} — ¿el token tiene acceso a esta zona?`);
        process.exit(1);
    }
    return zones[0].id;
}

async function getRecord(zoneId, name) {
    const records = await cf(`/zones/${zoneId}/dns_records?name=${encodeURIComponent(name)}`);
    if (!records.length) {
        console.error(`[cloudflare-dns] No se encontró un record DNS llamado "${name}" en ${DOMAIN}`);
        process.exit(1);
    }
    return records[0];
}

async function listRecords() {
    const zoneId = await getZoneId();
    const records = await cf(`/zones/${zoneId}/dns_records?per_page=100`);
    console.log(`Records DNS de ${DOMAIN}:\n`);
    for (const r of records) {
        const ttlLabel = r.ttl === 1 ? 'auto (Cloudflare gestiona)' : `${r.ttl}s`;
        console.log(`  ${r.type.padEnd(6)} ${r.name.padEnd(35)} -> ${String(r.content).padEnd(30)} TTL: ${ttlLabel}  proxied: ${r.proxied}`);
    }
}

async function lowerTtl(name, ttl) {
    const targetTtl = parseInt(ttl || '300', 10);
    const zoneId = await getZoneId();
    const record = await getRecord(zoneId, name);

    if (record.proxied) {
        console.log(`[cloudflare-dns] "${name}" está proxied (naranja) — Cloudflare ya maneja el TTL internamente y lo cambia solo en segundos cuando el registro se actualiza. No hace falta tocar nada acá.`);
        return;
    }

    console.log(`[cloudflare-dns] TTL actual de ${name}: ${record.ttl}s. Bajando a ${targetTtl}s...`);
    await cf(`/zones/${zoneId}/dns_records/${record.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ttl: targetTtl })
    });
    console.log(`[cloudflare-dns] ✅ TTL de ${name} ahora es ${targetTtl}s.`);
    console.log(`[cloudflare-dns] Nota: la propagación de ESTE cambio todavía tarda según el TTL VIEJO en los cachés existentes. A partir de ahora, cualquier cambio futuro de IP en este record sí propaga rápido.`);
}

async function updateRecord(name, newValue, proxiedFlag) {
    const zoneId = await getZoneId();
    const record = await getRecord(zoneId, name);

    const payload = {
        type: record.type,
        name: record.name,
        content: newValue,
        ttl: record.ttl,
        proxied: proxiedFlag === undefined ? record.proxied : proxiedFlag
    };

    console.log(`[cloudflare-dns] Cambiando ${name}: ${record.content} -> ${newValue}`);
    await cf(`/zones/${zoneId}/dns_records/${record.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
    });
    console.log(`[cloudflare-dns] ✅ ${name} ahora apunta a ${newValue}.`);
}

async function main() {
    requireEnv();
    const [, , cmd, ...args] = process.argv;

    switch (cmd) {
        case 'list':
            await listRecords();
            break;
        case 'lower-ttl': {
            const [name, ttl] = args;
            if (!name) { console.error('Uso: lower-ttl <nombre-record> [ttl-segundos]'); process.exit(1); }
            await lowerTtl(name, ttl);
            break;
        }
        case 'update': {
            const [name, value, flag] = args;
            if (!name || !value) { console.error('Uso: update <nombre-record> <nuevo-valor> [--proxied|--no-proxied]'); process.exit(1); }
            const proxiedFlag = flag === '--proxied' ? true : flag === '--no-proxied' ? false : undefined;
            await updateRecord(name, value, proxiedFlag);
            break;
        }
        default:
            console.error('Uso: node scripts/cloudflare-dns.js <list|lower-ttl|update> [...args]');
            process.exit(1);
    }
}

main().catch(err => {
    console.error('[cloudflare-dns] Error inesperado:', err.message);
    process.exit(1);
});
