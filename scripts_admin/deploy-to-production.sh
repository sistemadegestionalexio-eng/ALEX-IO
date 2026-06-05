#!/bin/bash
# Script manual para deployar a producción SOLO después de validar staging

echo "⚠️  DEPLOY A PRODUCCIÓN — ¿Está staging validado? (y/n)"
read confirm

if [ "$confirm" != "y" ]; then
  echo "Deploy cancelado."
  exit 1
fi

echo "🚀 Deployando a producción..."
# Trigger deploy manual en Render via API
curl -X POST "https://api.render.com/v1/services/$RENDER_PROD_SERVICE_ID/deploys" \
  -H "Authorization: Bearer $RENDER_API_KEY" \
  -H "Content-Type: application/json"

echo "✅ Deploy iniciado. Monitorear en https://dashboard.render.com"
