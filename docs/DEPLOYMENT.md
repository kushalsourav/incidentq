# Deployment preparation (nothing is deployed)

This prepares a **public read-only demo**. Publishing or deploying needs the project owner's explicit authorization. A writable public deployment is not supported until authentication exists (see `SECURITY_REVIEW.md`, M2).

## What exists
- `backend/Dockerfile`: python:3.12-slim, non-root uid 10001, data in `/data`, health check.
- `frontend/Dockerfile`: node:24-slim multi-stage Next.js build, non-root uid 10002.
- `docker-compose.yml`: the backend sits on an internal network only. The frontend is published on `127.0.0.1:${INCIDENTIQ_WEB_PORT:-3000}`. The backend has a read-only root filesystem; both services have `cap_drop: ALL`, `no-new-privileges` and memory limits.
- `.dockerignore` excludes `.env*`, databases, `datasets/external`, `.git`, `node_modules` and `.venv`.

## Verified locally (2026-11-27)
- `docker compose config`: valid.
- `docker compose build`: both images built (backend 226 MB, frontend 796 MB).
- Smoke test with `INCIDENTIQ_PUBLIC_DEMO=on` on port 3200:
  - `/health` reported `read_only: true`.
  - `GET /api/incidents/sample_checkout/graph` returned 200, and the `/graph/sample_checkout` page returned 200.
  - An upload was refused with 403 by the proxy, and a detection POST with 403 by the backend.
  - Security headers were present.
  - Writing to the backend root filesystem failed ("Read-only file system").
  - The backend port was not reachable from the host.
- Problem found: a host secrets file with mode 600 is unreadable by the container user. The backend logged "Could not read incidentiq.env: PermissionError" and continued without a model, which is safe for the demo. To use a model, make the file readable by uid 10001 (for example `chown 10001 backend/.env.compose`) or pass the variables through the orchestrator's secret store.

## Running the demo stack locally
```bash
touch backend/.env.compose && chmod 600 backend/.env.compose      # empty: no model, no cloud credentials
INCIDENTIQ_PUBLIC_DEMO=on INCIDENTIQ_WEB_PORT=3000 docker compose up -d --build
curl -s http://127.0.0.1:3000/health                              # expect "read_only": true
docker compose down -v
```

## Building the demo snapshot
Status (2026-11-30): the builder and its tests are written, **not run and not tested**. Nothing below is verified yet (Task 13.6 is the first real run).
```bash
python scripts/demo/build_snapshot.py --source backend/data/incidentiq.sqlite --out build/demo/incidentiq.demo.sqlite   # add --include-heldout to keep held-out cases
sha256sum build/demo/incidentiq.demo.sqlite     # must equal "snapshot.sha256" in build/demo/incidentiq.demo.manifest.json
```
- Stop the backend first. The source is opened read-only and immutable (the backup API), so the builder refuses a source with a non-empty `-wal` file.
- Excluded: `sources`, `source_syncs`, `notifications`, every `app_settings` key except `active_agent_version`, every incident that is not `controlled-synthetic` or an authentic `public-dataset` (so uploads and live connectors), and held-out incidents and benchmarks unless `--include-heldout` is given. Everything that depends on an excluded row is removed with it, and a benchmark with any excluded case is removed as a whole.
- Kept rows are copied unchanged (same keys, hashes and scores). The build fails with exit 3 if a secret pattern is found (only the table, column and category are printed) and with exit 4 if verification fails. Exit 2 means a usage problem or a refused path (the source and `backend/data` are never written).
- Never commit the snapshot or its manifest. `build/` is in `.gitignore`. Check `git status` before committing.
- Same source and same `--timestamp` (or `SOURCE_DATE_EPOCH`) give identical rows, and the same file hash with the same SQLite version. Compare `snapshot.content_sha256` across machines.
- The snapshot is in rollback-journal mode. Mount it read-only only after confirming how the backend start-up behaves on it (Task 13.8).

## Before any public hosting (owner decision)
1. Choose a host. Not chosen; it may involve paid services, so it needs approval.
2. Put a reverse proxy in front of the frontend container: TLS, HSTS, GET/HEAD only on `/api/*`, a 1 MiB body limit and per-IP rate limiting (for example 60 requests per minute). Example nginx snippet:
   ```nginx
   location /api/ { limit_except GET HEAD { deny all; } limit_req zone=perip burst=30; client_max_body_size 1m; proxy_pass http://frontend:3000; }
   add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
   ```
3. Follow the checklist in `SECURITY_REVIEW.md`.
4. Pin the base images by digest and re-run the dependency audits.

## Model policy in any deployment

- Inference is limited to OpenRouter `:free` model variants (`INCIDENTIQ_MODEL_POLICY=free_only`, the only supported value). Put `INCIDENTIQ_MODEL_ID`, `INCIDENTIQ_MODEL_API_KEY` and `INCIDENTIQ_MODEL_BASE_URL=https://openrouter.ai/api/v1` in the secrets file, never in the image or the frontend. Details: `docs/REAL_MODEL_VERIFICATION.md`.
- The backend container needs outbound HTTPS to `openrouter.ai` for catalog verification, the daily request counter and completions. Without it, investigations return 503 and nothing falls back to another model.
- Free endpoints may log prompts. Uploads and live-connector incidents are refused for remote free models (HTTP 403), so a deployment that ingests real customer or production logs cannot investigate them with this configuration.
- Free-model limits apply per account: 20 requests per minute, and 50 requests per day (1000 after buying at least 10 credits). One investigation used 6 to 7 requests on 2026-11-28. A judge-facing write workflow therefore needs its own daily cap below the account limit.
