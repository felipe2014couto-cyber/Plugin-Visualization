#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
mock_bin="$tmp/mock-bin"
mkdir -p "$mock_bin"

cat >"$mock_bin/systemctl" <<'MOCK'
#!/usr/bin/env bash
set -eu
command_name="${1:-}"
shift || true
state_file="$MOCK_STATE_DIR/service-state"
case "$command_name" in
  show)
    property="${1:-}"
    case "$property" in
      -p) field="${2:-}" ;;
      *) field="$property" ;;
    esac
    case "$field" in
      User) printf '%s\n' "$GRAFANA_SERVICE_USER" ;;
      ExecStart) echo '/usr/sbin/grafana server' ;;
      MainPID) echo 123 ;;
      ControlGroup) echo '/test.slice/grafana.service' ;;
      Environment) echo 'GF_PLUGINS_ALLOW_LOADING_UNSIGNED_PLUGINS=pims-vision-app,pims-display-preview-panel' ;;
      ActiveState) cat "$state_file" ;;
      Result) [[ "$(cat "$state_file")" == failed ]] && echo failed || echo success ;;
      EnvironmentFiles|DropInPaths) echo '' ;;
      *) echo '' ;;
    esac
    ;;
  cat) exit 0 ;;
  is-active) [[ "$(cat "$state_file")" == active ]] ;;
  stop)
    printf 'stop\n' >>"$MOCK_STATE_DIR/service-actions"
    echo inactive >"$state_file"
    ;;
  start)
    count=0
    [[ ! -f "$MOCK_STATE_DIR/start-count" ]] || count="$(cat "$MOCK_STATE_DIR/start-count")"
    count=$((count + 1)); echo "$count" >"$MOCK_STATE_DIR/start-count"
    printf 'start\n' >>"$MOCK_STATE_DIR/service-actions"
    if [[ "${MOCK_FAIL_START_FIRST:-0}" == 1 && "$count" == 1 ]]; then
      echo failed >"$state_file"
      exit 1
    fi
    echo active >"$state_file"
    echo 0 >"$MOCK_STATE_DIR/health-attempts"
    ;;
  restart)
    printf 'restart\n' >>"$MOCK_STATE_DIR/service-actions"
    echo active >"$state_file"
    ;;
  status) echo 'mock Grafana service status' ;;
  *) echo "unexpected systemctl operation: $command_name" >&2; exit 2 ;;
esac
MOCK
cat >"$mock_bin/curl" <<'MOCK'
#!/usr/bin/env bash
set -eu
url="${@: -1}"
if [[ "$url" == */api/health ]]; then
  count=0
  [[ ! -f "$MOCK_STATE_DIR/health-attempts" ]] || count="$(cat "$MOCK_STATE_DIR/health-attempts")"
  count=$((count + 1)); echo "$count" >"$MOCK_STATE_DIR/health-attempts"
  starts=0
  [[ ! -f "$MOCK_STATE_DIR/start-count" ]] || starts="$(cat "$MOCK_STATE_DIR/start-count")"
  if [[ "$(cat "$MOCK_STATE_DIR/service-state")" != active ]] || { [[ "$starts" -gt 0 ]] && [[ "$count" -le "${MOCK_HEALTH_DELAY_AFTER_START:-0}" ]]; }; then
    exit 22
  fi
  echo '{"database":"ok"}'
  exit 0
fi
prefix='http://127.0.0.1:3000/public/plugins/'
[[ "$url" == "$prefix"* ]] || exit 22
rest="${url#"$prefix"}"
id="${rest%%/*}"
asset="${rest#*/}"
case "$id:$asset" in
  pims-vision-app:plugin.json)
    file="$GRAFANA_PLUGIN_DIR/plugin.json"
    [[ -s "$file" ]] || exit 22
    if [[ "${MOCK_SERVE_BAD_APP_MANIFEST:-0}" == 1 ]]; then sed 's/0.1.10/0.1.99/g' "$file"; else cat "$file"; fi
    ;;
  pims-display-preview-panel:plugin.json)
    file="$GRAFANA_PUBLIC_PANEL_DIR/plugin.json"
    [[ -s "$file" ]] || exit 22
    if [[ "${MOCK_SERVE_BAD_PANEL_MANIFEST:-0}" == 1 ]]; then sed 's/0.1.11/0.1.99/g' "$file"; else cat "$file"; fi
    ;;
  pims-vision-app:module.js)
    file="$GRAFANA_PLUGIN_DIR/module.js"; [[ -s "$file" ]] || exit 22
    if [[ "${MOCK_SERVE_BAD_APP_HASH:-0}" == 1 ]]; then echo served-app-mismatch; else cat "$file"; fi
    ;;
  pims-display-preview-panel:module.js)
    file="$GRAFANA_PUBLIC_PANEL_DIR/module.js"; [[ -s "$file" ]] || exit 22
    if [[ "${MOCK_SERVE_BAD_PANEL_HASH:-0}" == 1 ]]; then echo served-panel-mismatch; else cat "$file"; fi
    ;;
  *) exit 22 ;;
esac
MOCK
cat >"$mock_bin/ss" <<'MOCK'
#!/usr/bin/env bash
printf 'LISTEN 0 128 127.0.0.1:3000 users:(("grafana",pid=123,fd=3))\n'
MOCK
cat >"$mock_bin/pgrep" <<'MOCK'
#!/usr/bin/env bash
set -eu
if [[ "${MOCK_BACKEND_FAIL_FIRST_CHECK:-0}" == 1 && ! -f "$MOCK_STATE_DIR/backend-checked" ]]; then
  touch "$MOCK_STATE_DIR/backend-checked"
  exit 1
fi
backend_path="${@: -1}"
[[ -x "$backend_path" ]] || exit 1
echo 456
MOCK
cat >"$mock_bin/chown" <<'MOCK'
#!/usr/bin/env bash
exit 0
MOCK
cat >"$mock_bin/cp" <<'MOCK'
#!/usr/bin/env bash
set -eu
if [[ "${MOCK_FAIL_CP:-}" == panel && "${@: -1}" == *'/public-panel/'* ]]; then exit 1; fi
if [[ "${MOCK_FAIL_CP:-}" == app && "${@: -1}" == *'/app/'* ]]; then exit 1; fi
exec /bin/cp "$@"
MOCK
cat >"$mock_bin/mv" <<'MOCK'
#!/usr/bin/env bash
set -eu
destination="${@: -1}"
source_path="${@: -2:1}"
if [[ "${MOCK_FAIL_MV:-}" == app-backup && "$source_path" == "$GRAFANA_PLUGIN_DIR" && "$destination" == */app ]]; then
  exit 1
fi
if [[ "${MOCK_FAIL_MV:-}" == panel-backup && "$source_path" == "$GRAFANA_PUBLIC_PANEL_DIR" && "$destination" == */public-panel ]]; then
  exit 1
fi
for component in panel app; do
  if [[ "${MOCK_FAIL_MV:-}" == "$component" && "$destination" == "${GRAFANA_PUBLIC_PANEL_DIR:-}/"* ]]; then :; fi
  target="$GRAFANA_PLUGIN_DIR"
  [[ "$component" != panel ]] || target="$GRAFANA_PUBLIC_PANEL_DIR"
  if [[ "${MOCK_FAIL_MV:-}" == "$component" && "$destination" == "$target" && ! -f "$MOCK_STATE_DIR/mv-failed-$component" ]]; then
    touch "$MOCK_STATE_DIR/mv-failed-$component"
    exit 1
  fi
done
exec /bin/mv "$@"
MOCK
chmod +x "$mock_bin"/*

fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "PASS: $*"; }
write_manifest() {
  local path="$1" id="$2" version="$3"
  mkdir -p "$(dirname "$path")"
  python3 - "$path" "$id" "$version" <<'PY'
import json,sys
with open(sys.argv[1],'w',encoding='utf-8') as f:
    json.dump({'id':sys.argv[2],'info':{'version':sys.argv[3]}},f)
    f.write('\n')
PY
}
make_project() {
  local root="$1" panel_version="${2:-0.1.11}"
  mkdir -p "$root/scripts/dev" "$root/pims-display-preview-panel" "$root/dist/pims-display-preview-panel"
  cp "$repo_root/scripts/dev/install-local-plugin.sh" "$root/scripts/dev/"
  cp "$repo_root/scripts/dev/grafana-readiness.sh" "$root/scripts/dev/"
  cp "$repo_root/scripts/dev/validate-build.py" "$root/scripts/dev/"
  cat >"$root/package.json" <<'JSON'
{"version":"0.1.10"}
JSON
  echo 'dist/' >"$root/.gitignore"
  write_manifest "$root/plugin.json" pims-vision-app 0.1.10
  write_manifest "$root/pims-display-preview-panel/plugin.json" pims-display-preview-panel "$panel_version"
  mkdir -p "$root/dist/pims-display-preview-panel"
  write_manifest "$root/dist/plugin.json" pims-vision-app 0.1.10
  write_manifest "$root/dist/pims-display-preview-panel/plugin.json" pims-display-preview-panel "$panel_version"
  echo app-bundle-v1 >"$root/dist/module.js"
  echo worker-bundle-v1 >"$root/dist/pims-vision3d-worker.fixture.js"
  echo wasm-bundle-v1 >"$root/dist/quickjs.fixture.wasm"
  echo public-panel-bundle-v1 >"$root/dist/pims-display-preview-panel/module.js"
  echo backend-v1 >"$root/dist/gpx_pims_vision_app_linux_amd64"
  chmod +x "$root/dist/gpx_pims_vision_app_linux_amd64"
  git -C "$root" init -q -b visao3D
  git -C "$root" config user.name 'Installer Test'
  git -C "$root" config user.email installer-test@example.invalid
  git -C "$root" add .
  git -C "$root" commit -qm 'test fixture'
  python3 "$root/scripts/dev/validate-build.py" stamp --root "$root" --mode local >/dev/null
}
setup_case() {
  local name="$1" panel_version="${2:-0.1.11}"
  case_root="$tmp/$name"
  make_project "$case_root/project" "$panel_version"
  plugins="$case_root/plugins"
  backups="$case_root/backups/visualization"
  state="$case_root/state"
  proc_root="$case_root/proc"
  mkdir -p "$plugins" "$state" "$proc_root/456"
  echo active >"$state/service-state"
  printf '/test.slice/grafana.service\n' >"$proc_root/456/cgroup"
  printf '%s\0' "$plugins/pims-vision-app/gpx_pims_vision_app_linux_amd64" >"$proc_root/456/cmdline"
  export PATH="$mock_bin:$PATH"
  export MOCK_STATE_DIR="$state" GRAFANA_PROC_ROOT="$proc_root"
  export GRAFANA_DEV_INSTANCE=1 GRAFANA_URL=http://127.0.0.1:3000
  export GRAFANA_PLUGIN_DIR="$plugins/pims-vision-app" GRAFANA_PUBLIC_PANEL_DIR="$plugins/pims-display-preview-panel"
  export GRAFANA_PLUGIN_BACKUP_DIR="$backups" GRAFANA_SERVICE=test-grafana
  export GRAFANA_SERVICE_USER="$(id -un)" GRAFANA_SERVICE_GROUP="$(id -gn)"
  export GRAFANA_READY_TIMEOUT_SECONDS=8 GRAFANA_READY_INTERVAL_SECONDS=1
  unset MOCK_FAIL_CP MOCK_FAIL_MV MOCK_FAIL_START_FIRST MOCK_HEALTH_DELAY_AFTER_START
  unset MOCK_SERVE_BAD_APP_MANIFEST MOCK_SERVE_BAD_PANEL_MANIFEST MOCK_SERVE_BAD_APP_HASH MOCK_SERVE_BAD_PANEL_HASH MOCK_BACKEND_FAIL_FIRST_CHECK
}
run_installer() { bash "$case_root/project/scripts/dev/install-local-plugin.sh" "$@"; }
prepare_matching_app() {
  mkdir -p "$GRAFANA_PLUGIN_DIR"
  /bin/cp -a "$case_root/project/dist/." "$GRAFANA_PLUGIN_DIR/"
  rm -rf "$GRAFANA_PLUGIN_DIR/pims-display-preview-panel"
}
prepare_matching_panel() { /bin/cp -a "$case_root/project/dist/pims-display-preview-panel" "$GRAFANA_PUBLIC_PANEL_DIR"; }
set_version() {
  python3 - "$1/plugin.json" "$2" <<'PY'
import json,sys
p=sys.argv[1]; d=json.load(open(p)); d['info']['version']=sys.argv[2]; json.dump(d,open(p,'w')); open(p,'a').write('\n')
PY
}
assert_backup() {
  local id="$1"
  [[ -f "$backups/$id/metadata.json" && -f "$backups/$id/installation.log" ]] || fail "metadata/log for transaction $id"
}

# 1. App changes while a byte-identical independent panel is kept in place.
setup_case app-up-panel-same
prepare_matching_panel
panel_inode="$(stat -c %i "$GRAFANA_PUBLIC_PANEL_DIR/module.js")"
mkdir -p "$GRAFANA_PLUGIN_DIR"; echo app-old >"$GRAFANA_PLUGIN_DIR/module.js"; write_manifest "$GRAFANA_PLUGIN_DIR/plugin.json" pims-vision-app 0.1.9
cp "$case_root/project/dist/gpx_pims_vision_app_linux_amd64" "$GRAFANA_PLUGIN_DIR/"; chmod +x "$GRAFANA_PLUGIN_DIR/gpx_pims_vision_app_linux_amd64"
run_installer >/dev/null || fail 'app update with compatible panel'
[[ "$(stat -c %i "$GRAFANA_PUBLIC_PANEL_DIR/module.js")" == "$panel_inode" ]] || fail 'preserve matching public panel'
[[ "$(cat "$GRAFANA_PLUGIN_DIR/module.js")" == app-bundle-v1 ]] || fail 'updated app bundle'
pass 'app updated and matching panel preserved'

# 2. Both outdated, and 3. identical panel version with different content.
setup_case both-outdated
mkdir -p "$GRAFANA_PLUGIN_DIR"; echo app-old >"$GRAFANA_PLUGIN_DIR/module.js"; write_manifest "$GRAFANA_PLUGIN_DIR/plugin.json" pims-vision-app 0.1.9
cp "$case_root/project/dist/gpx_pims_vision_app_linux_amd64" "$GRAFANA_PLUGIN_DIR/"; chmod +x "$GRAFANA_PLUGIN_DIR/gpx_pims_vision_app_linux_amd64"
mkdir -p "$GRAFANA_PUBLIC_PANEL_DIR"; echo different-bundle >"$GRAFANA_PUBLIC_PANEL_DIR/module.js"; write_manifest "$GRAFANA_PUBLIC_PANEL_DIR/plugin.json" pims-display-preview-panel 0.1.11
run_installer >/dev/null || fail 'update both outdated components'
[[ "$(cat "$GRAFANA_PUBLIC_PANEL_DIR/module.js")" == public-panel-bundle-v1 ]] || fail 'panel updated despite matching version'
pass 'both components updated; same-version hash mismatch detected'

# 4. First installation of both plugins.
setup_case first-install
run_installer >/dev/null || fail 'first installation of both plugins'
[[ -s "$GRAFANA_PLUGIN_DIR/plugin.json" && -s "$GRAFANA_PUBLIC_PANEL_DIR/plugin.json" ]] || fail 'both new plugin manifests installed'
pass 'first installation of app and panel'

# 5. First installation of one missing component; matching app stays untouched.
setup_case panel-only-first
prepare_matching_app
app_inode="$(stat -c %i "$GRAFANA_PLUGIN_DIR/module.js")"
run_installer >/dev/null || fail 'install only missing panel'
[[ "$(stat -c %i "$GRAFANA_PLUGIN_DIR/module.js")" == "$app_inode" ]] || fail 'preserve matching app'
[[ -s "$GRAFANA_PUBLIC_PANEL_DIR/plugin.json" ]] || fail 'new panel installed'
pass 'single missing component installed'

# 5b. First installation of the app while a matching independent panel is kept.
setup_case app-only-first
prepare_matching_panel
panel_inode="$(stat -c %i "$GRAFANA_PUBLIC_PANEL_DIR/module.js")"
run_installer >/dev/null || fail 'install only missing app'
[[ -s "$GRAFANA_PLUGIN_DIR/plugin.json" ]] || fail 'new app installed'
[[ "$(stat -c %i "$GRAFANA_PUBLIC_PANEL_DIR/module.js")" == "$panel_inode" ]] || fail 'preserve matching panel'
pass 'missing app installed and matching panel preserved'

# 6. Refuse incorrect installed Plugin ID.
setup_case bad-installed-id
mkdir -p "$GRAFANA_PUBLIC_PANEL_DIR"; echo bad >"$GRAFANA_PUBLIC_PANEL_DIR/module.js"; write_manifest "$GRAFANA_PUBLIC_PANEL_DIR/plugin.json" third-party 0.1.11
if run_installer >/dev/null 2>&1; then fail 'incorrect installed Plugin ID accepted'; fi
[[ "$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["id"])' "$GRAFANA_PUBLIC_PANEL_DIR/plugin.json")" == third-party ]] || fail 'incorrect installation remains untouched'
pass 'incorrect Plugin ID rejected'

# 7. Reject an invalid build manifest/stamp before touching installations.
setup_case invalid-artifact
prepare_matching_panel
printf '{bad json' >"$case_root/project/dist/pims-display-preview-panel/plugin.json"
if run_installer >/dev/null 2>&1; then fail 'invalid build accepted'; fi
[[ -s "$GRAFANA_PUBLIC_PANEL_DIR/module.js" ]] || fail 'invalid artifact changed existing panel'
pass 'invalid build artifact rejected'

# 8. Staging errors preserve destinations.
setup_case staging-failure
prepare_matching_panel
mkdir -p "$GRAFANA_PLUGIN_DIR"; echo original >"$GRAFANA_PLUGIN_DIR/module.js"; write_manifest "$GRAFANA_PLUGIN_DIR/plugin.json" pims-vision-app 0.1.9
cp "$case_root/project/dist/gpx_pims_vision_app_linux_amd64" "$GRAFANA_PLUGIN_DIR/"; chmod +x "$GRAFANA_PLUGIN_DIR/gpx_pims_vision_app_linux_amd64"
export MOCK_FAIL_CP=panel
if run_installer >/dev/null 2>&1; then fail 'panel staging failure ignored'; fi
unset MOCK_FAIL_CP
[[ "$(cat "$GRAFANA_PLUGIN_DIR/module.js")" == original ]] || fail 'staging failure changed app'
[[ "$(cat "$GRAFANA_PUBLIC_PANEL_DIR/module.js")" == public-panel-bundle-v1 ]] || fail 'staging failure changed panel'
pass 'staging failure leaves both live plugins untouched'

prepare_old_pair() {
  mkdir -p "$GRAFANA_PLUGIN_DIR"; echo app-old >"$GRAFANA_PLUGIN_DIR/module.js"; write_manifest "$GRAFANA_PLUGIN_DIR/plugin.json" pims-vision-app 0.1.9
  echo backend-old >"$GRAFANA_PLUGIN_DIR/gpx_pims_vision_app_linux_amd64"; chmod +x "$GRAFANA_PLUGIN_DIR/gpx_pims_vision_app_linux_amd64"
  mkdir -p "$GRAFANA_PUBLIC_PANEL_DIR"; echo panel-old >"$GRAFANA_PUBLIC_PANEL_DIR/module.js"; write_manifest "$GRAFANA_PUBLIC_PANEL_DIR/plugin.json" pims-display-preview-panel 0.1.9
}
assert_old_pair_restored() {
  [[ "$(cat "$GRAFANA_PLUGIN_DIR/module.js")" == app-old ]] || fail 'previous app was not restored'
  [[ "$(cat "$GRAFANA_PLUGIN_DIR/gpx_pims_vision_app_linux_amd64")" == backend-old ]] || fail 'previous backend was not restored'
  [[ "$(cat "$GRAFANA_PUBLIC_PANEL_DIR/module.js")" == panel-old ]] || fail 'previous panel was not restored'
  find "$backups" -type f -path '*/.staging/*' -print -quit | grep -q . \
    || find "$backups" -type f -path '*/failed/*' -print -quit | grep -q . \
    || fail 'failed artifacts not retained'
}

# 9. Panel replacement failure restores the paired app and panel.
setup_case fail-panel-move
prepare_old_pair; export MOCK_FAIL_MV=panel
if run_installer >/dev/null 2>&1; then fail 'panel replacement failure ignored'; fi
unset MOCK_FAIL_MV
assert_old_pair_restored
pass 'panel replacement failure rolls both plugins back'

# 10. App replacement failure after panel activation restores both plugins.
setup_case fail-app-move
prepare_old_pair; export MOCK_FAIL_MV=app
if run_installer >/dev/null 2>&1; then fail 'app replacement failure ignored'; fi
unset MOCK_FAIL_MV
assert_old_pair_restored
pass 'app replacement failure rolls both plugins back'

# 10b. Failure while moving either old plugin to backup preserves every live old directory.
setup_case fail-app-backup
prepare_old_pair; export MOCK_FAIL_MV=app-backup
if run_installer >/dev/null 2>&1; then fail 'app backup failure ignored'; fi
unset MOCK_FAIL_MV
assert_old_pair_restored
pass 'app backup failure preserves both previous plugins'

setup_case fail-panel-backup
prepare_old_pair; export MOCK_FAIL_MV=panel-backup
if run_installer >/dev/null 2>&1; then fail 'panel backup failure ignored'; fi
unset MOCK_FAIL_MV
assert_old_pair_restored
pass 'panel backup failure restores app and preserves panel'

# 11. Failed service start restores both previous plugins and starts Grafana again.
setup_case fail-restart
prepare_old_pair; export MOCK_FAIL_START_FIRST=1
if run_installer >/dev/null 2>&1; then fail 'service start failure ignored'; fi
unset MOCK_FAIL_START_FIRST
assert_old_pair_restored
[[ "$(cat "$state/service-state")" == active ]] || fail 'Grafana not started after rollback'
pass 'restart failure performs coordinated rollback and recovers service'

# 12. Delayed health readiness succeeds within the configured timeout.
setup_case slow-start
export MOCK_HEALTH_DELAY_AFTER_START=3
run_installer >/dev/null || fail 'slow startup within timeout'
[[ "$(cat "$state/health-attempts")" -gt 3 ]] || fail 'readiness retries were not exercised'
pass 'slow Grafana startup retried until healthy'

# 13-14. Served manifest and bundle divergences cause rollback.
for mismatch in manifest hash; do
  setup_case "served-$mismatch"; prepare_old_pair
  if [[ "$mismatch" == manifest ]]; then export MOCK_SERVE_BAD_PANEL_MANIFEST=1; else export MOCK_SERVE_BAD_PANEL_HASH=1; fi
  if run_installer >/dev/null 2>&1; then fail "served panel $mismatch mismatch accepted"; fi
  unset MOCK_SERVE_BAD_PANEL_MANIFEST MOCK_SERVE_BAD_PANEL_HASH
  assert_old_pair_restored
  pass "served panel $mismatch mismatch triggers coordinated rollback"
done

# 15. Backend process absence also rolls both components back.
setup_case backend-not-running
prepare_old_pair; export MOCK_BACKEND_FAIL_FIRST_CHECK=1
if run_installer >/dev/null 2>&1; then fail 'backend process absence ignored'; fi
unset MOCK_BACKEND_FAIL_FIRST_CHECK
assert_old_pair_restored
pass 'backend process validation failure rolls both components back'

# 16. Unknown duplicate panel manifests are never deleted or overwritten.
setup_case duplicate-panel
prepare_matching_panel
mkdir -p "$plugins/unexpected-panel"
write_manifest "$plugins/unexpected-panel/plugin.json" pims-display-preview-panel 0.1.0
if run_installer >/dev/null 2>&1; then fail 'unexpected duplicate panel accepted'; fi
[[ -s "$plugins/unexpected-panel/plugin.json" ]] || fail 'third-party duplicate was removed'
pass 'unexpected duplicate rejected and preserved'

# 17. Rollback of both old components on post-install app manifest divergence.
setup_case app-manifest-divergence
prepare_old_pair; export MOCK_SERVE_BAD_APP_MANIFEST=1
if run_installer >/dev/null 2>&1; then fail 'served app manifest divergence accepted'; fi
unset MOCK_SERVE_BAD_APP_MANIFEST
assert_old_pair_restored
pass 'app manifest divergence rolls back app and panel'

# 18. A second installer cannot enter while the first owns the lock.
setup_case concurrent-installs
mkdir -p "$backups"
lock="$backups/.install.lock"
flock_bin="$(command -v flock)"
"$flock_bin" -n "$lock" bash -c 'touch "$MOCK_STATE_DIR/lock-ready"; sleep 5' &
lock_pid=$!
for _ in {1..50}; do
  [[ -f "$state/lock-ready" ]] && break
  sleep 0.1
done
[[ -f "$state/lock-ready" ]] || fail 'concurrent installer lock holder did not become ready'
if run_installer >/dev/null 2>&1; then kill "$lock_pid" 2>/dev/null || true; fail 'concurrent installer was not rejected'; fi
wait "$lock_pid" || true
pass 'concurrent installation blocked by lock'

echo 'All coordinated app/public-panel installation scenarios passed.'
