import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/{infra,unit,api}/**/*.test.ts'],
    globalSetup: ['tests/support/global-setup.ts'],
    // Спільна тестова БД: файли виконуються послідовно, тести всередині — з reset.
    fileParallelism: false,
    testTimeout: 15_000,
  },
});
