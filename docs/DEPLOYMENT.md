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

## Verified on 2026-12-01: snapshot builder and the public-demo stack (local machine only, not deployed)
Run on the development machine with Docker Compose v2.32.4, backend stopped, nothing published beyond `127.0.0.1`.
- **Snapshot builder: ran.** First run failed closed: the secret scan flagged one saved step error ("Final answer cut off by the output limit (finish_reason=length, max_output_tokens=2000)") because `tokens=2000)` looked like `token=<value>`. It was a false positive (no secret in the row). The pattern in `scripts/demo/build_snapshot.py` now treats `)` as the end of a value. The second run wrote `build/demo/incidentiq.demo.sqlite` (24 incidents, 35 runs, 40 evaluations, 6 benchmarks; 53 incidents and 5 benchmarks excluded). Held-out cases and benchmarks are excluded by default; add `--include-heldout` only if you decide a public visitor may see them.
- **`docker compose ... config`: valid. `up -d --build`: both images built, both containers `healthy`.**
- **Checks that passed against `http://127.0.0.1:3300` (`INCIDENTIQ_WEB_PORT=3300`):** `/health` reported `read_only: true` and "Read-only demo instance"; `GET /api/incidents` returned the 24 snapshot incidents; `POST /api/incidents/sample_checkout/detections` and `POST /api/datasets/petshop/import` both returned 403; the backend port was unreachable from the host; writing to the backend root file system failed ("Read-only file system"); after recreating the backend container the 24 incidents were still there (the volume kept the database).
- **Found and fixed while doing this:** the demo image had no PetShop component graphs, so real cases lost the "How the components connect" drawing. The four unmodified `graph.csv` files (CC-BY-4.0, no metrics, no labels) are now committed under `datasets/public/petshop_graphs/`, copied into the backend image, and used when `datasets/external` is absent.
- **Not verified:** a first start on a different machine, ARM images, TLS, a domain, and everything in the walkthrough below that happens on the host.

## Free host walkthrough: Oracle Cloud Always Free VM + DuckDNS + Caddy (NOT run; nothing is deployed)
Why this host: the stack is two containers on a private network, so it needs a small VM, not a single-container platform. Oracle's Always Free tier offers an Ampere A1 VM (up to 4 OCPU and 24 GB) at no charge, and DuckDNS gives a free subdomain. Neither needs a payment card for the resources below, but Oracle asks for one to verify the account. Check both providers' current terms before you rely on this. Nothing in this section has been run.
1. **Build the snapshot on your machine** (backend stopped):
   ```bash
   python3 scripts/demo/build_snapshot.py --source backend/data/incidentiq.sqlite --out build/demo/incidentiq.demo.sqlite
   sha256sum build/demo/incidentiq.demo.sqlite    # must equal "snapshot.sha256" in build/demo/incidentiq.demo.manifest.json
   ```
2. **Create the VM.** Oracle Cloud console, Compute, Create instance: image Ubuntu 22.04, shape VM.Standard.A1.Flex (2 OCPU, 12 GB is plenty), add your SSH public key. In the VCN security list add ingress rules for TCP 80 and 443 from `0.0.0.0/0`. Keep 22 limited to your own IP.
3. **Open the host firewall** (Oracle's Ubuntu image ships restrictive iptables rules):
   ```bash
   ssh ubuntu@<vm-ip>
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   ```
4. **Free domain.** At duckdns.org create a subdomain, for example `incidentiq-demo`, and point it at `<vm-ip>`. The site will be `https://incidentiq-demo.duckdns.org`.
5. **Install Docker and Caddy** on the VM: Docker from the official apt repository (`docker-ce`, `docker-compose-plugin`), Caddy from the official Caddy apt repository. Confirm `docker compose version` is v2.24 or newer.
6. **Copy only what the stack needs** (from your machine). Do not copy `backend/data`, any `.env`, `node_modules` or `datasets/external`:
   ```bash
   rsync -av --exclude node_modules --exclude .next --exclude .venv --exclude backend/data --exclude 'backend/.env*' --exclude datasets/external --exclude .git \
     ./ ubuntu@<vm-ip>:~/incidentiq/
   rsync -av build/demo/ ubuntu@<vm-ip>:~/incidentiq/build/demo/
   ```
7. **Start the stack** (the first build takes several minutes on a small VM):
   ```bash
   cd ~/incidentiq
   INCIDENTIQ_WEB_PORT=3000 docker compose -p incidentiq-demo -f docker-compose.yml -f docker-compose.public-demo.yml up -d --build
   docker compose -p incidentiq-demo -f docker-compose.yml -f docker-compose.public-demo.yml ps     # both "healthy"
   curl -s http://127.0.0.1:3000/health                                                              # "read_only": true
   ```
8. **Caddy.** Put the Caddyfile from "Caddyfile example" below in `/etc/caddy/Caddyfile` with your DuckDNS name in place of `demo.example.com`, then `sudo systemctl enable --now caddy`. Caddy requests the certificate by itself on the first visit.
9. **Check from your laptop:** open the site; `curl -s -X POST https://<name>.duckdns.org/api/incidents/sample_checkout/detections -o /dev/null -w "%{http_code}\n"` must print 403; the top bar must read "Read-only demo".
10. **Update later:** rebuild the snapshot, `rsync` it, then `docker compose -p incidentiq-demo ... down -v` and `up -d --build` (the snapshot is copied only into an empty volume). **Roll back:** `down -v`, put the previous snapshot back, `up -d`.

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
3. The items still open under "TODO" below. The compose override and the start-up changes were written on 2026-11-30 and have not been run.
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
- **Written, not run (2026-11-30):** `docker-compose.public-demo.yml` is an override of `docker-compose.yml` (a second file, not a profile). Use it as `docker compose -p incidentiq-demo -f docker-compose.yml -f docker-compose.public-demo.yml ...`. It sets `INCIDENTIQ_PUBLIC_DEMO=on` and `INCIDENTIQ_READ_ONLY=on` on both services as fixed values, `INCIDENTIQ_SCHEDULER=off`, removes the credentials secret (no `backend/.env.compose` needed, no `env_file`, no model variable), seeds the data volume from the snapshot on the first start only, adds health checks, makes the frontend wait for a healthy backend and keeps the restart policy. The default `docker-compose.yml` is unchanged.

### What is applied and what is not (written 2026-11-30, none of it run)
Applied in code (by reading and writing code only; no test, container or model was run):
- **Held-out cases are not seeded in public-demo mode.** `seed_controlled_cases()` in `backend/app/cases.py` skips manifests with `split: heldout` when `INCIDENTIQ_PUBLIC_DEMO` or `INCIDENTIQ_READ_ONLY` makes the backend read-only. `INCIDENTIQ_SEED_HELDOUT=off` (also `0`, `false`, `no`) does the same outside that mode; `on` cannot turn seeding back on in read-only mode. Without any of these, all nine controlled cases are still seeded. The benchmark case selection (`labeled_incidents`) already intersects manifest ids with the incidents in the database, so absent held-out incidents are skipped, not an error. Tests were written in `backend/tests/test_heldout_cases.py`, not run.
- **The snapshot reaches the data volume without a manual step.** `docker-compose.public-demo.yml` bind-mounts the host snapshot read-only at `/snapshot/incidentiq.demo.sqlite` (host path from `INCIDENTIQ_DEMO_SNAPSHOT`, default `./build/demo/incidentiq.demo.sqlite`; the mount fails instead of creating a directory when the file is missing). `backend/demo_entrypoint.sh` copies it to `/data/incidentiq.sqlite` only when the volume has no database yet, then starts uvicorn. A restart keeps the database in the volume. It refuses to start with neither a database nor a valid SQLite snapshot, so the demo never starts empty. Tests in `backend/tests/test_public_demo_compose.py`, not run.
- **Health checks and start order.** Both services have a health check; the frontend `depends_on` the backend with `service_healthy`. The frontend check is `GET /health` through the Next.js proxy.
- **Write controls in the UI** are disabled when `/health` says `read_only: true` (`frontend/src/components/readOnly.tsx`). The server still answers 403 whatever the UI shows.
Still true, by reading the code:
- The database in the volume is a **writable copy**, not a read-only mount. `app/store.py` `initialize()` runs `PRAGMA journal_mode = WAL` and `CREATE TABLE IF NOT EXISTS`, and `lifespan` in `app/main.py` calls `recover_interrupted()` and `recover_benchmarks()`. These need a writable data volume, which the volume is. The snapshot is in rollback-journal mode, so the copy is switched to WAL and `-wal` and `-shm` files appear next to it. The code change that would allow a true `:ro` mount (skip pragma, migrations and recovery in public-demo mode, open with `mode=ro`) is **not made** (TODO 1). **Do not describe the result as "mounted read-only".**
- The backend image still copies `datasets/controlled/` (manifests with evaluator-only labels) into its filesystem (TODO 3). The backend is not published.
- If the volume already holds a database (for example from a local run of the base compose file), the snapshot is not copied. Use a dedicated project name (`-p incidentiq-demo`) so the volume is new.
### Steps for the operator (all unverified, each needs owner approval first)
1. Build the snapshot on a trusted machine with the backend stopped: `python scripts/demo/build_snapshot.py --source backend/data/incidentiq.sqlite --out build/demo/incidentiq.demo.sqlite`. Check `sha256sum` against the manifest. Do not commit `build/`.
2. Copy `docker-compose.yml`, `backend/`, `frontend/`, `datasets/controlled/` and `build/demo/incidentiq.demo.sqlite` to the host (not `backend/data`, not any `.env`).
3. Nothing to create for secrets: the override removes the secrets file. Optional `.env` for the port and the snapshot path (no model or connector variables):
   ```bash
   printf 'INCIDENTIQ_WEB_PORT=3000\n' > .env
   ```
4. Start (the data volume is created and filled from the snapshot on the first start):
   ```bash
   docker compose -p incidentiq-demo -f docker-compose.yml -f docker-compose.public-demo.yml up -d --build
   docker compose -p incidentiq-demo -f docker-compose.yml -f docker-compose.public-demo.yml ps     # both "healthy" after about a minute
   ```
5. Both services have `restart: unless-stopped` and a health check. See "Exact commands for the owner" below for the checks.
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
- Data lives in the named volume `incidentiq-data` (prefixed by the project name, `incidentiq-demo_incidentiq-data` with `-p incidentiq-demo`), which survives `docker compose restart` and `docker compose down` (it is deleted by `docker compose down -v`). The volume holds a copy of the snapshot (copied only on the first start), so losing it loses nothing that the snapshot file does not have.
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
curl -s https://$D/api/incidents | python3 -m json.tool | grep -c '"hold_'                 # expect 0 held-out incidents
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/api/incidents -X POST -d '{}'  # on the host, bypassing Caddy: expect 403 from the Next.js proxy
docker compose exec backend env | cut -d= -f1 | grep -i -E 'MODEL|KEY|TOKEN|SECRET|PASSWORD' || echo "no credential variable names"
docker compose exec backend sh -c 'wc -c < /run/secrets/incidentiq.env'    # expect 0
ss -ltnp | grep -E ':(80|443|3000|8000)\b'                                 # only Caddy is public
```
Then open the site in a browser, load the incident list, open a saved run and confirm its model id is shown with no model variables set. Record the results with commands, dates and the commit in `docs/KIRO_BUILD_LOG.md` (Task 13.9 requires this only if the owner approves and a deployment is made).

### Rollback
1. Stop serving: `sudo systemctl stop caddy` (or remove the DNS record). This is enough to take the demo offline.
2. `docker compose -p incidentiq-demo -f docker-compose.yml -f docker-compose.public-demo.yml down` (add `-v` only to delete the data volume; the snapshot file on the host is unaffected).
3. To go back to a previous snapshot: `docker compose -p incidentiq-demo -f docker-compose.yml -f docker-compose.public-demo.yml down -v` (this deletes the demo volume), point `INCIDENTIQ_DEMO_SNAPSHOT` at the older file and start again.
4. To return to local-only use: remove the `.env` file and run `docker compose up -d` as in "Running the demo stack locally".

### Costs and approvals
- Needs owner approval before any step that creates cost or exposure: a host (virtual machine or similar, usually a recurring monthly fee), a domain (usually a yearly fee), DNS changes, and opening ports. Caddy and the certificate authorities listed are free of charge. Any inference cost is zero by design, because the demo has no model credential.
- **No cost has been incurred, no resource was created and no approval was requested.**

### Exact commands for the owner (none has been run; run them only with approval)
Local checks of the compose stack (Task 13.8 verification). `C` is shorthand for the compose command with the override:
```bash
C="docker compose -p incidentiq-demo -f docker-compose.yml -f docker-compose.public-demo.yml"
# 1. Build the snapshot (backend stopped; the source is never written)
python scripts/demo/build_snapshot.py --source backend/data/incidentiq.sqlite --out build/demo/incidentiq.demo.sqlite
sha256sum build/demo/incidentiq.demo.sqlite          # compare with "snapshot.sha256" in build/demo/incidentiq.demo.manifest.json
# 2. Validate and start
docker compose version                               # the override needs v2.24 or newer for the !reset and !override tags
$C config > /dev/null && echo config-ok
$C up -d --build
$C ps                                                # backend and frontend: healthy
# 3. Read-only checks
curl -s http://127.0.0.1:3000/health                 # expect "read_only": true and "ai_investigator_available": false
curl -s http://127.0.0.1:3000/api/incidents | python3 -m json.tool | grep -c '"hold_'      # expect 0
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:3000/api/incidents/sample_checkout/detections    # expect 403 (the proxy)
$C exec backend python -c "import urllib.request as u,urllib.error as e
r=u.Request('http://127.0.0.1:8000/api/incidents/sample_checkout/detections',method='POST')
try: u.urlopen(r)
except e.HTTPError as x: print(x.code)"             # expect 403 (the backend itself)
$C exec backend env | cut -d= -f1 | grep -i -E 'MODEL|KEY|TOKEN|SECRET|PASSWORD' || echo "no credential variable names"
$C exec backend ls /run/secrets 2>&1 | head -n 2      # expect no incidentiq.env
ss -ltnp | grep -E ':(3000|8000)\b'                   # only 127.0.0.1:3000; nothing on 8000
# 4. Restart and persistence: same incidents, runs, evaluations and scores before and after
curl -s http://127.0.0.1:3000/api/incidents > /tmp/before.json
$C restart
$C ps
curl -s http://127.0.0.1:3000/api/incidents > /tmp/after.json && diff /tmp/before.json /tmp/after.json && echo same
$C logs backend | grep demo-init                      # first start: "copied the demo snapshot"; after a restart: "keeping it"
$C down && $C up -d                                   # a full down/up keeps the volume
$C logs backend | grep demo-init | tail -n 1          # "keeping it"
# 5. Cleanup (deletes the demo volume and images built for it; the snapshot file on the host is kept)
$C down -v --rmi local
rm -f /tmp/before.json /tmp/after.json
```
If `$C config` fails on `!reset` or `!override`, upgrade Docker Compose; do not edit the base file.
### TODO and status of the compose and code changes this plan needs
Status on 2026-11-30: items marked **applied (not run)** were written under "write code only" and have never been built or started.
1. **Read-only snapshot at start-up (open).** A true `:ro` mount needs a public-demo branch in `lifespan` and `initialize()` that skips the WAL pragma, migrations, `recover_*` and seeding and opens the database with `mode=ro`. Not made. The override copies the snapshot into a writable volume instead.
2. **Held-out seeding: applied (not run).** `seed_controlled_cases()` skips `split: heldout` manifests in read-only mode and with `INCIDENTIQ_SEED_HELDOUT=off`. Tests written, not run.
3. **Labels in the image (open).** Decide whether the backend image should contain `datasets/controlled/` at all in a public build, because it carries evaluator-only labels (a separate image or a build argument).
4. **Compose default / public-demo variant: applied (not run).** `docker-compose.public-demo.yml` (a second file, not a profile) turns public-demo mode on for both services, removes the secret, copies the snapshot into the volume on the first start and declares the snapshot mount. The default file is unchanged.
5. **Frontend health check: applied (not run)** in the override (`GET /health` through the proxy). The base file and `frontend/Dockerfile` still have none.
6. **Optional: Caddy as a compose service (open, optional)** on the `internal` network, publishing only 80 and 443. Not needed for the host-installed variant above.
7. **Pin base images by digest (open, Task 13.7)** and re-run `npm audit --omit=dev` and `pip-audit -r backend/requirements.txt`.
8. **Secrets file permission (Task 8, deferred).** Not relevant while there is no secret; required before any credentialed deployment. Container user ids were not changed.
9. **Write controls disabled in the UI: applied (not run).** Server-side 403 and the proxy refusal are unchanged.

## Judge mode, keep-alive and fallback models (written and tested locally, not deployed)

Code and tests exist for a public instance where judges can start live runs. Nothing has been deployed, and no Render, Vercel or key was touched.

- **Judge mode** (`INCIDENTIQ_JUDGE_MODE=on`, `INCIDENTIQ_JUDGE_CODE`): reading stays open; every request that is not GET, HEAD or OPTIONS needs the `X-Judge-Code` header (checked with `hmac.compare_digest`, in `backend/app/judge.py`). Daily limits shared by all judges: `INCIDENTIQ_JUDGE_LOOPS_PER_DAY` (8) and `INCIDENTIQ_JUDGE_INVESTIGATIONS_PER_DAY` (40), and `INCIDENTIQ_JUDGE_SHIFTS_PER_DAY` (3; a shift is several incidents plus one learning round). Each session starts with `INCIDENTIQ_JUDGE_CHAMPION` (v4) as the active investigator; a benchmark counts as a loop. Counts are in memory and restart with the server. Every start replaces the database with a copy of `INCIDENTIQ_DEMO_SNAPSHOT_FILE`; the server refuses to start without it, and refuses any path inside `backend/data`. The scheduler is off and held-out cases are not seeded. This is a shared secret in front of a demo, not user accounts.
- **Keep-alive** (`backend/app/keepalive.py`): `GET /ping` answers `{"ok": true}` with no database, model or login. The backend calls `<public https address>/ping` every 5 to 10 minutes (plus or minus 20 s) when `RENDER_EXTERNAL_URL` or `INCIDENTIQ_KEEPALIVE_URL` is a public https address; it is off on a local machine and with `INCIDENTIQ_KEEPALIVE=off`. The web app also pings on page load (showing "Waking the server…" after 3 s) and every 5 minutes while the tab is visible.
- **Models**: Automatic tries Gemini key 1, key 2 (up to 4) first, through Google's OpenAI-compatible endpoint, only when `INCIDENTIQ_GOOGLE_FREE_TIER_ACK=yes`. OpenRouter takes over after the last Gemini key. A call moves on only after 429/503 or when a key's local budget is used up; a key that got a 429 rests until its Retry-After time (60 s for a per-minute limit, midnight Pacific time for a daily one). Gemini thought signatures are kept and sent back unchanged. Benchmarks never fail over. Once Gemini keys are added, the run screens show a model picker (`GET /api/models`): Automatic, OpenRouter alone, or Gemini alone; the choice travels as `model` on investigation and live-run requests and is refused with a plain 503 when unusable. Gemini answers are always labelled "Different model from the benchmarks". **Not verified against a real Gemini or OpenRouter key.** The tests use scripted HTTP replies in the documented shapes.
- **Which snapshot**: a judge-mode server needs `python3 scripts/demo/build_snapshot.py --judge` (it keeps the held-out PetShop issues and controlled cases, because live replay streams only unseen cases and the featured case is one). The read-only public demo is built without `--judge`. At start-up judge mode logs how many unseen cases each dataset can replay and refuses to start when PetShop has none (`INCIDENTIQ_JUDGE_REQUIRE_PETSHOP=off` skips this for local trials).
- **Open before the first deploy**: the demo snapshot is git-ignored and `.dockerignore` excludes `*.sqlite`, so it has to be put into the image by the chosen build route (see `render.yaml`). Google counts free-tier limits per project, so keys from one project share one quota.

## Sample incidents and the demo snapshot
A live replay does not start the investigator the moment the alert pages. It keeps streaming until `INCIDENTIQ_INVESTIGATE_AFTER_MINUTES` (default 10) minutes of data after the alert have arrived, or the incident's data ends, as an on-call engineer would wait. `INCIDENTIQ_SEED_ALL_CASES=on` (tests and development) seeds every controlled example case at start-up; a normal start seeds only the ten of the catalog. `python3 scripts/demo/prune_database.py --apply` removes every incident that is not in the catalog (or a live copy of one) from the database in place.
IncidentIQ ships exactly ten incidents from four public sources (`backend/app/catalog.py`): three from Amazon PetShop, two from RCAEval (CC BY 4.0), one from LogHub (real OpenSSH logs, no answer key) and four example cases. Six of them are samples a visitor can run on the Investigate page. Nothing else from those datasets is listed in the product; the other PetShop incidents stay in the database only for the benchmarks.
Before building the judge snapshot:
1. `python3 scripts/datasets/fetch_rcaeval.py` (downloads RE1.zip and RE3.zip from Zenodo record 14504481, checks their size and MD5 against the record, extracts only the two cases listed in `scripts/datasets/rcaeval_cases.json`, then deletes the two zip files (about 900 MB); `--keep-zips` keeps them), then `POST /api/datasets/rcaeval/import`. The import also records each system's published architecture (Online Boutique, Sock Shop, Train Ticket) as the component graph; `scripts/datasets/architectures.json` holds it with the source repositories and commits it was read from (`scripts/datasets/extract_architectures.py` rebuilds it). Importing again adds missing edges to an incident that is already stored and changes nothing else.
2. `python3 scripts/datasets/fetch_loghub.py --systems OpenSSH`, then `POST /api/datasets/loghub/import` with `{"systems": ["OpenSSH"]}`.
3. Run the six samples once, and the practice and unseen test sets once, with the version in use (v4), so every incident has a saved run for the "recording" shown when today's free requests are used up.
4. `python3 scripts/demo/build_snapshot.py --judge` (it keeps only the catalog incidents; `--catalog-only` does the same without judge mode). Stop the backend before copying or zipping the database.
The labels of the public datasets are read from `datasets/external/*/manifests/`, which are not committed: the deployed image needs them (`INCIDENTIQ_BENCHMARK_DIR`) for the referee, and they stay hidden from every API response in judge mode.
Old routes (`/case`, `/cases`, `/live`, `/lab`, `/benchmarks`, `/detection`, `/xray`, ...) are redirects in `frontend/next.config.ts`, not route folders.
