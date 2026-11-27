import { defineConfig } from '@playwright/test'

// Browser E2E against a real FastAPI instance (throwaway database), a protocol stub in place of the model provider,
// and the production Next.js build. Ports are chosen to avoid the developer ports 3000/8000.
const FRONT = 3100, BACK = 8100, STUB = 4010

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${FRONT}`, trace: 'retain-on-failure' },
  webServer: [
    { command: 'node e2e/stub-model.mjs', url: `http://127.0.0.1:${STUB}`, env: { STUB_PORT: String(STUB), BACKEND_URL: `http://127.0.0.1:${BACK}` }, reuseExistingServer: false,
      // the stub answers any request, including this readiness probe
      timeout: 20_000, gracefulShutdown: { signal: 'SIGTERM', timeout: 2000 } },
    { command: 'rm -rf /tmp/iq_e2e && .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port ' + BACK, cwd: '../backend', url: `http://127.0.0.1:${BACK}/health`, reuseExistingServer: false, timeout: 30_000,
      env: { INCIDENTIQ_DB_PATH: '/tmp/iq_e2e/e2e.sqlite', INCIDENTIQ_MODEL_PROVIDER: 'openai_compatible', INCIDENTIQ_MODEL_ID: 'protocol-stub', INCIDENTIQ_MODEL_API_KEY: 'e2e-not-a-real-key', INCIDENTIQ_MODEL_BASE_URL: `http://127.0.0.1:${STUB}/v1` } },
    { command: `npx next start --port ${FRONT}`, url: `http://localhost:${FRONT}/incidents`, reuseExistingServer: false, timeout: 60_000, env: { INCIDENTIQ_API_URL: `http://127.0.0.1:${BACK}` } },
  ],
})
