#!/usr/bin/env bash
set -euo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/grafana-readiness.sh"
clock=0
ready_at=0
health_mode=ok
service_state=active
service_result=success
http_release=4
date() { printf '%s\n' "$clock"; }
sleep() { clock=$((clock + $1)); }
systemctl() {
  case "$*" in
    'show -p ActiveState --value test-grafana') printf '%s\n' "$service_state" ;;
    'show -p Result --value test-grafana') printf '%s\n' "$service_result" ;;
    *) return 1 ;;
  esac
}
curl() {
  (( clock >= ready_at )) || return 7
  case "$health_mode" in
    refused) return 7 ;;
    http) if (( clock < http_release )); then return 22; fi; printf '{"database":"ok"}\n' ;;
    db) printf '{"database":"starting"}\n' ;;
    *) printf '{"database":"ok"}\n' ;;
  esac
}
fail() { echo "FAIL: $*" >&2; exit 1; }
reset_case() { clock=0; ready_at=0; health_mode=ok; service_state=active; service_result=success; http_release=4; }
run_case() {
  local delay="$1" timeout="$2" expected_attempts="$3"
  reset_case; ready_at="$delay"
  grafana_wait_ready http://127.0.0.1:3000 test-grafana "$timeout" 2 >/dev/null 2>&1 || fail "ready at ${delay}s"
  [[ "$clock" -eq "$expected_attempts" ]] || fail "expected readiness at ${expected_attempts}s, got ${clock}s"
}
run_case 0 120 0
run_case 5 120 6
run_case 30 120 30
reset_case; ready_at=4
grafana_wait_ready http://127.0.0.1:3000 test-grafana 10 2 >/dev/null 2>&1 || fail 'temporary refused connection'
reset_case; health_mode=http
grafana_wait_ready http://127.0.0.1:3000 test-grafana 10 2 >/dev/null 2>&1 || fail 'temporary HTTP errors'
[[ "$clock" -eq 4 ]] || fail 'HTTP 5xx should retry until Grafana is ready'
reset_case; service_state=activating
grafana_wait_ready http://127.0.0.1:3000 test-grafana 10 2 >/dev/null 2>&1 || fail 'service activating state'
reset_case; service_state=failed
if grafana_wait_ready http://127.0.0.1:3000 test-grafana 10 2 >/dev/null 2>&1; then fail 'definitive service failure'; fi
reset_case; service_result=failed
if grafana_wait_ready http://127.0.0.1:3000 test-grafana 10 2 >/dev/null 2>&1; then fail 'failed systemd result'; fi
reset_case; health_mode=db
if grafana_wait_ready http://127.0.0.1:3000 test-grafana 4 2 >/dev/null 2>&1; then fail 'unhealthy database'; fi
reset_case; health_mode=refused
if grafana_wait_ready http://127.0.0.1:3000 test-grafana 4 2 >/dev/null 2>&1; then fail 'readiness timeout'; fi
reset_case
if GRAFANA_READY_TIMEOUT_SECONDS=0 grafana_validate_readiness_config >/dev/null 2>&1; then fail 'zero timeout validation'; fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export GRAFANA_PROC_ROOT="$tmp/proc"
expected_file="$tmp/backend.expected"
actual_file="$tmp/backend.actual"
printf 'backend\n' >"$expected_file"
cp "$expected_file" "$actual_file"
chmod +x "$actual_file"
grafana_verify_hash "$expected_file" "$actual_file" || fail 'matching backend hash'
printf 'tampered\n' >"$actual_file"
if grafana_verify_hash "$expected_file" "$actual_file"; then fail 'backend hash mismatch'; fi

panel_source="$tmp/panel-source.json"
printf '{"id":"pims-display-preview-panel"}\n' >"$panel_source"
panel_stage="$tmp/app-stage"
mkdir -p "$panel_stage/pims-display-preview-panel"
cp "$panel_source" "$panel_stage/pims-display-preview-panel/plugin.json"
grafana_remove_nested_public_panel "$panel_stage" "$panel_source" pims-vision-app >/dev/null \
  || fail 'identified child plugin exclusion'
[[ ! -e "$panel_stage/pims-display-preview-panel" ]] || fail 'nested child plugin remains'
mkdir -p "$panel_stage/unexpected-child"
printf '{"id":"unexpected-child"}\n' >"$panel_stage/unexpected-child/plugin.json"
if grafana_remove_nested_public_panel "$panel_stage" "$panel_source" pims-vision-app >/dev/null 2>&1; then fail 'unknown nested plugin must be preserved and rejected'; fi
[[ -f "$panel_stage/unexpected-child/plugin.json" ]] || fail 'unrecognized staged plugin was removed'
rm -rf -- "$panel_stage/unexpected-child"

plugin_scan="$tmp/plugin-scan"
mkdir -p "$plugin_scan/pims-vision-app/pims-display-preview-panel" "$plugin_scan/pims-display-preview-panel"
cp "$panel_source" "$plugin_scan/pims-vision-app/pims-display-preview-panel/plugin.json"
cp "$panel_source" "$plugin_scan/pims-display-preview-panel/plugin.json"
grafana_assert_plugin_copy_locations "$plugin_scan" pims-display-preview-panel \
  "$plugin_scan/pims-display-preview-panel/plugin.json" \
  "$plugin_scan/pims-vision-app/pims-display-preview-panel/plugin.json" \
  || fail 'known independent and nested duplicate identification'
mkdir -p "$plugin_scan/unexpected/panel-copy"
cp "$panel_source" "$plugin_scan/unexpected/panel-copy/plugin.json"
if grafana_assert_plugin_copy_locations "$plugin_scan" pims-display-preview-panel \
  "$plugin_scan/pims-display-preview-panel/plugin.json" \
  "$plugin_scan/pims-vision-app/pims-display-preview-panel/plugin.json" >/dev/null 2>&1; then
  fail 'unknown plugin copy location should be rejected'
fi
[[ -f "$plugin_scan/pims-display-preview-panel/plugin.json" ]] || fail 'independent panel copy was not preserved'

rollback_mode=ok
rollback_ready=1
mock_version=0.1.10
grafana_wait_ready() { [[ "$rollback_ready" == 1 ]]; }
grafana_health_is_ready() { [[ "$rollback_ready" == 1 ]]; }
grafana_verify_manifest() { [[ "$mock_version" == "$3" ]]; }
if grafana_verify_manifest http://127.0.0.1:3000 pims-vision-app 0.1.11; then fail 'incorrect manifest version'; fi
systemctl() {
  if [[ "$1" == show ]]; then
    printf '%s\n' '/system.slice/test-grafana.service'
  else
    [[ "$rollback_mode" == ok ]]
  fi
}
chown() { return 0; }
backend_process=1
pgrep() { [[ "$backend_process" == 1 ]] && printf '123\n'; }
make_rollback_tree() {
  local root="$1" stamp="$2"
  mkdir -p "$root/plugin" "$root/backups/$stamp"
  printf 'attempt\n' >"$root/plugin/attempt.marker"
  printf '{"id":"pims-vision-app","info":{"version":"0.1.10"}}\n' >"$root/backups/$stamp/plugin.json"
  cp "$expected_file" "$root/backups/$stamp/gpx-backend"
  chmod +x "$root/backups/$stamp/gpx-backend"
  mkdir -p "$GRAFANA_PROC_ROOT/123"
  printf '%s\0' "$root/plugin/gpx-backend" >"$GRAFANA_PROC_ROOT/123/cmdline"
  printf '0::/system.slice/test-grafana.service\n' >"$GRAFANA_PROC_ROOT/123/cgroup"
}
success_root="$tmp/rollback-success"
make_rollback_tree "$success_root" stamp-success
old_hash="$(sha256sum "$success_root/backups/stamp-success/gpx-backend" | awk '{print $1}')"
grafana_rollback_install "$success_root/plugin" "$success_root/backups" stamp-success test-grafana http://127.0.0.1:3000 10 1 ana ana gpx-backend 0.1.10 "$old_hash" >/dev/null \
  || fail 'successful rollback'
[[ -f "$success_root/backups/stamp-success-failed/attempt.marker" ]] || fail 'failed attempt preservation'
[[ -f "$success_root/plugin/gpx-backend" ]] || fail 'restored backup files'

failure_root="$tmp/rollback-failure"
make_rollback_tree "$failure_root" stamp-failure
old_hash="$(sha256sum "$failure_root/backups/stamp-failure/gpx-backend" | awk '{print $1}')"
rollback_mode=fail
if grafana_rollback_install "$failure_root/plugin" "$failure_root/backups" stamp-failure test-grafana http://127.0.0.1:3000 10 1 ana ana gpx-backend 0.1.10 "$old_hash" >/dev/null 2>&1; then fail 'rollback restart failure'; fi
[[ -f "$failure_root/backups/stamp-failure-failed/attempt.marker" ]] || fail 'failed attempt retained on rollback failure'
[[ -f "$failure_root/plugin/gpx-backend" ]] || fail 'previous backup retained after rollback failure'
rollback_mode=ok; rollback_ready=0
failure_root="$tmp/rollback-readiness-failure"
make_rollback_tree "$failure_root" stamp-readiness
old_hash="$(sha256sum "$failure_root/backups/stamp-readiness/gpx-backend" | awk '{print $1}')"
if grafana_rollback_install "$failure_root/plugin" "$failure_root/backups" stamp-readiness test-grafana http://127.0.0.1:3000 10 1 ana ana gpx-backend 0.1.10 "$old_hash" >/dev/null 2>&1; then fail 'rollback readiness failure'; fi
rollback_ready=1; backend_process=0
failure_root="$tmp/rollback-backend-failure"
make_rollback_tree "$failure_root" stamp-backend
old_hash="$(sha256sum "$failure_root/backups/stamp-backend/gpx-backend" | awk '{print $1}')"
if grafana_rollback_install "$failure_root/plugin" "$failure_root/backups" stamp-backend test-grafana http://127.0.0.1:3000 10 1 ana ana gpx-backend 0.1.10 "$old_hash" >/dev/null 2>&1; then fail 'backend process unavailable'; fi

echo 'Installer checks passed: readiness delays, HTTP/connection retries, service/database failures, timeout, manifest/hash/backend checks, rollback recovery/failure, and failed-attempt preservation.'
