/**
 * _cargarModulos.js — carga todos los módulos de routes/ y services/ y reporta.
 *
 * Se corre en un SUBPROCESO (desde cargaDeModulos.test.js) por dos motivos:
 *  1. algunos módulos dejan handles abiertos (intervalos, clientes), y en el
 *     proceso del runner colgarían la suite;
 *  2. el proceso puede salir con exit code explícito aunque queden handles.
 *
 * Motivo (13 dic 2026): un `require('../../utils/instanceOwnership')` con la
 * ruta mal dejó la app sin arrancar en Render durante cuatro deploys. El código
 * pasaba la suite porque ningún test cargaba ese módulo. Esto lo cierra: si un
 * route o service no carga, el suite falla ANTES de mergear.
 *
 * Uso: node tests/_cargarModulos.js   (sale 0 si todo carga, 2 si algo falla)
 */

const fs = require('fs');
const path = require('path');

// Entorno de relleno: varios módulos crean el cliente de Supabase al cargar y
// tiran "supabaseUrl is required" sin esto.
process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://test.supabase.co';
process.env.SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || 'test-anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-service-role-key';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

// Fallas legítimas: dependencias opcionales no instaladas y un JSON que no
// está en el repo. No son rutas rotas; si alguna se arregla, sobra la entrada.
const CONOCIDAS = {
    'services/adapters/deepgram.js': 'dependencia opcional @deepgram/sdk',
    'services/adapters/google.js': 'dependencia opcional @google-cloud/text-to-speech',
    'services/smartCache.js': 'falta data/commonPhrases.json en el repo',
};

const raices = ['routes', 'services'];
const fallas = [];
const cargados = [];
let total = 0;

function recorrer(dir) {
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entrada.name);
        if (entrada.isDirectory()) { recorrer(p); continue; }
        if (!entrada.name.endsWith('.js')) continue;
        total += 1;
        try {
            require(path.resolve(p));
            cargados.push(path.relative('.', p));
        } catch (e) {
            fallas.push({ archivo: path.relative('.', p), error: e.message.split('\n')[0] });
        }
    }
}

for (const r of raices) {
    if (fs.existsSync(r)) recorrer(r);
}

const inesperadas = fallas.filter((f) => !(f.archivo.replace(/\\/g, '/') in CONOCIDAS));

// El reporte va a un ARCHIVO: los módulos que se cargan imprimen logs por
// stdout y ensuciarían el JSON.
const destino = process.argv[2];
if (destino) {
    fs.writeFileSync(destino, JSON.stringify({
        total,
        cargados: cargados.length,
        fallas,
        inesperadas,
    }, null, 2));
}

for (const f of inesperadas) {
    process.stderr.write(`\n[FALLA] ${f.archivo}: ${f.error}`);
}
process.exit(inesperadas.length === 0 ? 0 : 2);
