#!/usr/bin/env bash
set -euo pipefail

export PATH="${HOME:+$HOME/.local/bin:}${PATH:-/usr/local/bin:/usr/bin:/bin}"

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$project_root"
branch="$(git branch --show-current)"
if [[ "$branch" != "visao3D" ]]; then
  echo "Refusing to build on branch '$branch'; use visao3D." >&2
  exit 1
fi

mode="local"
if [[ "${1:-}" == "--full" && $# -eq 1 ]]; then
  mode="full"
elif [[ "$#" -gt 0 ]]; then
  echo "Usage: $0 [--full]" >&2
  exit 2
fi

command -v npm >/dev/null || { echo 'npm was not found on PATH.' >&2; exit 127; }
command -v go >/dev/null || { echo 'Go was not found on PATH.' >&2; exit 127; }
command -v python3 >/dev/null || { echo 'Python 3 is required to validate build artifacts.' >&2; exit 127; }

npm run check:scripts
npm run typecheck

mkdir -p dist
rm -f dist/.pims-vision-build.json dist/module.js dist/plugin.json \
  dist/pims-display-preview-panel/module.js dist/pims-display-preview-panel/plugin.json \
  dist/gpx_pims_vision_app_*

mage_targets="$(go run github.com/magefile/mage -l)"
if [[ "$mode" == "local" ]]; then
  grep -Eq '^[[:space:]]+build:backend[[:space:]]' <<<"$mage_targets" || {
    echo 'Installed Grafana plugin SDK Mage targets do not include build:backend.' >&2
    exit 1
  }
  backend_target='build:backend'
else
  grep -Eq '^[[:space:]]+buildAll\*[[:space:]]' <<<"$mage_targets" || {
    echo 'Installed Grafana plugin SDK Mage targets do not include buildAll.' >&2
    exit 1
  }
  backend_target='buildAll'
fi

npm run build
npm run build:public-panel
go mod download
go test ./...
go run github.com/magefile/mage "$backend_target"

test -s dist/module.js || { echo 'Frontend bundle was not generated.' >&2; exit 1; }
test -s dist/pims-display-preview-panel/module.js || { echo 'Public panel bundle was not generated.' >&2; exit 1; }
backend="dist/gpx_pims_vision_app_$(go env GOOS)_$(go env GOARCH)"
if [[ "$(go env GOOS)" == windows ]]; then backend="${backend}.exe"; fi
if [[ "$(go env GOOS)" == darwin ]]; then
  test -s dist/gpx_pims_vision_app_darwin_amd64
  test -s dist/gpx_pims_vision_app_darwin_arm64
else
  test -s "$backend" && test -x "$backend"
fi
test -s dist/plugin.json || { echo 'App plugin manifest was not generated.' >&2; exit 1; }
test -s dist/pims-display-preview-panel/plugin.json || { echo 'Public panel manifest was not generated.' >&2; exit 1; }

if [[ "$mode" == "full" ]]; then
  for artifact in \
    gpx_pims_vision_app_linux_amd64 \
    gpx_pims_vision_app_linux_arm \
    gpx_pims_vision_app_linux_arm64 \
    gpx_pims_vision_app_windows_amd64.exe \
    gpx_pims_vision_app_darwin_amd64 \
    gpx_pims_vision_app_darwin_arm64; do
    test -s "dist/$artifact" || { echo "Missing full-build artifact: $artifact" >&2; exit 1; }
  done
fi

python3 scripts/dev/validate-build.py stamp --root "$project_root" --mode "$mode"
echo "Validated $mode build artifacts in dist/."
