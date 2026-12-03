import { defineConfig } from '@playwright/test'

const DEV_PORT = process.env.PLAYWRIGHT_PORT || '5173'
const BASE_URL = `http://127.0.0.1:${DEV_PORT}`
const SERVER_CMD =
  process.env.PLAYWRIGHT_PREVIEW === '1'
    ? `node node_modules/vite/bin/vite.js preview --port ${DEV_PORT} --strictPort --host 127.0.0.1`
    : `node node_modules/vite/bin/vite.js --port ${DEV_PORT} --strictPort --host 127.0.0.1`

export default defineConfig({
  testDir: './e2e',
  testMatch: ['**/*.e2e.ts', '**/controls.sweep.ts'],
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'artifacts/e2e-report', open: 'never' }],
  ],
  outputDir: 'artifacts/e2e-results',
  use: {
    baseURL: BASE_URL,
    channel: 'msedge',
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  webServer: [
    {
      command: 'node scripts/mock-image-api.mjs',
      url: 'http://127.0.0.1:8787/__stats',
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      command: SERVER_CMD,
      url: BASE_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
})
