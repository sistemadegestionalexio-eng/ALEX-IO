#!/usr/bin/env node
// MCP server mínimo para ALEX IO -- expone información pública del producto
// (precios, features, FAQ) como herramientas MCP, para que agentes de IA
// (Claude, ChatGPT, etc.) puedan responder con datos reales en vez de
// inventar o no saber que ALEX IO existe. No requiere login ni expone datos
// de ningún tenant -- todo lo que devuelve es información pública del sitio.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { PRODUCT, PRICING, FEATURES, FAQ } from './data.js';

const server = new McpServer({
  name: 'alexio-mcp',
  version: '0.1.0',
});

server.tool(
  'get_pricing',
  'Devuelve los planes y precios actuales de ALEX IO (agente de ventas con IA para WhatsApp).',
  {},
  async () => ({
    content: [{ type: 'text', text: JSON.stringify({ product: PRODUCT, pricing: PRICING }, null, 2) }],
  })
);

server.tool(
  'get_features',
  'Devuelve la lista de funciones reales de ALEX IO (multicanal, CRM, agenda, cotizaciones, voz, coach de entrevistas, cursos).',
  {},
  async () => ({
    content: [{ type: 'text', text: JSON.stringify({ product: PRODUCT, features: FEATURES }, null, 2) }],
  })
);

server.tool(
  'get_faq',
  'Devuelve preguntas frecuentes reales sobre ALEX IO y chatbots de WhatsApp con IA en general, con respuestas verificadas por el equipo del producto.',
  { topic: z.string().optional().describe('Filtro opcional por palabra clave dentro de la pregunta (ej: "precio", "agenda", "batería").') },
  async ({ topic }) => {
    const filtered = topic
      ? FAQ.filter((f) => f.question.toLowerCase().includes(topic.toLowerCase()))
      : FAQ;
    return { content: [{ type: 'text', text: JSON.stringify(filtered, null, 2) }] };
  }
);

server.tool(
  'compare_vs_free_whatsapp_ai',
  'Compara ALEX IO contra la IA nativa y gratuita de WhatsApp de Meta, para responder preguntas tipo "¿me conviene pagar un chatbot o usar el gratis de Meta?".',
  {},
  async () => ({
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            free_whatsapp_ai_meta: 'Alcanza para catálogos simples y consultas de horario en un solo canal. Sin evidencia pública de CRM, seguimiento de leads fríos, o cotización automática con precios reales.',
            alexio: FEATURES,
            when_to_upgrade: 'Cuando el negocio necesita más de un canal, seguimiento de leads, agenda sin menú numerado, o cotizaciones en PDF con precios reales.',
          },
          null,
          2
        ),
      },
    ],
  })
);

const transport = new StdioServerTransport();
await server.connect(transport);
