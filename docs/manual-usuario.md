# Manual de Usuario de ALEX IO v5

¡Bienvenido a **ALEX IO**, la plataforma de inteligencia artificial autónoma diseñada para transformar la atención al cliente, la gestión de prospectos (leads) y las ventas de tu negocio!

Este manual está diseñado para ayudarte a configurar y utilizar la plataforma paso a paso. No necesitas conocimientos técnicos ni de programación; el panel de control está optimizado para que gestiones a tu asistente virtual (bot) de forma sencilla e intuitiva.

---

## Índice General

1. [Onboarding y Configuración Inicial](#1-onboarding-y-configuración-inicial)
2. [Conexión de Canales de Mensajería](#2-conexión-de-canales-de-mensajería)
3. [Personalización y Configuración del Bot](#3-personalización-y-configuración-del-bot)
4. [CRM y Pipeline de Leads Inteligente](#4-crm-y-pipeline-de-leads-inteligente)
5. [Base de Conocimiento (RAG)](#5-base-de-conocimiento-rag)
6. [Memoria a Largo Plazo del Cliente](#6-memoria-a-largo-plazo-del-cliente)
7. [Agenda y Sistema de Reservas Conversacionales](#7-agenda-y-sistema-de-reservas-conversacionales)
8. [Campañas y Broadcast (Envíos Masivos)](#8-campañas-y-broadcast-envíos-masivos)
9. [Chat en Vivo y Tickets de Soporte](#9-chat-en-vivo-y-tickets-de-soporte)
10. [Analíticas, Métricas e Insights Predictivos](#10-analíticas-métricas-e-insights-predictivos)
11. [Planes de Suscripción y Facturación](#11-planes-de-suscripción-y-facturación)
12. [Marca Blanca (White Label) para Agencias](#12-marca-blanca-white-label-para-agencias)
13. [Cumplimiento de Datos y Auditoría Criptográfica](#13-cumplimiento-de-datos-y-auditoría-criptográfica)
14. [Panel de Súper Administrador](#14-panel-de-súper-administrador)
15. [Configuración de Idioma (i18n)](#15-configuración-de-idioma-i18n)

---

## 1. Onboarding y Configuración Inicial

### Registro e Inicio de Sesión
Para acceder a tu cuenta de ALEX IO:
1. Dirígete a la pantalla de acceso.
2. Si tienes marca blanca activada por tu agencia proveedora, verás el logo y colores personalizados de tu agencia, o bien puedes acceder mediante el enlace con el parámetro de agencia (ej. `?agency=tu-agencia`).
3. Puedes ingresar de dos maneras:
   * **Con Google:** Haz clic en el botón de Google para iniciar sesión rápidamente con tu cuenta habitual.
   * **Con Correo y Contraseña:** Ingresa tu dirección de correo electrónico y contraseña. Si no tienes una cuenta, activa la casilla para registrarte. Si olvidaste tu contraseña, haz clic en recuperar y se enviará un enlace de restablecimiento a tu correo.
4. Completa la verificación humana (si el sistema de captcha Turnstile lo solicita en pantalla) y presiona el botón para ingresar.

### Flujo de Bienvenida (Onboarding Flow)
Al entrar por primera vez, verás una guía interactiva de bienvenida de 3 pasos:
1. **Paso 1: Bienvenido al Futuro.** Se te presentarán las ventajas de la inteligencia artificial autónoma multicanal. Haz clic en **Siguiente**.
2. **Paso 2: Configuración Rápida.** Verás una animación de cohete confirmando que tu entorno neural y base de datos privada han sido listados y preparados para operar. Haz clic en **Siguiente**.
3. **Paso 3: Listo para el Despegue.** Verás un resumen de confiabilidad (0% tasa de error, disponibilidad 24/7). Haz clic en **Comenzar Ahora** para entrar al panel de control de tu negocio.

### Asistente de Creación del Bot (Prompt Wizard)
Si no sabes cómo darle instrucciones a tu bot, ALEX IO incluye un asistente guiado por IA de 8 pasos interactivos:
1. **Tipo de Negocio:** Elige la categoría de tu empresa (ej. Restaurante, Clínica, Inmobiliaria) o escribe una personalizada.
2. **Objetivo Principal:** Elige qué quieres que haga el bot (vender, agendar citas, responder dudas, tomar pedidos, etc.).
3. **Personalidad y Tono:** Selecciona cómo debe expresarse (formal, amigable, experto o casual) y configura los extras (si tutear o hablar de "usted", y el nivel de emojis).
4. **Preguntas Frecuentes:** Escribe las dudas más repetidas por tus clientes y sus respuestas. Presiona **Agregar FAQ** para añadir más.
5. **Criterio de Leads Calientes:** Define qué palabras clave (ej. "precio", "comprar") o preguntas demuestran alta intención de compra en tus clientes.
6. **Reglas y Límites:** Elige qué NO debe hacer el bot (ej. no dar precios exactos, no prometer plazos de entrega) y define exactamente cuándo debe transferir la charla a un humano.
7. **Información Clave:** Coloca los datos de contacto principales: Nombre del negocio, Horarios de atención, Ubicación física, Redes sociales/Web y políticas adicionales.
8. **Generación con IA:** Al finalizar, el sistema procesará la información y te generará un prompt (instrucción avanzada) estructurado por la IA en secciones (Rol, Misión, Flujo de conversación, Manejo de objeciones y Restricciones). Podrás copiarlo o guardarlo directamente para tu bot.

### Asistente Empresarial (Enterprise Wizard)
Para configuraciones avanzadas corporativas, el asistente empresarial te guía a través de 5 pestañas:
1. **Identidad:** Define el nombre público del bot y selecciona una plantilla por industria preconfigurada.
2. **Estrategia:** Define el estilo de venta, cliente objetivo, catálogo de productos e instrucciones específicas del sistema.
3. **Conectores:** Configura las credenciales rápidas de tus canales habilitados.
4. **Voz y Audio:** Si activas la opción de voz, selecciona uno de los perfiles premium de síntesis de voz realistas (como Nova, Alloy, Echo, Shimmer, Onyx, o los ultra realistas MiniMax HD).
5. **Despliegue:** Guarda y despliega la configuración en todos tus canales con un clic.

---

## 2. Conexión de Canales de Mensajería

El panel **Channel Hub** es el centro donde conectas tu bot a las distintas plataformas.

| Canal | Tipo de Conexión | Estado / Aclaración Importante |
|---|---|---|
| **WhatsApp Web (Baileys)** | Escaneo de código QR en pantalla. | ✅ **Totalmente funcional.** |
| **WhatsApp Cloud API (Meta)** | Configuración de credenciales de desarrollador. | ⚠️ **Parcial en código.** Solo opera con números y usuarios de prueba. La Business Verification de Meta está **denegada** y no está activa para números reales de producción. |
| **Telegram Bot** | Registro de Token de BotFather. | ✅ **Totalmente funcional.** |
| **LINE Official** | Integración de Messaging API. | ✅ **Totalmente funcional.** |
| **ManyChat Bridge** | Ruteo de Instagram/Facebook sin pasar por revisión de Meta. | ✅ **Totalmente funcional.** |
| **Web Bot (Widget Web)** | Código para pegar en tu página. | ✅ **Totalmente funcional.** |
| **Discord Bot** | Conexión por Token de Desarrollador. | ✅ **Totalmente funcional.** |
| **Instagram DM / Messenger** | Configuración de Meta Graph API. | ⚠️ **Parcial.** El handler de mensajes entrantes está incompleto. No lo uses todavía como canal 100% operativo en producción. |
| **Telnyx (SMS / Voz)** | SMS bidireccional. | 🔴 **No disponible.** Cuenta sin verificar por problemas de DNS/email a nivel externo. |
| **KakaoTalk** | Mensajería de mercado asiático. | ⚠️ **Parcial en código.** Cuenta en proceso de verificación externa bloqueada fuera de la plataforma. |
| **QQ Chat** | Mensajería Tencent. | ⚠️ **Parcial en código.** Alta de credenciales externas pendiente. |
| **TikTok Business** | Soporte para TikTok Shop. | 🔴 **No disponible.** Integración externa pendiente. |

> [!NOTE]
> **Nota de Conexión para Canales del Grupo B (Telegram, LINE, Kakao, QQ, Telnyx):**
> Estos canales utilizan un modelo de **bot compartido con deep link**. No es necesario crear tu propio bot en esas plataformas; simplemente activas el enlace o código QR que te proporciona ALEX IO, el cual tiene tu código de cliente (`tenantId`) embebido para conectar las consultas directamente a tu bot central.

### Flujo de Conexión paso a paso para WhatsApp QR:
1. Dirígete a la sección de **Conectar Canales** en el menú y selecciona **WhatsApp**.
2. Asegúrate de estar en la pestaña **WhatsApp Web**.
3. Presiona el botón **Conectar**. El sistema iniciará el aprovisionamiento de tu instancia en la nube.
4. Aparecerá un código QR en pantalla. Abre WhatsApp en tu celular, ve a **Dispositivos Vinculados**, presiona **Vincular dispositivo** y escanea el código de la pantalla.
5. El estado cambiará a **ONLINE / READY** en color verde.
6. Si la conexión se cae o deseas cambiar de número, presiona el botón **Reinicio Forzado** para limpiar la sesión anterior y generar un QR nuevo.

### Flujo de Configuración paso a paso para Meta Cloud API (Solo Desarrollo / Pruebas):
1. Asegúrate de contar con una cuenta en Meta for Developers y haber creado una app de tipo "Negocios" con el producto "WhatsApp" activado.
2. En ALEX IO, abre el configurador de **Meta Cloud API**.
3. **Paso 1 (Portal):** Lee las instrucciones de vinculación y haz clic en Siguiente.
4. **Paso 2 (Credenciales):** Pega tu *Permanent Access Token* (Token de acceso permanente de Meta), tu *Phone Number ID* y tu *WABA ID*. Presiona en **Configurar Webhook**.
5. **Paso 3 (Webhook Sync):** Copia la *Callback URL* (Dirección de retorno) y el *Verify Token* (Código de verificación único) generados en la pantalla y pégalos en la configuración de Webhook de tu app en el portal de desarrolladores de Meta. Haz clic en **Finalizar y Conectar Bot**.

---

## 3. Personalización y Configuración del Bot

En la pestaña de **Configuración**, puedes ajustar el comportamiento inteligente de tu asistente.

### Pestaña de Configuración Avanzada (ConfigTab)
Si ya tienes un bot creado, verás las siguientes opciones:
* **Identidad:** Define el nombre público que tu bot usará al presentarse y elige el idioma nativo de las respuestas (soporta Español, Inglés, Francés, Alemán, Portugués, Mandarín, etc., o un modo **Multi-idioma Adaptativo** que cambia de idioma según el cliente).
* **Voz y Síntesis:** Activa o desactiva las respuestas por nota de voz y selecciona el tono de voz deseado.
* **Instrucciones del Agente (El Prompt):** Es el cuadro de texto principal. Modifica a mano las directivas de comportamiento del bot. Presiona **Guardar Cambios** al terminar.
* **Prompt Copilot & Wizard:** Si deseas que la IA mejore tu instrucción, haz clic en **Copilot** o presiona **Wand/Mago** para reiniciar con el asistente interactivo.

### Proveedores de IA (SettingsTab)
Puedes asignar las API Keys oficiales de tus proveedores de Inteligencia Artificial para que tu bot responda:
1. Ve a la pestaña **Ajustes (Settings)**.
2. Ingresa tus claves de acceso para **OpenAI**, **Gemini**, **Anthropic (Claude)**, **DeepSeek** o **MiniMax**.
3. Presiona **Guardar Cambios**. 

> [!TIP]
> ALEX IO cuenta con **fallback automático**. Si por algún motivo el proveedor de IA principal (ej. OpenAI) tiene una caída de servicio o se agota tu saldo, el sistema desviará la consulta en milisegundos hacia el segundo proveedor configurado (ej. Gemini o DeepSeek) sin que tu cliente note ninguna interrupción.

---

## 4. CRM y Pipeline de Leads Inteligente

ALEX IO evalúa de manera automática a cada persona que escribe a tu negocio para calificarla comercialmente sin que debas intervenir.

### Listado y Calificación de Clientes (Leads)
En el panel del CRM, verás una tabla con el listado de leads detectados:
* **Temperatura:** Calificada en **HOT** (Caliente - alta intención de compra), **WARM** (Tibio - interés moderado) o **COLD** (Frío - consulta básica).
* **Score (Puntaje):** Un valor de 0 a 100 asignado por la IA según el análisis semántico de la conversación.
* **Etapa del Embudo (Pipeline):** Clasificación del lead según su estado: *Nuevos, Calificados, En Conversación o Cerrados*.
* **Resumen:** Un resumen de una oración que redacta la IA sobre lo que el cliente busca o necesita.

### Alertas de Lead Caliente (Hot Leads)
* Cuando el puntaje de interés comercial de un cliente gruza los **60 puntos**, la IA lo califica automáticamente como un **HOT Lead**.
* En el panel de CRM PRO, se disparará una alerta visual en tiempo real en la esquina de la pantalla junto con un sonido de notificación.
* **IMPORTANTE:** Las notificaciones externas de leads calientes hacia tu teléfono o sistemas externos se envían **únicamente mediante la integración de un Webhook configurado**. Si el Webhook configurado falla o tu servidor receptor está caído, no hay un sistema de respaldo (fallback) secundario por Email o por WhatsApp nativo para avisarte. Asegúrate de probar correctamente tu URL de Webhook.

### Integraciones Externas y Acciones
* Puedes sincronizar estos leads automáticamente con herramientas de venta externas como **HubSpot**, **Copper** y **GoHighLevel**.
* Puedes cambiar la etapa del embudo de forma manual seleccionando un nuevo estado en la fila del lead.
* Presiona en cualquier lead para abrir el panel lateral de **Insights Predictivos**.

---

## 5. Base de Conocimiento (RAG)

El sistema RAG (Generación Aumentada por Recuperación) permite que tu bot responda preguntas utilizando tus propios manuales de procedimientos, PDFs o catálogos, garantizando que **no invente respuestas falsas (alucinaciones)**.

### Subida y Gestión de Archivos
1. Dirígete a la sección **RAG Intelligence** en tu panel.
2. Verás el cuadro de carga para arrastrar archivos o el botón **Seleccionar Archivo PDF / TXT** (también compatible con DOCX y archivos de audio MP3).
3. Selecciona tu archivo y presiona **Subir**.
4. El sistema dividirá el documento en fragmentos y los encriptará como vectores semánticos en base de datos.
5. Verás el documento en la tabla de **Fuentes de Conocimiento** con el estado de sincronización (ej. *indexed* o *indexing*).

### Seguridad y Aislamiento
* Cada documento subido se encripta y se aísla de manera estricta bajo tu código de cliente verificado (`tenantId`). Ningún otro negocio que utilice ALEX IO puede acceder o ser respondido con la información de tu base de conocimiento privada.
* Para borrar un documento, haz clic en el icono de **Papelera** en la lista de fuentes y confirma la acción en el cuadro de advertencia. El bot olvidará la información inmediatamente.

---

## 6. Memoria a Largo Plazo del Cliente

ALEX IO cuenta con un gestor de memoria persistente que permite al bot recordar datos específicos de cada usuario a lo largo del tiempo, incluso si pasan meses entre charlas.

### Gestión de Memorias
1. Abre la sección de **Memoria Larga del Cliente**.
2. Escribe en el buscador el identificador del cliente (su número de teléfono con el código de país o JID de WhatsApp) y presiona **Buscar**.
3. Verás un resumen detallado:
   * **Total Hechos:** Cantidad de datos guardados.
   * **Relevancia Media:** Nivel de importancia promedio de los datos.
   * **Auto-Generados:** Cuántas memorias guardó la IA por sí sola tras analizar los chats.
4. **Agregar Hecho Manual:** Si quieres que el bot recuerde algo de forma obligatoria (ej: *"El cliente prefiere envíos los días viernes por la tarde"*), completa el formulario del panel izquierdo ingresando el texto, la categoría (hecho, preferencia, etc.) y la importancia (escala del 1 al 5) y presiona **Guardar**.
5. Puedes borrar cualquier hecho de la lista haciendo clic en el botón de borrar al lado del dato y confirmando en pantalla.

---

## 7. Agenda y Sistema de Reservas Conversacionales

Tu bot de ALEX IO puede funcionar como un recepcionista autónomo que ofrece turnos disponibles y los agenda por chat.

### Configuración del Calendario y Personal
Para habilitar el agendamiento:
1. **Pestaña Especialistas (Providers):** Registra a las personas de tu equipo que brindan servicios (médicos, peluqueros, consultores, etc.). Configura su nombre, correo, teléfono y sus horarios laborales día por día.
2. **Pestaña Servicios (Services):** Crea los servicios que ofreces. Define el nombre, la duración del turno en minutos, el precio, un color temático y la descripción.
3. **Pestaña Configuración (Settings):** Define el tiempo de antelación para enviar recordatorios (ej. `1440, 60` para enviar un recordatorio 24 horas antes y otro 1 hora antes) y escribe tus políticas de cancelación del negocio.

### Monitoreo de Citas
* En la pestaña **Citas Reservadas**, verás el listado de turnos tomados por los clientes con su nombre, número, especialista asignado, fecha, hora y servicio.
* Puedes **Confirmar** de manera manual un turno pendiente o presionar **Cancelar** si surge un imprevisto.

> [!WARNING]
> **Limitaciones Críticas del Sistema de Turnos:**
> 1. **Zona Horaria Fija a México:** Todos los cálculos de turnos y envíos de recordatorios están fijos bajo la zona horaria de la Ciudad de México (`America/Mexico_City`). Si tu negocio u operadores están fuera de México, deben calcular manualmente los desfases de horario, ya que las notificaciones de los turnos se enviarán según la hora de México.
> 2. **Recordatorios Huérfanos en Cancelación:** Si un operador cancela manualmente una cita en el panel de control, el sistema no limpia automáticamente las tareas de recordatorio ya programadas en el servidor. Es muy probable que el cliente reciba el recordatorio automático (ej. 1 hora antes) a pesar de haber cancelado la cita previamente.

---

## 8. Campañas y Broadcast (Envíos Masivos)

ALEX IO te permite enviar notificaciones de manera masiva a tus contactos segmentados.

### Creación y Envío de Campañas
1. Ve al panel de **Broadcast Campaign**.
2. **Segmentación:** Utiliza los filtros en pantalla para seleccionar los destinatarios: por Bot conectado, Temperatura comercial (HOT/WARM/COLD), etiquetas (Tags) de clientes o fechas de registro.
3. **Selección:** Verás la lista de contactos resultantes. Puedes seleccionar a todos presionando el botón superior o marcar las casillas uno por uno.
4. **Redactar Mensaje:** Escribe el contenido del mensaje. Puedes presionar el botón de variables para insertar campos dinámicos (ej: `{name}` para que a cada cliente le llegue con su nombre real).
5. **Multimedia:** Activa la casilla de adjuntos e ingresa la dirección web (URL) del archivo (admite imágenes, videos, audios o documentos PDF).
6. **Políticas de Meta (WhatsApp Oficial):** Si tu bot utiliza el conector oficial de Meta, debes activar la casilla **"Es plantilla de Meta"**. De lo contrario, Meta bloqueará tu envío, ya que exige plantillas previamente aprobadas para iniciar conversaciones masivas.
7. **Estimación de Costo (Preflight):** Presiona **Calcular Preflight** antes de iniciar el envío. El estimador de costos analizará la cantidad de destinatarios y te mostrará el costo aproximado en créditos o USD para que apruebe el saldo necesario.
8. Presiona **Iniciar Campaña**. Podrás ver el progreso en tiempo real en la barra de porcentaje.

> [!TIP]
> **Protección Antiban:** El motor de campañas incluye un **control de idempotencia** para asegurar que no se envíe un mensaje duplicado al mismo número. Además, cuenta con un retardo aleatorio de seguridad entre cada mensaje enviado (entre 35 y 60 segundos) para evitar que las plataformas de mensajería (como WhatsApp) detecten comportamiento de spam y suspendan tu número.
> 
> **Cancelación por NLP (Opt-Out):** Si un destinatario responde pidiendo no recibir más mensajes (ej. *"dejar de enviar"*, *"no me interesa"*, *"basta"*), la IA procesará la frase con Procesamiento del Lenguaje Natural (NLP) y retirará al contacto de tus listas masivas de forma automática.

---

## 9. Chat en Vivo y Tickets de Soporte

Para evitar perder el contacto humano, puedes tomar el control del chat en cualquier momento.

### Panel de Chat en Vivo
1. Dirígete a **Live Chat**.
2. En la barra lateral izquierda verás las conversaciones más recientes y el canal de origen (identificable mediante los logotipos de WhatsApp, Facebook Messenger, Instagram DM, Web Chat o TikTok).
3. Selecciona un chat para ver el historial completo de mensajes a la derecha.

### Herramientas del Operador
* **Pausar Bot:** Presiona el botón **Pausar Bot** (icono de rayo desactivado). Esto suspenderá las respuestas automáticas de la IA para ese cliente específico, permitiéndote chatear a mano sin interrupciones. No olvides presionar **Activar Bot** cuando finalices para que la IA vuelva a responderle.
* **Traducción en Tiempo Real:** Si el cliente te escribe en otro idioma (ej: inglés, portugués, chino), la IA detectará que no está en español e ingresará una traducción al español debajo del mensaje original. También puedes presionar el botón de traducción manual. Cuando tú respondas en español, la IA traducirá tu respuesta al idioma nativo del cliente antes de enviarla.

### Tickets de Soporte Técnico
Si tienes inconvenientes con el panel o deseas una personalización especial:
1. Ve al módulo de **Soporte**.
2. Inicia una conversación en el chat de asistencia técnica.
3. Si el bot de soporte no logra resolver tu duda de forma automática, creará un ticket con nuestro equipo técnico y te mostrará en pantalla el **ID de tu Ticket** para que puedas realizar el seguimiento.

---

## 10. Analíticas, Métricas e Insights Predictivos

### Intelligence Overview
El panel de analíticas te muestra el rendimiento del bot y tus gastos en un rango de 30 días:
* **Conversaciones:** Cantidad de mensajes procesados.
* **Total Tokens:** Volumen de procesamiento consumido por los modelos de IA.
* **Latencia Media:** Tiempo promedio de respuesta del bot (expresado en milisegundos).
* **Costo de IA:** Gasto acumulado del mes en USD por el uso de los modelos (OpenAI, Gemini, etc.).
* **Gráfico de Tráfico:** Un gráfico de área dinámico que te muestra el volumen diario de mensajes entrantes y salientes.

### Insights Predictivos del Lead
En la pestaña CRM, al hacer clic sobre un lead específico, se despliega a la derecha una pestaña inteligente:
* **Fase del Embudo de Ventas:** Te indica en qué paso de la compra se encuentra el cliente (ej: *Saludo, Calificación de necesidades, Presentación de productos, Revelación de precio, Cierre o Intento de pago*).
* **Prioridad:** Si tiene activada la etiqueta de "Prioridad Alta", significa que la IA detectó urgencia o alta probabilidad de compra inmediata.
* **Recalcular:** Presiona el botón de flecha circular para actualizar los insights semánticos con los últimos mensajes intercambiados.

### ALEX Inclusive (Accesibilidad Silenciosa)
ALEX IO cuida la accesibilidad de tus clientes de manera invisible:
* El sistema analiza silenciosamente patrones en el chat que puedan sugerir presbiacusia o artritis táctil (ej. mensajes muy cortos, pausas prolongadas al escribir, alta frecuencia de errores ortográficos o "typos").
* Cuando se detecta este perfil, el flujo de WhatsApp se adapta para enviar mensajes más espaciados, claros y con opciones de respuesta rápidas y sencillas.
* El dashboard de analíticas te mostrará la cantidad de **Usuarios Analizados** y cuántos de ellos tienen activo el **Perfil Senior** (con su correspondiente porcentaje).

---

## 11. Planes de Suscripción y Facturación

### Planes Disponibles
* **Starter ($39 USD / $39.000 ARS al mes):** Límite mensual de 1.500 mensajes. Ideal para iniciar.
* **Pro ($147 USD / $147.000 ARS al mes):** Límite mensual de 15.000 mensajes. Incluye Base de Conocimiento (RAG) y análisis de leads predictivo.
* **Enterprise ($297 USD / $297.000 ARS al mes):** Límite mensual de 40.000 mensajes. Diseñado para alto volumen, agencias y multinacionales.

### Métodos de Pago Habilitados
Puedes abonar tu suscripción mensual seleccionando una de las siguientes pasarelas:
* **AstroPay** (USD)
* **MercadoPago** (Cambia la moneda de cobro a pesos argentinos ARS)
* **PayPal** (USD)
* **Binance Pay** (Criptomonedas USDT)

> [!WARNING]
> **Estado de la Facturación:**
> 1. **Stripe Deshabilitado:** La pasarela Stripe no está disponible ni se ofrece en el panel de control.
> 2. **Sin Pruebas de Transacción Real:** Ninguno de los métodos de pago listados ha sido probado end-to-end con dinero real en producción. No garantizamos el cobro o la acreditación automática inmediata de la suscripción hasta completar las pruebas de pasarela.

### Cupones y Ciclo de Suscripción
* Si tienes un cupón de descuento de tu agencia o afiliado, ingrésalo antes del pago y presiona **Aplicar** para recalcular el monto final.
* El ciclo de vida de la cuenta es el siguiente: Al vencer tu factura tendrás **3 días de período de gracia** con tu bot activo. Si no se registra el pago pasado este lapso, la cuenta se marcará como expirada/free, limitando las respuestas automáticas de tu bot hasta regularizar la situación. Los límites de uso de mensajes se restablecen mensualmente a partir de tu fecha de registro.

---

## 12. Marca Blanca (White Label) para Agencias

Si eres distribuidor de ALEX IO con el paquete Reseller, puedes comercializar el sistema a terceros bajo tu propia marca.

### Configuración de Marca Blanca
1. Abre tu panel de **Partner / Reseller**.
2. Ve a la pestaña de **Ajustes de White Label**.
3. Configura los siguientes campos:
   * **Nombre de la marca:** El nombre de tu propia agencia.
   * **URL del Logo:** Enlace al logotipo de tu empresa.
   * **Color de marca:** Código hexadecimal de color para pintar el dashboard de tus clientes.
   * **Dominio personalizado:** Escribe tu dominio web de agencia (ej: `ia.miagencia.com`). El sistema generará e instalará el certificado SSL de seguridad HTTPS de forma automática.
4. Presiona **Guardar**. Tus clientes verán el panel con tu logotipo y diseño.

### Programa de Afiliados y Gestión de Clientes
* **Link de Registro de Agencia:** En la pestaña principal verás tu enlace único para registrar clientes (ej. `https://alexio.online/#/login?agency=tu-codigo`). Al registrarse desde allí, los clientes quedarán vinculados a tu panel de agencia.
* **Control de Sub-tenants:** Verás un listado con el nombre de cada cliente registrado, su correo, el plan contratado, la fecha de registro y el estado de su bot (ONLINE/OFFLINE).
* **Cupones de Descuento:** Puedes crear códigos de descuento personalizados (ej. `AGENCIA20`) indicando el porcentaje de rebaja que deseas otorgarles a tus recomendados.
* **Comisiones:** El panel te mostrará tus métricas de Clics totales en tu enlace, referidos activos, ganancias totales y las comisiones pendientes por liberar para transferirte (pago del 20% recurrente sobre el plan de tus referidos).

---

## 13. Cumplimiento de Datos y Auditoría Criptográfica

Para la tranquilidad de tu negocio y la seguridad de los datos de tus clientes, ALEX IO cuenta con un sistema de auditoría inmutable de conversaciones.

### Cadena Criptográfica (Hashing SHA-256)
* Todos los mensajes entrantes y salientes de tu bot son procesados mediante una función de cifrado que les asigna un **Hash SHA-256 único**.
* En el panel de **Data Compliance**, verás la tabla de logs. Cada fila muestra el mensaje con su correspondiente hash criptográfico y la firma del mensaje anterior (*Previous Hash*), creando una cadena de bloques inmutable. Esto certifica legalmente que los historiales de chats de tus clientes no han sido editados, modificados ni alterados en la base de datos de ALEX IO.

### Evaluación en Shadow Mode (Claude 3.5 Sonnet)
* Los mensajes enviados por el bot son evaluados en segundo plano por el modelo de IA **Claude 3.5 Sonnet** (Shadow Mode) para verificar el cumplimiento de políticas éticas.
* El sistema calcula un puntaje de riesgo (*Risk Score*) de forma silenciosa.
* Si el mensaje cumple las políticas, aparecerá en pantalla el distintivo **Seguro** con su puntaje de riesgo.
* Si el bot infringe alguna directiva de tu negocio (ej. usar lenguaje inapropiado, ofrecer descuentos no autorizados, mentir sobre stock), el estado cambiará a **VIOLACIÓN** (en color rojo) indicando el motivo exacto de la falla para que corrijas el prompt del bot.
* **Exportar Logs:** Haz clic en **Exportar Logs Inmutables (CSV)** al pie de la tabla para descargar el historial de auditoría de tu negocio en una planilla.

---

## 14. Panel de Súper Administrador

El panel de **SuperAdmin** es una herramienta de uso estrictamente interno para los administradores globales de ALEX IO.

### Seguridad en Servidor
* El acceso a esta interfaz no se controla mediante botones de visualización en el cliente. El servidor web verifica la dirección de correo del usuario en su lista de variables de entorno seguras (`SUPERADMIN_EMAILS`). Si el correo no está registrado en esa variable del servidor, el acceso al panel y sus endpoints de administración está completamente bloqueado.

### Funciones del Panel de Control Interno
* **Control Center (Centro de Control):** Vista unificada del estado general del SaaS.
* **Tenant Manager (Gestor de Tenants):** Permite buscar y administrar las cuentas de los clientes registrados, cambiar planes, pausar cuentas y auditar consumos.
* **Bot Status / System Health:** Muestra la salud de las conexiones en tiempo real de todos los bots, midiendo las latencias de Supabase, Redis y bots en línea.
* **Billing Admin (Facturación Global):** Permite ver las facturas cobradas e ingresos globales del sistema.
* **Connector Manager / Global Config:** Configuración global de tokens y parámetros maestros que el cliente final no puede ver.
* **Worker Manager:** Monitorea y administra la capacidad de los servidores y workers en segundo plano que procesan las colas de mensajes.
* **AICost Tracker (Costos de IA):** Rastreador detallado de los costos facturados por los proveedores de IA a nivel de cada cliente.
* **Campaign Audit (Auditoría de Campañas):** Permite vigilar el volumen de envíos masivos realizados para detectar abusos o spam.
* **Support Tickets:** Bandeja de entrada de los tickets creados por los usuarios para que un operador de ALEX IO les responda.

---

## 15. Configuración de Idioma (i18n)

ALEX IO es una plataforma multilenguaje.

### Selector de Idioma
* En la barra superior de tu panel de control, verás el **Selector de Idioma**, representado por la bandera del idioma actual (ej. 🇪🇸 ES para Español, 🇺🇸 EN para Inglés, etc.).
* ALEX IO soporta 6 idiomas de manera nativa:
  * **Español** (🇪🇸 ES)
  * **Inglés** (🇺🇸 EN)
  * **Francés** (🇫🇷 FR)
  * **Alemán** (🇩🇪 DE)
  * **Portugués** (🇧🇷 PT)
  * **Chino** (🇨🇳 ZH)
* Para cambiar de idioma, haz clic sobre el selector en la barra de menú y elige tu idioma. Toda la interfaz del panel se traducirá **de forma instantánea y en tiempo real sin necesidad de recargar la página**. Tu elección se almacenará en tu navegador para que en tus futuros accesos no debas reconfigurarlo.
