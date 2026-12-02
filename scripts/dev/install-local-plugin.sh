#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$project_root/scripts/dev/grafana-readiness.sh"
app_id="pims-vision-app"
panel_id="pims-display-preview-panel"
grafana_url="${GRAFANA_URL:-http://127.0.0.1:3000}"
app_dir="${GRAFANA_PLUGIN_DIR:-/var/lib/grafana/plugins/$app_id}"
service="${GRAFANA_SERVICE:-grafana-server}"
service_user="${GRAFANA_SERVICE_USER:-grafana}"
service_group="${GRAFANA_SERVICE_GROUP:-$(id -gn "$service_user" 2>/dev/null || echo "$service_user")}"
ready_timeout="${GRAFANA_READY_TIMEOUT_SECONDS:-120}"
ready_interval="${GRAFANA_READY_INTERVAL_SECONDS:-2}"
restart_requested=0
service_stopped=0
app_updated=0
panel_updated=0
app_had_previous=0
panel_had_previous=0
app_previous_moved=0
panel_previous_moved=0
app_new_activated=0
panel_new_activated=0
app_previous_version=absent
panel_previous_version=absent
app_previous_manifest_hash=""
app_previous_module_hash=""
app_previous_backend_hash=""
app_previous_tree_hash=""
panel_previous_manifest_hash=""
panel_previous_module_hash=""
panel_previous_tree_hash=""

if [[ "${1:-}" == "--restart" && $# -eq 1 ]]; then
  restart_requested=1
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
    local = url.hostname == 'localhost' or ipaddress.ip_address(url.hostname).is_loopback
except (ValueError, TypeError):
    local = False
if url.scheme not in ('http', 'https') or not local or url.username or url.password:
    raise SystemExit('Refusing a non-loopback Grafana URL or URL with embedded credentials')
PY

if [[ "$app_dir" != /* || "$app_dir" == *'/../'* || "$(basename "$app_dir")" != "$app_id" || -L "$app_dir" ]]; then
  echo 'GRAFANA_PLUGIN_DIR must be an absolute, non-symlink app directory.' >&2
  exit 1
fi
plugin_root="$(dirname "$app_dir")"
panel_dir="${GRAFANA_PUBLIC_PANEL_DIR:-$plugin_root/$panel_id}"
if [[ "$panel_dir" != /* || "$panel_dir" == *'/../'* || "$(basename "$panel_dir")" != "$panel_id" || -L "$panel_dir" || "$panel_dir" == "$app_dir" || "$panel_dir" == "$app_dir"/* ]]; then
  echo 'GRAFANA_PUBLIC_PANEL_DIR must be an independent, non-symlink plugin directory.' >&2
  exit 1
fi
if [[ "$(dirname "$panel_dir")" != "$plugin_root" ]]; then
  echo 'The app and public panel must share the same Grafana plugin root.' >&2
  exit 1
fi

mkdir -p "$plugin_root"
plugin_root="$(realpath -e "$plugin_root")"
app_dir="$plugin_root/$app_id"
panel_dir="$plugin_root/$panel_id"
if [[ -L "$app_dir" || -L "$panel_dir" ]]; then
  echo 'Plugin destinations cannot be symbolic links.' >&2
  exit 1
fi

dist="$project_root/dist"
panel_source="$dist/$panel_id"
app_manifest="$dist/plugin.json"
panel_manifest="$panel_source/plugin.json"
if [[ ! -s "$dist/module.js" || ! -s "$app_manifest" || ! -s "$panel_source/module.js" || ! -s "$panel_manifest" ]]; then
  echo 'Build the app, public panel, and backend first with scripts/dev/build-plugin.sh.' >&2
  exit 1
fi
python3 - "$app_manifest" "$panel_manifest" "$app_id" "$panel_id" <<'PY'
import json
import sys

for path, expected_id in ((sys.argv[1], sys.argv[3]), (sys.argv[2], sys.argv[4])):
    with open(path, encoding='utf-8') as stream:
        manifest = json.load(stream)
    if manifest.get('id') != expected_id or not manifest.get('info', {}).get('version'):
        raise SystemExit(f'Invalid plugin ID or version in build manifest: {path}')
PY
app_version="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["info"]["version"])' "$app_manifest")"
panel_version="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["info"]["version"])' "$panel_manifest")"
backend=""
case "$(uname -s):$(uname -m)" in
  Linux:x86_64) backend="$dist/gpx_pims_vision_app_linux_amd64" ;;
  Linux:aarch64|Linux:arm64) backend="$dist/gpx_pims_vision_app_linux_arm64" ;;
  Darwin:x86_64) backend="$dist/gpx_pims_vision_app_darwin_amd64" ;;
  Darwin:arm64) backend="$dist/gpx_pims_vision_app_darwin_arm64" ;;
  *) echo 'No locally supported Grafana backend artifact for this OS/architecture.' >&2; exit 1 ;;
esac
if [[ ! -s "$backend" || ! -x "$backend" || -L "$backend" ]]; then
  echo "Current-platform backend is missing, linked, or not executable: $backend" >&2
  exit 1
fi
python3 "$project_root/scripts/dev/validate-build.py" verify --root "$project_root"
commit="$(git -C "$project_root" rev-parse HEAD)"

backup_root="${GRAFANA_PLUGIN_BACKUP_DIR:-${plugin_root}-backups/visualization}"
if [[ "$backup_root" != /* || "$backup_root" == *'/../'* || -L "$backup_root" ]]; then
  echo 'GRAFANA_PLUGIN_BACKUP_DIR must be absolute and cannot be a symbolic link.' >&2
  exit 1
fi
mkdir -p "$backup_root"
backup_root="$(realpath -e "$backup_root")"
if [[ "$backup_root" == "$plugin_root" || "$backup_root" == "$plugin_root"/* ]]; then
  echo 'Backup and staging directories must remain outside Grafana plugin discovery.' >&2
  exit 1
fi
lock_file="$backup_root/.install.lock"
if [[ -L "$lock_file" ]]; then
  echo 'Installer lock file cannot be a symbolic link.' >&2
  exit 1
fi
exec 9>"$lock_file"
if ! flock -n 9; then
  echo 'Another coordinated Visualization installation is already running.' >&2
  exit 1
fi

GRAFANA_READY_TIMEOUT_SECONDS="$ready_timeout" GRAFANA_READY_INTERVAL_SECONDS="$ready_interval" grafana_validate_readiness_config
if ! grafana_health_is_ready "$grafana_url"; then
  echo "Local Grafana health check failed at $grafana_url." >&2
  exit 1
fi
if ! grafana_require_visualization_allowlist "$service"; then
  echo 'Update the local Grafana unsigned-plugin allowlist for the two Visualization plugin IDs, then rerun this installer.' >&2
  exit 1
fi

if [[ -d "$app_dir" || -d "$panel_dir" ]]; then
  grafana_assert_plugin_copy_locations "$plugin_root" "$panel_id" \
    "$panel_dir/plugin.json" "$app_dir/$panel_id/plugin.json"
fi

operation_id="$(date -u +%Y%m%dT%H%M%SZ)-$$"
transaction="$backup_root/$operation_id"
if [[ -e "$transaction" || -L "$transaction" ]]; then
  echo "Installation transaction already exists: $transaction" >&2
  exit 1
fi
mkdir -m 0750 "$transaction"
chmod 0750 "$transaction"
stage="$transaction/.staging"
mkdir -m 0750 "$stage"
mkdir -m 0750 "$stage/app" "$stage/public-panel"
log_file="$transaction/installation.log"
: >"$log_file"
chmod 0640 "$log_file"
log() { printf '[%s] %s\n' "$(date -Is)" "$*" | tee -a "$log_file"; }

sha_file() { sha256sum "$1" | awk '{print $1}'; }
app_source_manifest_hash="$(sha_file "$app_manifest")"
app_source_module_hash="$(sha_file "$dist/module.js")"
app_source_backend_hash="$(sha_file "$backend")"
panel_source_manifest_hash="$(sha_file "$panel_manifest")"
panel_source_module_hash="$(sha_file "$panel_source/module.js")"

write_metadata() {
  local result="$1"
  python3 - "$transaction/metadata.json" "$operation_id" "$commit" "$result" \
    "$app_previous_version" "$panel_previous_version" "$app_version" "$panel_version" \
    "$app_previous_manifest_hash" "$app_previous_module_hash" "$app_previous_backend_hash" \
    "$panel_previous_manifest_hash" "$panel_previous_module_hash" \
    "$app_source_manifest_hash" "$app_source_module_hash" "$app_source_backend_hash" \
    "$panel_source_manifest_hash" "$panel_source_module_hash" \
    "$app_updated" "$panel_updated" "$app_had_previous" "$panel_had_previous" <<'PY'
import json
import sys
from datetime import datetime, timezone

(path, operation, commit, result, old_app_version, old_panel_version, new_app_version, new_panel_version,
 old_app_manifest, old_app_module, old_app_backend, old_panel_manifest, old_panel_module,
 new_app_manifest, new_app_module, new_app_backend, new_panel_manifest, new_panel_module,
 app_updated, panel_updated, app_had_previous, panel_had_previous) = sys.argv[1:]
value = {
    'operation_id': operation,
    'installed_commit': commit,
    'recorded_at': datetime.now(timezone.utc).isoformat(),
    'previous_versions': {'app': old_app_version, 'public_panel': old_panel_version},
    'new_versions': {'app': new_app_version, 'public_panel': new_panel_version},
    'previous_hashes': {
        'app_manifest': old_app_manifest or None, 'app_module': old_app_module or None,
        'app_backend': old_app_backend or None, 'public_panel_manifest': old_panel_manifest or None,
        'public_panel_module': old_panel_module or None,
    },
    'new_hashes': {
        'app_manifest': new_app_manifest, 'app_module': new_app_module,
        'app_backend': new_app_backend, 'public_panel_manifest': new_panel_manifest,
        'public_panel_module': new_panel_module,
    },
    'updated': {'app': app_updated == '1', 'public_panel': panel_updated == '1'},
    'previous_installation_backed_up': {'app': app_had_previous == '1', 'public_panel': panel_had_previous == '1'},
    'result': result,
}
with open(path, 'w', encoding='utf-8') as stream:
    json.dump(value, stream, indent=2)
    stream.write('\n')
PY
}

inspect_previous() {
  local kind="$1" directory="$2" expected_id="$3" module="$4" backend_name="${5:-}"
  local manifest
  if [[ ! -e "$directory" ]]; then return 0; fi
  if [[ ! -d "$directory" || -L "$directory" ]]; then
    echo "Refusing to replace non-directory or linked plugin path: $directory" >&2
    return 1
  fi
  if find "$directory" -type l -print -quit | grep -q .; then
    echo "Refusing to replace plugin tree containing a symbolic link: $directory" >&2
    return 1
  fi
  manifest="$directory/plugin.json"
  if [[ ! -s "$manifest" || ! -s "$directory/$module" ]]; then
    echo "Existing $kind plugin is incomplete; preserve and inspect it manually: $directory" >&2
    return 1
  fi
  local id version
  id="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("id", ""))' "$manifest")" || return 1
  if [[ "$id" != "$expected_id" ]]; then
    echo "Refusing to overwrite $directory: manifest Plugin ID is $id, expected $expected_id." >&2
    return 1
  fi
  version="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("info", {}).get("version", "unknown"))' "$manifest")" || return 1
  if [[ "$kind" == app ]]; then
    if [[ -z "$backend_name" || ! -s "$directory/$backend_name" || ! -x "$directory/$backend_name" ]]; then
      echo "Existing app backend is missing or not executable: $directory/$backend_name" >&2
      return 1
    fi
    app_had_previous=1
    app_previous_version="$version"
    app_previous_manifest_hash="$(sha_file "$manifest")"
    app_previous_module_hash="$(sha_file "$directory/$module")"
    app_previous_backend_hash="$(sha_file "$directory/$backend_name")"
    app_previous_tree_hash="$(grafana_directory_hash "$directory")" || return 1
  else
    panel_had_previous=1
    panel_previous_version="$version"
    panel_previous_manifest_hash="$(sha_file "$manifest")"
    panel_previous_module_hash="$(sha_file "$directory/$module")"
    panel_previous_tree_hash="$(grafana_directory_hash "$directory")" || return 1
  fi
}

log "Preparing coordinated install $operation_id for commit $commit."
if ! cp -a "$dist/." "$stage/app/"; then
  echo 'Failed while staging the app.' >&2
  write_metadata failed-staging
  mkdir -p "$transaction/failed"
  mv "$stage" "$transaction/failed/staging" || true
  exit 1
fi
if ! grafana_remove_nested_public_panel "$stage/app" "$panel_manifest" "$app_id"; then
  echo 'Failed while validating/removing the child panel from app staging.' >&2
  write_metadata failed-staging
  mkdir -p "$transaction/failed"
  mv "$stage" "$transaction/failed/staging" || true
  exit 1
fi
if ! cp -a "$panel_source/." "$stage/public-panel/"; then
  echo 'Failed while staging the independent public panel.' >&2
  write_metadata failed-staging
  mkdir -p "$transaction/failed"
  mv "$stage" "$transaction/failed/staging" || true
  exit 1
fi
if ! chown -R "$service_user:$service_group" "$stage"; then
  echo 'Could not set Grafana ownership on both staged plugins.' >&2
  write_metadata failed-staging
  mkdir -p "$transaction/failed"
  mv "$stage" "$transaction/failed/staging" || true
  exit 1
fi
if find "$stage" -type l -print -quit | grep -q .; then
  echo 'Build staging contains a symbolic link; refusing activation.' >&2
  write_metadata failed-staging
  mkdir -p "$transaction/failed"
  mv "$stage" "$transaction/failed/staging" || true
  exit 1
fi
app_stage_hash="$(grafana_directory_hash "$stage/app")" || exit 1
panel_stage_hash="$(grafana_directory_hash "$stage/public-panel")" || exit 1

backend_name="$(basename "$backend")"
if ! inspect_previous app "$app_dir" "$app_id" module.js "$backend_name" \
  || ! inspect_previous public-panel "$panel_dir" "$panel_id" module.js; then
  write_metadata failed-preflight
  mkdir -p "$transaction/failed"
  mv "$stage" "$transaction/failed/staging" || true
  exit 1
fi
app_updated=1
if [[ "$app_had_previous" == 1 && "$app_previous_tree_hash" == "$app_stage_hash" ]]; then app_updated=0; fi
panel_updated=1
if [[ "$panel_had_previous" == 1 && "$panel_previous_tree_hash" == "$panel_stage_hash" ]]; then panel_updated=0; fi
if [[ "$app_updated" == 1 ]]; then log "App will be updated: prior=${app_previous_version}; build=$app_version."; else log "App matches the build and will be preserved at version $app_version."; fi
if [[ "$panel_updated" == 1 ]]; then log "Public panel will be updated: prior=${panel_previous_version}; build=$panel_version."; else log "Public panel matches the build and will be preserved at version $panel_version."; fi
write_metadata prepared

if [[ "$app_updated" == 1 || "$panel_updated" == 1 ]]; then restart_requested=1; fi
if [[ "$restart_requested" == 1 ]]; then
  if ! command -v systemctl >/dev/null 2>&1 || ! systemctl cat "$service" >/dev/null 2>&1; then
    echo "Local systemd service $service is not available." >&2
    write_metadata failed-preflight
    exit 1
  fi
  if [[ "$(systemctl show -p User --value "$service")" != "$service_user" ]] || ! systemctl show -p ExecStart --value "$service" | grep -qi grafana; then
    echo "Service $service does not match the configured local Grafana user/program." >&2
    write_metadata failed-preflight
    exit 1
  fi
  if ! systemctl is-active --quiet "$service"; then
    echo "Local Grafana service $service is not active." >&2
    write_metadata failed-preflight
    exit 1
  fi
  grafana_port="$(python3 - "$grafana_url" <<'PY'
import sys
from urllib.parse import urlparse
u = urlparse(sys.argv[1])
print(u.port or (443 if u.scheme == 'https' else 80))
PY
)"
  main_pid="$(systemctl show -p MainPID --value "$service")"
  if listeners="$(ss -ltnpH "sport = :$grafana_port" 2>&1)"; then :; else
    ss_rc=$?; echo "Could not inspect local Grafana listener (ss exit $ss_rc): $listeners" >&2; write_metadata failed-preflight; exit 1
  fi
  if [[ "$main_pid" == 0 || "$listeners" != *"pid=$main_pid,"* ]]; then
    echo "The local Grafana URL port $grafana_port is not owned by systemd service $service." >&2
    write_metadata failed-preflight
    exit 1
  fi
fi

failed_root="$transaction/failed"
rollback_coordinated() {
  local reason="$1" rollback_ok=1
  log "Installation failed: $reason. Starting coordinated rollback."
  mkdir -p "$failed_root"
  if [[ "$service_stopped" == 0 ]]; then
    if ! systemctl stop "$service"; then
      write_metadata rollback-failed
      echo "COORDINATED ROLLBACK FAILED: could not stop $service; live plugin directories were left untouched. Retain transaction $transaction." >&2
      return 1
    fi
    service_stopped=1
  fi
  if [[ "$app_new_activated" == 1 && -e "$app_dir" ]]; then
    if [[ -e "$failed_root/app" ]] || ! mv "$app_dir" "$failed_root/app"; then rollback_ok=0; fi
  fi
  if [[ "$panel_new_activated" == 1 && -e "$panel_dir" ]]; then
    if [[ -e "$failed_root/public-panel" ]] || ! mv "$panel_dir" "$failed_root/public-panel"; then rollback_ok=0; fi
  fi
  if [[ "$app_previous_moved" == 1 ]]; then
    [[ ! -e "$app_dir" ]] || { echo "Cannot restore previous app over existing path $app_dir." >&2; rollback_ok=0; }
    if ! mv "$transaction/app" "$app_dir" || ! chown -R "$service_user:$service_group" "$app_dir"; then rollback_ok=0; fi
  fi
  if [[ "$panel_previous_moved" == 1 ]]; then
    [[ ! -e "$panel_dir" ]] || { echo "Cannot restore previous public panel over existing path $panel_dir." >&2; rollback_ok=0; }
    if ! mv "$transaction/public-panel" "$panel_dir" || ! chown -R "$service_user:$service_group" "$panel_dir"; then rollback_ok=0; fi
  fi
  if [[ "$service_stopped" == 1 ]]; then
    if ! systemctl start "$service"; then rollback_ok=0; else service_stopped=0; fi
    if [[ "$rollback_ok" == 1 ]] && ! grafana_wait_ready "$grafana_url" "$service" "$ready_timeout" "$ready_interval"; then rollback_ok=0; fi
  fi
  if [[ "$rollback_ok" == 1 ]] && ! grafana_health_is_ready "$grafana_url"; then rollback_ok=0; fi
  if [[ "$rollback_ok" == 1 && "$app_had_previous" == 1 ]]; then
    [[ "$(grafana_directory_hash "$app_dir" 2>/dev/null || true)" == "$app_previous_tree_hash" ]] || rollback_ok=0
    [[ "$(sha_file "$app_dir/plugin.json" 2>/dev/null || true)" == "$app_previous_manifest_hash" ]] || rollback_ok=0
    [[ "$(sha_file "$app_dir/module.js" 2>/dev/null || true)" == "$app_previous_module_hash" ]] || rollback_ok=0
    [[ "$(sha_file "$app_dir/$backend_name" 2>/dev/null || true)" == "$app_previous_backend_hash" ]] || rollback_ok=0
    grafana_verify_manifest "$grafana_url" "$app_id" "$app_previous_version" || rollback_ok=0
    served_old_app_hash="$(curl -fsS --max-time 10 "$grafana_url/public/plugins/$app_id/module.js" 2>/dev/null | sha256sum | awk '{print $1}')"
    [[ "$served_old_app_hash" == "$app_previous_module_hash" ]] || rollback_ok=0
    grafana_backend_is_running "$service" "$app_dir" "$backend_name" || rollback_ok=0
  elif [[ "$rollback_ok" == 1 && "$app_had_previous" == 0 ]]; then
    [[ ! -e "$app_dir" ]] || rollback_ok=0
  fi
  if [[ "$rollback_ok" == 1 && "$panel_had_previous" == 1 ]]; then
    [[ "$(grafana_directory_hash "$panel_dir" 2>/dev/null || true)" == "$panel_previous_tree_hash" ]] || rollback_ok=0
    [[ "$(sha_file "$panel_dir/plugin.json" 2>/dev/null || true)" == "$panel_previous_manifest_hash" ]] || rollback_ok=0
    [[ "$(sha_file "$panel_dir/module.js" 2>/dev/null || true)" == "$panel_previous_module_hash" ]] || rollback_ok=0
    grafana_verify_manifest "$grafana_url" "$panel_id" "$panel_previous_version" || rollback_ok=0
    served_old_panel_hash="$(curl -fsS --max-time 10 "$grafana_url/public/plugins/$panel_id/module.js" 2>/dev/null | sha256sum | awk '{print $1}')"
    [[ "$served_old_panel_hash" == "$panel_previous_module_hash" ]] || rollback_ok=0
  elif [[ "$rollback_ok" == 1 && "$panel_had_previous" == 0 ]]; then
    [[ ! -e "$panel_dir" ]] || rollback_ok=0
  fi
  if [[ "$rollback_ok" == 1 ]]; then
    write_metadata rollback-succeeded
    log "Coordinated rollback succeeded; failed artifacts are preserved under $failed_root."
  else
    write_metadata rollback-failed
    echo "COORDINATED ROLLBACK FAILED; retain transaction $transaction and inspect $log_file." >&2
  fi
  return "$((1 - rollback_ok))"
}

activate_failure() {
  local message="$1"
  if [[ "$service_stopped" == 1 || -d "$transaction/app" || -d "$transaction/public-panel" || -e "$app_dir" || -e "$panel_dir" ]]; then
    if rollback_coordinated "$message"; then :; else echo 'COORDINATED ROLLBACK FAILED.' >&2; fi
  else
    write_metadata failed-staging
    mkdir -p "$failed_root"
    [[ ! -e "$stage" ]] || mv "$stage" "$failed_root/staging"
    log "$message; no plugin destination was changed."
  fi
  echo "$message" >&2
  exit 1
}

if [[ "$restart_requested" == 1 && ( "$app_updated" == 1 || "$panel_updated" == 1 ) ]]; then
  if ! systemctl stop "$service"; then
    write_metadata failed-stop
    mkdir -p "$failed_root"
    mv "$stage" "$failed_root/staging" || true
    echo "Could not stop Grafana before coordinated file replacement; plugin files were not changed. Transaction: $transaction" >&2
    exit 1
  fi
  service_stopped=1
  log "Grafana stopped for the coordinated plugin replacement."
fi

if [[ "$app_updated" == 1 && "$app_had_previous" == 1 ]]; then
  if ! mv "$app_dir" "$transaction/app"; then activate_failure 'Could not back up the previous app'; fi
  app_previous_moved=1
fi
if [[ "$panel_updated" == 1 && "$panel_had_previous" == 1 ]]; then
  if ! mv "$panel_dir" "$transaction/public-panel"; then activate_failure 'Could not back up the previous public panel'; fi
  panel_previous_moved=1
fi
# Install the panel before the app so a failure at either move exercises the
# same paired rollback path and Grafana stays stopped until both are present.
if [[ "$panel_updated" == 1 ]]; then
  if ! mv "$stage/public-panel" "$panel_dir"; then activate_failure 'Could not activate the staged public panel'; fi
  panel_new_activated=1
  chown -R "$service_user:$service_group" "$panel_dir" || activate_failure 'Could not set public panel ownership'
fi
if [[ "$app_updated" == 1 ]]; then
  if ! mv "$stage/app" "$app_dir"; then activate_failure 'Could not activate the staged app'; fi
  app_new_activated=1
  chown -R "$service_user:$service_group" "$app_dir" || activate_failure 'Could not set app ownership'
fi

if [[ "$service_stopped" == 1 ]]; then
  if ! systemctl start "$service"; then activate_failure "Grafana failed to start after coordinated replacement"; fi
  service_stopped=0
  if ! grafana_wait_ready "$grafana_url" "$service" "$ready_timeout" "$ready_interval"; then
    activate_failure 'Grafana did not become ready after the coordinated replacement'
  fi
fi

verify_component_disk() {
  local kind="$1" directory="$2" source_directory="$3" expected_hash="$4" expected_id="$5" expected_version="$6"
  local actual_id actual_version
  [[ "$(grafana_directory_hash "$directory")" == "$expected_hash" ]] || return 1
  actual_id="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("id", ""))' "$directory/plugin.json")" || return 1
  actual_version="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("info", {}).get("version", ""))' "$directory/plugin.json")" || return 1
  [[ "$actual_id" == "$expected_id" && "$actual_version" == "$expected_version" ]] || return 1
  grafana_verify_hash "$source_directory/plugin.json" "$directory/plugin.json" || return 1
  grafana_verify_hash "$source_directory/module.js" "$directory/module.js" || return 1
  [[ "$kind" != app ]] || grafana_verify_hash "$backend" "$directory/$backend_name"
}
verify_component_served() {
  local id="$1" version="$2" expected_hash="$3" served_hash
  grafana_verify_manifest "$grafana_url" "$id" "$version" || return 1
  served_hash="$(curl -fsS --max-time 10 "$grafana_url/public/plugins/$id/module.js" | sha256sum | awk '{print $1}')" || return 1
  [[ "$served_hash" == "$expected_hash" ]]
}

if ! grafana_health_is_ready "$grafana_url" \
  || ! verify_component_disk app "$app_dir" "$dist" "$app_stage_hash" "$app_id" "$app_version" \
  || ! verify_component_disk public-panel "$panel_dir" "$panel_source" "$panel_stage_hash" "$panel_id" "$panel_version" \
  || ! verify_component_served "$app_id" "$app_version" "$app_source_module_hash" \
  || ! verify_component_served "$panel_id" "$panel_version" "$panel_source_module_hash" \
  || ! grafana_backend_is_running "$service" "$app_dir" "$backend_name" \
  || ! grafana_assert_plugin_copy_locations "$plugin_root" "$panel_id" "$panel_dir/plugin.json"; then
  activate_failure 'Post-install validation failed for health, registration, manifest, bundle, backend, or duplicate panel copies'
fi

write_metadata succeeded
rm -rf -- "$stage"
log "Coordinated install succeeded: app=$app_version (updated=$app_updated), panel=$panel_version (updated=$panel_updated), commit=$commit."
log "Backups and metadata: $transaction"
echo "Both plugins validated at $plugin_root; health, registration routes, manifests, bundles, backend process, and duplicate scan passed."
