#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$project_root/scripts/dev/grafana-readiness.sh"
plugin_id="pims-vision-app"
grafana_url="${GRAFANA_URL:-http://127.0.0.1:3000}"
plugin_dir="${GRAFANA_PLUGIN_DIR:-/var/lib/grafana/plugins/$plugin_id}"
service="${GRAFANA_SERVICE:-grafana-server}"
service_user="${GRAFANA_SERVICE_USER:-grafana}"
service_group="${GRAFANA_SERVICE_GROUP:-$(id -gn "$service_user" 2>/dev/null || echo "$service_user")}"
ready_timeout="${GRAFANA_READY_TIMEOUT_SECONDS:-120}"
ready_interval="${GRAFANA_READY_INTERVAL_SECONDS:-2}"
restart_service=0
previous_version="unknown"
previous_backend_hash=""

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
GRAFANA_READY_TIMEOUT_SECONDS="$ready_timeout" GRAFANA_READY_INTERVAL_SECONDS="$ready_interval" grafana_validate_readiness_config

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
panel_source_manifest="$dist/pims-display-preview-panel/plugin.json"
panel_id="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("id", ""))' "$panel_source_manifest")"
panel_version="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("info", {}).get("version", ""))' "$panel_source_manifest")"
if [[ -z "$panel_id" || "$panel_id" == "$plugin_id" || -z "$panel_version" ]]; then
  echo 'The public panel manifest has a missing/conflicting ID or version.' >&2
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
parent_dir="$(dirname "$plugin_dir")"
panel_dir="${GRAFANA_PUBLIC_PANEL_DIR:-$parent_dir/$panel_id}"
if [[ "$panel_dir" != /* || "$(basename "$panel_dir")" != "$panel_id" || -L "$panel_dir" || "$panel_dir" == "$plugin_dir" || "$panel_dir" == "$plugin_dir"/* ]]; then
  echo 'GRAFANA_PUBLIC_PANEL_DIR must be an independent plugin directory, outside the app directory.' >&2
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
  previous_version="$installed_version"
  previous_backend="$plugin_dir/$(basename "$backend")"
  if [[ -f "$previous_backend" ]]; then
    previous_backend_hash="$(sha256sum "$previous_backend" | awk '{print $1}')"
  fi
else
  restart_service=1
  echo 'No installed plugin manifest found; the local Grafana service will be restarted for initial discovery.'
fi
if ! curl -fsS --max-time 5 "$grafana_url/api/health" >/dev/null; then
  echo "Local Grafana health check failed at $grafana_url." >&2
  exit 1
fi
verify_public_panel() {
  local expected_hash served_hash
  [[ -f "$panel_dir/plugin.json" && -s "$panel_dir/module.js" && ! -L "$panel_dir" ]] || return 1
  python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); sys.exit(0 if d.get("id")==sys.argv[2] and d.get("info",{}).get("version")==sys.argv[3] else 1)' "$panel_dir/plugin.json" "$panel_id" "$panel_version" || return 1
  grafana_verify_manifest "$grafana_url" "$panel_id" "$panel_version" || return 1
  expected_hash="$(sha256sum "$dist/pims-display-preview-panel/module.js" | awk '{print $1}')"
  [[ "$(sha256sum "$panel_dir/module.js" | awk '{print $1}')" == "$expected_hash" ]] || return 1
  served_hash="$(curl -fsS --max-time 10 "$grafana_url/public/plugins/$panel_id/module.js" | sha256sum | awk '{print $1}')"
  [[ "$served_hash" == "$expected_hash" ]]
}
if ! verify_public_panel; then
  echo "The independent public panel $panel_id at $panel_dir must match build version $panel_version before app installation." >&2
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
  if listeners="$(ss -ltnpH "sport = :$grafana_port" 2>&1)"; then
    :
  else
    ss_rc=$?
    echo "Could not inspect local Grafana listener (ss exit $ss_rc): $listeners" >&2
    exit 1
  fi
  if [[ "$main_pid" == 0 || "$listeners" != *"pid=$main_pid,"* ]]; then
    echo "The local Grafana URL port $grafana_port is not owned by systemd service $service." >&2
    exit 1
  fi
fi

backup_root="${GRAFANA_PLUGIN_BACKUP_DIR:-${parent_dir}-backups/$plugin_id}"
if [[ "$backup_root" != /* || "$backup_root" == "$parent_dir"/* ]]; then
  echo 'GRAFANA_PLUGIN_BACKUP_DIR must be an absolute directory outside the Grafana plugin scan directory.' >&2
  exit 1
fi
mkdir -p "$parent_dir"
grafana_assert_plugin_copy_locations "$parent_dir" "$panel_id" \
  "$panel_dir/plugin.json" "$plugin_dir/$panel_id/plugin.json"
stamp="$(date -u +%Y%m%dT%H%M%SZ)-$$"
mkdir -p "$backup_root"
parent_real="$(realpath -e "$parent_dir")"
backup_real="$(realpath -e "$backup_root")"
if [[ "$backup_real" == "$parent_real"/* || "$backup_real" == "$parent_real" ]]; then
  echo 'GRAFANA_PLUGIN_BACKUP_DIR resolves inside the Grafana plugin scan directory.' >&2
  exit 1
fi
stage="$(mktemp -d "$backup_root/.${plugin_id}.stage.XXXXXX")"
cleanup() {
  if [[ -d "$stage" ]]; then
    rm -rf -- "$stage" || { cleanup_rc=$?; echo "Could not remove staging directory $stage (exit $cleanup_rc)." >&2; return "$cleanup_rc"; }
  fi
}
trap cleanup EXIT
if [[ "$stage" == "$parent_dir"/* ]]; then
  echo "Staging directory $stage is inside Grafana's plugin scan directory." >&2
  exit 1
fi
had_previous=0
if [[ -e "$plugin_dir/plugin.json" ]]; then
  installed_id="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("id", ""))' "$plugin_dir/plugin.json")"
  if [[ "$installed_id" != "$plugin_id" ]]; then
    echo "Refusing to overwrite a directory whose plugin ID is $installed_id." >&2
    exit 1
  fi
fi
if [[ -d "$plugin_dir" ]]; then
  echo "Previous plugin will be moved to backup $backup_root/$stamp"
  had_previous=1
fi

cp -R "$dist"/. "$stage"/
grafana_remove_nested_public_panel "$stage" "$dist/pims-display-preview-panel/plugin.json" "$plugin_id"
chown -R "$service_user:$service_group" "$stage"
if [[ "$had_previous" == 1 ]]; then mv "$plugin_dir" "$backup_root/$stamp"; fi
if ! mv "$stage" "$plugin_dir"; then
  if [[ "$had_previous" == 1 ]]; then mv "$backup_root/$stamp" "$plugin_dir"; fi
  echo 'Could not activate the staged plugin; the previous version was restored.' >&2
  exit 1
fi

if [[ "$restart_service" == 1 ]]; then
  if systemctl restart "$service"; then
    echo "Grafana restart command completed for $service."
  else
    restart_rc=$?
    echo "Grafana restart command failed (exit $restart_rc)." >&2
    install_failed=1
  fi
else
  install_failed=0
fi

expected_version="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["info"]["version"])' "$dist/plugin.json")"
verify_installed_manifest() {
  grafana_verify_manifest "$grafana_url" "$plugin_id" "$expected_version"
}
verify_installed_bundle() {
  local local_url expected_hash served_hash
  local_url="$grafana_url/public/plugins/$plugin_id/module.js"
  expected_hash="$(sha256sum "$dist/module.js" | awk '{print $1}')"
  served_hash="$(curl -fsS --max-time 10 "$local_url" | sha256sum | awk '{print $1}')"
  [[ "$served_hash" == "$expected_hash" ]]
}
verify_backend_installed() {
  local name
  name="$(basename "$backend")"
  [[ -x "$plugin_dir/$name" ]] && grafana_verify_hash "$backend" "$plugin_dir/$name"
}
verify_backend_running() {
  local name
  name="$(basename "$backend")"
  grafana_backend_is_running "$service" "$plugin_dir" "$name"
}

if [[ "$restart_service" == 1 && "${install_failed:-0}" == 0 ]]; then
  if grafana_wait_ready "$grafana_url" "$service" "$ready_timeout" "$ready_interval"; then
    :
  else
    install_failed=1
  fi
fi

if [[ "${install_failed:-0}" == 0 ]] \
  && grafana_health_is_ready "$grafana_url" \
  && verify_installed_manifest \
  && verify_installed_bundle \
  && verify_public_panel \
  && verify_backend_installed \
  && { [[ "$restart_service" != 1 ]] || verify_backend_running; }; then
  echo "Plugin files installed at $plugin_dir; health, app/panel manifests, bundle and backend hashes passed."
else
  failure_log="$backup_root/${stamp}-failure.log"
  {
    echo "Installation failed at $(date -Is)."
    echo "service=$service; url=$grafana_url; restart=${restart_service}; readiness_timeout=${ready_timeout}s"
    systemctl status "$service" --no-pager -n 30 2>&1 || status_rc=$?
    echo "systemctl status exit: ${status_rc:-0}"
    journalctl -u "$service" --since '-5 minutes' --no-pager 2>&1 || journal_rc=$?
    echo "journalctl exit: ${journal_rc:-0}"
  } >"$failure_log"
  chmod 0640 "$failure_log" || echo "Could not restrict permissions on $failure_log." >&2
  chown "$service_user:$service_group" "$failure_log" || echo "Could not assign log ownership on $failure_log." >&2
  if [[ -d "$backup_root/$stamp" ]]; then
    if [[ "$restart_service" == 1 ]]; then
      if grafana_rollback_install "$plugin_dir" "$backup_root" "$stamp" "$service" "$grafana_url" \
        "$ready_timeout" "$ready_interval" "$service_user" "$service_group" \
        "$(basename "$backend")" "$previous_version" "$previous_backend_hash"; then
        echo "Diagnostic log: $failure_log"
      else
        echo "ROLLBACK FAILED. Diagnostic log: $failure_log" >&2
      fi
    elif grafana_rollback_install "$plugin_dir" "$backup_root" "$stamp" "$service" "$grafana_url" \
      "$ready_timeout" "$ready_interval" "$service_user" "$service_group" \
      "$(basename "$backend")" "$previous_version" "$previous_backend_hash"; then
      echo "Diagnostic log: $failure_log"
    else
      echo "ROLLBACK FAILED. Diagnostic log: $failure_log" >&2
    fi
  else
    mv "$plugin_dir" "$backup_root/${stamp}-failed"
    echo "Failed installation preserved at $backup_root/${stamp}-failed. No previous plugin existed to restore; diagnostic log: $failure_log" >&2
  fi
  exit 1
fi
