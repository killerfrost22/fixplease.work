import { defineConfig, devices } from '@playwright/test';
import { PORT, PORT_NO_RESEARCH } from './e2e/harness';

const CI = Boolean(process.env.CI);

function server(port: number, research: 'on' | 'off') {
  return {
    command: 'node --import tsx e2e/server.ts',
    url: `http://127.0.0.1:${port}/api/health`,
    // Never test against whatever else is on the port.
    reuseExistingServer: false,
    env: { E2E_PORT: String(port), E2E_RESEARCH: research, E2E_DIST_DIR: process.env.E2E_DIST_DIR ?? '' },
    stdout: 'pipe' as const,
    timeout: 30_000,
  };
}

/** Runs against a production build: `npm run build` (dist/), or E2E_DIST_DIR=<dir> after `vite build --outDir <dir>`. */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: CI,
  // A flaky test is a bug to fix, not to retry past.
  retries: 0,
  // The browsers share the machine (CI runners have 4 cores) and each runs the real bot check, a CPU-bound proof of
  // work; the 5 s default fails on a busy machine, not on a broken page.
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: CI ? [['github'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    // Tests that aren't about the service worker run without one, so a cached shell can't hide a broken build.
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'phone',
      use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 } },
    },
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    // Safari's engine with an iPhone's screen, touch, and user agent, so the page takes its iPhone paths (the Gmail
    // app link, saving the photo to Files). Not a real iPhone: the real-device pass in TODO.md still stands.
    {
      name: 'iphone',
      use: { ...devices['iPhone 15'] },
    },
  ],
  webServer: [server(PORT, 'on'), server(PORT_NO_RESEARCH, 'off')],
});
