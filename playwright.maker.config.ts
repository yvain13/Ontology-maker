import { defineConfig } from '@playwright/test';

const port = 4183;

/** Runs against the production build, so the security policy is tested too. */
export default defineConfig({
  testDir: './tests/maker',
  // Not ".spec", which Vitest would pick up as one of its own.
  testMatch: '**/*.e2e.ts',
  outputDir: './test-results/maker',
  fullyParallel: true,
  reporter: 'line',
  timeout: 30_000,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 1360, height: 900 },
    trace: 'retain-on-failure',
    // For machines with their own Chromium instead of Playwright's download.
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: {
    command: `npm run preview -- --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: !process.env.CI,
  },
});
