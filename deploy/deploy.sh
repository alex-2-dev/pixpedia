#!/usr/bin/env bash
# Mise en ligne de Pixpedia (lot 10, fiabilité) :
#   0. bêta d'abord (13/12, docs/plan-beta-separee.md) : seule une version déjà passée par la bêta
#      (deploy/.beta-history, écrit par deploy:beta) part en prod, construite depuis une copie propre
#      du dépôt (git worktree) : ni les modifications en cours ni l'avance de la bêta ne partent ;
#   1. variables obligatoires présentes dans .env.prod (jamais affichées) ;
#   2. sauvegarde de la base de prod (~/pixpedia-backups, vérifiée) ;
#   3. images construites une à une (plusieurs services partagent pixpedia-node) ;
#   4. démarrage, puis attente des contrôles de santé (API, worker, bot) ;
#   5. vérification de bout en bout par l'adresse publique.
# Usage : bash deploy/deploy.sh [--no-backup] [--commit <sha>] [--urgence-sans-beta] [--verifier]
#   --commit : version à mettre en ligne (par défaut la dernière passée par la bêta).
#   --urgence-sans-beta : correctif urgent, version actuelle (HEAD) sans passage par la bêta.
#   --verifier : étapes 0 et 1 seulement (version, copie propre, variables), rien ne change en prod.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD

BACKUP=1
COMMIT=
URGENT=0
CHECK_ONLY=0
while (($#)); do
  case "$1" in
    --no-backup) BACKUP=0; shift ;;
    --commit) COMMIT="${2:-}"; shift 2 ;;
    --urgence-sans-beta) URGENT=1; shift ;;
    --verifier) CHECK_ONLY=1; shift ;;
    *) echo "argument inconnu : $1" >&2; exit 1 ;;
  esac
done

ENV_FILE=.env.prod

echo "0/5 Version passée par la bêta"
HISTORY=deploy/.beta-history
if ((URGENT)); then
  COMMIT=$(git rev-parse HEAD)
  echo "   URGENCE : $COMMIT mis en ligne sans passage par la bêta" >&2
else
  [[ -s "$HISTORY" ]] || { echo "   aucune version passée par la bêta (pnpm deploy:beta)" >&2; exit 1; }
  [[ -n "$COMMIT" ]] || COMMIT=$(tail -n 1 "$HISTORY" | cut -d' ' -f1)
  COMMIT=$(git rev-parse --verify "$COMMIT^{commit}")
  if ! cut -d' ' -f1 "$HISTORY" | grep -qx "$COMMIT"; then
    echo "   $COMMIT n'est jamais passé par la bêta : refusé" >&2
    exit 1
  fi
fi
echo "   $(git log -1 --format='%h %s' "$COMMIT")"

# Copie propre de cette version : la construction ne voit que le commit.
RELEASE="${TMPDIR:-/tmp}/pixpedia-release-${COMMIT:0:12}"
git worktree remove --force "$RELEASE" 2>/dev/null || true
git worktree add --detach --quiet "$RELEASE" "$COMMIT"
trap 'git -C "$ROOT" worktree remove --force "$RELEASE" 2>/dev/null || true' EXIT
ln -s "$ROOT/$ENV_FILE" "$RELEASE/$ENV_FILE"
COMPOSE=(docker compose --project-directory "$RELEASE" -f "$RELEASE/docker-compose.prod.yml" --profile bot)
PUBLIC=${PIXPEDIA_PUBLIC:-https://play.pixpedia.fr}
# Dashboard : Tailscale seulement (le serveur y est, la vérification passe).
ADMIN=${PIXPEDIA_ADMIN:-https://admin.pixpedia.fr}

echo "1/5 Variables obligatoires"
missing=()
while read -r line; do
  [[ -z "$line" || "$line" == \#* ]] && continue
  key="${line#bot:}"
  grep -Eq "^${key}=.+" "$ENV_FILE" || missing+=("$key")
done < "$RELEASE/deploy/required-env.txt"
if ((${#missing[@]})); then
  echo "   Manquantes dans $ENV_FILE : ${missing[*]}" >&2
  exit 1
fi
echo "   ok"
if ((CHECK_ONLY)); then
  echo "Vérification seulement : rien n'a changé en prod."
  exit 0
fi

if ((BACKUP)); then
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
curl -fsS -o /dev/null -m 10 "$ADMIN/" && echo "   dashboard ok"
echo "$COMMIT $(date -Iseconds)" >> deploy/.prod-history
echo "Mise en ligne terminée ($(git log -1 --format=%h "$COMMIT"))."
