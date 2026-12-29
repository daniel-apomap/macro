import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const webDirectory = fileURLToPath(new URL('../../../', import.meta.url));
const port = process.env.SALES_TEST_PORT ?? '3059';
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: fileURLToPath(new URL('.', import.meta.url)),
  testMatch: '*.browser.e2e.ts',
  timeout: 60_000,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['github']] : 'line',
  use: {
    baseURL,
    locale: 'en-GB',
    contextOptions: { reducedMotion: 'reduce' },
    serviceWorkers: 'block',
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    },
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: devices['Desktop Chrome'] },
    { name: 'phone', use: devices['Pixel 7'] },
  ],
  webServer: {
    command: `bunx vite --config tests/ui/workspace-sales/vite.config.ts --host 127.0.0.1 --port ${port} --strictPort`,
    cwd: webDirectory,
    env: { MACRO_DEV_HTTPS: 'false', MODE: 'selfhost' },
    url: `${baseURL}/tests/ui/workspace-sales/index.html`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
