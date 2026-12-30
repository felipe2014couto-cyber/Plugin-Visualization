#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
tmp_root="$(mktemp -d)"
trap 'rm -rf -- "$tmp_root"' EXIT
mock_bin="$tmp_root/bin"
public_dir="$tmp_root/public"
backup_root="$tmp_root/backups"
mkdir -p "$mock_bin" "$public_dir/views"
cat >"$mock_bin/id" <<'MOCK'
#!/usr/bin/env bash
if [[ "${1:-}" == '-u' ]]; then printf '0\n'; else exec /usr/bin/id "$@"; fi
MOCK
cat >"$mock_bin/install" <<'MOCK'
#!/usr/bin/env bash
args=()
while [[ "$#" -gt 0 ]]; do
  case "$1" in
    -o|-g) shift 2 ;;
    *) args+=("$1"); shift ;;
  esac
done
exec /usr/bin/install "${args[@]}"
MOCK
chmod +x "$mock_bin/id" "$mock_bin/install"
printf '<html><head></head><body></body></html>\n' >"$public_dir/views/index.html"

output="$(PATH="$mock_bin:$PATH" GRAFANA_PUBLIC_DIR="$public_dir" GRAFANA_ROUTE_BACKUP_DIR="$backup_root" \
  bash "$project_root/scripts/dev/install-dashboard-route.sh")"
backup="$(printf '%s\n' "$output" | sed -n 's/^Roteador instalado; backup: //p')"
[[ -s "$public_dir/pims-vision-dashboard-redirect.js" ]] || { echo 'Route installer did not copy its asset.' >&2; exit 1; }
grep -q 'pims-vision-dashboard-redirect.js' "$public_dir/views/index.html" || { echo 'Route installer did not update the Grafana index.' >&2; exit 1; }
[[ -s "$backup/index.html" && ! -e "$backup/pims-vision-dashboard-redirect.js" ]] || { echo 'Route installer did not capture the previous state.' >&2; exit 1; }

PATH="$mock_bin:$PATH" GRAFANA_PUBLIC_DIR="$public_dir" GRAFANA_ROUTE_BACKUP_DIR="$backup_root" \
  bash "$project_root/scripts/dev/install-dashboard-route.sh" --rollback "$backup" >/dev/null
[[ "$(cat "$public_dir/views/index.html")" == '<html><head></head><body></body></html>' ]] || { echo 'Route rollback did not restore index.html.' >&2; exit 1; }
[[ ! -e "$public_dir/pims-vision-dashboard-redirect.js" ]] || { echo 'Route rollback left an asset that was absent before install.' >&2; exit 1; }

printf '<html><head><script src="[[.AppSubUrl]]/public/pims-vision-dashboard-redirect.js"></script></head></html>\n' >"$public_dir/views/index.html"
printf 'previous route\n' >"$public_dir/pims-vision-dashboard-redirect.js"
prior_index="$(cat "$public_dir/views/index.html")"
output="$(PATH="$mock_bin:$PATH" GRAFANA_PUBLIC_DIR="$public_dir" GRAFANA_ROUTE_BACKUP_DIR="$backup_root" \
  bash "$project_root/scripts/dev/install-dashboard-route.sh")"
backup="$(printf '%s\n' "$output" | sed -n 's/^Roteador instalado; backup: //p')"
[[ "$(grep -o 'pims-vision-dashboard-redirect.js' "$public_dir/views/index.html" | wc -l)" -eq 1 ]] || { echo 'Route installer duplicated the index entry.' >&2; exit 1; }
[[ "$(cat "$backup/pims-vision-dashboard-redirect.js")" == 'previous route' ]] || { echo 'Route installer did not back up the prior script.' >&2; exit 1; }
PATH="$mock_bin:$PATH" GRAFANA_PUBLIC_DIR="$public_dir" GRAFANA_ROUTE_BACKUP_DIR="$backup_root" \
  bash "$project_root/scripts/dev/install-dashboard-route.sh" --rollback "$backup" >/dev/null
[[ "$(cat "$public_dir/views/index.html")" == "$prior_index" ]] || { echo 'Route rollback did not restore an existing index entry.' >&2; exit 1; }
[[ "$(cat "$public_dir/pims-vision-dashboard-redirect.js")" == 'previous route' ]] || { echo 'Route rollback did not restore the prior script.' >&2; exit 1; }
echo 'PASS: dashboard route installation and rollback preserve the previous Grafana HTML state'
