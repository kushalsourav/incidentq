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

## Before any public hosting (owner decision)
1. Choose a host. Not chosen; it may involve paid services, so it needs approval.
2. Put a reverse proxy in front of the frontend container: TLS, HSTS, GET/HEAD only on `/api/*`, a 1 MiB body limit and per-IP rate limiting (for example 60 requests per minute). Example nginx snippet:
   ```nginx
   location /api/ { limit_except GET HEAD { deny all; } limit_req zone=perip burst=30; client_max_body_size 1m; proxy_pass http://frontend:3000; }
   add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
   ```
3. Follow the checklist in `SECURITY_REVIEW.md`.
4. Pin the base images by digest and re-run the dependency audits.
