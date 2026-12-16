#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
COMPOSE_FILE="${BACKEND_DIR}/docker-compose.production.yml"
ENV_FILE="${BACKEND_DIR}/.env.production"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/navanote}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Production environment file not found." >&2
  exit 1
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is required." >&2
  exit 1
fi

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
temporary_file="${BACKUP_DIR}/.navanote-${timestamp}.dump.tmp"
backup_file="${BACKUP_DIR}/navanote-${timestamp}.dump"

cleanup() {
  rm -f "${temporary_file}"
}
trap cleanup EXIT

docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" \
  exec -T postgres sh -ec '
    pg_dump --no-owner --no-acl -Fc \
      -U "$POSTGRES_USER" "$POSTGRES_DB"
  ' > "${temporary_file}"

if [[ ! -s "${temporary_file}" ]]; then
  echo "Backup output is empty; refusing to publish it." >&2
  exit 1
fi

docker run --rm -i postgres:16-alpine \
  pg_restore --list - < "${temporary_file}" >/dev/null

mv "${temporary_file}" "${backup_file}"
chmod 600 "${backup_file}"

find "${BACKUP_DIR}" -maxdepth 1 -type f \
  -name 'navanote-*.dump' -mtime +${RETENTION_DAYS} -delete

echo "Backup completed: ${backup_file}"
echo "IMPORTANT: copy this backup to off-server storage; this directory is on the same host."
