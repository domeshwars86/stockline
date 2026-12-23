import { defineConfig } from '@playwright/test'
import { randomBytes } from 'node:crypto'
process.env.TEST_PASSWORD ||= randomBytes(20).toString('hex')
const baseURL = 'http://127.0.0.1:37123'
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  timeout: 120000,
  expect: { timeout: 15000 },
  reporter: 'list',
  use: { baseURL, channel: process.env.CI ? undefined : 'chrome', viewport: { width: 1440, height: 900 } },
  webServer: {
    command: 'node tests/browser-server.ts',
    url: baseURL + '/api/ready',
    timeout: 60000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
})
