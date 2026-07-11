# Infraestructura DigitalOcean (Fase 0.1 del Protocolo Fénix)

Terraform que crea la redundancia real que pide `DISASTER_RECOVERY_PROTOCOL.md`
sección 0.1: N droplets + un DO Load Balancer al frente, en vez de un único
droplet que sea un punto de falla.

## Qué crea

- `digitalocean_droplet.app` × `var.droplet_count` (default 2), cada uno
  auto-bootstrapeado por cloud-init: instala Docker, clona el repo, escribe
  el `.env` y levanta `docker-compose up -d`.
- `digitalocean_loadbalancer.app`: HTTP 80 → 3000, health check en `/health`
  cada 10s. La terminación TLS la hace Cloudflare (proxy naranja) delante del
  LB, por eso el LB solo habla HTTP puro.
- Cada droplet recibe un `WORKER_ID` único (`worker-01`, `worker-02`, ...)
  vía `docker-compose.override.yml`, para no romper el contador
  `current_bots` del Worker Manager (ver nota en el DR protocol 0.1).

## Requisitos previos

1. Instalar Terraform >= 1.5 (`terraform -version`).
2. Un DigitalOcean API token con permiso Read+Write.
3. Una SSH key ya cargada en la cuenta de DO (DO → Settings → Security →
   SSH Keys) — copiar su fingerprint o ID.
4. El `.env` de producción completo, a mano o desde el vault (Fase 0.3).

## Estado

Validado con Terraform real (v1.9.8) el 11 julio 2026: `terraform init`,
`terraform validate` y `terraform fmt -check` pasan los tres sin errores.
**Todavía no se corrió `terraform apply`** — decisión explícita del
dueño de no tocar la cuenta real de DigitalOcean todavía. El código
queda listo para cuando se decida avanzar; alcanza con completar
`infra/terraform.auto.tfvars` (plantilla ya armada, ver más abajo) y
correr `terraform apply`.

## Uso

Camino recomendado: completar `infra/terraform.auto.tfvars` a mano en un
editor de texto (plantilla ya generada, con los 3 valores marcados para
completar) — Terraform lo carga solo por el nombre del archivo, sin
pasar nada por la terminal. Ese archivo está en `.gitignore`
(`infra/*.tfvars`), nunca llega a git.

```bash
cd infra
terraform init
terraform plan    # muestra qué va a crear -- do_token y env_file_content
                   # salen como "(sensitive value)", nunca en texto plano
terraform apply    # pide confirmar "yes"
```

Alternativa sin el archivo (pasar todo por variable de entorno en el momento):
```bash
terraform apply \
  -var="do_token=$DO_TOKEN" \
  -var='ssh_key_ids=["<fingerprint-o-id>"]' \
  -var="env_file_content=$(cat /ruta/segura/.env.production)"
```

Al terminar, `terraform output load_balancer_ip` da la IP a apuntar en
Cloudflare:

```bash
node ../scripts/cloudflare-dns.js update api.alexio.online <load_balancer_ip>
```

## Seguridad del state (importante)

`env_file_content` (el `.env` completo de producción) queda dentro de
`user_data` de cada droplet, y Terraform guarda el `user_data` renderizado
**en texto plano dentro de `terraform.tfstate`**. Esto es normal en
Terraform (el state siempre refleja los atributos reales de los recursos)
pero significa que el `.tfstate` es tan sensible como el `.env` mismo.

- `infra/*.tfstate*` y `infra/.terraform/` están en `.gitignore` — nunca
  deben terminar en git, ni siquiera en un commit viejo.
- Para uso real en equipo (no solo una corrida local), configurar un
  backend remoto cifrado en vez de state local, por ejemplo:
  ```hcl
  # infra/backend.tf (no incluido acá a propósito -- depende de qué
  # backend elija el equipo)
  terraform {
    backend "s3" {
      endpoint = "https://<region>.digitaloceanspaces.com"
      bucket   = "alexio-terraform-state"
      key      = "infra/terraform.tfstate"
      region   = "us-east-1" # requerido por el provider aunque no aplique a DO Spaces
      skip_credentials_validation = true
      skip_metadata_api_check     = true
    }
  }
  ```
  (DO Spaces es compatible con la API de S3; las credenciales van por
  `AWS_ACCESS_KEY_ID`/`AWS_ACCESS_KEY_SECRET`, generadas como Spaces key
  en el dashboard de DO — mismo mecanismo que ya usa
  `scripts/backup-supabase.sh` para subir los backups.)

## Qué NO hace este Terraform (a propósito)

- No hace deploys de código nuevo. Un `terraform apply` posterior no
  recrea los droplets si solo cambia `env_file_content` o el código del
  repo (`lifecycle.ignore_changes = [user_data]`) — eso lo sigue
  manejando el flujo normal de deploy (`.github/workflows/deploy-*.yml`,
  SSH + `git pull` + `docker compose up -d`). Terraform es para
  infraestructura (cuántos droplets, tamaño, región, el LB), no para cada
  deploy.
- No crea el snapshot/imagen de la Fase 0.2 del protocolo todavía —
  ese es el siguiente paso pendiente.
- No maneja secretos de forma continua: `env_file_content` se escribe una
  vez al crear el droplet. Rotar un secreto requiere actualizar el `.env`
  en el droplet directamente (o vía el deploy pipeline), no re-aplicar
  Terraform.
