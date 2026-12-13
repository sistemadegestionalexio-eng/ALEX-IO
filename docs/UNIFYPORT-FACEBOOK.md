# Facebook: Zernio vs UnifyPort — comparativo y plan

**Estado: investigación. No se escribió código ni se tocó producción. Decisión pendiente del dueño.**

## Pregunta

Facebook/Meta hoy está integrado por **Zernio** y el dueño dice que sale **mucho más caro** que por UnifyPort (pricing por cuenta conectada). ¿Conviene migrar?

## Lo que hay hoy (Zernio)

Superficie del adaptador (`server/services/zernioAdapter.js`):

```
sendMessage(to, text)
sendDocument(to, buffer, filename)
sendTemplateMessage(...)   ← solo si platform === 'whatsapp'  (zernioAdapter.js:123)
```

Y el webhook (`routes/zernioWebhook.js`) recibe `platform: 'whatsapp' | 'instagram' | 'facebook'`.

**Para Facebook, hoy se usa texto y documentos. Plantillas no.**

## Lo que ofrece UnifyPort

- **Texto** ✅ — https://www.unifyport.ai/docs/messages/send-text-message/
- **Documentos y media** ✅ — la API de media soporta `document`/`file` en Facebook — https://www.unifyport.ai/docs/messages/send-media-message/
- **Múltiples páginas** por cuenta vía `page_id` (Zernio no lo expone).
- **Pero se autoriza por sesión**: *"Facebook **session authorization** … E2EE user conversations"* — https://clawhub.ai/unifyport/skills/unifyport-device-api

## La diferencia que decide

| | Zernio (hoy) | UnifyPort |
|---|---|---|
| Autorización | **OAuth oficial de Meta** | **Sesión / device** |
| Si se cae | Se reconecta por OAuth | **Re-autenticación manual del cliente** |
| Riesgo de ban | Bajo (canal oficial) | **Real** (equivalente a Baileys) |
| Texto | ✅ | ✅ |
| Documentos | ✅ | ✅ |
| Plantillas (FB) | ❌ | ❌ |
| Múltiples páginas | ❌ | ✅ |

**Conclusión preliminar: el ahorro no compensa.** Migrar Facebook significa **pasar un canal con clientes reales de OAuth oficial a una sesión que se cae y puede ser baneada**. La paridad de mensajes **sí existe** (texto + documentos), pero la **pérdida es de estabilidad y de confianza**, no de features.

## Qué falta para cerrar con números

| # | Dato | Quién |
|---|---|---|
| 1 | **Cuántas cuentas de Facebook** hay conectadas hoy | consulta a la base |
| 2 | Costo actual de esas cuentas en Zernio | factura del dueño |
| 3 | Confirmar que Zernio usa OAuth oficial de Meta para FB | verificación en código |
| 4 | ¿UnifyPort FB cubre comentarios/posts si hoy se usan? | doc |
| 5 | Pricing UnifyPort a ese volumen ($10 / $8 / $5 según tramo) | tabla del proveedor |

## Plan, **si** el dueño decide migrar (no ejecutado)

1. **Paridad primero**: correr un cliente piloto con Facebook en UnifyPort **en paralelo** a Zernio (misma cuenta, solo lectura/eco) durante 2 semanas.
2. **Ventana de corte**: por cuenta, no global. Un cliente por vez, con aviso y ventana acordada.
3. **Rollback**: mantener la cuenta de Zernio **activa y autorizada** hasta 7 días después del corte; el rollback es **repuntar el webhook**, no re-autorizar.
4. **Criterio de aborto**: si en el piloto hay **una** caída de sesión sin recuperación automática en 48 h, no se migra.

**Nada de esto se ejecuta sin la aprobación explícita del dueño.**

## Recomendación

**No migrar por ahora.** Revisar solo si:
- aparece un **camino oficial** de Facebook en UnifyPort, o
- el costo de Zernio se vuelve insostenible **y** el dueño acepta el riesgo de sesión por escrito.
