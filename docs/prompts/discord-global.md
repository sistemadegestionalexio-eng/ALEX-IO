# Variantes de Prompt para Discord Global — ALEX IO

Este documento detalla el comportamiento especial y el enrutamiento del prompt al interactuar con el bot global de Discord.

---

## Formato del Prompt en Discord

En Discord, las conversaciones suelen desarrollarse en servidores públicos (Guilds/Channels) o en mensajes directos (DMs). Esto influye en el comportamiento del bot:

### Adaptación del Comportamiento en Servidores Públicos:
- **Menciones:** El bot es instruido para responder únicamente cuando es mencionado (ej. `@AlexioBot`) o a través de comandos específicos.
- **Tono Grupal:** En canales públicos, el bot adopta un tono de facilitador o moderador de soporte técnico de la empresa `{{companyName}}`, en lugar de un vendedor uno-a-uno (como ocurre en WhatsApp).
- **Formateo Markdown:** Discord soporta un formateo Markdown avanzado (negritas, bloques de código, citas). El prompt base se amplía para indicarle a la IA que estructure las respuestas técnicas usando bloques de código o listas viñeteadas cuando sea relevante.

---

## Enrutamiento por Servidor (Guild ID)

El backend mapea la interacción buscando el `guild_id` en la tabla `whatsapp_sessions`. Una vez resuelto, se carga el prompt del bot del tenant:
- **Canales restringidos:** El bot es guiado para ignorar chats en canales que no estén explícitamente autorizados en su panel de control.
