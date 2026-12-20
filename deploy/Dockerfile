# Images de production de Pixpedia (API, worker, front statique).
# Construites depuis la racine du monorepo : docker compose -f docker-compose.prod.yml build

FROM node:22-bookworm-slim AS deps
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY apps/renderer/package.json apps/renderer/
COPY apps/admin/package.json apps/admin/
COPY apps/discord-bot/package.json apps/discord-bot/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
COPY docs/aide docs/aide

# Front : build statique à la racine des sous-domaines (12/12) : beta.pixpedia.fr jusqu'au
# lancement de la S1, puis play.pixpedia.fr (écran de lancement, `LaunchGate`).
FROM deps AS web-build
ARG PLAY_HOST=play.pixpedia.fr
ARG BETA_HOST=beta.pixpedia.fr
# Bouton « Admin » du jeu : le dashboard a son propre hôte (Tailscale).
ARG ADMIN_URL=https://admin.pixpedia.fr/
# Bêta séparée (13/12) : PIXPEDIA_ENV=beta, PLAY_HOST et BETA_HOST vides (ni compte à rebours ni
# renvoi vers play.), bandeau « Bêta » (docker-compose.beta.yml).
ARG PIXPEDIA_ENV=prod
RUN VITE_BASE=/ VITE_PLAY_HOST=$PLAY_HOST VITE_BETA_HOST=$BETA_HOST VITE_PIXPEDIA_ENV=$PIXPEDIA_ENV VITE_ADMIN_URL=$ADMIN_URL pnpm --filter @pixpedia/web build
# Dashboard admin à la racine de admin.pixpedia.fr (Tailscale), même conteneur, dossier à part.
RUN VITE_BASE=/ VITE_GAME_URL=https://$PLAY_HOST/ pnpm --filter @pixpedia/admin build

FROM nginx:1.27.3-alpine AS web
COPY deploy/nginx.web.conf /etc/nginx/conf.d/default.conf
COPY deploy/nginx-web/api-proxy.inc /etc/nginx/pixpedia/api-proxy.inc
COPY --from=web-build /repo/apps/web/dist /usr/share/nginx/html
COPY --from=web-build /repo/apps/admin/dist /usr/share/nginx/admin
COPY deploy/legacy/sw.js /usr/share/nginx/html/legacy/sw.js

# API, worker et migrations : TypeScript exécuté par tsx (pas d'étape de build)
FROM deps AS node
ENV NODE_ENV=production
USER node
CMD ["node_modules/.bin/tsx", "apps/api/src/server.ts"]

# Images du bot Discord : Chromium sans écran (même version que playwright-core).
FROM mcr.microsoft.com/playwright:v1.64.0-noble AS renderer
WORKDIR /repo
COPY --from=deps /repo /repo
ENV NODE_ENV=production
USER pwuser
CMD ["node_modules/.bin/tsx", "apps/renderer/src/server.ts"]
