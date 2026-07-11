variable "do_token" {
  description = "DigitalOcean API token (crear en DO -> API -> Tokens, permiso Read+Write). Pasar via TF_VAR_do_token, nunca hardcodear ni committear."
  type        = string
  sensitive   = true
}

variable "droplet_count" {
  description = "Cantidad de droplets detrás del Load Balancer. Fase 0.1 del protocolo pide 2 como mínimo -- con 1 solo no hay redundancia real."
  type        = number
  default     = 2
  validation {
    condition     = var.droplet_count >= 2
    error_message = "Menos de 2 droplets no da redundancia real -- perder el único droplet volvería a ser un incidente completo, no un no-evento."
  }
}

variable "droplet_size" {
  description = "Tamaño de cada droplet. s-2vcpu-4gb es un punto de partida razonable, ajustar según carga real medida."
  type        = string
  default     = "s-2vcpu-4gb"
}

variable "region" {
  description = "Región de DigitalOcean. Elegir la más cercana a la mayoría de los tenants."
  type        = string
  default     = "nyc3"
}

variable "ssh_key_ids" {
  description = "IDs de las SSH keys ya cargadas en la cuenta de DigitalOcean (DO -> Settings -> Security -> SSH Keys) que van a tener acceso a los droplets."
  type        = list(string)
}

variable "repo_url" {
  description = "URL del repo a clonar en cada droplet al arrancar."
  type        = string
  default     = "https://github.com/alexiosystems-del/saas-alex.io-v5.git"
}

variable "repo_branch" {
  description = "Branch a desplegar."
  type        = string
  default     = "main"
}

variable "env_file_content" {
  description = "Contenido completo del .env de producción, para inyectarlo en cada droplet al arrancar. Pasar via TF_VAR_env_file_content leído desde el vault de secretos (Fase 0.3) -- nunca hardcodear, nunca committear un .tfvars con esto adentro."
  type        = string
  sensitive   = true
}
