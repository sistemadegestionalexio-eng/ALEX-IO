# ALEX IO – SaaS Multi-Tenant para Agentes de IA

Plataforma SaaS para desplegar agentes inteligentes en WhatsApp Cloud API, Instagram DM, Telegram, Discord y más.

---

## 🚀 Quick Start

```bash
# Clonar el repositorio
git clone https://github.com/alexiosystems-del/saas-alex.io-v5
cd saas-alex.io-v5

# Levantar entorno local
docker-compose up -d
```

- Ver la aplicación en: `http://localhost`
- API Health: `http://localhost:3000/health`

---

## 📚 Documentación

- [Arquitectura y Diseño de Datos](docs/architecture.md)
- [Guía de Despliegue (Local, Staging, Producción)](docs/deployment.md)
- [Guía del Panel SuperAdmin](docs/superadmin-guide.md)
- [Plan de Expansión y Canales](docs/expansion-plan.md)
- [Prompts Reutilizables de Agentes](docs/prompts/base-agent.md)

---

## 🛠️ Comandos Útiles

```bash
# Correr tests locales del backend
npm test

# Ver logs del contenedor backend
docker-compose logs -f backend
```

---

## 🤝 Contribuir
Por favor, revisa la documentación de [Arquitectura](docs/architecture.md) antes de realizar cambios de código significativos.
