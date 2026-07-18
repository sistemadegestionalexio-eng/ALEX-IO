import React from 'react';
import { HelpCircle, MessageSquare } from 'lucide-react';
import ReactMarkdown from 'react-markdown';

const manualContent = `
# 🚀 Manual Fácil de ALEX IO

¡Hola! Bienvenido a tu panel de control. Aquí vas a crear tu propio asistente virtual: un bot inteligente que responde los mensajes de tu negocio en automático, las 24 horas. No necesitas saber programar — es tan simple como armar un perfil en redes sociales.

Sigue estos pasos y en minutos vas a tener tu bot trabajando.

---

## 1️⃣ Entrar al Panel (tu Centro de Control)
1. **Inicia sesión** con tu correo y tu contraseña.
2. Vas a ver el **Dashboard**, tu pantalla principal. Ahí podrás ver cuántos mensajes respondió tu bot y cuántos clientes nuevos tienes.

---

## 2️⃣ Crear a tu Asistente (el Cerebro)
Aquí le das vida a tu bot.
1. Ve a la sección **1. Inicializar Bot**.
2. Ponle un **Nombre** (por ejemplo: "Asistente de Ventas").
3. **Elige su forma de hablar**: ¿profesional y formal, o más cercano y relajado?
4. **Instrucciones (el Prompt)**: aquí le explicas qué tiene que hacer. Por ejemplo: *"Eres el asistente de mi tienda de zapatillas. Responde dudas sobre talles y pide el nombre del cliente para agendar su compra."*
5. Guarda los cambios — listo, tu bot ya tiene cerebro.

---

## 3️⃣ Entrénalo con tus Documentos (Base de Conocimiento)
¿Tienes un catálogo, una lista de precios o preguntas frecuentes? Súbelos y tu bot los usará para responder con información real de tu negocio, no solo con lo que le indicaste en el Prompt.
1. Ve a la sección **2. Entrenar (RAG)**.
2. Sube tus archivos en PDF o TXT (catálogos, precios, políticas, preguntas frecuentes).
3. El bot los leerá y responderá tomando esa información como referencia.

---

## 4️⃣ Conectar los Canales (por dónde va a hablar)
Ve a la pestaña **3. Conectar Canales**. Ahí vas a ver primero "Mis Conectores", con el estado real de cada canal (conectado, con error, o pendiente). Para agregar uno nuevo, toca **"⚙️ Configurar Nuevos Canales"** — ahí aparece la grilla completa con todos los canales disponibles.

### 🟢 WhatsApp
Al tocar el canal "WhatsApp" vas a ver 3 pestañas internas:
*   **WhatsApp Web:** la opción gratis y más simple. Toca el botón **"Vincular Canal"** y esperá — el código QR aparece unos segundos después. Escaneálo con tu celular, igual que WhatsApp Web.
*   **Cloud API:** la vía oficial de Meta para empresas más grandes. Esta pestaña solo muestra el estado y un enlace a la documentación de Meta — la conexión real se hace con ayuda de nuestro equipo.
*   **Salud:** el estado de la conexión.

**360Dialog es un canal aparte**, no una pestaña de WhatsApp — buscá el tile **"360Dialog (BSP)"** en la grilla. Ahí completás **"D360 API Key"** y **"Número de WhatsApp"**, y tocás **"💾 Guardar credenciales"**.

### 🟣 Instagram y Facebook (Meta)
**Disponible solo en el plan Enterprise.** Si tu plan es otro, vas a ver un aviso "Módulo Enterprise Requerido" con un botón "Contactar Ventas". Si tenés Enterprise:
1. Toca **"Conectar con Facebook"**.
2. Inicia sesión con tu cuenta de Facebook.
3. Elige tu página de Facebook y tu cuenta de Instagram. El bot responderá los mensajes directos (DM) y los comentarios.

### 🔵 WebChat (el chat para tu página web)
¿Tienes sitio web? Puedes ponerle una burbuja de chat.
1. Ve al canal **"Bot en tu Web"**.
2. Personaliza el color, el título y el mensaje de bienvenida.
3. Copia el código embed que te damos y pégalo en tu página web (hay instrucciones específicas para WordPress, Shopify, Wix o HTML).

### 📧 Correo Electrónico
Acá no cargas tu propio correo: te damos una **dirección de correo oficial del bot**. Copiala y configurá un reenvío automático desde el correo de tu negocio hacia esa dirección — así el bot puede leer y responder esos mensajes.

### 👾 Discord
La opción por defecto es de un solo paso: tocás el botón para **invitar al Bot Oficial de ALEX IO** a tu servidor, sin necesidad de crear nada en Discord.
Si preferís usar tu propio bot de Discord, tocá **"⚙️ Configurar Bot Propio (Avanzado)"**:
1. Tocá **"🚀 1. Invitar Bot de Alexio a tu Servidor"**.
2. Activá el "Modo Desarrollador" en Discord (te explicamos cómo) y copiá el **ID del Servidor (Guild ID)**.
3. Pegalo en el campo **"2. ID del Servidor Discord (Guild ID)"**.

### 🎵 TikTok
Es una activación de un solo toque (deep link/QR) — no hace falta entrar al TikTok Seller Center ni generar ningún token. Simplemente activá el canal desde la grilla.

---

## 5️⃣ Configurar Turnos/Reservas (por ejemplo, para un restaurante)
Ve a la pestaña **4. Agenda de Citas**. Tiene 5 sub-pestañas: Citas Reservadas, Servicios, Recursos / Especialistas, Widget de Web, Configuración.

1. **"Servicios"** → "Nuevo Servicio" → cargá el nombre (para un restaurante, por ejemplo *"Mesa para 2 personas"* o *"Mesa para 4 personas"*), la duración en minutos, el precio y un color.
2. **"Recursos / Especialistas"** → cargá nombre, email, teléfono y los horarios de trabajo por día de la semana. *Nota: el sistema usa este nombre para cualquier tipo de negocio con turnos — si tenés un restaurante, podés cargar cada mesa (o cada turno de salón) como un "Recurso", con sus propios horarios, en vez de una persona real.*
3. Opcional: en **"Configuración"** podés ajustar el huso horario, con cuánta anticipación se manda el recordatorio, y tu política de cancelación.
4. Las reservas confirmadas por el bot aparecen en **"Citas Reservadas"**, con botones para Confirmar o Cancelar cada una.

---

## 6️⃣ ALEX Predictivo (Insights de tus Leads)
En **"CRM PRO Pipeline"**, cada lead de tu lista tiene un ícono ⚡ ("Ver Insights Predictivos"). Tócalo para ver un análisis automático de esa conversación: en qué punto se enfrió, qué objeciones puso el cliente, y una sugerencia concreta de cómo mejorar la respuesta del bot.

No tienes que configurar nada — se genera solo la primera vez que lo abrís. Si querés un análisis más actualizado, tocá el ícono ↻ para recalcularlo.

---

## 7️⃣ Seguimientos (Agente de Seguimiento Automático)
También en "CRM PRO Pipeline", vas a ver un panel de Seguimientos arriba de la tabla de leads.

**Es un servicio adicional, no incluido en todos los planes.** Si no lo tenés contratado, vas a ver el panel bloqueado con un candado — escribinos por la burbuja de chat (esquina inferior derecha) para activarlo. Una vez contratado:
1. Prendé el interruptor "Activado".
2. Si querés, escribí instrucciones de tono en el campo "El Cerebro" (por ejemplo, qué tan formal debe sonar un mensaje de seguimiento).
3. Vas a ver una cola de "Pendientes de aprobación" — el bot arma un mensaje de seguimiento y vos decidís si lo Aprobás o lo Rechazás antes de que se envíe.

---

## 8️⃣ Chat en Vivo con Traducción Automática
En la pestaña **Chat en Vivo** vas a ver todas las conversaciones reales de tus clientes. Si un cliente te escribe en otro idioma, ALEX IO lo detecta solo y muestra la traducción al español **debajo del mensaje original** (no lo reemplaza), marcada con 🇪🇸. No tienes que configurar nada para esto.

Si algún mensaje no se tradujo solo, vas a ver el texto **"🌐 Traducir"** debajo — tócalo para traducirlo manualmente.

*(El selector de bandera que aparece arriba del chat no controla esta traducción automática — sirve para elegir en qué idioma se traduce lo que vos escribís cuando le respondes al cliente.)*

---

## 🎧 9️⃣ ¡Nuevo! Atención al Cliente
¿Algo falla, o quieres que tu bot haga algo distinto y no sabes cómo configurarlo? No estás solo.

Tocá la **burbuja de chat en la esquina inferior derecha de la pantalla** y contanos qué necesitás. Si la duda es sencilla, te la resuelve al instante; si es algo que requiere a nuestro equipo, abre un ticket automáticamente y te avisamos por acá mismo.
`;

// 18 julio 2026: se saca el chat embebido que vivía acá (llamaba a
// /api/saas/support/ask directamente, en paralelo al widget flotante de
// WebChatWidget.jsx que apuntaba a otro endpoint distinto sin lógica de
// tickets). Con el widget flotante ya reparado para usar el mismo
// endpoint con escalado real, tener dos chats de soporte en la misma
// pantalla solo generaba confusión sobre a cuál escribirle. Este
// componente ahora es solo el Manual, con un aviso que señala al chat
// real (la burbuja flotante).
const CustomerSupport = () => {
  return (
    <div className="p-8 space-y-8 animate-in fade-in duration-700 h-full overflow-y-auto">
      <div>
        <h1 className="text-4xl font-black text-white tracking-tighter uppercase italic flex items-center gap-4">
          <HelpCircle size={36} className="text-indigo-500" />
          Atención al Cliente
        </h1>
        <p className="text-slate-500 mt-2 text-lg">Guía de usuario paso a paso.</p>
      </div>

      <div className="bg-indigo-600/10 border border-indigo-500/20 rounded-3xl p-6 flex items-center gap-4">
        <div className="w-12 h-12 bg-indigo-600/20 rounded-2xl flex items-center justify-center text-indigo-400 flex-shrink-0">
          <MessageSquare size={22} />
        </div>
        <p className="text-slate-300 text-sm">
          ¿Tenés una duda puntual, un error, o querés pedirnos una modificación? Escribinos directamente en la burbuja de chat, abajo a la derecha de la pantalla — si la IA no puede resolverlo sola, abre un ticket automático para nuestro equipo.
        </p>
      </div>

      <div className="bg-slate-900/60 border border-white/5 rounded-[3rem] p-10 prose prose-invert max-w-none prose-headings:font-black prose-headings:uppercase prose-headings:tracking-widest prose-h1:text-indigo-400 prose-h2:text-indigo-300">
        <ReactMarkdown>{manualContent}</ReactMarkdown>
      </div>
    </div>
  );
};

export default CustomerSupport;
