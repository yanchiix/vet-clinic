import { defineConfig } from '@playwright/test';

// Знімки екранів для візуального приймання: npx playwright test -c playwright.screens.config.ts
// Піднімає той самий тестовий backend і Vite, що й E2E; результат — docs/ui/screenshots/.
export default defineConfig({
  testDir: 'scripts',
  testMatch: 'screenshots.spec.ts',
  workers: 1,
  timeout: 120_000,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${process.env['WEB_PORT'] ?? 5173}`, locale: 'uk-UA', timezoneId: 'Europe/Kyiv', actionTimeout: 10_000 },
  webServer: [
    { command: 'node e2e/server.ts', env: { E2E: '1', E2E_API_PORT: '3100' }, url: 'http://127.0.0.1:3100/__test/health', reuseExistingServer: false, timeout: 60_000 },
    { command: 'npx vite --host 127.0.0.1', env: { API_TARGET: 'http://127.0.0.1:3100' }, url: `http://127.0.0.1:${process.env['WEB_PORT'] ?? 5173}`, reuseExistingServer: false, timeout: 60_000 },
  ],
});
