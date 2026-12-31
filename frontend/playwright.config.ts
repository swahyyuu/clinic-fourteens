import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

// Load repo-root .env in memory without logging values.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, '../.env');
if (existsSync(rootEnvPath)) {
  for (const rawLine of readFileSync(rootEnvPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

const caddyPort = process.env.CADDY_HTTP_PORT?.trim();
const portSuffix = caddyPort && caddyPort !== '80' ? `:${caddyPort}` : '';
const shopOrigin = (
  process.env.SHOP_ORIGIN ??
  process.env.PLAYWRIGHT_BASE_URL ??
  `http://shop.localhost${portSuffix}`
).replace(/\/+$/, '');
const doctorOrigin = (
  process.env.DOCTOR_ORIGIN ??
  process.env.PLAYWRIGHT_DOCTOR_URL ??
  `http://doctor.localhost${portSuffix}`
).replace(/\/+$/, '');
const opsOrigin = (
  process.env.OPS_ORIGIN ??
  process.env.PLAYWRIGHT_OPS_URL ??
  `http://ops.localhost${portSuffix}`
).replace(/\/+$/, '');

// Export normalized origins so helpers and specs inherit them deterministically.
process.env.SHOP_ORIGIN = shopOrigin;
process.env.DOCTOR_ORIGIN = doctorOrigin;
process.env.OPS_ORIGIN = opsOrigin;

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: [
    ['list'],
    ['html', { outputFolder: './playwright-report', open: 'never' }],
  ],
  use: {
    baseURL: shopOrigin,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    permissions: ['camera'],
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
      ],
    },
  },
  projects: [
    {
      name: 'desktop-1440x900',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'mobile-390x844',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer:
    process.env.CADDY_HTTP_PORT || process.env.SHOP_ORIGIN || process.env.PLAYWRIGHT_BASE_URL
      ? undefined
      : {
          command: 'npx next start -H 127.0.0.1 -p 3000',
          url: shopOrigin,
          reuseExistingServer: !process.env.CI,
          timeout: 60_000,
        },
});
