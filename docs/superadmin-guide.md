# Guía de Operaciones SuperAdmin — ALEX IO

Esta guía describe el acceso a la consola de administración central de ALEX IO, la gestión de socios comerciales (Partners) y la configuración de servidores y tenants.

---

## 1. Acceso a la Cabina del SuperAdmin

Para administrar el sistema:
1. Abre tu navegador y ve a la dirección de tu aplicación agregando `/#/superadmin-login` (por ejemplo: `https://app.alexio.online/#/superadmin-login`).
2. Ingresa el **Admin Email** y la **Master Password** correspondientes.
3. Haz clic en **Acceder a Producción** para visualizar el panel de métricas, tenants, partners y workers.

---

## 2. Gestión de Partners y Marca Blanca (Resellers)

Los partners se categorizan en tres niveles:
* **Afiliados:** Comparten su código de referido a cambio de comisiones.
* **Agencias:** Gestionan los bots de sus clientes.
* **Resellers (Marca Blanca):** Tienen activa la bandera `is_white_label = true`. Pueden personalizar dominio, marca, logo y colores.

### Crear un Partner Reseller:
1. En el panel SuperAdmin, ve a la pestaña **Partners / Agencias**.
2. Presiona **+ Crear Partner**.
3. Rellena los datos (Email, Contraseña, Empresa) y marca el tipo como **Reseller (Marca Blanca)**.
4. Ingresa el dominio limpio (ej. `miagencia.com`, sin `https://` ni `www.`).
5. Presiona **Dar de Alta** para registrarlo en la base de datos y activar su slug de registro.

---

## 3. Agregar un Tenant (Cliente) Manualmente

Cuando quieras dar de alta un cliente fuera del flujo estándar:

### Opción A (Registro Rápido):
1. Ve a la vista de login público (`/#/login`) y haz clic en **Registrarse**.
2. Crea el usuario con su correo y una contraseña temporal.
3. Entra como SuperAdmin, ve a la sección **Tenants**, busca el ID creado y asígnale su plan (PRO/Enterprise) y sus cuotas de mensajes.

### Opción B (Desde Supabase):
1. En tu **Supabase Dashboard**, ve a **Authentication -> Users** y presiona **Add User**.
2. Escribe correo y contraseña. El trigger PostgreSQL de la base de datos creará automáticamente la fila correspondiente en `public.users`.
3. Busca el usuario en **Table Editor -> users** y edita su plan, límites de mensajes o asócialo a un partner mediante `managed_by_partner_id`.

---

## 4. Gestión de Workers (Infraestructura de Bots)

Los workers ejecutan el software de bots de WhatsApp (Sockets). A medida que crezcan tus clientes, puedes balancear la carga añadiendo servidores:

1. Levanta la imagen Docker del backend en un servidor (Render/VPS).
2. En el panel de **Supabase -> Table Editor -> workers**, inserta una nueva fila:
   - `id`: Nombre corto único (ej: `worker-oregon-02`).
   - `name`: Nombre descriptivo (ej: `Servidor Render Oregon 2`).
   - `url`: Enlace exacto del servidor (ej: `https://worker-02.onrender.com`).
   - `max_bots`: Límite máximo de bots que este servidor puede alojar de forma segura (ej: `50`).
   - `status`: `active`.
3. Guarda el registro. El SuperAdmin distribuirá los nuevos bots de forma balanceada.

---

## 5. Gestión de Conectores Globales

Con la implementación de la **Opción A**, los tokens de API de Telegram y Discord pertenecen a Alexio y se configuran globalmente en las variables de entorno del servidor principal (`TELEGRAM_BOT_TOKEN`, `DISCORD_BOT_TOKEN`, `DISCORD_PUBLIC_KEY`, `DISCORD_APP_ID`).

* **Telegram:** El cliente hace clic en "Activar" en su panel y el sistema expone su enlace de inicio único. Cuando los usuarios hagan clic, el webhook `/global-alexio` detectará el parámetro `/start instance_<id>` y enrutará los mensajes al tenant correcto.
* **Discord:** El cliente invita al bot de Alexio a su servidor Discord y añade su **Server ID (Guild ID)** en su dashboard. El webhook `/discord` mapeará la interacción de ese servidor con el bot del tenant automáticamente.
