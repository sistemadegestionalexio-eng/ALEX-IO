terraform {
  required_providers {
    digitalocean = {
      source  = "digitalocean/digitalocean"
      version = "~> 2.42"
    }
  }
  required_version = ">= 1.5.0"
}

provider "digitalocean" {
  token = var.do_token
}

# Cloud-init: cada droplet se auto-bootstrapea al crearse -- instala Docker,
# clona el repo en la branch indicada, escribe el .env y levanta docker-compose.
# Esto es lo que hace que "terraform apply" alcance para tener un droplet
# productivo, sin pasos manuales por SSH.
#
# templatefile() se renderiza distinto por droplet (no un data source
# compartido) porque cada uno necesita su propio WORKER_ID -- docker-compose.yml
# trae WORKER_ID=worker-01 hardcodeado, y si los N droplets lo usaran tal cual
# todos se registrarían como el mismo worker, rompiendo el contador
# current_bots por worker (server/sql/control_center_schema.sql) que
# superadmin.js usa para incrementar/decrementar. Mismo patrón que ya usa el
# repo para staging (docker-compose.staging.yml sobreescribe WORKER_ID vía
# override file).
resource "digitalocean_droplet" "app" {
  count    = var.droplet_count
  name     = "alexio-app-${count.index + 1}"
  region   = var.region
  size     = var.droplet_size
  image    = "ubuntu-22-04-x64"
  ssh_keys = var.ssh_key_ids
  tags     = ["alexio", "app", "production"]

  user_data = templatefile("${path.module}/cloud-init.yml.tpl", {
    repo_url    = var.repo_url
    repo_branch = var.repo_branch
    env_content = base64encode(var.env_file_content)
    worker_id   = "worker-${format("%02d", count.index + 1)}"
  })

  # No recrear el droplet si solo cambia el .env o el código -- eso lo
  # maneja el deploy normal (git pull + docker-compose up), no Terraform.
  lifecycle {
    ignore_changes = [user_data]
  }
}

resource "digitalocean_loadbalancer" "app" {
  name   = "alexio-lb"
  region = var.region

  forwarding_rule {
    entry_port      = 80
    entry_protocol  = "http"
    target_port     = 3000
    target_protocol = "http"
  }

  # La terminación TLS real la hace Cloudflare (proxy naranja) frente al LB,
  # por eso el LB solo escucha HTTP puro. Si en algún momento Cloudflare deja
  # de proxyear (DNS-only), hay que agregar acá un forwarding_rule 443->3000
  # con un certificado de DO (digitalocean_certificate) antes del cutover.

  healthcheck {
    protocol                 = "http"
    port                     = 3000
    path                     = "/health"
    check_interval_seconds   = 10
    response_timeout_seconds = 5
    unhealthy_threshold      = 3
    healthy_threshold        = 2
  }

  droplet_ids = digitalocean_droplet.app[*].id
}
