#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
public_dir="${GRAFANA_PUBLIC_DIR:-/usr/share/grafana/public}"
index_file="${GRAFANA_INDEX_HTML:-$public_dir/views/index.html}"
redirect_file="$public_dir/pims-vision-dashboard-redirect.js"
backup_root="${GRAFANA_ROUTE_BACKUP_DIR:-/var/backups/pims-vision-dashboard-route}"
source_file="$project_root/.config/pims-vision-dashboard-redirect.js"
branch="$(git -C "$project_root" branch --show-current)"
rollback_backup=""

if [[ "$branch" != 'visao3D' ]]; then
  echo "Refusing to install from branch '$branch'; use visao3D." >&2
  exit 1
fi

if [[ "$(id -u)" -ne 0 ]]; then
  echo 'Execute este instalador administrativo com sudo.' >&2
  exit 1
fi
if [[ "$#" -eq 2 && "$1" == '--rollback' ]]; then
  rollback_backup="$2"
elif [[ "$#" -ne 0 ]]; then
  echo "Usage: sudo bash $0 [--rollback /var/backups/pims-vision-dashboard-route/ID]" >&2
  exit 2
fi
for path in "$public_dir" "$index_file" "$backup_root"; do
  if [[ "$path" != /* || "$path" == *'/../'* ]]; then
    echo "Caminho Grafana inválido: $path" >&2
    exit 1
  fi
done
if [[ -L "$public_dir" || -L "$index_file" || -L "$redirect_file" || -L "$backup_root" ]]; then
  echo 'Diretórios e arquivos de destino não podem ser links simbólicos.' >&2
  exit 1
fi
if [[ -n "$rollback_backup" ]]; then
  if [[ "$rollback_backup" != /* || "$rollback_backup" == *'/../'* || -L "$rollback_backup" ]]; then
    echo 'Caminho de backup para rollback inválido.' >&2
    exit 1
  fi
  backup_root="$(realpath -e "$backup_root")"
  rollback_backup="$(realpath -e "$rollback_backup")"
  if [[ "$rollback_backup" != "$backup_root"/* || ! -s "$rollback_backup/state" || ! -s "$rollback_backup/index.html" ]]; then
    echo 'O backup informado não pertence ao diretório de transações do roteador ou está incompleto.' >&2
    exit 1
  fi
  index_existed="$(sed -n 's/^index_existed=//p' "$rollback_backup/state")"
  redirect_existed="$(sed -n 's/^redirect_existed=//p' "$rollback_backup/state")"
  if [[ "${index_existed:-}" != 1 || ( "${redirect_existed:-}" != 0 && "${redirect_existed:-}" != 1 ) ]]; then
    echo 'Estado do backup inválido.' >&2
    exit 1
  fi
  if [[ "$redirect_existed" == 1 && ! -s "$rollback_backup/pims-vision-dashboard-redirect.js" ]]; then
    echo 'Backup anterior do roteador ausente.' >&2
    exit 1
  fi
  cp -a "$rollback_backup/index.html" "$index_file"
  if [[ "$redirect_existed" == 1 ]]; then
    cp -a "$rollback_backup/pims-vision-dashboard-redirect.js" "$redirect_file"
  else
    rm -f -- "$redirect_file"
  fi
  echo "Rollback concluído a partir de $rollback_backup"
  exit 0
fi
if [[ ! -s "$source_file" || ! -s "$index_file" || ! -d "$public_dir" ]]; then
  echo 'Fonte do roteador, diretório public ou index.html não encontrado.' >&2
  exit 1
fi
if ! grep -qi '</head>' "$index_file"; then
  echo 'index.html não contém a tag </head>; nenhuma alteração foi feita.' >&2
  exit 1
fi

install -d -o root -g root -m 0700 "$backup_root"
backup_root="$(realpath -e "$backup_root")"
operation="$(date -u +%Y%m%dT%H%M%SZ)-$$"
backup="$backup_root/$operation"
install -d -o root -g root -m 0700 "$backup"
index_existed=1
redirect_existed=0
[[ ! -e "$redirect_file" ]] || redirect_existed=1
cp -a "$index_file" "$backup/index.html"
if [[ "$redirect_existed" == 1 ]]; then
  cp -a "$redirect_file" "$backup/pims-vision-dashboard-redirect.js"
fi
printf 'index_existed=1\nredirect_existed=%s\n' "$redirect_existed" >"$backup/state"
chmod 0600 "$backup/state"

tmp_script="$(mktemp "$public_dir/.pims-vision-dashboard-redirect.XXXXXX")"
tmp_index="$(mktemp "$(dirname "$index_file")/.index.html.pims-vision.XXXXXX")"
activation_started=0
activation_complete=0
cleanup() {
  local exit_status=$?
  trap - EXIT
  if [[ "$exit_status" -ne 0 && "$activation_started" == 1 && "$activation_complete" == 0 ]]; then
    cp -a "$backup/index.html" "$index_file"
    if [[ "$redirect_existed" == 1 ]]; then
      cp -a "$backup/pims-vision-dashboard-redirect.js" "$redirect_file"
    else
      rm -f -- "$redirect_file"
    fi
    echo 'A instalação falhou; arquivos originais restaurados do backup.' >&2
  fi
  rm -f -- "$tmp_script" "$tmp_index"
  exit "$exit_status"
}
trap cleanup EXIT
install -o root -g root -m 0644 "$source_file" "$tmp_script"
python3 - "$index_file" "$tmp_index" <<'PY'
import re
import sys

source, destination = sys.argv[1:]
with open(source, encoding='utf-8') as stream:
    content = stream.read()
script = '<script src="[[.AppSubUrl]]/public/pims-vision-dashboard-redirect.js"></script>'
if 'pims-vision-dashboard-redirect.js' not in content:
    content, count = re.subn(r'</head>', f'    {script}\n</head>', content, count=1, flags=re.IGNORECASE)
    if count != 1:
        raise SystemExit('Não foi possível inserir o roteador no index.html.')
with open(destination, 'w', encoding='utf-8') as stream:
    stream.write(content)
PY
chown --reference="$index_file" "$tmp_index"
chmod --reference="$index_file" "$tmp_index"
activation_started=1
mv -f -- "$tmp_script" "$redirect_file"
mv -f -- "$tmp_index" "$index_file"

if ! grep -q 'pims-vision-dashboard-redirect.js' "$index_file" || ! cmp -s "$source_file" "$redirect_file"; then
  echo 'Validação da instalação falhou.' >&2
  exit 1
fi
activation_complete=1
printf 'Roteador instalado; backup: %s\n' "$backup"
printf 'O Grafana carregará o arquivo atualizado nas próximas navegações completas. Reinicie apenas se o seu pacote exigir recarga do serviço.\n'
