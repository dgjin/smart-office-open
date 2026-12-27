import { defineConfig } from '@playwright/test';

process.env.TZ = 'Asia/Shanghai';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  // Hosted runners can render the 3D views in software. Keep each assertion
  // on the same deadline while allowing enough time for multi-view flows.
  timeout: process.env.CI ? 180_000 : 45_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: {
    browserName: 'chromium',
    channel: 'chrome',
    headless: true,
    timezoneId: 'Asia/Shanghai',
    viewport: { width: 1440, height: 1000 },
    trace: 'retain-on-failure'
  }
});
