import { defineConfig, devices } from '@playwright/test';
const external = process.env.E2E_URL;
const baseURL = external || 'http://127.0.0.1:3210';
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 85000,
  expect: { timeout: 12000 },
  workers: 1,
  fullyParallel: false,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    actionTimeout: 12000,
    ...devices['Desktop Chrome'],
    baseURL,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    viewport: { width: 1440, height: 940 },
    trace: external ? 'off' : 'retain-on-failure',
    screenshot: external ? 'off' : 'only-on-failure',
    launchOptions: {
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--autoplay-policy=no-user-gesture-required',
      ],
    },
  },
  webServer: external
    ? undefined
    : {
        command: 'npm start',
        url: baseURL + '/api/health',
        timeout: 90000,
        reuseExistingServer: false,
        env: {
          PORT: '3210',
          // One loopback address represents all independent accounts in the suite.
          AUTH_IP_LIMIT: '120',
          TEACHER_CODE_HASH: '',
          TURN_SECRET: '',
          TURN_ONLY: 'false',
          LOCAL_TURN_PORT: '53479',
          STUN_URL: '',
          TURN_URL: '',
          LOCAL_TURN: 'true',
          LOCAL_TURN_CONTAINER: 'false',
          DATA_DIR: '.data/e2e',
          PG_LOCAL_PORT: process.env.E2E_DB_PORT || '55436',
          DEMO_MODE: 'true',
          DATABASE_URL: '',
          APP_ORIGIN: baseURL,
          BIND_ADDRESS: '127.0.0.1',
          S3_BUCKET: '',
          MIGRATE: 'true',
        },
      },
});
