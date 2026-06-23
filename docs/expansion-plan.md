# Plan de Expansión y Roadmap Técnico — ALEX IO

Este documento detalla la estrategia de expansión, próximos canales a soportar, mejoras planificadas en la infraestructura y las características futuras del ecosistema SaaS.

---

## 1. Canales de Comunicación Soportados

Actualmente la plataforma soporta la integración con los siguientes canales:
- **WhatsApp Directo (QR/Baileys):** Conexión socket local.
- **WhatsApp Cloud API & Instagram DM:** Integraciones oficiales basadas en OAuth y Meta Developer App.
- **Bot en tu Web (Widget chat):** Add-on incrustable mediante script de alto margen.
- **Telegram & Discord:** Conectores globales simplificados con enrutamiento inteligente (Opción A).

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

### A. Migración de Render a Cloud Privado (AWS/DigitalOcean)
- **Kubernetes (K8s):** Empaquetamiento de workers en microservicios autogestionados con auto-escalado horizontal basado en carga de CPU y cantidad de WebSockets activos.
- **Cluster de Redis:** Migrar a un cluster administrado de Redis para soportar colas de envíos masivos altamente distribuidas y evitar colisiones de locks.

### B. Optimización del Motor de IA (alexBrain.js)
- **Smart Cache:** Guardar en caché embeddings y respuestas recurrentes del RAG para reducir latencia y abaratar costos de llamadas de API externas de OpenIA/Gemini.
- **Balanceo Dinámico de Modelos:** Si una API (por ejemplo, OpenAI) sufre interrupciones o alta latencia, el cerebro redirigirá las consultas a Gemini o DeepSeek de forma transparente.

---

## 4. Próximos Módulos de Negocio

- **Voice AI (Agentes Telefónicos):** Integración con Twilio o Telnyx para que la IA atienda llamadas telefónicas entrantes, procese voz a texto en tiempo real y responda con síntesis de voz (TTS).
- **Programa de Afiliados Avanzado:** Panel integrado en el dashboard de partners donde puedan visualizar sus ganancias en tiempo real, solicitar retiros y configurar enlaces de referido.
- **Panel de Analytics 2.0:** Informes de conversión de ventas de la IA, tiempos de resolución de leads y KPIs de campañas para los tenants.
