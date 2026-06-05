#!/bin/bash
# Ejecutar UNA SOLA VEZ en el VPS para obtener certificados SSL

DOMAIN_API="api.alexio.online"
DOMAIN_APP="app.alexio.online"
EMAIL="visasytrabajos@gmail.com"

echo "Instalando Certbot..."
apt-get update && apt-get install -y certbot python3-certbot-nginx

echo "Obteniendo certificados para $DOMAIN_API y $DOMAIN_APP..."
certbot --nginx \
  -d $DOMAIN_API \
  -d $DOMAIN_APP \
  --email $EMAIL \
  --agree-tos \
  --non-interactive

echo "Configurando renovación automática..."
echo "0 12 * * * root certbot renew --quiet" >> /etc/crontab

echo "SSL configurado. Los certificados se renuevan automáticamente."
