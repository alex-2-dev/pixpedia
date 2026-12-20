#!/usr/bin/env bash
# Mise en ligne de la bêta séparée (13/12, docs/plan-beta-separee.md) :
#   1. variables obligatoires de .env.beta (jamais affichées) et refus des envois vers l'extérieur ;
#   2. images à part (pixpedia-beta-*), une à la fois : celles du jeu ne changent jamais ;
#   3. démarrage et santé (API, worker) ;
#   4. commit déployé noté dans deploy/.beta-commit (deploy:prod exigera qu'il soit passé par ici).
# Usage : bash deploy/deploy-beta.sh
set -euo pipefail
cd "$(dirname "$0")/.."

COMPOSE=(docker compose -f docker-compose.beta.yml)
ENV_FILE=.env.beta

echo "1/4 Variables"
[[ -f "$ENV_FILE" ]] || { echo "   $ENV_FILE absent" >&2; exit 1; }
missing=()
while read -r line; do
  [[ -z "$line" || "$line" == \#* ]] && continue
  grep -Eq "^${line}=.+" "$ENV_FILE" || missing+=("$line")
done < deploy/required-env-beta.txt
# Même liste que BETA_FORBIDDEN_VARS (shared deploy-env.ts).
for key in COOKIE_DOMAIN SMTP_HOST DISCORD_BOT_TOKEN DISCORD_BOT_WEBHOOK_SECRET TWITCH_CLIENT_SECRET \
  DISCORD_ADMIN_WEBHOOK DISCORD_ANNOUNCE_WEBHOOK DISCORD_DROPS_WEBHOOK DISCORD_BOT_WEBHOOK_URL \
  VAPID_PRIVATE_KEY LIBRETRANSLATE_URL DISCORD_CLIENT_SECRET TWITCH_OAUTH_CLIENT_SECRET; do
  if grep -Eq "^${key}=.+" "$ENV_FILE"; then
    echo "   $key interdit sur la bêta" >&2
    exit 1
  fi
done
if grep -Eq '^STRIPE_SECRET_KEY=(sk|rk)_live_' "$ENV_FILE"; then
  echo "   clé Stripe réelle interdite sur la bêta" >&2
  exit 1
fi
if ((${#missing[@]})); then
  echo "   Manquantes dans $ENV_FILE : ${missing[*]}" >&2
  exit 1
fi
echo "   ok"

echo "2/4 Images de la bêta (une à la fois)"
COMPOSE_PARALLEL_LIMIT=1 nice "${COMPOSE[@]}" build --quiet

echo "3/4 Démarrage et santé"
"${COMPOSE[@]}" up -d --remove-orphans
for svc in api worker; do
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

echo "4/4 Version"
commit=$(git rev-parse HEAD)
# Seuls les fichiers qui entrent dans les images comptent.
dirty=$(git status --porcelain -- apps packages deploy/Dockerfile deploy/nginx.web.conf deploy/nginx-web docker-compose.beta.yml | grep -v '^??' || true)
if [[ -n "$dirty" ]]; then
  echo "   attention : modifications non commitées, version non notée pour deploy:prod"
else
  echo "$commit" > deploy/.beta-commit
  # Versions passées par la bêta : seules celles-ci peuvent partir en prod (deploy.sh).
  echo "$commit $(date -Iseconds)" >> deploy/.beta-history
  echo "   $commit"
fi
echo "Bêta en ligne (interne ; beta.pixpedia.fr une fois NGINX branché)."
