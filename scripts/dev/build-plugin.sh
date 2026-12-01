#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$project_root"

npm run typecheck
npm run build
npm run build:public-panel

go mod download
go test ./...
go run github.com/magefile/mage buildAll

test -s dist/module.js
test -s dist/plugin.json
backend="dist/gpx_pims_vision_app_$(go env GOOS)_$(go env GOARCH)"
if [[ "$(go env GOOS)" == windows ]]; then backend="${backend}.exe"; fi
test -s "$backend"
echo 'Frontend and Go backend artifacts are in dist/.'
