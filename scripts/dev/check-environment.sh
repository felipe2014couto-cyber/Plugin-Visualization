#!/usr/bin/env bash
set -euo pipefail

export PATH="${HOME:+$HOME/.local/bin:}${PATH:-/usr/local/bin:/usr/bin:/bin}"

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$project_root"

printf 'Project: %s\n' "$project_root"
printf 'Branch: %s\n' "$(git branch --show-current 2>/dev/null || echo unknown)"
printf 'OS: %s\n' "$(uname -srm)"

missing_required=0
for command_name in git node npm go; do
  if command -v "$command_name" >/dev/null 2>&1; then
    case "$command_name" in
      git) version="$(git --version)" ;;
      node) version="$(node --version)" ;;
      npm) version="$(npm --version)" ;;
      go) version="$(go version)" ;;
    esac
    printf '%s: %s\n' "$command_name" "$version"
  else
    printf '%s: missing\n' "$command_name"
    missing_required=1
  fi
done
if [[ "$missing_required" == 1 ]]; then
  echo 'Install or expose all required tools before continuing.' >&2
  exit 1
fi

if command -v node >/dev/null 2>&1; then
  node -e 'if (Number(process.versions.node.split(".")[0]) < 20) process.exit(1)' || {
    echo 'Node.js 20 or newer is required.' >&2
    exit 1
  }
fi

if command -v go >/dev/null 2>&1; then
  go version | awk '{print $3}' | grep -Eq '^go(1\.[2-9][1-9]|[2-9])' || {
    echo 'Go 1.21 or newer is required.' >&2
    exit 1
  }
fi

expected_npm="$(node -p 'require("./package.json").packageManager.split("@")[1]')"
actual_npm="$(npm --version)"
if [[ "$actual_npm" != "$expected_npm" ]]; then
  echo "This project requires npm $expected_npm; found $actual_npm." >&2
  exit 1
fi

if [[ -n "${GRAFANA_URL:-}" ]]; then
  python3 - "$GRAFANA_URL" <<'PY'
import ipaddress
import sys
from urllib.parse import urlparse

url = urlparse(sys.argv[1])
try:
    local = url.hostname == "localhost" or ipaddress.ip_address(url.hostname).is_loopback
except ValueError:
    local = False
if url.scheme not in ("http", "https") or not local:
    raise SystemExit("GRAFANA_URL must point to localhost or a loopback address")
print(f"Grafana URL: {url.scheme}://{url.netloc}")
PY
  if curl -fsS --max-time 5 "${GRAFANA_URL%/}/api/health" >/dev/null; then
    echo 'Grafana health: reachable'
  else
    echo 'Grafana health: unavailable'
  fi
else
  echo 'Grafana URL: unset (set GRAFANA_URL to a loopback URL to check it)'
fi

if [[ -f package-lock.json ]]; then echo 'package-lock.json: present'; else echo 'package-lock.json: missing' >&2; exit 1; fi
if [[ -f go.mod ]]; then echo 'go.mod: present'; else echo 'go.mod: missing' >&2; exit 1; fi
if [[ -f src/plugin.json ]]; then echo 'src/plugin.json: present'; else echo 'src/plugin.json: missing' >&2; exit 1; fi
