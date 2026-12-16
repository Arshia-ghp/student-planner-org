#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
COMPOSE_FILE="${BACKEND_DIR}/docker-compose.production.yml"
ENV_FILE="${BACKEND_DIR}/.env.production"
ARCHIVE="${1:-}"

if [[ -z "${ARCHIVE}" || ! -f "${ARCHIVE}" ]]; then
  echo "Usage: $0 /absolute/path/to/navanote-YYYYMMDDTHHMMSSZ.dump" >&2
  exit 1
fi

echo "WARNING: this operation drops and recreates the database recorded in the archive."
read -r -p "Type RESTORE to continue: " confirmation
if [[ "${confirmation}" != "RESTORE" ]]; then
  echo "Restore cancelled."
  exit 1
fi

docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" stop backend

docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" exec -T postgres \
  sh -ec 'pg_restore --clean --if-exists --create --no-owner --no-acl -U "$POSTGRES_USER" -d postgres' \
  < "${ARCHIVE}"

docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" start backend
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" ps
