# 🚀 Guía del SuperAdmin: Marca Blanca, Partners, Tenants y Workers

¡Hola! Bienvenido a la guía definitiva de control de mandos de **ALEX IO**. Aquí aprenderás a administrar el sistema como todo un profesional. Piensa en el SuperAdmin como el capitán de un crucero espacial y en esta guía como tu manual de navegación. 🌌

---

## 🔑 1. Entrar a la Cabina del SuperAdmin

Para pilotar el sistema, necesitas entrar al panel especial de administración:
1. Abre tu navegador y ve a la dirección de tu aplicación web agregando `/#/superadmin-login` al final (por ejemplo: `https://alexio.online/#/superadmin-login`).
2. Ingresa el **Admin Email** y la **Master Password** de administración.
3. Haz clic en **ACCEDER A PRODUCCIÓN** y ¡listo! Estás en la cabina de control.

---

## 🤝 2. Partners y Marca Blanca (Resellers)

Los **Partners** son tus socios comerciales. Existen tres tipos básicos:
* **Afiliados:** Solo recomiendan la app y ganan comisiones.
* **Agencias:** Gestionan los bots de sus clientes desde un solo lugar.
* **Resellers (Marca Blanca):** Tienen su propio clon de la app. Sus clientes no ven el logo de ALEX IO, sino el de la propia agencia del partner.

### ➕ Cómo crear un Partner desde cero:
1. En el menú del SuperAdmin, ve a la pestaña **🤝 Partners / Agencias**.
2. Presiona el botón verde **+ Crear Partner**.
3. Rellena los datos en el formulario:
   * **Email y Contraseña:** Sus accesos para entrar.
   * **Nombre de la Empresa:** El nombre de la agencia (ej: *Marketing Digital S.A.*).
   * **Tipo de Partner:** Elige **Reseller (Marca Blanca)**.
   * **Sitio Web:** Su dominio web limpio (ej: `miagencia.com`, sin `https://` ni `www.`).
4. Haz clic en **Dar de Alta** y el sistema creará al partner y su slug de invitación automáticamente.

---

## ⚙️ 3. Agregar un Tenant (Cliente) Manualmente

Un **Tenant** es un cliente (un dueño de negocio) que compra una suscripción para usar sus bots de WhatsApp y otros canales. 

Para registrar uno de forma manual y controlada, tienes dos opciones:

### Opción A: Registro Directo (Recomendada)
1. Cierra sesión y ve a la página principal de registro público (`/#/login` y pestaña **Registrarse**).
2. Registra al cliente con su correo y una contraseña temporal.
3. Vuelve a iniciar sesión como SuperAdmin, ve a la pestaña **Tenants**, búscalo y activa su plan o ajusta sus límites.

### Opción B: A través de Supabase (Base de Datos)
Si quieres crearlo 100% en la base de datos:
1. Entra a tu **Supabase Dashboard** -> **Authentication** -> **Users**.
2. Haz clic en **Add User** -> **Create User**. Escribe su correo y contraseña y guarda.
3. *¿Magia?* El trigger de base de datos (`on_auth_user_created`) creará automáticamente la fila correspondiente en la tabla `public.users`.
4. Ve a **Database -> Table Editor -> `users`**, busca el ID del nuevo usuario y cambia su plan a `pro` o `enterprise` y sube su `monthly_message_limit` (ejemplo: `15000`).

---

## 🤖 4. Crear un Worker (Servidores para los Bots)

Un **Worker** es como una mini-computadora virtual (un servidor en Render) que se encarga de ejecutar y mantener activos los chats de WhatsApp de los clientes. Cuantos más clientes tengas, más workers necesitarás para que no se sature el sistema.

### ➕ Cómo agregar un nuevo Worker al sistema:
Para dar de alta un nuevo servidor Worker, debes insertarlo en la tabla correspondiente:
1. Ve a tu **Supabase Dashboard**.
2. Ve al menú **Database** -> **Table Editor** y selecciona la tabla `workers`.
3. Haz clic en **Insert Row** (Insertar Fila) y completa los campos:
   * `id`: Un identificador único corto (ejemplo: `worker-oregon-02`).
   * `name`: Un nombre amigable para que lo reconozcas (ejemplo: `Servidor Render Oregon 2`).
   * `url`: La URL exacta de la aplicación del worker en Render (ejemplo: `https://whatsapp-worker-02.onrender.com`).
   * `max_bots`: El número máximo de bots de WhatsApp que permites que este servidor aloje (ejemplo: `50`).
   * `status`: Escribe `active`.
4. Guarda la fila y el SuperAdmin comenzará a distribuir los nuevos bots en este servidor de forma balanceada.
