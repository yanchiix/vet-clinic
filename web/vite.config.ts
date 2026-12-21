import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Розробка: запити до API йдуть на той самий origin і проксуються до backend (CORS не потрібен).
// Backend слухає 127.0.0.1:3000; для E2E адреса задається змінною API_TARGET.
const target = process.env['API_TARGET'] ?? 'http://127.0.0.1:3000';
const apiPaths = ['/auth', '/clients', '/client-access-recoveries', '/staff-accounts', '/staff-schedules', '/pets', '/appointments', '/appointment-slots', '/medical-records', '/referrals', '/recommendations', '/__test'];

export default defineConfig({
  plugins: [react()],
  server: { port: Number(process.env['WEB_PORT'] ?? 5173), strictPort: true, proxy: Object.fromEntries(apiPaths.map((p) => [p, { target, changeOrigin: false }])) },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/support/setup.ts'],
    testTimeout: 15_000,
  },
});
