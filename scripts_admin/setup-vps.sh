#!/bin/bash
# Script de instalación completa del VPS
# Ejecutar como root en un VPS Ubuntu 22.04 limpio

set -e  # Detener si cualquier comando falla

echo "=== ALEX IO — Setup VPS ==="
echo ""

# 1. Actualizar sistema
apt-get update && apt-get upgrade -y

# 2. Instalar dependencias
apt-get install -y \
  docker.io \
  docker-compose-v2 \
  nginx \
  certbot \
  python3-certbot-nginx \
  git \
  ufw \
  fail2ban

# 3. Configurar firewall
ufw default deny incoming
ufw default allow outgoing
ufw allow ssh
ufw allow 80
ufw allow 443
ufw --force enable
echo "Firewall configurado"

# 4. Crear usuario de deploy
if ! id "alexio" &>/dev/null; then
  adduser --disabled-password --gecos "" alexio
  usermod -aG docker alexio
  usermod -aG sudo alexio
  echo "Usuario alexio creado"
fi

# 5. Configurar Docker para arrancar con el sistema
systemctl enable docker
systemctl start docker

# 6. Clonar repositorio
mkdir -p /opt/alexio
chown alexio:alexio /opt/alexio
sudo -u alexio git clone https://github.com/alexiosystems-del/saas-alex.io-v5 /opt/alexio

echo ""
echo "=== Setup completado ==="
echo ""
echo "Próximos pasos:"
echo "1. cd /opt/alexio && cp .env.example .env"
echo "2. Editar .env con las variables de producción"
echo "3. bash scripts_admin/setup-ssl.sh"
echo "4. docker compose up -d"
echo "5. Verificar: curl http://localhost:3000/health"
