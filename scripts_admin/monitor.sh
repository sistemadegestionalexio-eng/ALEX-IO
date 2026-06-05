#!/bin/bash
# Ver estado rápido del sistema — ejecutar cuando algo parece lento

echo "=== CONTENEDORES ==="
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"

echo ""
echo "=== USO DE RECURSOS ==="
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}"

echo ""
echo "=== DISCO ==="
df -h /

echo ""
echo "=== LOGS RECIENTES (errores) ==="
docker logs alexio-backend --tail=20 2>&1 | grep -i error || echo "Sin errores recientes"

echo ""
echo "=== HEALTH CHECK ==="
curl -s http://localhost:3000/health | python3 -m json.tool
