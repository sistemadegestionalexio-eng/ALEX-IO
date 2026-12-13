/**
 * _silencio.cjs — precargado en los tests con `--require`.
 *
 * Motivo (13 dic 2026): el runner de Node (20 y 22) rompe con
 * "Unable to deserialize cloned data" cuando un test imprime UTF-8 multibyte
 * (emojis, tildes). Ya pasó con tres archivos distintos y silenciarlos uno por
 * uno es whack-a-mole: es el framing del IPC, no los tests.
 *
 * Este preload apaga la salida de los hijos. Los tests que necesitan espiar
 * console (los que reasignan console.error) siguen funcionando: reasignan
 * después de este archivo.
 *
 * Se aplica SOLO en CI (NODE_OPTIONS en el workflow), no en local.
 */
const noop = () => {};
for (const canal of ['log', 'info', 'warn', 'debug', 'trace']) {
    console[canal] = noop;
}
