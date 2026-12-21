import { defineConfig, devices } from '@playwright/test';

const API_PORT = 3100;
const WEB_PORT = Number(process.env['WEB_PORT'] ?? 5173);

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${WEB_PORT}`, locale: 'uk-UA', timezoneId: 'Europe/Kyiv', trace: 'off', actionTimeout: 5_000 },
  webServer: [
    { command: 'node e2e/server.ts', env: { E2E: '1', E2E_API_PORT: String(API_PORT) }, url: `http://127.0.0.1:${API_PORT}/__test/health`, reuseExistingServer: false, timeout: 60_000, ignoreHTTPSErrors: true, gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 } },
    { command: 'npx vite --host 127.0.0.1', env: { API_TARGET: `http://127.0.0.1:${API_PORT}` }, url: `http://127.0.0.1:${WEB_PORT}`, reuseExistingServer: false, timeout: 60_000 },
  ],
  projects: [
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'firefox-desktop', use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 800 } } },
    { name: 'chromium-mobile', use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 } } },
  ],
});
