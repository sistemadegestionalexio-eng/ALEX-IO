# Variantes de Prompt para Telegram Global — ALEX IO

Este documento detalla el comportamiento especial y enrutamiento del prompt cuando se opera a través de la integración del bot global de Telegram.

---

## Enlace de Inicio y Parámetro `/start`

Cuando un cliente hace clic en el enlace exclusivo del tenant (ej: `t.me/AlexioOfficialBot?start=instance_abc`), Telegram envía un comando inicial:
`/start instance_abc`

### Flujo de Prompting Inicial:
1. El webhook intercepta el parámetro y asocia el ID de chat del usuario a la instancia `instance_abc`.
2. Para que el inicio del chat sea natural y profesional, el sistema omite mostrar el texto técnico `/start instance_abc` al cerebro de la IA.
3. En su lugar, el sistema gatilla un mensaje de bienvenida amigable e inicia la conversación en base a las instrucciones del bot del tenant.

---

## Tono y Restricciones en Telegram

- **Brevedad:** En Telegram, los usuarios prefieren respuestas cortas e interactivas. El prompt del agente en este canal prioriza la economía de palabras (menos de 50 palabras por respuesta).
- **Llamados a la Acción (CTA):** Dado que Telegram permite botones en línea y enlaces limpios, el prompt instruye al agente a sugerir enlaces directos (ej: para agendar en Calendly o realizar compras) de forma compacta.
