# Plan de Expansión y Roadmap Técnico — ALEX IO

Este documento detalla la estrategia de expansión, canales soportados, estado de la infraestructura y el roadmap de desarrollo técnico para el ecosistema SaaS.

---

## 1. Módulos y Canales Soportados (Fase Actual)

La plataforma cuenta con un núcleo multi-tenant consolidado y soporta los siguientes canales e integraciones operativas:
- **WhatsApp Directo (Baileys):** Conexión socket persistente y encriptada en Supabase.
- **WhatsApp Cloud API & Instagram DM:** Integraciones oficiales de Meta Developer App.
- **Telegram & Discord:** Conectores globales simplificados mediante enrutamiento inteligente (parámetro `/start`).
- **Módulo de Citas y Reservas (Agendas):** Motor de cálculo de disponibilidad de especialistas, chatbot de agendamiento conversacional en lenguaje natural y recordatorios automatizados (24h/1h antes) por WhatsApp y canales.
- **Analytics y Telemetría Real:** Persistencia diaria de latencias, mensajes y costos acumulados de IA por tenant.
- **Marca Blanca Completa:** Dominios personalizados con SSL automático (Cloudflare SSL for SaaS) y branding dinámico de emails.

---

## 2. Plan de Expansión de Canales (Próxima Fase)

Para aumentar la cobertura y penetración en mercados internacionales, se integrarán los siguientes canales:
- **LINE / KakaoTalk:** Canales clave para el mercado asiático (Japón, Taiwán, Corea del Sur) utilizando adaptadores de bots globales con redirección start-parameter.
- **Tencent QQ / WeChat:** Integración de soporte y canales de comercio en China.
- **Telnyx SMS / RCS:** Envío y recepción de mensajería tradicional SMS/RCS para comunicación B2B.
- **Integraciones e-Commerce:** Creación de aplicaciones nativas en Shopify, WooCommerce y Magento para automatizar el soporte de pedidos y carritos abandonados directamente desde la IA.

---

## 3. Escalabilidad e Infraestructura Enterprise

A medida que el volumen de mensajes aumente de millones a decenas de millones mensuales, se planea realizar la siguiente transición:

### A. Migración de SiteGround a Cloud Privado Dedicado (AWS/DigitalOcean)
- **Kubernetes (K8s):** Empaquetamiento de workers en microservicios autogestionados con auto-escalado horizontal basado en carga de CPU y cantidad de WebSockets activos.
- **Cluster de Redis:** Migrar a un cluster administrado de Redis para soportar colas de envíos masivos altamente distribuidas y evitar colisiones de locks.

### B. Optimización del Motor de IA (alexBrain.js)
- **Smart Cache:** Guardar en caché embeddings y respuestas de RAG recurrentes para reducir latencia y abaratar costos de llamadas de API externas.
- **Balanceo Dinámico de Modelos:** Redirección automática de consultas a Gemini, Claude o DeepSeek ante caídas o lentitud detectada en el proveedor primario.

---

## 4. Próximos Módulos de Negocio

- **Voice AI (Agentes Telefónicos):** Integración con Twilio o Telnyx para que la IA atienda llamadas telefónicas entrantes, procese voz a texto en tiempo real y responda con síntesis de voz (TTS).
- **Programa de Afiliados Avanzado:** Panel integrado en el dashboard de partners donde puedan visualizar sus ganancias en tiempo real, solicitar retiros y configurar enlaces de referido.
- **Campañas Inteligentes:** Predicción de mejores horarios de envío y optimización de copys por IA con test A/B automático.
