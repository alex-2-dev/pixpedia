import { defineConfig, devices } from '@playwright/test';

/**
 * Tests de bout en bout des animations, sur la page interne /dev/animations du serveur de dev.
 * Lancés dans l'image Docker officielle de Playwright (Arch Linux n'est pas pris en charge) :
 *   pnpm test:e2e   (le front de dev doit tourner : docker compose up)
 */
export default defineConfig({
  testDir: '.',
  outputDir: './test-results',
  timeout: 60_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5186',
    // Téléphone de la maquette : 390 × 844.
    ...devices['Pixel 7'],
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      testIgnore: /anti-leak\.spec\.ts/,
      use: { ...devices['Pixel 7'], browserName: 'chromium' },
    },
    // Règle anti-fuite : vérifiée sur les trois moteurs (le bug venait de Safari iOS).
    {
      name: 'anti-leak-webkit',
      testMatch: /anti-leak\.spec\.ts/,
      use: { ...devices['iPhone 13'], browserName: 'webkit' },
    },
    {
      name: 'anti-leak-chromium',
      testMatch: /anti-leak\.spec\.ts/,
      use: { ...devices['Pixel 7'], browserName: 'chromium' },
    },
    // Calques des cartes et sens de rotation : vérifiés aussi sur WebKit (Safari).
    {
      name: 'cards-webkit',
      testMatch:
        /(card-layers|search|collection-views|season-version|season-rewards|season-planner|albums|duel|home-quick|home-lighter|community|trades|events|referral|linked-accounts|theme|theme-preview|profile-mobile|new-player|quests|pix-intro|pix-help|my-pix|pix-moments)\.spec\.ts/,
      use: { ...devices['iPhone 13'], browserName: 'webkit' },
    },
    {
      name: 'anti-leak-firefox',
      testMatch: /anti-leak\.spec\.ts/,
      use: { viewport: { width: 390, height: 844 }, browserName: 'firefox' },
    },
  ],
});
