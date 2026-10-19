import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Dashboard admin (partie B) : servi sous /pixpedia/admin/ en production, /admin/ en dev.
 * `@web` : composants du jeu réutilisés (carte, avatar), jamais ses pages.
 */
export default defineConfig({
  base: process.env.VITE_BASE ?? '/admin/',
  plugins: [react()],
  resolve: {
    alias: { '@web': fileURLToPath(new URL('../web/src', import.meta.url)) },
  },
  server: {
    strictPort: true,
    port: Number(process.env.ADMIN_PORT ?? 5187),
    allowedHosts: ['web', 'admin'],
    proxy: {
      '/api': {
        target: process.env.API_PROXY_TARGET ?? 'http://localhost:3014',
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
});
