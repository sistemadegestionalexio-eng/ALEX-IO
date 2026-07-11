#cloud-config
package_update: true
package_upgrade: false

packages:
  - ca-certificates
  - curl
  - gnupg
  - git

write_files:
  - path: /root/.env.b64
    encoding: b64
    content: ${env_content}
    permissions: '0600'

runcmd:
  # --- Docker Engine + Compose plugin (repo oficial de Docker) ---
  - install -m 0755 -d /etc/apt/keyrings
  - curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  - chmod a+r /etc/apt/keyrings/docker.asc
  - echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" > /etc/apt/sources.list.d/docker.list
  - apt-get update -y
  - apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  - systemctl enable docker

  # --- Clonar el repo en la branch indicada ---
  - git clone --branch ${repo_branch} --depth 1 ${repo_url} /opt/alexio
  - base64 -d /root/.env.b64 > /opt/alexio/.env
  - chmod 600 /opt/alexio/.env
  - rm -f /root/.env.b64

  # --- Override de WORKER_ID para que este droplet no colisione con los demás ---
  - |
    cat > /opt/alexio/docker-compose.override.yml <<'EOF'
    services:
      backend:
        environment:
          WORKER_ID: "${worker_id}"
    EOF

  # --- Levantar la app. docker-compose.yml + .override.yml se mergean automático ---
  - cd /opt/alexio && docker compose up -d --build

  # --- systemd unit para que sobreviva reboots del droplet sin depender de cloud-init otra vez ---
  - |
    cat > /etc/systemd/system/alexio-app.service <<'EOF'
    [Unit]
    Description=ALEX IO app (docker compose)
    Requires=docker.service
    After=docker.service network-online.target
    Wants=network-online.target

    [Service]
    Type=oneshot
    RemainAfterExit=yes
    WorkingDirectory=/opt/alexio
    ExecStart=/usr/bin/docker compose up -d
    ExecStop=/usr/bin/docker compose down
    TimeoutStartSec=0

    [Install]
    WantedBy=multi-user.target
    EOF
  - systemctl daemon-reload
  - systemctl enable alexio-app.service
