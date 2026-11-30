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

## Public read-only demo over HTTPS — instructions only, NOT deployed
Written 2026-11-30 (Task 13.9) under the owner instruction "write code, config and docs only". **Nothing in this section has been run or tested.** Every command, header and file below is an instruction to a future operator, derived by reading `docker-compose.yml`, both Dockerfiles, `backend/app/{main,store,readonly,cases}.py` and `frontend/src/server/backend-proxy.ts`.

**Not done: no deployment, no domain, no DNS record, no certificate, no cloud or hosting resource, no firewall change, no snapshot build, no Docker build or start.** Ask the owner before any of these (see "Costs and approvals").

### Prerequisites that are not met yet
1. Task 13.6: the snapshot builder (`scripts/demo/build_snapshot.py`) has been written but never run. No snapshot exists (`build/` is absent).
2. Task 13.8: the public-demo Compose stack has never been started with a snapshot. Its checks (both containers up, `/health` `read_only:true`, same data after a restart) are still open.
3. The compose gaps listed under "TODO (not applied)" below.
4. The checklist in `docs/SECURITY_REVIEW.md`.

### Target architecture
```
Internet --443/80--> Caddy (host, automatic TLS) --http--> 127.0.0.1:3000 (Next.js, container "frontend")
                                                              |  server-side INCIDENTIQ_API_URL
                                                              v
                                                      backend:8000 (FastAPI, internal network only, not published)
                                                              |
                                                      /data volume: copy of the DEMO SNAPSHOT
```
- Only the Next.js origin is reachable. `docker-compose.yml` already publishes the frontend on `127.0.0.1:${INCIDENTIQ_WEB_PORT:-3000}` only and keeps the backend on the `internal` network without a published port, so a Caddy running on the host can proxy to `127.0.0.1:3000` with no compose change.
- `INCIDENTIQ_PUBLIC_DEMO=on` must reach **both** services. The compose file already passes it to both (`${INCIDENTIQ_PUBLIC_DEMO:-off}`). In this mode the backend answers every method except GET, HEAD and OPTIONS with 403 (`readonly.py`), and the Next.js proxy answers any non-GET with 403 and any method other than GET and POST with 405 (`backend-proxy.ts`). `INCIDENTIQ_PUBLIC_DEMO=on` also forces read-only mode when `INCIDENTIQ_READ_ONLY` is unset.
- **No model credentials.** Use an empty `backend/.env.compose` (`touch backend/.env.compose && chmod 600 backend/.env.compose`). Do not set `INCIDENTIQ_MODEL_*` or any connector variable anywhere. The saved real-model runs display from the snapshot without a model. The investigator then reports itself unavailable ("Read-only demo instance").
- **Data: the demo snapshot only, never the real database.** Build it from `backend/data/incidentiq.sqlite` with `scripts/demo/build_snapshot.py` (see "Building the demo snapshot" above). It drops connector sources, notifications, settings, uploads and live-connector incidents, and held-out cases unless `--include-heldout` is given. Never mount `backend/data/` into a container. The `.dockerignore` already excludes it from the build context.
- There is no `public-demo` compose profile in the repository. The existing file is used with environment variables.

### Why the snapshot cannot be mounted read-only today (TODO, not applied)
By reading the code (not by running it):
- `app/store.py` `initialize()` runs `PRAGMA journal_mode = WAL` and `CREATE TABLE IF NOT EXISTS` on start-up, and `lifespan` in `app/main.py` then calls `recover_interrupted()`, `recover_benchmarks()` and `seed_controlled_cases()`. A `:ro` bind mount of the snapshot, or a read-only directory, would make start-up fail or leave the stack unusable. The snapshot is in rollback-journal mode, so the backend would also switch the copy to WAL and create `-wal` and `-shm` files next to it.
- `seed_controlled_cases()` reads every `datasets/controlled/*_manifest.json` that has no `suite` other than `controlled`. The five held-out manifests (`case_005` to `case_009`, incident ids `hold_a` to `hold_e`) have no `suite` key, so they count as controlled and would be inserted into the demo database on first start, although the snapshot was built without them. The backend image also copies `datasets/controlled/` (manifests with evaluator-only labels) into the container filesystem. The backend container is not published, but this undermines the "no held-out data in the demo" intent.
- Nothing in `docker-compose.yml` copies a snapshot into the `incidentiq-data` volume.

Until those are changed, the interim procedure below puts a **writable copy** of the snapshot into the data volume. It stays read-only at the HTTP layer, but start-up routines can still write to the copy, and the held-out incidents would still appear unless the TODO items are done. **Do not describe the result as "mounted read-only".**

### Steps for the operator (all unverified, each needs owner approval first)
1. Build the snapshot on a trusted machine with the backend stopped: `python scripts/demo/build_snapshot.py --source backend/data/incidentiq.sqlite --out build/demo/incidentiq.demo.sqlite`. Check `sha256sum` against the manifest. Do not commit `build/`.
2. Copy `docker-compose.yml`, `backend/`, `frontend/`, `datasets/controlled/` and `build/demo/incidentiq.demo.sqlite` to the host (not `backend/data`, not any `.env`).
3. Create the empty secrets file and an environment file for compose:
   ```bash
   touch backend/.env.compose && chmod 600 backend/.env.compose
   printf 'INCIDENTIQ_PUBLIC_DEMO=on\nINCIDENTIQ_WEB_PORT=3000\n' > .env      # no model or connector variables
   ```
4. Create the volume and place the snapshot copy in it (the volume name is prefixed with the compose project name; check with `docker volume ls`):
   ```bash
   docker compose create
   docker run --rm -v <project>_incidentiq-data:/data -v "$PWD/build/demo:/snapshot:ro" python:3.12-slim \
     sh -c 'cp /snapshot/incidentiq.demo.sqlite /data/incidentiq.sqlite && chown 10001 /data/incidentiq.sqlite && chmod 600 /data/incidentiq.sqlite'
   ```
5. Start: `docker compose up -d --build`. Both services have `restart: unless-stopped`. The backend image has a health check (`/health`, every 30 s); the frontend has none (see TODO).
6. Install Caddy on the host from the official package repository, put the Caddyfile below in `/etc/caddy/Caddyfile`, run `sudo systemctl enable --now caddy`, then `sudo caddy validate --config /etc/caddy/Caddyfile`.

### Caddyfile example (placeholder domain `demo.example.com`; not tested)
```caddyfile
demo.example.com {
	encode zstd gzip

	# Same-origin only. Read-only API: everything under /api/ except GET and HEAD is refused here, before Next.js.
	@api_writes {
		path /api/*
		not method GET HEAD
	}
	respond @api_writes "This IncidentIQ instance is a read-only demo." 403

	# Whole-site method guard: this site serves pages and the API with GET/HEAD only.
	@non_read {
		not method GET HEAD
	}
	respond @non_read "Method not allowed" 405

	request_body {
		max_size 1MB
	}

	header {
		# Raise max-age only after the HTTPS checks below pass. No "preload".
		Strict-Transport-Security "max-age=300"
		-Server
		X-Content-Type-Options "nosniff"
		# Next.js already sets X-Frame-Options, Referrer-Policy, Permissions-Policy and a minimal CSP (frontend/next.config.ts).
	}

	# Per-IP rate limit: stock Caddy has no rate-limit module. Build Caddy with a third-party plugin (for example
	# github.com/mholt/caddy-ratelimit via xcaddy) and add its block here, about 60 requests per minute per client IP.
	# Check the plugin's README for the current syntax; none is written here because it was not tested.
	# Alternative without a custom build: the nginx `limit_req` snippet above, or a firewall rate rule.

	reverse_proxy 127.0.0.1:3000 {
		health_uri /health
		health_interval 30s
	}
}
```
- The 1 MiB limit (Requirement 17) is applied by Caddy. Because write methods are already refused, it is a second layer. The backend has its own 3 MiB limit (`bodylimit.py`), unchanged.
- The backend is never named in the Caddyfile and has no published port.
- The first request for the domain makes Caddy obtain a certificate (Let's Encrypt, or ZeroSSL as fallback) over HTTP-01, which needs ports 80 and 443 reachable from the internet and the DNS record already resolving to the host.

### DNS
1. Owner chooses and pays for a domain or a subdomain (not done). Replace `demo.example.com` everywhere.
2. Create an `A` record (and an `AAAA` record if the host has IPv6) for the demo name pointing at the host. Use a short TTL (300 s) while testing.
3. Confirm with `dig +short demo.example.com` before starting Caddy, so it does not hit certificate rate limits with failed attempts.

### Firewall
- Allow inbound 80/tcp (certificate challenge and redirect to HTTPS), 443/tcp and, if HTTP/3 is wanted, 443/udp. Allow SSH only from the operator's address. Deny everything else, for example with `ufw default deny incoming`, `ufw allow 80/tcp`, `ufw allow 443/tcp`.
- Docker can publish ports around `ufw`. The compose file binds the frontend to `127.0.0.1` and publishes nothing for the backend, so confirm with `ss -ltnp` that only Caddy listens on a public address, and that nothing listens publicly on 3000 or 8000.

### Persistence and restart
- Data lives in the named volume `incidentiq-data`, which survives `docker compose restart` and `docker compose down` (it is deleted by `docker compose down -v`). The volume holds a copy of the snapshot, so losing it loses nothing that the snapshot file does not have.
- Containers use `restart: unless-stopped`. Enable Docker and Caddy at boot: `sudo systemctl enable docker caddy`.
- Reboot test (to be run, not yet run): reboot the host, then repeat the verification below and confirm the same incidents, runs, evaluations and scores.

### Verification after any deployment (read-only checks of Requirement 14; none run yet)
```bash
D=demo.example.com
curl -sI https://$D/ | grep -i -E '^(HTTP|strict-transport-security|x-content-type-options|x-frame-options)'   # 200 plus the headers
curl -sI http://$D/ | head -n 3                                           # redirect to https
curl -s https://$D/health                                                 # expect "read_only": true and ai_investigator_available false
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://$D/api/incidents -d '{}'          # expect 403
curl -s -o /dev/null -w '%{http_code}\n' -X DELETE https://$D/api/incidents/sample_checkout  # expect 403
curl -s https://$D/api/incidents | python3 -m json.tool | grep -c '"hold_'                 # expect 0 held-out incidents (see TODO)
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/api/incidents -X POST -d '{}'  # on the host, bypassing Caddy: expect 403 from the Next.js proxy
docker compose exec backend env | cut -d= -f1 | grep -i -E 'MODEL|KEY|TOKEN|SECRET|PASSWORD' || echo "no credential variable names"
docker compose exec backend sh -c 'wc -c < /run/secrets/incidentiq.env'    # expect 0
ss -ltnp | grep -E ':(80|443|3000|8000)\b'                                 # only Caddy is public
```
Then open the site in a browser, load the incident list, open a saved run and confirm its model id is shown with no model variables set. Record the results with commands, dates and the commit in `docs/KIRO_BUILD_LOG.md` (Task 13.9 requires this only if the owner approves and a deployment is made).

### Rollback
1. Stop serving: `sudo systemctl stop caddy` (or remove the DNS record). This is enough to take the demo offline.
2. `docker compose down` (add `-v` only to delete the data volume; the snapshot file on the host is unaffected).
3. To go back to a previous snapshot: stop the stack, repeat step 4 of the operator steps with the older file, start again.
4. To return to local-only use: remove the `.env` file and run `docker compose up -d` as in "Running the demo stack locally".

### Costs and approvals
- Needs owner approval before any step that creates cost or exposure: a host (virtual machine or similar, usually a recurring monthly fee), a domain (usually a yearly fee), DNS changes, and opening ports. Caddy and the certificate authorities listed are free of charge. Any inference cost is zero by design, because the demo has no model credential.
- **No cost has been incurred, no resource was created and no approval was requested.**

### TODO (not applied): compose and code changes this plan needs
These were intentionally not made (Task 8 and code changes are deferred; `docker-compose.yml`, the Dockerfiles and secret permissions were not touched).
1. **Read-only snapshot at start-up.** Add a public-demo branch to `lifespan` and `initialize()` that skips the `journal_mode = WAL` pragma, migrations, `recover_*` and seeding when `INCIDENTIQ_PUBLIC_DEMO` is on (and opens the database with `mode=ro` in that mode). Then mount the snapshot `:ro` (for example `./build/demo/incidentiq.demo.sqlite:/data/incidentiq.sqlite:ro`) and drop the manual copy step. Needs tests.
2. **Held-out seeding.** Make `seed_controlled_cases()` skip manifests with `split: heldout` (or skip seeding entirely in public-demo mode). Needs a test that a start-up on the snapshot does not create `hold_*` incidents.
3. **Labels in the image.** Decide whether the backend image should contain `datasets/controlled/` at all in a public build, because it carries evaluator-only labels (a separate image or a build argument).
4. **Compose default.** `INCIDENTIQ_PUBLIC_DEMO` defaults to `off`. For a public stack add a `public-demo` profile or a second override file that defaults it to `on` for both services, and declares the snapshot mount.
5. **Frontend health check** (`HEALTHCHECK` in `frontend/Dockerfile` or `healthcheck:` in compose), so `restart: unless-stopped` plus a dependent proxy can react to a hung Next.js process.
6. **Optional: Caddy as a compose service** on the `internal` network, publishing only 80 and 443, if the operator prefers a single `docker compose up`. Not needed for the host-installed variant above.
7. **Pin base images by digest** and re-run `npm audit --omit=dev` and `pip-audit -r backend/requirements.txt`.
8. **Secrets file permission** (Task 8, deferred): not relevant while the secrets file is empty, but required before any credentialed deployment.
