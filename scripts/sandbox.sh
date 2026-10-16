#!/usr/bin/env bash
# Bac à sable du planificateur de saisons (lot 3c) : copie de la base dans pixpedia_sandbox
# (Postgres de dev), puis S0 → remise à zéro → S1 → S2 joués en accéléré par des comptes de test.
#   pnpm sandbox [--source dev|prod] [--keep] [--bots 20 --play-days 14 --transition-days 3]
# La base de prod n'est que lue (pg_dump) ; rien n'y est écrit. La copie est supprimée à la fin,
# sauf avec --keep.
set -euo pipefail
cd "$(dirname "$0")/.."
SOURCE=dev
KEEP=0
ARGS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --source) SOURCE="$2"; shift 2 ;;
    --keep) KEEP=1; shift ;;
    *) ARGS+=("$1"); shift ;;
  esac
done
DEV=pixpedia-postgres-1
case "$SOURCE" in
  dev) SRC=$DEV ;;
  prod) SRC=pixpedia-prod-db-1 ;;
  *) echo "--source dev|prod" >&2; exit 1 ;;
esac
set -a; . ./.env; set +a
SANDBOX_URL=$(echo "$DATABASE_URL" | sed -E 's#/[^/?]+(\?.*)?$#/pixpedia_sandbox\1#')
cleanup() {
  if [[ $KEEP -eq 0 ]]; then docker exec "$DEV" dropdb -U pixpedia --if-exists pixpedia_sandbox; fi
}
trap cleanup EXIT
echo "Copie de la base ($SOURCE) dans pixpedia_sandbox…"
docker exec "$DEV" dropdb -U pixpedia --if-exists pixpedia_sandbox
docker exec "$DEV" createdb -U pixpedia pixpedia_sandbox
docker exec "$SRC" pg_dump -Fc -U pixpedia pixpedia \
  | docker exec -i "$DEV" pg_restore -U pixpedia -d pixpedia_sandbox --no-owner --no-acl
(cd apps/api && DATABASE_URL="$SANDBOX_URL" NODE_ENV=development \
  DISCORD_ADMIN_WEBHOOK= DISCORD_ANNOUNCE_WEBHOOK= SMTP_HOST= \
  ../../node_modules/.bin/tsx src/sandbox.ts "${ARGS[@]}")
