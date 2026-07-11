output "load_balancer_ip" {
  description = "IP pública del Load Balancer. Este es el valor que hay que apuntar en el DNS de Cloudflare (scripts/cloudflare-dns.js update <record> <esta-ip>) durante un cutover."
  value       = digitalocean_loadbalancer.app.ip
}

output "droplet_ips" {
  description = "IPs públicas de cada droplet, para SSH directo de diagnóstico. El tráfico real de producción no debe apuntar acá directamente, sino al load_balancer_ip."
  value       = digitalocean_droplet.app[*].ipv4_address
}

output "droplet_names" {
  value = digitalocean_droplet.app[*].name
}
