# Guía de Despliegue — ALEX IO

Este documento detalla la infraestructura, los requisitos y los pasos para desplegar ALEX IO en entornos locales, staging y producción, así como el funcionamiento del pipeline de Integración y Despliegue Continuo (CI/CD).

---

## 1. Requisitos Previos

Antes de desplegar, asegúrate de contar con:
- **Node.js** v20 o superior instalado.
- **Docker** y **Docker Compose** configurados.
- Un proyecto en **Supabase** (con URL y Service Role Key).
- Una instancia activa de **Redis** (para producción/locks y rate limit).
- Una cuenta en **Render** (o servidor VPS privado con SSH).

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

## 3. Arquitectura de Dos Entornos (Render / VPS)

El proyecto está diseñado para operar en dos entornos aislados:

### A. Staging (Pruebas Continuas)
- **URL API:** `https://staging-api.alexio.online`
- **Auto-despliegue:** Activo. Cada push a la rama `main` dispara automáticamente la compilación, ejecuta los tests y despliega en el servidor de Staging.
- **Propósito:** Validar que los cambios, base de datos y flujos funcionen en un entorno real antes de pasar a producción.

### B. Producción (Clientes Reales)
- **URL API:** `https://api.alexio.online`
- **Auto-despliegue:** Inactivo. No se despliega automáticamente para asegurar la máxima estabilidad de los bots activos.
- **Flujo de Despliegue:** Se dispara creando y empujando una etiqueta de versión (Git Tag) del estilo `v*.*.*` (ejemplo: `v5.0.2`).

---

## 4. Pipeline de CI/CD (GitHub Actions)

El despliegue está automatizado mediante GitHub Workflows en `.github/workflows/`:

### Paso a paso del flujo de ejecución:
1. **GitHub Checkout:** Descarga el código correspondiente.
2. **Setup Node.js & Testing:** Configura el entorno y ejecuta `npm test` en la carpeta `server/` para verificar la integridad del backend (rutas, base de datos y middlewares). Si falla un test, el pipeline se cancela inmediatamente.
3. **Docker Build:** Compila las imágenes de producción para frontend (`Dockerfile.frontend`) y backend (`Dockerfile.backend`).
4. **Deploy SSH:** Se conecta por SSH al VPS correspondiente, descarga la última versión del repositorio, levanta la configuración usando `docker compose` y realiza una purga de imágenes Docker obsoletas.
5. **Health Check:** Espera unos segundos y realiza una validación HTTP contra el endpoint `/health` del API.

---

## 5. Comandos de Consola Útiles en Servidor

- **Ver logs en tiempo real:**
  ```bash
  docker compose logs -f --tail=100 backend
  ```
- **Reiniciar contenedores:**
  ```bash
  docker compose down && docker compose up -d
  ```
- **Limpieza de espacio en disco (imágenes antiguas):**
  ```bash
  docker image prune -f
  ```
