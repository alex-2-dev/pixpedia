import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  // Sous-chemin de déploiement : racine (sous-domaines pixpedia.fr depuis le 12/12, et dev).
  base: process.env.VITE_BASE ?? '/',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'favicon-32.png', 'favicon.ico', 'apple-touch-icon.png'],
      manifest: {
        name: 'Pixpedia',
        short_name: 'Pixpedia',
        description: 'L’encyclopédie du jeu vidéo en cartes.',
        lang: 'fr',
        theme_color: '#120E1A',
        background_color: '#120E1A',
        display: 'standalone',
        icons: [
          // Logo « Livre de cartes » (25/10) ; maskable : livre dans la zone sûre (20 % de marge).
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: 'icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        // Pages de pixpedia.fr, modifiées après le build : jamais dans le cache du jeu.
        globIgnores: ['**/node_modules/**/*', 'landing.html', 'site.html', 'push-sw.js'],
        // Réception des notifications du téléphone (`public/push-sw.js`).
        importScripts: ['push-sw.js'],
        // Les réponses de l'API ne doivent jamais être servies depuis le cache, et le dashboard
        // admin (`/admin/`) est une autre application : jamais la page du jeu à sa place.
        navigateFallbackDenylist: [/\/api\//, /\/admin(\/|$)/],
      },
    }),
  ],
  // Trois pages : le jeu (index.html) et la page d'accueil de pixpedia.fr (landing.html, 12/12).
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('index.html', import.meta.url)),
        landing: fileURLToPath(new URL('landing.html', import.meta.url)),
        // Gabarit des pages publiques (guide, FAQ…), rempli puis retiré par scripts/prerender.mjs.
        site: fileURLToPath(new URL('site.html', import.meta.url)),
      },
    },
  },
  server: {
    strictPort: true,
    // Service de rendu des images du bot (docker compose --profile render) : il appelle `web`.
    allowedHosts: ['web'],
    // Même origine que le front : le cookie de session suit sans CORS (comme derrière Nginx en prod).
    proxy: {
      '/api': {
        target: process.env.API_PROXY_TARGET ?? 'http://localhost:3014',
        rewrite: (path) => path.replace(/^\/api/, ''),
        // Duels : WebSocket /api/duels/:id/ws.
        ws: true,
      },
    },
  },
});
