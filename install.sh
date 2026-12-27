#!/usr/bin/env bash
set -euo pipefail

REPO_RAW_BASE="${GP_RAW_BASE:-https://raw.githubusercontent.com/smartcat999/game-panel-lite/main}"
INSTALL_DIR="${GP_INSTALL_DIR:-game-panel-lite}"

info() {
  printf '[GamePanel Lite] %s\n' "$*"
}

fail() {
  printf '[GamePanel Lite] ERROR: %s\n' "$*" >&2
  exit 1
}

rand_hex() {
  bytes="${1:-24}"
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$bytes"
  else
    head -c "$bytes" /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

rand_pass() {
  len="${1:-12}"
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -base64 24 | LC_ALL=C tr -dc 'A-Za-z0-9' | cut -c1-"$len"
  else
    dd if=/dev/urandom bs=64 count=1 2>/dev/null | LC_ALL=C tr -dc 'A-Za-z0-9' | cut -c1-"$len"
  fi
}

download_file() {
  rel_path="$1"
  mkdir -p "$(dirname "$rel_path")"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "${REPO_RAW_BASE}/${rel_path}" -o "$rel_path"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$rel_path" "${REPO_RAW_BASE}/${rel_path}"
  else
    fail "curl or wget is required to download deployment files."
  fi
}

upsert_env_val() {
  key="$1"
  val="$2"
  tmp_file=".env.tmp.$$"
  awk -v k="$key" -v v="$val" '
    BEGIN { found = 0 }
    index($0, k "=") == 1 { print k "=" v; found = 1; next }
    { print }
    END { if (!found) print k "=" v }
  ' .env >"$tmp_file" && mv "$tmp_file" .env
}

get_env_val() {
  key="$1"
  fallback="$2"
  val=$(awk -v k="$key" 'index($0, k "=") == 1 { sub("^" k "=", ""); print; exit }' .env 2>/dev/null || true)
  if [ -n "$val" ]; then
    printf '%s' "$val"
  else
    printf '%s' "$fallback"
  fi
}

port_in_use() {
  p="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -tuln 2>/dev/null | awk -v p="$p" '
      NR>1 {
        col=$5; n=length(p); l=length(col)
        if (l > n && substr(col, l-n) == ":" p) found=1
      }
      END { exit !found }
    ' && return 0
  elif command -v lsof >/dev/null 2>&1; then
    lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1 && return 0
  fi
  return 1
}

pick_free_port() {
  candidate="$1"
  fallback="$2"
  if port_in_use "$candidate"; then
    candidate="$fallback"
  fi
  while port_in_use "$candidate"; do
    candidate=$((candidate + 1))
  done
  printf '%s' "$candidate"
}

work_dir_in_use() {
  target_dir="$1"
  running_ids="$(docker ps -q 2>/dev/null || true)"
  [ -z "$running_ids" ] && return 1
  # shellcheck disable=SC2086
  docker inspect --format '{{.Name}} {{range .Mounts}}{{.Source}} {{end}}' $running_ids 2>/dev/null \
    | awk -v dir=" ${target_dir} " '!/^\/gamepanel-lite/ && index($0, dir) > 0 { found=1 } END { exit !found }'
}

resolve_existing_install_dir() {
  existing_dir=""
  for cname in gamepanel-lite gamepanel-lite-postgres; do
    if ! docker inspect "$cname" >/dev/null 2>&1; then
      continue
    fi
    cdir="$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$cname" 2>/dev/null || true)"
    if [ -z "$cdir" ]; then
      fail "Detected existing container '${cname}' not managed by Docker Compose. Refusing to recreate containers automatically; please upgrade it manually."
    fi
    if [ -n "$existing_dir" ] && [ "$existing_dir" != "$cdir" ]; then
      fail "Detected conflicting GamePanel Lite Compose directories: '${existing_dir}' vs '${cdir}'. Refusing to proceed."
    fi
    existing_dir="$cdir"
  done

  if [ -n "$existing_dir" ]; then
    if [ ! -d "$existing_dir" ] || [ ! -f "${existing_dir}/docker-compose.yaml" ]; then
      fail "Existing container belongs to '${existing_dir}', but docker-compose.yaml was not found there. Refusing to create a duplicate stack."
    fi
    if [ -n "${GP_INSTALL_DIR:-}" ]; then
      want_dir="$(cd "$GP_INSTALL_DIR" 2>/dev/null && pwd -P || printf '%s' "$GP_INSTALL_DIR")"
      real_existing="$(cd "$existing_dir" && pwd -P)"
      if [ "$want_dir" != "$real_existing" ]; then
        fail "Existing GamePanel Lite installation is at '${real_existing}', which differs from GP_INSTALL_DIR='${GP_INSTALL_DIR}'. Refusing to overwrite active containers."
      fi
    fi
    INSTALL_DIR="$existing_dir"
    info "Detected existing installation at ${INSTALL_DIR}, upgrading in place ..."
  fi
}

apply_caller_overrides() {
  for key in \
    GP_WEB_BIND_IP GP_WEB_PORT GP_BOOTSTRAP_ADMIN GP_BOOTSTRAP_EMAIL GP_BOOTSTRAP_PASSWORD \
    GP_AUTH_JWT_SECRET POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB \
    GP_AGENT_NODE_NAME GP_AGENT_EXTERNAL_IP GP_AGENT_WORK_DIR \
    GP_NETWORK_PORT_RANGE_MIN GP_NETWORK_PORT_RANGE_MAX \
    GP_IMAGE_REGISTRY GP_IMAGE_TAG; do
    val="$(printenv "$key" 2>/dev/null || true)"
    if [ -n "$val" ]; then
      upsert_env_val "$key" "$val"
    fi
  done
}

wait_for_web() {
  probe_host="$1"
  probe_port="$2"
  url="http://${probe_host}:${probe_port}/login"
  info "Waiting for web console at ${url} ..."
  i=0
  while [ "$i" -lt 45 ]; do
    if command -v curl >/dev/null 2>&1; then
      code="$(curl -s -o /dev/null -w '%{http_code}' "$url" || true)"
      if [ "$code" = "200" ] || [ "$code" = "307" ]; then
        return 0
      fi
    elif command -v wget >/dev/null 2>&1; then
      if wget -q --spider "$url" >/dev/null 2>&1; then
        return 0
      fi
    else
      return 0
    fi
    i=$((i + 1))
    sleep 2
  done
  info "Web console is still initializing; inspect logs with: docker compose logs -f web gamepanel-lite"
}

command -v docker >/dev/null 2>&1 || fail "Docker is not installed. Please install Docker first: https://docs.docker.com/engine/install/"
docker info >/dev/null 2>&1 || fail "Cannot access Docker daemon (permission denied or daemon not running). Re-run with: curl -fsSL https://gamepanel.site/install.sh | sudo bash"
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 plugin is required ('docker compose version' failed)."

resolve_existing_install_dir

if [ -n "${existing_dir:-}" ]; then
  cd "$INSTALL_DIR"
elif [ ! -f "docker-compose.yaml" ] || [ ! -f ".env.example" ]; then
  info "Preparing deployment files in ./${INSTALL_DIR} ..."
  mkdir -p "$INSTALL_DIR"
  cd "$INSTALL_DIR"
  for f in docker-compose.yaml .env.example; do
    if [ ! -f "$f" ]; then
      download_file "$f"
    fi
  done
fi

created_env=0
if [ ! -f ".env" ]; then
  created_env=1
  info "Generating .env with randomized secrets ..."
  cp .env.example .env

  upsert_env_val "GP_BOOTSTRAP_PASSWORD" "$(rand_pass 12)"
  upsert_env_val "GP_AUTH_JWT_SECRET" "$(rand_hex 32)"
  upsert_env_val "POSTGRES_PASSWORD" "$(rand_hex 16)"

  if [ -z "${GP_WEB_PORT:-}" ]; then
    chosen_port="$(pick_free_port 3000 3001)"
    if [ "$chosen_port" != "3000" ]; then
      info "Port 3000 is busy, using GP_WEB_PORT=${chosen_port}"
    fi
    upsert_env_val "GP_WEB_PORT" "$chosen_port"
  fi

  if [ -z "${GP_AGENT_WORK_DIR:-}" ] && work_dir_in_use "/var/lib/gamepanel/instances"; then
    info "/var/lib/gamepanel/instances is already mounted by another container, using /var/lib/gamepanel-lite/instances"
    upsert_env_val "GP_AGENT_WORK_DIR" "/var/lib/gamepanel-lite/instances"
    if [ -z "${GP_NETWORK_PORT_RANGE_MIN:-}" ] && [ -z "${GP_NETWORK_PORT_RANGE_MAX:-}" ]; then
      upsert_env_val "GP_NETWORK_PORT_RANGE_MIN" "40000"
      upsert_env_val "GP_NETWORK_PORT_RANGE_MAX" "49999"
    fi
  fi

  apply_caller_overrides
else
  info "Using existing .env configuration."
  apply_caller_overrides
fi

work_dir="$(get_env_val GP_AGENT_WORK_DIR /var/lib/gamepanel/instances)"
mkdir -p "$work_dir" 2>/dev/null || sudo mkdir -p "$work_dir" 2>/dev/null || true

info "Pulling images and starting GamePanel Lite (3-container stack) ..."
docker compose -f docker-compose.yaml pull
docker compose -f docker-compose.yaml up -d

web_port="$(get_env_val GP_WEB_PORT 3000)"
web_bind="$(get_env_val GP_WEB_BIND_IP 0.0.0.0)"
probe_ip="$web_bind"
[ "$probe_ip" = "0.0.0.0" ] && probe_ip="127.0.0.1"
wait_for_web "$probe_ip" "$web_port"

port_min="$(get_env_val GP_NETWORK_PORT_RANGE_MIN 20000)"
port_max="$(get_env_val GP_NETWORK_PORT_RANGE_MAX 29999)"
admin_user="$(get_env_val GP_BOOTSTRAP_ADMIN admin)"
admin_pass="$(get_env_val GP_BOOTSTRAP_PASSWORD ChangeMe2026)"

host_ip=""
if command -v hostname >/dev/null 2>&1; then
  host_ip="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
fi
[ -z "$host_ip" ] && host_ip="<SERVER_IP>"

printf '\n==============================================================\n'
printf ' GamePanel Lite is ready!\n'
printf ' Panel URL      : http://%s:%s\n' "$host_ip" "$web_port"
if [ "$created_env" -eq 1 ]; then
  printf ' Admin User     : %s\n' "$admin_user"
  printf ' Admin Password : %s\n' "$admin_pass"
  printf ' Config File    : %s/.env (saved)\n' "$(pwd)"
fi
printf ' Reset Password : docker exec gamepanel-lite gamepanel-lite reset-password --user admin\n'
printf ' Firewall Ports : %s/tcp (Web), %s-%s/tcp+udp (Games)\n' "$web_port" "$port_min" "$port_max"
printf '==============================================================\n'
