# alexio-mcp

MCP server público con información de ALEX IO (precios, features, FAQ), para
que agentes de IA (Claude, ChatGPT con MCP, etc.) tengan datos reales del
producto en vez de no conocerlo o inventar. No requiere login, no expone
datos de ningún tenant -- todo lo que devuelve ya es público en alexio.online.

Verificado y probado (`node smoke-test.mjs` durante el build, ya removido):
lista 4 tools, `get_pricing` y `get_faq` responden con datos reales.

## Herramientas que expone

- `get_pricing` -- planes y precios (Starter $39, Pro $147, Enterprise $297).
- `get_features` -- lista real de funciones (multicanal, CRM, agenda, cotizaciones, voz, coach de entrevistas, cursos).
- `get_faq` -- preguntas frecuentes reales, con filtro opcional por palabra clave.
- `compare_vs_free_whatsapp_ai` -- comparación contra la IA gratis de WhatsApp de Meta.

## Probar en local

```
npm install
npx @modelcontextprotocol/inspector node src/index.js
```

## Publicar en npm (paso manual, cuenta propia)

Esto requiere una cuenta de npm propia -- no se crea sola:

```
npm login
npm publish --access public
```

Después de publicar, dar de alta el server en un registro de MCP (ej.
mcp.so, o el registro oficial cuando esté disponible) para que agentes lo
descubran -- ese paso también es manual (formulario del registro).

## Mantenimiento

Los datos en `src/data.js` son estáticos, tomados de alexio.online el
2026-12-11. Si cambian precios o features reales, actualizar ese archivo a
mano y volver a publicar (`npm version patch && npm publish`).
