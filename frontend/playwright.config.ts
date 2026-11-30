import { defineConfig } from '@playwright/test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Browser E2E against a real FastAPI instance (throwaway database), a protocol stub in place of the model provider,
// a FAKE OpenSearch (documented _search shape only), and the production Next.js build. PetShop fixtures are copied to
// a temp directory so the importer never writes into the repository. Ports avoid the developer ports 3000/8000.
const FRONT = 3100, BACK = 8100, STUB = 4010, FAKE_OS = 4020
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TMP = '/tmp/iq_e2e'

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  // Diagnostics stay enabled (Task 21.3): a failing test keeps its trace, screenshot and video under test-results/ (git-ignored).
  use: { baseURL: `http://localhost:${FRONT}`, trace: 'retain-on-failure', screenshot: 'only-on-failure', video: 'retain-on-failure' },
  webServer: [
    { command: 'node e2e/stub-model.mjs', url: `http://127.0.0.1:${STUB}`, env: { STUB_PORT: String(STUB), BACKEND_URL: `http://127.0.0.1:${BACK}` }, reuseExistingServer: false,
      timeout: 20_000, gracefulShutdown: { signal: 'SIGTERM', timeout: 2000 } },
    { command: 'node e2e/fake-opensearch.mjs', url: `http://127.0.0.1:${FAKE_OS}/`, env: { FAKE_OS_PORT: String(FAKE_OS) }, reuseExistingServer: false, timeout: 20_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 2000 } },
    { command: `rm -rf ${TMP} && mkdir -p ${TMP} && cp -r ${REPO}/backend/tests/fixtures/petshop ${TMP}/petshop && .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port ${BACK}`,
      cwd: '../backend', url: `http://127.0.0.1:${BACK}/health`, reuseExistingServer: false, timeout: 30_000,
      env: { INCIDENTIQ_DB_PATH: `${TMP}/e2e.sqlite`, INCIDENTIQ_ENV_FILE: '/nonexistent', INCIDENTIQ_MODEL_PROVIDER: 'openai_compatible', INCIDENTIQ_MODEL_ID: 'protocol-stub',
             INCIDENTIQ_MODEL_API_KEY: 'e2e-not-a-real-key', INCIDENTIQ_MODEL_BASE_URL: `http://127.0.0.1:${STUB}/v1`,
             INCIDENTIQ_PETSHOP_DIR: `${TMP}/petshop`, INCIDENTIQ_LOGHUB_DIR: `${TMP}/loghub-not-fetched`,
             INCIDENTIQ_BENCHMARK_DIR: `${REPO}/datasets/controlled:${TMP}/petshop/manifests`, INCIDENTIQ_OPENSEARCH_ALLOWED_HOSTS: '127.0.0.1' } },
    { command: `npx next start --port ${FRONT}`, url: `http://localhost:${FRONT}/incidents`, reuseExistingServer: false, timeout: 60_000, env: { INCIDENTIQ_API_URL: `http://127.0.0.1:${BACK}` } },
  ],
})
