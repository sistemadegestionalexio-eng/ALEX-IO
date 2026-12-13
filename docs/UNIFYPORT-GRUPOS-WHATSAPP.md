# Grupos de WhatsApp vía UnifyPort — mecanismo y riesgo

**Estado: investigación cerrada. No se escribió código.** Decisión pendiente del dueño.

## Pregunta

Si UnifyPort ofrece grupos de WhatsApp, ¿es por la **API oficial** (Meta Cloud API) o por un **método no oficial** (sesión/dispositivo tipo Baileys)? La Cloud API **no soporta grupos**, así que cualquier grupos implica salirse de lo oficial.

## Hallazgo: **no oficial**

La documentación de autorización de WhatsApp de UnifyPort describe el mecanismo:

> "WhatsApp **QR pairing**: call `/auth/qr/start` to start a **device session**. … `provider_data.device_os` / `device_platform` control the **device fingerprint**"
> — https://www.unifyport.ai/docs/provider-guide/provider-auth-whatsapp/

**"Device session" y "device fingerprint"** son, literalmente, vincular un **WhatsApp Web**. Es el mismo mecanismo que Baileys.

Y la disponibilidad de grupos lo confirma:

| Canal | Grupos | Autorización |
|---|---|---|
| `whatsapp` | **sí** — https://www.unifyport.ai/zh-TW/docs/groups/list-groups/ | **QR / device session** |
| `whatsapp-protocol` | **no** — *"groups are unsupported"* — https://www.unifyport.ai/docs/provider-guide/provider-auth-whatsapp-protocol/ | session |

**Si hay grupos, no es la API oficial.** La Cloud API de Meta no expone grupos; no existe una vía oficial que UnifyPort pueda usar.

## Riesgo, en criollo

- El número del cliente queda **vinculado como dispositivo**: Meta puede **banearlo sin apelación**.
- El riesgo no es solo del grupo: afecta a **toda la cuenta de WhatsApp** de ese cliente (los 1:1 también).
- No es teórico: es la razón por la que la API oficial no lo ofrece.

## Recomendación

1. **No incluir grupos como beneficio de ningún plan.**
2. Si el dueño decide ofrecerlos: **función opcional**, con el riesgo **escrito y aceptado** por el cliente, y **número dedicado** (nunca el principal del negocio).
3. **No prometerlo** hasta tener la decisión.

## Pendiente de verificar (si se avanza)

- Si el canal `whatsapp` de UnifyPort tiene también un **camino oficial** (token de WABA) además del QR. La doc de auth que leímos solo describe el QR.
- Límites y comportamiento de grupos (crear, agregar miembros, envío): existen endpoints, no los probamos.
