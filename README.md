# ALEX IO - Plataforma SaaS Multi-Tenant de WhatsApp e Instagram AI

Sistema automatizado para despliegue de agentes inteligentes en WhatsApp Cloud API, Instagram DM y Baileys. Incluye facturación automatizada, aislamiento por tenant y observabilidad integrada.

## Estructura del Proyecto

\`\`\`
saas-alex.io-v5/
├── client/                          # Frontend React (Dashboard Cliente y SuperAdmin)
├── server/                          # Backend Node.js
│   ├── adapters/                    # Adaptadores de canales (Meta, IG, WhatsApp)
│   ├── middlewares/                 # Limitadores, seguridad y control de acceso
│   ├── routes/                      # API REST, Webhooks de pagos y mensajería
│   ├── utils/                       # Herramientas de aislamiento y logging
│   └── index.js                     # Punto de entrada
├── scripts_admin/                   # Herramientas administrativas (Migraciones SQL, etc)
└── .env.example                     # Plantilla de variables de entorno
\`\`\`

## Variables de Entorno
Consulta el archivo \`.env.example\` para ver la lista completa de configuraciones requeridas. 
Crea tu propio archivo \`.env\` en la raíz para desarrollo local, o configúralas en tu panel de Render.

## Entornos y Despliegue en Render

El proyecto está diseñado para funcionar con **dos entornos estrictamente separados**:

### 1. Staging (Pruebas Automatizadas)
- **Servicio en Render:** \`alex-io-staging\`
- **URL Base de Datos:** Supabase Staging Project
- **Auto-deploy:** \`ON\` (Se actualiza automáticamente con cada push a la rama \`main\`).
- **Propósito:** Validar cambios antes de enviarlos a producción.

### 2. Producción (Clientes Reales)
- **Servicio en Render:** \`whatsapp-fullstack-ylsx\`
- **URL Base de Datos:** Supabase Production Project
- **Auto-deploy:** \`OFF\` (Nunca se actualiza solo).
- **Propósito:** Entorno blindado, solo se despliega tras validar staging.

### Cómo hacer deploy a Producción (Proceso Manual)
1. Asegúrate de que los cambios estén corriendo bien en la URL de Staging.
2. Ejecuta el script de despliegue desde tu terminal:
   ```bash
   ./scripts_admin/deploy-to-production.sh
   ```
3. Escribe `y` para confirmar.
4. Monitorea el progreso en el Dashboard de Render.

## 🗄️ Base de Datos y Sistema de Backups (Disaster Recovery)
Todos los scripts de migración necesarios se encuentran en `scripts_admin/migrations/`. Son idempotentes y pueden ejecutarse en cualquier orden.

Nuestro **Sistema de Backup y Disaster Recovery** se apoya en:
1. **Supabase PITR (Point-in-Time Recovery):** Respaldos automáticos continuos de la base de datos para restaurar a cualquier segundo exacto en caso de corrupción de datos.
2. **Auditoría de Vulnerabilidades en Backups (SecOps):** 
   - Integramos **Trivy** para analizar que las imágenes de Docker desplegadas no contengan vulnerabilidades ni secrets expuestos.
   - Usamos **Snyk** en el pipeline de CI/CD para escanear `package.json` y dependencias de terceros.
3. **Validación Continua de Producción (Live SecOps):** 
   - **OWASP ZAP** es utilizado en staging para ejecutar pruebas DAST asegurando que los endpoints estén sellados.
   - **Grafana** está conectado al entorno live para monitorear anomalías en la base de datos o latencias inusuales.
   - **Locust & Gatling** se utilizan para realizar pruebas de estrés a la infraestructura (simulando miles de webhooks y mensajes) garantizando que nuestros sistemas de escalado y recuperación (Redis queues) soporten ataques DDoS o tráfico masivo.

## Roadmap (Próximos 6 meses)
- Escalado horizontal a VPS Dedicados (DigitalOcean/AWS).
- Integración nativa con Shopify y WooCommerce.
- Soporte para llamadas de voz entrantes (Voice AI).
