/**
 * Validación y normalización de la carga masiva de alumnos — funciones puras,
 * sin base ni red, para poder testearlas rápido (mismo criterio que
 * utils/courseReminderTemplate.js: lo que no necesita infraestructura no la
 * importa).
 *
 * Regla del lote: una fila mala NO aborta el resto. Si el cliente sube 200 y
 * una tiene el teléfono vacío, se cargan 199 y se reporta cuál falló. Abortar
 * todo obliga a adivinar dónde estaba el error.
 */
const MAX_FILAS = 500;
const MAX_NOMBRE = 120;
const MAX_CURSO = 200;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Deja solo dígitos y un '+' inicial. Devuelve '' si no queda nada usable. */
function normalizarTelefono(phone) {
    if (typeof phone !== 'string' && typeof phone !== 'number') return '';
    let s = String(phone).trim();
    const prefijo = s.startsWith('+') ? '+' : '';
    const digitos = s.replace(/\D/g, '');
    if (digitos.length < 8) return '';
    return prefijo + digitos;
}

/** Fecha ISO a medianoche: 'YYYY-MM-DD'. Acepta Date o string. */
function normalizarFecha(valor) {
    if (!valor) return null;
    const d = new Date(valor);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().slice(0, 10);
}

/**
 * Valida una fila. Devuelve `{ ok: true, value }` o `{ ok: false, reason }`.
 * Los motivos son para el cliente final: dicen QUÉ campo, no "error".
 */
function validarFila(row, hoy = new Date()) {
    if (!row || typeof row !== 'object') return { ok: false, reason: 'fila vacía' };

    const name = typeof row.name === 'string' ? row.name.trim() : '';
    if (!name) return { ok: false, reason: 'name es requerido' };
    if (name.length > MAX_NOMBRE) return { ok: false, reason: `name supera ${MAX_NOMBRE} caracteres` };

    const phone = normalizarTelefono(row.phone);
    if (!phone) return { ok: false, reason: 'phone inválido (mínimo 8 dígitos)' };

    const course_name = typeof row.course_name === 'string' ? row.course_name.trim() : '';
    if (!course_name) return { ok: false, reason: 'course_name es requerido' };
    if (course_name.length > MAX_CURSO) return { ok: false, reason: `course_name supera ${MAX_CURSO} caracteres` };

    const expires_at = normalizarFecha(row.expires_at);
    if (!expires_at) return { ok: false, reason: 'expires_at inválido' };
    // Un curso ya vencido no genera recordatorios: sería una fila muerta.
    const hoyISO = new Date(hoy).toISOString().slice(0, 10);
    if (expires_at < hoyISO) return { ok: false, reason: 'expires_at ya pasó' };

    let email = null;
    if (row.email != null && String(row.email).trim() !== '') {
        email = String(row.email).trim().toLowerCase();
        if (!EMAIL_RE.test(email)) return { ok: false, reason: 'email inválido' };
    }

    return {
        ok: true,
        value: {
            name,
            phone,
            email,
            course_name,
            expires_at,
            instance_id: row.instance_id || null,
        },
    };
}

/**
 * Valida el lote entero y quita duplicados internos por (phone, course_name).
 * La primera aparición gana; las siguientes se marcan `skipped`.
 */
function prepararLote(rows, hoy = new Date()) {
    if (!Array.isArray(rows)) return { error: 'enrollees debe ser un array' };
    if (rows.length === 0) return { error: 'enrollees está vacío' };
    if (rows.length > MAX_FILAS) return { error: `máximo ${MAX_FILAS} filas por lote (llegaron ${rows.length})` };

    const vistos = new Set();
    const validas = [];
    const resultados = [];

    rows.forEach((row, line) => {
        const r = validarFila(row, hoy);
        if (!r.ok) {
            resultados.push({ line, status: 'failed', reason: r.reason });
            return;
        }
        const clave = `${r.value.phone}|${r.value.course_name}`;
        if (vistos.has(clave)) {
            resultados.push({ line, status: 'skipped', reason: 'duplicado en el lote' });
            return;
        }
        vistos.add(clave);
        validas.push({ line, value: r.value });
        resultados.push({ line, status: 'pending' });
    });

    return { validas, resultados };
}

/** Parte un array en trozos de `n`. */
function enTrozos(arr, n) {
    const out = [];
    for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
    return out;
}

module.exports = {
    MAX_FILAS,
    normalizarTelefono,
    normalizarFecha,
    validarFila,
    prepararLote,
    enTrozos,
};
