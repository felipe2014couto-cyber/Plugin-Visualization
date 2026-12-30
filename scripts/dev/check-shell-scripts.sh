#!/usr/bin/env bash
set -euo pipefail

export PATH="${HOME:+$HOME/.local/bin:}${PATH:-/usr/local/bin:/usr/bin:/bin}"
project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$project_root"

mapfile -t scripts < <(find scripts/dev -maxdepth 1 -type f -name '*.sh' -print | sort)
if [[ "${#scripts[@]}" -eq 0 ]]; then
  echo 'No scripts/dev/*.sh files found.' >&2
  exit 1
fi

for script in "${scripts[@]}"; do
  bash -n "$script"
done

bash scripts/dev/test-grafana-readiness.sh
bash scripts/dev/test-install-local-plugin.sh
bash scripts/dev/test-install-dashboard-route.sh

if command -v shellcheck >/dev/null 2>&1; then
  shellcheck "${scripts[@]}"
else
  echo 'ShellCheck is not installed; Bash syntax checks passed.'
fi
