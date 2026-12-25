import { defineConfig, devices } from '@playwright/test'

const port = 3100

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  use: { baseURL: `http://localhost:${port}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: devices['Desktop Chrome'] }],
  webServer: {
    command: 'rm -rf test-results/db && npm start',
    env: { PORT: String(port), DATABASE_PATH: 'test-results/db/chat.db' },
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
  },
})
