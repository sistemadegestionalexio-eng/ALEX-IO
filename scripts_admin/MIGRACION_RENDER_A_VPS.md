# MIGRACIÓN DE RENDER A VPS (MES 6)

## ¿Por qué migrar?
- Rendimiento: 1 VPS aguanta ~100 bots.
- Costo: Pasamos de ~$125/mes en Render a ~$15/mes en Hetzner.

## Requisitos previos
- Dominio en Cloudflare (api.alexio.online, app.alexio.online)
- VPS Ubuntu 22.04 limpio
- Secretos configurados en GitHub Actions

## PASOS (Zero Downtime)

### 1. Preparar el VPS (Días antes)
- Conectarse al VPS via SSH
- Copiar y ejecutar el script de instalación
```bash
bash <(curl -s https://raw.githubusercontent.com/alexiosystems-del/saas-alex.io-v5/main/scripts_admin/setup-vps.sh)
```
- Copiar `.env.example` a `.env` y poner las claves de producción.

### 2. Validar Staging en el VPS
```bash
cd /opt/alexio
docker compose -f docker-compose.yml -f docker-compose.staging.yml up -d
```
Verificar que responda en el puerto 3001.

### 3. Configurar SSL
```bash
bash scripts_admin/setup-ssl.sh
```

### 4. Día de la migración: Levantar Producción
```bash
docker compose up -d
```
Ambos sistemas (Render y VPS) estarán corriendo en paralelo. Los clientes siguen en Render.

### 5. Cambio DNS (Downtime: 60s max)
En Cloudflare:
- Cambiar A record de api.alexio.online -> IP VPS
- Cambiar A record de app.alexio.online -> IP VPS

### 6. Verificación
- Abrir `https://api.alexio.online/health` y validar que el Worker ID sea el del VPS.
- Esperar 48hs antes de apagar los servicios de Render.
