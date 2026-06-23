# Guía de Operaciones SuperAdmin — ALEX IO

Esta guía describe el acceso a la consola de administración central de ALEX IO, la gestión de socios comerciales (Partners), la auditoría de seguridad y la configuración de infraestructura.

---

## 1. Acceso a la Cabina del SuperAdmin

Para administrar el sistema:
1. Abre tu navegador y ve a la dirección de tu aplicación agregando `/#/superadmin-login` (por ejemplo: `https://app.alexio.online/#/superadmin-login`).
2. Ingresa el **Admin Email** y la **Master Password** correspondientes.
3. Haz clic en **Acceder a Producción** para visualizar el panel de métricas, tenants, partners y workers.

---

## 2. Paginación y Control de Carga

Con el fin de soportar miles de registros en producción sin causar lentitud ni timeouts de base de datos, los listados de **Tenants** y **Bots Health** implementan paginación obligatoria en el backend. 
- La interfaz de administración consume la API especificando parámetros de consulta del estilo `/tenants?page=1&limit=50`.
- El límite de registros devueltos está topado a un máximo de 100 por petición.

---

## 3. Gestión de Partners y Marca Blanca (Resellers)

Los partners se categorizan en tres niveles:
* **Afiliados:** Comparten su código de referido a cambio de comisiones.
* **Agencias:** Gestionan los bots de sus clientes.
* **Resellers (Marca Blanca):** Tienen activa la bandera `is_white_label = true`. Pueden personalizar dominio, marca, logo y colores.

### Crear un Partner Reseller:
1. En el panel SuperAdmin, ve a la pestaña **Partners / Agencias**.
2. Presiona **+ Crear Partner**.
3. Rellena los datos (Email, Empresa) y marca el tipo como **Reseller (Marca Blanca)**.
4. Ingresa el dominio limpio (ej. `miagencia.com`, sin `https://` ni `www.`).
5. Presiona **Dar de Alta** para registrarlo. El sistema llamará en segundo plano a Cloudflare para emitir e instalar el certificado SSL automáticamente.

---

## 4. Auditoría y Registro de Acciones Críticas

Para cumplimiento de seguridad y trazabilidad, ALEX IO registra cada acción crítica realizada por los administradores en la tabla `public.admin_audit_logs`:
- **Acciones Auditadas:** Cambios de plan de tenants (`set_plan`), asignación manual de créditos de campaña (`add_credits`), purga de bots inactivos (`purge_bots`), reseteos individuales de contraseña (`password_reset`) y reseteos masivos.
- **Campos Almacenados:** Email del administrador ejecutor, tipo de acción, tenant ID afectado y metadatos detallados de la transacción (ej. plan viejo vs plan nuevo).
- **Inmutabilidad:** Los logs de auditoría son de solo inserción en base de datos para prevenir alteraciones.

---

## 5. Restricción y Seguridad en Operaciones Masivas (Bulk Reset)

El endpoint nuclear `/bulk-reset-passwords` (que envía correos de reestablecimiento de contraseña a todos los clientes del SaaS) está fuertemente protegido:
- **Protección de Admins:** El proceso detecta y omite automáticamente a los correos configurados como administradores en la variable de entorno `SUPERADMIN_EMAILS` (o el fallback `adminConfig.js`), evitando que pierdan acceso a sus cuentas.
- **Guardia de Producción:** Si el backend detecta que la aplicación corre con `NODE_ENV = production`, la operación masiva fallará de inmediato a menos que declares explícitamente `ALLOW_BULK_RESET = true` en tu archivo de entorno `.env`.
- **Headers de Confirmación:** Sigue requiriendo el header HTTP `x-confirm-bulk-reset: RESET_ALL_CONFIRMED` en el envío de la petición.
