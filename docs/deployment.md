# Guía de Despliegue — ALEX IO

Este documento detalla la infraestructura, los requisitos y los pasos para desplegar ALEX IO en entornos locales, staging y producción, así como el funcionamiento del pipeline de Integración y Despliegue Continuo (CI/CD) y la ejecución de migraciones de bases de datos.

---

## 1. Requisitos Previos

Antes de desplegar, asegúrate de contar con:
- **Node.js** v20 o superior instalado.
- **Docker** y **Docker Compose** configurados.
- Un proyecto en **Supabase** (con URL y Service Role Key).
- Una instancia activa de **Redis** (para colas Bull, locks y rate limit).
- Una cuenta de Hosting VPS o Cloud en **SiteGround** (o servidor VPS privado con SSH).

---

## 2. Despliegue Local (Desarrollo)

Para levantar el entorno local rápidamente con Docker:

1. **Clonar el repositorio y entrar al proyecto:**
   ```bash
   git clone https://github.com/alexiosystems-del/saas-alex.io-v5
   cd saas-alex.io-v5
   ```
2. **Configurar variables de entorno:**
   Copia el archivo `.env.example` a un archivo `.env` en la raíz y rellena las variables de Supabase, Redis e IA (Gemini/OpenAI/Claude).
3. **Levantar contenedores:**
   ```bash
   docker compose up -d
   ```
4. **Acceso:**
   - **Frontend App:** `http://localhost:8080` (o el puerto mapeado por Vite).
   - **Backend API:** `http://localhost:3000` (Salud: `http://localhost:3000/health`).

---

## 3. Variables de Entorno Clave

Además de las credenciales de base de datos e IA, el backend requiere las siguientes variables para habilitar la marca blanca avanzada y la seguridad de administración:

* **`CLOUDFLARE_API_TOKEN`:** Token de API de Cloudflare con permisos de edición para la zona de dominios (requerido para aprovisionar SSL de marca blanca).
* **`CLOUDFLARE_ZONE_ID`:** ID de la zona DNS en Cloudflare asociada al dominio principal.
* **`EMAIL_DOMAIN`:** Dominio verificado en Resend utilizado para las direcciones bot y notificaciones (ej: `alexio.online`).
* **`ALLOW_BULK_RESET`:** Si está en `true`, habilita el endpoint de reseteo masivo de contraseñas de tenants. En producción, se recomienda mantenerlo en `false` o no declararlo.

---

## 4. Gestión de Migraciones SQL en Supabase

Las migraciones de bases de datos DDL (como creación de tablas, índices, políticas de seguridad RLS y funciones RPC) se organizan en la carpeta `server/sql/` y deben ejecutarse manualmente en el **SQL Editor** del Dashboard de tu proyecto en Supabase (https://supabase.com):

1. **Agendamiento:** Ejecuta el contenido de [13_APPOINTMENT_SCHEDULING.sql](file:///c:/Users/Admin2/.gemini/antigravity/scratch/antigravity/whatsapp-conversational-core/server/sql/13_APPOINTMENT_SCHEDULING.sql) para crear las tablas de reservas, recordatorios y estados conversacionales.
2. **Telemetría y Auditoría:** Ejecuta el contenido de [14_TELEMETRY_AND_AUDIT.sql](file:///c:/Users/Admin2/.gemini/antigravity/scratch/antigravity/whatsapp-conversational-core/server/sql/14_TELEMETRY_AND_AUDIT.sql) para crear las tablas de métricas diarias, auditoría inmutable de superadministradores y las funciones RPC.

Una vez aplicadas, puedes verificar el estado de conexión del backend ejecutando el test de integración en el servidor:
```bash
cd server
node scratch/test_appointments.js
```

---

## 5. Pipeline de CI/CD (GitHub Workflows)

El despliegue está automatizado mediante GitHub Workflows en `.github/workflows/`:

- **Staging (Pruebas Continuas):** Despliega automáticamente en `https://staging-api.alexio.online` en cada push a la rama `main` tras validar que `npm test` pase sin errores.
- **Producción:** Despliegue manual e inalterado activado mediante la creación y subida de una Git Tag (ej: `v5.1.0`).
- **Paso a paso del flujo de ejecución:**
  1. Descarga el código correspondiente.
  2. Ejecuta los tests de backend en `server/`. Si falla un test, el pipeline aborta de inmediato.
  3. Compila las imágenes Docker de frontend y backend.
  4. Realiza despliegue por SSH al VPS o servidor en SiteGround.
  5. Ejecuta validaciones HTTP contra el endpoint `/health` del API.
