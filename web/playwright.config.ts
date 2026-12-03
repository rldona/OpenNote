import { defineConfig, devices } from '@playwright/test';

const port = 5179;
// A browser already on the machine (PW_CHROMIUM_PATH=/usr/bin/google-chrome) instead of the one `playwright install` downloads.
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

/**
 * Browser tests of the note editor (e2e/): the things jsdom cannot see — layout, real selections, the clipboard and the
 * keyboard as the browser delivers it. `npm run test:e2e -w web`; the first time, `npx playwright install chromium webkit`.
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://127.0.0.1:${port}`, trace: 'retain-on-failure' },
  webServer: {
    command: `npx vite --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}/e2e/harness.html`,
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: { executablePath } } },
    ...(executablePath ? [] : [{ name: 'webkit', use: { ...devices['Desktop Safari'] } }]),
  ],
});
