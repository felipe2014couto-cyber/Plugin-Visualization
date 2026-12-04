#!/usr/bin/env bash

set -euo pipefail

usage() {
  echo "Uso: $0 [--backup]"
  echo "Registra branch, commit e arquivos locais. --backup cria um tar explícito fora do repositório."
}

backup_requested=false
case "${1:-}" in
  '') ;;
  --backup) backup_requested=true ;;
  -h|--help) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac
if [[ "$#" -gt 1 ]]; then usage >&2; exit 2; fi

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
git -C "$project_root" rev-parse --show-toplevel >/dev/null
state_root="${PIMS_WORKSPACE_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/pims-vision-workspace}"
mkdir -p -- "$state_root"
chmod 0700 "$state_root"
umask 077
stamp="$(date +%Y%m%dT%H%M%S)-$$"
inventory="$state_root/workspace-$stamp.txt"
file_list="$state_root/workspace-files-$stamp.zlist"
trap 'rm -f -- "$file_list"' EXIT
inventory_count="$(find "$state_root" -maxdepth 1 -type f -name 'workspace-*.txt' -printf '.' | wc -c)"
if (( inventory_count >= 30 )); then
  echo "Limite de 30 inventários atingido em $state_root; arquive ou remova inventários manualmente antes de continuar." >&2
  exit 1
fi

{
  printf 'captured_at=%s\n' "$(date --iso-8601=seconds)"
  printf 'root=%s\n' "$project_root"
  printf 'branch=%s\n' "$(git -C "$project_root" branch --show-current)"
  printf 'head=%s\n' "$(git -C "$project_root" rev-parse HEAD)"
  printf 'upstream=%s\n' "$(git -C "$project_root" rev-parse --abbrev-ref --symbolic-full-name '@{upstream}' 2>/dev/null || echo none)"
  printf '\nstatus:\n'
  git -C "$project_root" status --short --branch --untracked-files=all
  printf '\nchanged paths (modified and non-ignored untracked files):\n'
  git -C "$project_root" ls-files --modified --others --exclude-standard
} >"$inventory"
git -C "$project_root" ls-files --modified --others --exclude-standard -z >"$file_list"
chmod 0600 "$inventory" "$file_list"
printf 'Inventário privado: %s\n' "$inventory"

if [[ "$backup_requested" != true ]]; then
  rm -f -- "$file_list"
  echo 'Nenhum backup criado. Use --backup para solicitar um arquivo compactado.'
  exit 0
fi

: >"$file_list"
while IFS= read -r -d '' path; do
  if [[ "/$path/" =~ /(\.env[^/]*|[^/]*(token|secret|credential)[^/]*|[^/]*\.(pem|key))(/|$) ]]; then
    printf 'Ignorado no backup por nome potencialmente sensível: %s\n' "$path" >&2
  else
    printf '%s\0' "$path" >>"$file_list"
  fi
done < <(git -C "$project_root" ls-files --modified --others --exclude-standard -z)

backup_dir="$state_root/backups"
mkdir -p -- "$backup_dir"
chmod 0700 "$backup_dir"
archive_count="$(find "$backup_dir" -maxdepth 1 -type f -name 'workspace-*.tar.gz' -printf '.' | wc -c)"
if (( archive_count >= 10 )); then
  echo "Limite de 10 backups atingido em $backup_dir; arquive ou remova backups manualmente antes de criar outro." >&2
  exit 1
fi
archive="$backup_dir/workspace-$stamp.tar.gz"
temporary_archive="$archive.tmp"
if [[ -s "$file_list" ]]; then
  tar -czf "$temporary_archive" -C "$project_root" --null --files-from="$file_list"
else
  tar -czf "$temporary_archive" --files-from=/dev/null
fi
chmod 0600 "$temporary_archive"
mv -- "$temporary_archive" "$archive"
printf 'Backup criado por solicitação explícita: %s\n' "$archive"
