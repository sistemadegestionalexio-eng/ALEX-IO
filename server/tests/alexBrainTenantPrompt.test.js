/**
 * tests/alexBrainTenantPrompt.test.js — ítem 5 de docs/PENDIENTES-ALEXIO.md.
 *
 * El commit 822795e agregó la regla "nunca le pidas contacto al cliente"
 * al systemCore de un bot de TENANT (comercio real) en alexBrain.js, pero
 * no quedó protegida por ningún test -- es el ítem de más riesgo del
 * proyecto: pedirle datos personales a un cliente final en WhatsApp es la
 * vía rápida al ban del número, y el ban no se apela.
 *
 * Este test llama a la función REAL que arma ese prompt
 * (buildTenantSystemCore, extraída de generateResponse() para que sea
 * testeable) -- si alguien borra la regla, este test se cae.
 *
 * Deliberadamente NO prueba el prompt de venta de ALEX IO (modo demo):
 * ese sí debe pedir contacto (es el embudo de ventas de ALEX IO sobre SUS
 * propios prospectos, no el bot de un comercio hablando con SUS clientes).
 */
const test = require('node:test');
const { after } = test;
const assert = require('node:assert/strict');
const { buildTenantSystemCore } = require('../services/alexBrain.js');

// Pedido A (12 dic 2026): el process.exit(0) que había acá era un parche --
// cortaba el proceso de este archivo a la fuerza en vez de dejarlo terminar
// solo, y eso le rompía el reporte a OTRO worker de node --test una de cada
// tres corridas ("Unable to deserialize cloned data..."). La causa real de
// por qué el proceso no terminaba solo ya se arregló en la fuente
// (alexBrain.js:399 -- checkperiod:0 en vez de 300 -- y corsConfig.js, que
// arrancaba un setInterval sin unref() apenas se importaba el módulo).
// .close() solo libera el handle del NodeCache de este proceso de test.
after(() => {
    if (global.responseCache && typeof global.responseCache.close === 'function') {
        global.responseCache.close();
    }
});

test('buildTenantSystemCore -- incluye la regla de no pedir contacto al cliente', () => {
    const prompt = buildTenantSystemCore('Bot de la Clínica', 'Sos el asistente de una clínica dental en Brasil.');

    assert.match(
        prompt,
        /[Nn]unca le pidas al cliente su tel[ée]fono, celular, WhatsApp o correo/,
        'si esta línea se borra del prompt de un bot de TENANT, un cliente final puede terminar baneando el número por pedido de datos de contacto'
    );
});

test('buildTenantSystemCore -- nunca sugiere "te contacta un asesor" fuera de la config explícita del comercio', () => {
    const prompt = buildTenantSystemCore('Bot de la Clínica', 'Sos el asistente de una clínica dental en Brasil.');

    assert.match(
        prompt,
        /No ofrezcas "te contacta un asesor" ni nada similar salvo que esté explícitamente en tus instrucciones de configuración arriba/
    );
});

test('buildTenantSystemCore -- deriva a un humano SIN pedir ningún dato', () => {
    const prompt = buildTenantSystemCore('Bot de la Clínica', 'Sos el asistente de una clínica dental en Brasil.');

    assert.match(
        prompt,
        /derivá SIN pedir ningún dato/
    );
});

test('buildTenantSystemCore -- interpola el nombre real del bot y las instrucciones del comercio', () => {
    const prompt = buildTenantSystemCore('Dr. Pérez Odontología', 'Agendá turnos de limpieza dental.');

    assert.ok(prompt.includes('Eres Dr. Pérez Odontología.'));
    assert.ok(prompt.includes('Agendá turnos de limpieza dental.'));
});
