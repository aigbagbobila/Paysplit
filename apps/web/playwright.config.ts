import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run the Next.js dev server (so the local auth bridge works)
 * and intercept every API request with a stateful in-test mock. That keeps the
 * suite deterministic in CI with no provider credentials or database.
 *
 * The live-stack walkthrough (real API + Neon + sandboxes) is documented in
 * docs/DEMO_SCRIPT.md and docs/PROOF.md.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: 'http://127.0.0.1:3100',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        permissions: ['camera'],
        launchOptions: {
          args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
        },
      },
    },
  ],
  webServer: {
    command: 'pnpm exec next dev -p 3100',
    url: 'http://127.0.0.1:3100',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      NEXT_PUBLIC_API_URL: 'http://localhost:3001',
      NEXT_TELEMETRY_DISABLED: '1',
    },
  },
});
