/**
 * server/utils/csvParse.js
 *
 * Parser de CSV mínimo, sin dependencias nuevas (25 nov 2026, carga
 * masiva de alumnos para la demo de recordatorios de curso) -- alcanza
 * para 6 columnas simples. Soporta campos entre comillas con comas y
 * comillas escapadas (""), que es lo que exporta cualquier Excel/Sheets
 * real; no soporta saltos de línea dentro de un campo (no hace falta
 * para este caso de uso).
 *
 * Función pura, sin base ni red -- mismo criterio que
 * utils/courseEnrolleeBulk.js.
 */

function parseCsvLine(line) {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (inQuotes) {
            if (c === '"') {
                if (line[i + 1] === '"') { cur += '"'; i++; }
                else inQuotes = false;
            } else {
                cur += c;
            }
        } else if (c === '"') {
            inQuotes = true;
        } else if (c === ',') {
            out.push(cur);
            cur = '';
        } else {
            cur += c;
        }
    }
    out.push(cur);
    return out;
}

/** Convierte el texto completo de un CSV (con fila de encabezados) en un
 *  array de objetos {columna: valor}. Tira si no hay encabezado o si el
 *  archivo está vacío -- el caller decide cómo reportar eso al cliente. */
function parseCsv(text) {
    const lines = String(text).split(/\r\n|\r|\n/).filter((l) => l.trim() !== '');
    if (lines.length === 0) throw new Error('el archivo está vacío');

    const headers = parseCsvLine(lines[0]).map((h) => h.trim());
    if (headers.length === 0 || headers.every((h) => h === '')) {
        throw new Error('falta la fila de encabezados (name,phone,email,course_name,expires_at)');
    }

    const rows = [];
    for (let i = 1; i < lines.length; i++) {
        const values = parseCsvLine(lines[i]);
        const row = {};
        headers.forEach((h, idx) => {
            row[h] = values[idx] !== undefined ? values[idx].trim() : '';
        });
        rows.push(row);
    }
    return rows;
}

module.exports = { parseCsv, parseCsvLine };
