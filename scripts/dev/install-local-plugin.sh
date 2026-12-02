#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
plugin_id="pims-vision-app"
grafana_url="${GRAFANA_URL:-http://127.0.0.1:3000}"
plugin_dir="${GRAFANA_PLUGIN_DIR:-/var/lib/grafana/plugins/$plugin_id}"
service="${GRAFANA_SERVICE:-grafana-server}"
service_user="${GRAFANA_SERVICE_USER:-grafana}"
service_group="${GRAFANA_SERVICE_GROUP:-$(id -gn "$service_user" 2>/dev/null || echo "$service_user")}"
restart_service=0

if [[ "${1:-}" == "--restart" && $# -eq 1 ]]; then
  restart_service=1
elif [[ $# -ne 0 ]]; then
  echo "Usage: GRAFANA_DEV_INSTANCE=1 [GRAFANA_URL=http://127.0.0.1:3000] $0 [--restart]" >&2
  exit 2
fi

if [[ "${GRAFANA_DEV_INSTANCE:-}" != "1" ]]; then
  echo 'Refusing to install: set GRAFANA_DEV_INSTANCE=1 only for the local development Grafana.' >&2
  exit 2
fi

python3 - "$grafana_url" <<'PY'
import ipaddress
import sys
from urllib.parse import urlparse

url = urlparse(sys.argv[1])
try:
    local = url.hostname == "localhost" or ipaddress.ip_address(url.hostname).is_loopback
except ValueError:
    local = False
if url.scheme not in ("http", "https") or not local:
    raise SystemExit("Refusing a non-loopback Grafana URL")
PY

dist="$project_root/dist"
if [[ ! -s "$dist/module.js" || ! -s "$dist/plugin.json" || ! -s "$dist/pims-display-preview-panel/module.js" ]]; then
  echo 'Build the app, public panel, and backend first with scripts/dev/build-plugin.sh.' >&2
  exit 1
fi
backend="$dist/gpx_pims_vision_app_$(uname -s | tr '[:upper:]' '[:lower:]')_$(uname -m)"
case "$(uname -s):$(uname -m)" in
  Linux:x86_64) backend="$dist/gpx_pims_vision_app_linux_amd64" ;;
  Linux:aarch64|Linux:arm64) backend="$dist/gpx_pims_vision_app_linux_arm64" ;;
  Darwin:x86_64) backend="$dist/gpx_pims_vision_app_darwin_amd64" ;;
  Darwin:arm64) backend="$dist/gpx_pims_vision_app_darwin_arm64" ;;
  *) echo 'No locally supported Grafana backend artifact for this OS/architecture.' >&2; exit 1 ;;
esac
if [[ ! -s "$backend" || ! -x "$backend" ]]; then
  echo "Current-platform backend is missing or not executable: $backend" >&2
  exit 1
fi
python3 "$project_root/scripts/dev/validate-build.py" verify --root "$project_root"
if [[ "$plugin_dir" != /* || "$plugin_dir" == *'/../'* || -L "$plugin_dir" || "$(basename "$plugin_dir")" != "$plugin_id" ]]; then
  echo 'GRAFANA_PLUGIN_DIR must be an absolute local directory and cannot be a symlink.' >&2
  exit 1
fi
if [[ -f "$plugin_dir/plugin.json" ]]; then
  installed_id="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("id", ""))' "$plugin_dir/plugin.json")"
  installed_version="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("info", {}).get("version", "unknown"))' "$plugin_dir/plugin.json")"
  if [[ "$installed_id" != "$plugin_id" ]]; then
    echo "Refusing to overwrite a directory whose plugin ID is $installed_id." >&2
    exit 1
  fi
  echo "Installed plugin version: $installed_version"
else
  restart_service=1
  echo 'No installed plugin manifest found; the local Grafana service will be restarted for initial discovery.'
fi
if ! curl -fsS --max-time 5 "$grafana_url/api/health" >/dev/null; then
  echo "Local Grafana health check failed at $grafana_url." >&2
  exit 1
fi
if [[ "$restart_service" == 1 ]]; then
  if ! command -v systemctl >/dev/null 2>&1 || ! systemctl cat "$service" >/dev/null 2>&1; then
    echo "Local systemd service $service is not available." >&2
    exit 1
  fi
  if [[ "$(systemctl show -p User --value "$service")" != "$service_user" ]] || ! systemctl show -p ExecStart --value "$service" | grep -qi grafana; then
    echo "Service $service does not match the configured local Grafana user/program." >&2
    exit 1
  fi
  if ! systemctl is-active --quiet "$service"; then
    echo "Local Grafana service $service is not active." >&2
    exit 1
  fi
  grafana_port="$(python3 - "$grafana_url" <<'PY'
import sys
from urllib.parse import urlparse

url = urlparse(sys.argv[1])
print(url.port or (443 if url.scheme == "https" else 80))
PY
)"
  main_pid="$(systemctl show -p MainPID --value "$service")"
  listeners="$(ss -ltnpH "sport = :$grafana_port" 2>/dev/null || true)"
  if [[ "$main_pid" == 0 || "$listeners" != *"pid=$main_pid,"* ]]; then
    echo "The local Grafana URL port $grafana_port is not owned by systemd service $service." >&2
    exit 1
  fi
fi

parent_dir="$(dirname "$plugin_dir")"
backup_root="${GRAFANA_PLUGIN_BACKUP_DIR:-${parent_dir}-backups/$plugin_id}"
if [[ "$backup_root" != /* || "$backup_root" == "$parent_dir"/* ]]; then
  echo 'GRAFANA_PLUGIN_BACKUP_DIR must be an absolute directory outside the Grafana plugin scan directory.' >&2
  exit 1
fi
mkdir -p "$parent_dir"
stamp="$(date -u +%Y%m%dT%H%M%SZ)-$$"
stage="$(mktemp -d "$parent_dir/.${plugin_id}.stage.XXXXXX")"
had_previous=0
if [[ -e "$plugin_dir/plugin.json" ]]; then
  installed_id="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("id", ""))' "$plugin_dir/plugin.json")"
  if [[ "$installed_id" != "$plugin_id" ]]; then
    echo "Refusing to overwrite a directory whose plugin ID is $installed_id." >&2
    exit 1
  fi
fi
cleanup() { rm -rf -- "$stage"; }
trap cleanup EXIT
mkdir -p "$backup_root"
if [[ -d "$plugin_dir" ]]; then
  echo "Previous plugin will be moved to backup $backup_root/$stamp"
  had_previous=1
fi

cp -R "$dist"/. "$stage"/
chown -R "$service_user:$service_group" "$stage"
if [[ "$had_previous" == 1 ]]; then mv "$plugin_dir" "$backup_root/$stamp"; fi
if ! mv "$stage" "$plugin_dir"; then
  if [[ "$had_previous" == 1 ]]; then mv "$backup_root/$stamp" "$plugin_dir"; fi
  echo 'Could not activate the staged plugin; the previous version was restored.' >&2
  exit 1
fi

if [[ "$restart_service" == 1 ]]; then
  if ! systemctl restart "$service"; then
    if [[ -d "$backup_root/$stamp" ]]; then
      mv "$plugin_dir" "$backup_root/${stamp}-failed"
      mv "$backup_root/$stamp" "$plugin_dir"
      chown -R "$service_user:$service_group" "$plugin_dir"
      systemctl restart "$service" || true
    else
      mv "$plugin_dir" "$backup_root/${stamp}-failed"
    fi
    echo "Grafana restart failed; previous files were restored when available." >&2
    exit 1
  fi
fi

expected_version="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["info"]["version"])' "$dist/plugin.json")"
verify_installed_manifest() {
  curl -fsS --max-time 10 "$grafana_url/public/plugins/$plugin_id/plugin.json" \
    | python3 -c 'import json,sys; manifest=json.load(sys.stdin); sys.exit(0 if manifest.get("id")==sys.argv[1] and manifest.get("info", {}).get("version")==sys.argv[2] else 1)' "$plugin_id" "$expected_version"
}
verify_installed_bundle() {
  local local_url expected_hash served_hash
  local_url="$grafana_url/public/plugins/$plugin_id/module.js"
  expected_hash="$(sha256sum "$dist/module.js" | awk '{print $1}')"
  served_hash="$(curl -fsS --max-time 10 "$local_url" | sha256sum | awk '{print $1}')"
  [[ "$served_hash" == "$expected_hash" ]]
}

if curl -fsS --max-time 10 "$grafana_url/api/health" >/dev/null \
  && verify_installed_manifest \
  && verify_installed_bundle \
  && [[ -x "$plugin_dir/$(basename "$backend")" ]]; then
  echo "Plugin files installed at $plugin_dir. Grafana health and plugin manifest are reachable."
else
  if [[ -d "$backup_root/$stamp" ]]; then
    mv "$plugin_dir" "$backup_root/${stamp}-failed"
    mv "$backup_root/$stamp" "$plugin_dir"
    chown -R "$service_user:$service_group" "$plugin_dir"
    if [[ "$restart_service" == 1 ]]; then systemctl restart "$service" || true; fi
    echo 'Post-install verification failed; previous files were restored when available.' >&2
  else
    mv "$plugin_dir" "$backup_root/${stamp}-failed"
    echo 'Post-install verification failed. No previous plugin existed to restore.' >&2
  fi
  exit 1
fi
