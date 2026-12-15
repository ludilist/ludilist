import { defineConfig, devices } from '@playwright/test';

// Runs against the production build: `pnpm build` first. On CI the preview server is already up and is reused.
export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/linked-games.ts',
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: 'http://localhost:4322', trace: 'retain-on-failure' },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
      },
    },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  // `--ignore-lock` keeps the server in the foreground, owned by Playwright, even when Astro detects a coding agent.
  webServer: {
    command: 'pnpm exec astro preview --port 4322 --ignore-lock',
    url: 'http://localhost:4322/fr',
    reuseExistingServer: true,
  },
});
