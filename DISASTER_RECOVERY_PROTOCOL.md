# 🦅 PROTOCOLO FÉNIX: Plan de Recuperación ante Desastres (ALEX IO)

**Clasificación:** Confidencial / Crítico  
**RTO (Recovery Time Objective):** 45 Minutos  
**RPO (Recovery Point Objective):** 24 Horas (según el último backup de Supabase)

Este documento contiene los procedimientos técnicos exactos para levantar toda la infraestructura de la SaaS **ALEX IO v5** desde cero en caso de pérdida total (Cisne Negro).

---

## 🛑 FASE 0: PREVENCIÓN Y REQUISITOS (Checklist en Tiempos de Paz)
Para que este protocolo funcione, debes asegurarte de cumplir esto hoy mismo:
1. **Bóveda `.env`:** El archivo `.env` de producción (con claves de Stripe, Supabase, Meta, OpenAI) debe estar guardado en un gestor de contraseñas offline o encriptado (ej. 1Password o Bitwarden).
2. **Backups en frío:** Descarga un `.zip` de la rama `main` de GitHub cada viernes y guárdalo en un disco duro local o Google Drive aislado.
3. **Esquema de BD:** Conserva siempre el archivo `server/sql/control_center_schema.sql` actualizado.
4. **Dominio Maestro:** Mantén tu dominio (`alexio.online` o similar) alojado en **Cloudflare** para tener la capacidad de cambiar IPs de manera instantánea si el servidor principal cae.

---

## 🚨 FASE 1: DECLARACIÓN DE EMERGENCIA (Minuto 0 al 5)
1. **Aislar el Problema:** Identifica qué cayó (Render, Supabase, Vercel, o todo).
2. **Comunicación:** Publica un aviso estandarizado en tus canales de soporte: *"Estamos realizando un mantenimiento crítico de infraestructura para proteger la integridad de los datos. El servicio se reanudará en 60 minutos."*
3. **Extraer Arsenal:** Abre tu bóveda de seguridad, extrae el `.env` maestro y ten a mano el último `.zip` del repositorio o clona desde GitHub si sigue vivo.

---

## 🗄️ FASE 2: RESTAURACIÓN DE BASE DE DATOS (Minuto 5 al 15)
Si Supabase ha sido vulnerado o eliminado:
1. **Nueva Instancia:** Ve a [Supabase.com](https://supabase.com) y crea un proyecto nuevo (elige la región AWS/GCP más cercana a tus clientes).
2. **Recrear el Esquema SQL:**
   * Entra a *SQL Editor* -> *New Query*.
   * Abre tu archivo local `server/sql/control_center_schema.sql`. Copia todo su contenido, pégalo en el editor y presiona `RUN`.
   * Esto recreará instantáneamente las tablas `users`, `messages`, `bots`, `partners` y aplicará las políticas de seguridad RLS.
3. **Volcado de Datos (Restore):**
   * Si tienes un backup `.sql` de tus datos, córrelo en el SQL Editor.
   * Si es un plan de pago de Supabase (PITR), contacta a soporte o usa la herramienta de restauración a un punto en el tiempo.
4. **Nuevas Claves:** Ve a *Project Settings -> API*. Copia la nueva `URL` y el nuevo `service_role secret` (necesario para saltarse el RLS del admin). Actualiza estas dos claves en tu archivo `.env` maestro.

---

## 🚀 FASE 3: DESPLIEGUE DEL BACKEND (Minuto 15 al 30)

### Ruta A: Recuperación en Render (Si el proveedor PaaS sigue funcionando)
1. Ve al Dashboard de Render.
2. Crea un **New Web Service** y conéctalo al repo de GitHub `saas-alex.io-v5`.
3. Configuración:
   * Build Command: `npm install`
   * Start Command: `node server/index.js`
4. Ve a la pestaña *Environment* y pega tu archivo `.env` actualizado (asegúrate de que las claves nuevas de Supabase estén allí).
5. Dale a `Deploy`.

### Ruta B: Despliegue en VPS Propio (AWS / DigitalOcean) - [Protocolo Prueba de Balas]
Si Render cae por completo, esta es la forma de levantar tu servidor de forma independiente usando Docker:
1. Compra un VPS con Ubuntu (Recomendado: 16GB RAM, 8 vCPUs).
2. Conéctate por SSH e instala Docker:
   ```bash
   apt update && apt install docker.io docker-compose -y
   ```
3. Sube el código fuente a la máquina (usando `git clone` o `scp`).
   ```bash
   git clone https://github.com/tu-usuario/saas-alex.io-v5.git
   cd saas-alex.io-v5
   ```
4. Crea tu archivo de entorno:
   ```bash
   nano .env
   # Pega aquí el contenido de tu bóveda. Guarda con Ctrl+O, Enter, Ctrl+X.
   ```
5. Levanta toda la infraestructura en modo *detached*:
   ```bash
   docker-compose up -d --build
   ```
6. El backend estará disponible en el puerto `3000`.

---

## 🖥️ FASE 4: RESTAURACIÓN DEL FRONTEND (Minuto 30 al 40)
1. **Re-compilación Local:**
   * Abre tu terminal local, ve a la carpeta `client`.
   * Edita el `.env.production` (o `.env`) para que `VITE_API_URL` apunte a la nueva URL de tu backend de la Fase 3.
   * Ejecuta: `npm run build`
2. **Hosting de Emergencia:**
   * Ve a [Netlify Drop](https://app.netlify.com/drop) o Vercel.
   * Arrastra la carpeta `/client/dist` completa para que se aloje estáticamente en 30 segundos.
3. **Redirección de Dominio (DNS):**
   * Entra a Cloudflare.
   * Cambia el registro `CNAME` o `A` de tu dominio principal para que apunte a la nueva URL que te dio Netlify/Vercel (Frontend).
   * Cambia el registro `api.tudominio.com` para que apunte a la IP de tu VPS (Backend).

---

## 🔌 FASE 5: REHABILITACIÓN DE CLIENTES (Minuto 40 al 45)
1. **WhatsApp (Baileys):**
   * Como los archivos de sesión locales (carpeta `/sessions`) se perdieron con el servidor antiguo, todos los bots de WhatsApp estarán desconectados.
   * Envía un correo masivo a tus clientes: *"El sistema ha sido migrado exitosamente por seguridad. Para reactivar tu bot, ingresa al panel y escanea el código QR nuevamente."*
2. **Webhooks de Facturación:**
   * Ve a Stripe / MercadoPago y actualiza la URL del webhook de pagos apuntándola a tu nuevo dominio de backend (`https://nuevo-api.dominio.com/api/payments/stripe/webhook`).
3. **Webhooks Omnicanal:**
   * Ve a Meta Developers (Instagram/Facebook) y Telegram BotFather para cambiar las URLs de los webhooks al nuevo servidor. (Si lograste conservar tu dominio en Cloudflare, este paso no es necesario).

---
*Fin del Protocolo Fénix. Imprimir y guardar copia física en caja fuerte.*
