#!/usr/bin/env bash
# Shared, mockable Grafana readiness checks for the local installer.

grafana_validate_readiness_config() {
  local name value
  for name in GRAFANA_READY_TIMEOUT_SECONDS GRAFANA_READY_INTERVAL_SECONDS; do
    value="${!name}"
    if [[ ! "$value" =~ ^[1-9][0-9]*$ ]]; then
      echo "$name must be a positive integer (got '$value')." >&2
      return 2
    fi
    if [[ "$name" == GRAFANA_READY_TIMEOUT_SECONDS && ${#value} -gt 5 ]] \
      || [[ "$name" == GRAFANA_READY_TIMEOUT_SECONDS && "$value" -gt 86400 ]] \
      || [[ "$name" == GRAFANA_READY_INTERVAL_SECONDS && ${#value} -gt 2 ]] \
      || [[ "$name" == GRAFANA_READY_INTERVAL_SECONDS && "$value" -gt 60 ]]; then
      echo "$name exceeds the supported limit (timeout 86400s; interval 60s)." >&2
      return 2
    fi
  done
}

grafana_service_is_viable() {
  local state result
  state="$(systemctl show -p ActiveState --value "$1" 2>/dev/null)" || return 1
  result="$(systemctl show -p Result --value "$1" 2>/dev/null)" || return 1
  case "$state" in
    active|activating|reloading) ;;
    *) echo "Grafana service $1 entered terminal state '$state' (Result=$result)." >&2; return 1 ;;
  esac
  if [[ "$result" == failed ]]; then
    echo "Grafana service $1 reports Result=failed." >&2
    return 1
  fi
}

grafana_health_is_ready() {
  local url="$1" body
  body="$(curl -fsS --connect-timeout 2 --max-time 5 "$url/api/health" 2>/dev/null)" || return 1
  python3 -c 'import json,sys; d=json.loads(sys.stdin.read()); sys.exit(0 if d.get("database")=="ok" else 1)' <<<"$body" 2>/dev/null
}

grafana_wait_ready() {
  local url="$1" service="$2" timeout="$3" interval="$4"
  local started now elapsed attempt=0 sleep_for remaining
  GRAFANA_READY_TIMEOUT_SECONDS="$timeout" GRAFANA_READY_INTERVAL_SECONDS="$interval" grafana_validate_readiness_config || return
  started="$(date +%s)"
  while :; do
    attempt=$((attempt + 1))
    if ! grafana_service_is_viable "$service"; then
      echo "Grafana readiness stopped after $attempt attempts." >&2
      return 1
    fi
    now="$(date +%s)"
    elapsed=$((now - started))
    if grafana_health_is_ready "$url"; then
      echo "Grafana ready after ${elapsed}s ($attempt attempts); database=ok."
      return 0
    fi
    if (( elapsed >= timeout )); then
      echo "Grafana readiness timed out after ${elapsed}s ($attempt attempts)." >&2
      return 1
    fi
    echo "Waiting for Grafana readiness: attempt $attempt, ${elapsed}s/${timeout}s elapsed (HTTP unavailable, temporary error, or database not ready)." >&2
    remaining=$((timeout - elapsed))
    sleep_for="$interval"
    if (( sleep_for > remaining )); then sleep_for="$remaining"; fi
    sleep "$sleep_for"
  done
}

grafana_verify_manifest() {
  local url="$1" plugin_id="$2" version="$3"
  curl -fsS --max-time 10 "$url/public/plugins/$plugin_id/plugin.json" \
    | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if d.get("id")==sys.argv[1] and d.get("info",{}).get("version")==sys.argv[2] else 1)' "$plugin_id" "$version"
}

grafana_verify_hash() {
  local expected_file="$1" installed_file="$2" expected actual
  [[ -f "$expected_file" && -f "$installed_file" ]] || return 1
  expected="$(sha256sum "$expected_file" | awk '{print $1}')"
  actual="$(sha256sum "$installed_file" | awk '{print $1}')"
  [[ "$actual" == "$expected" ]]
}

grafana_directory_hash() {
  local directory="$1"
  [[ -d "$directory" && ! -L "$directory" ]] || return 1
  if find "$directory" -type l -print -quit | grep -q .; then
    echo "Symbolic links are not allowed in a plugin installation: $directory" >&2
    return 1
  fi
  python3 - "$directory" <<'PY'
import hashlib
import os
import sys
from pathlib import Path

root = Path(sys.argv[1])
digest = hashlib.sha256()
for path in sorted((p for p in root.rglob('*') if p.is_file()), key=lambda p: os.fsencode(str(p.relative_to(root)))):
    relative = os.fsencode(str(path.relative_to(root)))
    digest.update(relative + b'\0')
    digest.update(hashlib.sha256(path.read_bytes()).digest())
    digest.update(b'\0')
print(digest.hexdigest())
PY
}

grafana_service_unsigned_plugin_allowlist() {
  local service="$1" pid proc_env unit_env
  pid="$(systemctl show -p MainPID --value "$service" 2>/dev/null)" || return 1
  proc_env="${GRAFANA_PROC_ROOT:-/proc}/$pid/environ"
  if [[ "$pid" =~ ^[1-9][0-9]*$ && -r "$proc_env" ]]; then
    python3 - "$proc_env" <<'PY'
import sys
from pathlib import Path

key = b'GF_PLUGINS_ALLOW_LOADING_UNSIGNED_PLUGINS='
for item in Path(sys.argv[1]).read_bytes().split(b'\0'):
    if item.startswith(key):
        print(item[len(key):].decode('utf-8', 'replace'))
        break
PY
    return
  fi
  unit_env="$(systemctl show -p Environment --value "$service" 2>/dev/null)" || return 1
  python3 - "$unit_env" <<'PY'
import shlex
import sys

key = 'GF_PLUGINS_ALLOW_LOADING_UNSIGNED_PLUGINS='
for item in shlex.split(sys.argv[1]):
    if item.startswith(key):
        print(item[len(key):])
        break
PY
}

grafana_require_visualization_allowlist() {
  local service="$1" value
  value="$(grafana_service_unsigned_plugin_allowlist "$service")" || {
    echo "Could not inspect the effective unsigned-plugin allowlist for $service." >&2
    return 1
  }
  python3 - "$value" <<'PY'
import sys

actual = {part.strip() for part in sys.argv[1].split(',') if part.strip()}
expected = {'pims-vision-app', 'pims-display-preview-panel'}
if actual != expected:
    print('GF_PLUGINS_ALLOW_LOADING_UNSIGNED_PLUGINS must contain exactly: pims-vision-app,pims-display-preview-panel', file=sys.stderr)
    print('The running service currently reports: ' + (','.join(sorted(actual)) if actual else '<unset>'), file=sys.stderr)
    raise SystemExit(1)
PY
}

grafana_remove_nested_public_panel() {
  local stage_dir="$1" panel_source_manifest="$2" app_id="$3" expected_panel_id embedded_manifest embedded_panel_id embedded_dir
  expected_panel_id="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("id", ""))' "$panel_source_manifest")" || return 1
  if [[ -z "$expected_panel_id" || "$expected_panel_id" == "$app_id" ]]; then
    echo 'Public panel manifest has a missing or conflicting plugin ID.' >&2
    return 1
  fi
  embedded_dir="$stage_dir/$expected_panel_id"
  embedded_manifest="$embedded_dir/plugin.json"
  if [[ -e "$embedded_dir" ]]; then
    if [[ ! -f "$embedded_manifest" ]]; then
      echo "Refusing to remove unrecognized staged content at $embedded_dir." >&2
      return 1
    fi
    embedded_panel_id="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("id", ""))' "$embedded_manifest")" || return 1
    if [[ "$embedded_panel_id" != "$expected_panel_id" ]]; then
      echo "Refusing to remove staged child plugin $embedded_panel_id; expected $expected_panel_id." >&2
      return 1
    fi
    if ! rm -rf -- "$embedded_dir"; then
      echo "Could not remove duplicate child plugin from disposable staging directory: $embedded_dir." >&2
      return 1
    fi
    echo "Excluded nested $expected_panel_id copy from app package; the independent installation is preserved."
  fi
  if [[ -n "$(find "$stage_dir" -mindepth 2 -type f -name plugin.json -print -quit)" ]]; then
    echo 'Unexpected nested plugin manifest remains in the staged app package.' >&2
    return 1
  fi
}

grafana_assert_plugin_copy_locations() {
  local plugin_root="$1" plugin_id="$2" manifest installed_id allowed path
  shift 2
  while IFS= read -r -d '' manifest; do
    installed_id="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("id", ""))' "$manifest")" || {
      echo "Could not inspect plugin manifest $manifest." >&2
      return 1
    }
    [[ "$installed_id" == "$plugin_id" ]] || continue
    allowed=0
    for path in "$@"; do
      if [[ "$manifest" == "$path" ]]; then allowed=1; break; fi
    done
    if (( allowed == 0 )); then
      echo "Unrecognized duplicate $plugin_id plugin manifest: $manifest" >&2
      return 1
    fi
  done < <(find "$plugin_root" -type f -name plugin.json -print0)
}

grafana_backend_is_running() {
  local service="$1" plugin_dir="$2" backend_name="$3" cgroup pids pid command_line
  cgroup="$(systemctl show -p ControlGroup --value "$service" 2>/dev/null)" || return 1
  [[ -n "$cgroup" ]] || return 1
  pids="$(pgrep -f -- "$plugin_dir/$backend_name" 2>/dev/null)" || return 1
  while IFS= read -r pid; do
    [[ "$pid" =~ ^[0-9]+$ && -r "${GRAFANA_PROC_ROOT:-/proc}/$pid/cmdline" ]] || continue
    command_line="$(tr '\0' ' ' <"${GRAFANA_PROC_ROOT:-/proc}/$pid/cmdline")"
    if [[ "$command_line" == *"$plugin_dir/$backend_name"* ]] \
      && grep -Fq -- "$cgroup" "${GRAFANA_PROC_ROOT:-/proc}/$pid/cgroup"; then
      return 0
    fi
  done <<<"$pids"
  return 1
}

grafana_rollback_install() {
  local plugin_dir="$1" backup_root="$2" stamp="$3" service="$4" url="$5"
  local timeout="$6" interval="$7" user="$8" group="$9" backend_name="${10}" expected_version="${11}" expected_backend_hash="${12}"
  local failed_dir="$backup_root/${stamp}-failed"
  if [[ -e "$failed_dir" ]]; then
    echo "Rollback refused: failed-attempt destination already exists: $failed_dir" >&2
    return 1
  fi
  if [[ -e "$plugin_dir" ]] && ! mv "$plugin_dir" "$failed_dir"; then
    echo "Rollback failed: could not preserve failed installation at $failed_dir." >&2
    return 1
  fi
  if ! mv "$backup_root/$stamp" "$plugin_dir"; then
    echo "Rollback failed: could not restore backup $backup_root/$stamp." >&2
    return 1
  fi
  if ! chown -R "$user:$group" "$plugin_dir"; then
    echo 'Rollback failed: could not restore Grafana file ownership.' >&2
    return 1
  fi
  local restart_rc=0
  systemctl restart "$service" || restart_rc=$?
  if (( restart_rc != 0 )); then
    echo "Rollback failed: systemctl restart exited $restart_rc." >&2
    return 1
  fi
  if ! grafana_wait_ready "$url" "$service" "$timeout" "$interval"; then
    echo 'Rollback failed: Grafana did not become ready.' >&2
    return 1
  fi
  if ! grafana_health_is_ready "$url" \
    || ! grafana_verify_manifest "$url" pims-vision-app "$expected_version" \
    || ! [[ -x "$plugin_dir/$backend_name" ]] \
    || [[ "$(sha256sum "$plugin_dir/$backend_name" | awk '{print $1}')" != "$expected_backend_hash" ]] \
    || ! grafana_backend_is_running "$service" "$plugin_dir" "$backend_name"; then
    echo 'Rollback failed: restored health, manifest, or backend executable did not validate.' >&2
    return 1
  fi
  echo "Rollback recovered: version $expected_version is healthy; failed attempt preserved at $failed_dir."
}
