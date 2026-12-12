#!/usr/bin/env bash
# Mise en ligne de Pixpedia (lot 10, fiabilité) :
#   1. variables obligatoires présentes dans .env.prod (jamais affichées) ;
#   2. sauvegarde de la base de prod (~/pixpedia-backups, vérifiée) ;
#   3. images construites une à une (plusieurs services partagent pixpedia-node) ;
#   4. démarrage, puis attente des contrôles de santé (API, worker, bot) ;
#   5. vérification de bout en bout par l'adresse publique.
# Usage : bash deploy/deploy.sh [--no-backup]
set -euo pipefail
cd "$(dirname "$0")/.."

COMPOSE=(docker compose -f docker-compose.prod.yml --profile bot)
ENV_FILE=.env.prod
PUBLIC=${PIXPEDIA_PUBLIC:-https://beta.pixpedia.fr}
# Dashboard : Tailscale seulement (le serveur y est, la vérification passe).
ADMIN=${PIXPEDIA_ADMIN:-https://admin.pixpedia.fr}

echo "1/5 Variables obligatoires"
missing=()
while read -r line; do
  [[ -z "$line" || "$line" == \#* ]] && continue
  key="${line#bot:}"
  grep -Eq "^${key}=.+" "$ENV_FILE" || missing+=("$key")
done < deploy/required-env.txt
if ((${#missing[@]})); then
  echo "   Manquantes dans $ENV_FILE : ${missing[*]}" >&2
  exit 1
fi
echo "   ok"

if [[ "${1:-}" != "--no-backup" ]]; then
  echo "2/5 Sauvegarde de la base"
  mkdir -p ~/pixpedia-backups
  file=~/pixpedia-backups/pixpedia-prod-$(date +%Y%m%d-%H%M).sql.gz
  docker exec pixpedia-prod-db-1 sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' | gzip > "$file"
  gunzip -t "$file"
  echo "   $file ($(du -h "$file" | cut -f1))"
else
  echo "2/5 Sauvegarde sautée (--no-backup)"
fi

echo "3/5 Images (une à la fois)"
COMPOSE_PARALLEL_LIMIT=1 nice "${COMPOSE[@]}" build --quiet

echo "4/5 Démarrage et santé"
"${COMPOSE[@]}" up -d --remove-orphans
for svc in api worker discord-bot; do
  cid=$("${COMPOSE[@]}" ps -q "$svc")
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

echo "5/5 De bout en bout"
health=$(curl -fsS -m 10 "$PUBLIC/api/health")
echo "   $health"
[[ "$health" == *'"ok"'* ]] || exit 1
curl -fsS -o /dev/null -m 10 "$ADMIN/admin/" && echo "   dashboard ok"
echo "Mise en ligne terminée."
