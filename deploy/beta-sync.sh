#!/usr/bin/env bash
# Synchro de nuit de la bêta séparée (13/12, docs/plan-beta-separee.md), sens unique jeu → bêta :
#   1. copie de la base source (jeu) dans pixpedia_next, sur le serveur Postgres de la bêta,
#      en flux direct (aucun fichier sur le disque) ; la source n'est que lue (pg_dump) ;
#   2. migrations du code de la bêta sur pixpedia_next ;
#   3. arrêt de l'API et du worker de la bêta, puis recopie des données propres à la bêta
#      (keepBetaData : saisons de test et leur progression, sessions) de pixpedia vers pixpedia_next ;
#   4. bascule : pixpedia → pixpedia_prev (gardée jusqu'à la synchro suivante), pixpedia_next → pixpedia ;
#   5. redémarrage et santé.
# En cas d'erreur avant la bascule : pixpedia_next est effacée et la bêta repart sur son ancienne base.
# Usage : bash deploy/beta-sync.sh [--source prod|dev]   (prod par défaut)
# shellcheck disable=SC2016  # variables développées dans les conteneurs, pas sur l hôte
set -euo pipefail
cd "$(dirname "$0")/.."

SOURCE=prod
while (($#)); do
  case "$1" in
    --source) SOURCE="${2:-}"; shift 2 ;;
    *) echo "argument inconnu : $1" >&2; exit 1 ;;
  esac
done

case "$SOURCE" in
  prod) SRC=(docker compose -f docker-compose.prod.yml exec -T db) ;;
  # Base de dev (essais) : conteneur Postgres de `docker compose up`.
  dev) SRC=(docker exec -i pixpedia-postgres-1) ;;
  *) echo "source inconnue : $SOURCE (prod ou dev)" >&2; exit 1 ;;
esac

BETA=(docker compose -f docker-compose.beta.yml)
BETA_DB=("${BETA[@]}" exec -T db)
# Identifiants lus dans le conteneur (jamais affichés ni passés sur la ligne de commande de l'hôte).
beta_psql() { "${BETA_DB[@]}" sh -c 'psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d postgres "$@"' psql "$@"; }

switched=0
cleanup() {
  local code=$?
  if ((code != 0 && switched == 0)); then
    echo "Échec : pixpedia_next effacée, la bêta repart sur sa base." >&2
    beta_psql -c 'drop database if exists pixpedia_next with (force)' || true
    "${BETA[@]}" up -d api worker || true
  fi
  exit "$code"
}
trap cleanup EXIT

echo "1/5 Copie de la base « $SOURCE » dans pixpedia_next"
beta_psql -c 'drop database if exists pixpedia_next with (force)'
beta_psql -c 'create database pixpedia_next'
"${SRC[@]}" sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' |
  "${BETA_DB[@]}" sh -c 'pg_restore --no-owner --no-privileges --exit-on-error -U "$POSTGRES_USER" -d pixpedia_next'
echo "   ok"

echo "2/5 Migrations de la bêta sur pixpedia_next"
"${BETA[@]}" run --rm --no-deps -T migrate sh -c \
  'DATABASE_URL="${DATABASE_URL%/*}/pixpedia_next" exec node_modules/.bin/tsx packages/db/src/migrate.ts'

echo "3/5 Données propres à la bêta (API et worker arrêtés)"
"${BETA[@]}" stop api worker
"${BETA[@]}" run --rm --no-deps -T migrate sh -c \
  'BETA_OLD_URL="$DATABASE_URL" BETA_NEXT_URL="${DATABASE_URL%/*}/pixpedia_next" exec node_modules/.bin/tsx packages/db/src/beta-sync-cli.ts'

echo "4/5 Bascule"
beta_psql -c 'drop database if exists pixpedia_prev with (force)'
beta_psql -c "select pg_terminate_backend(pid) from pg_stat_activity where datname in ('pixpedia', 'pixpedia_next') and pid <> pg_backend_pid()" >/dev/null
beta_psql -1 -c 'alter database pixpedia rename to pixpedia_prev' -c 'alter database pixpedia_next rename to pixpedia'
switched=1
echo "   pixpedia_prev = base d'hier (retour arrière : renommer en sens inverse)"

echo "5/5 Redémarrage et santé"
"${BETA[@]}" up -d api worker
for svc in api worker; do
  cid=$("${BETA[@]}" ps -q "$svc")
  state=none
  for _ in $(seq 1 36); do
    state=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$cid")
    [[ "$state" == healthy ]] && break
    sleep 5
  done
  echo "   $svc : $state"
  if [[ "$state" != healthy ]]; then
    docker logs --tail 20 "$cid" >&2
    exit 1
  fi
done
echo "Synchro terminée ($(date '+%d/%m %H:%M'))."
