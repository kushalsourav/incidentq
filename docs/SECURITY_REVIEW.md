# Security review (pre-deployment)

Date: 2026-11-27. Reviewer: the `reliability-reviewer` custom Kiro agent (read-only; it read the code and tests and ran nothing), followed by fixes and tests written in the main Kiro session. **Nothing has been deployed.**

## Verdicts
| Target | Status |
|---|---|
| Local development (localhost only) | OK |
| **Public read-only demo** | **Ready once the checklist below is followed.** Both blockers from the review are fixed. Edge controls (TLS, rate limits) still have to be provided by whoever hosts it. |
| **Public writable deployment** | **Not ready.** There is no authentication, authorization or per-user isolation. |

## Findings and status
| # | Finding | Severity | Status |
|---|---|---|---|
| B1 | Read-only flag failed open (only the exact value `on` enabled it) | blocker | **Fixed.** Any value other than an explicit off enables it. `INCIDENTIQ_PUBLIC_DEMO=on` always forces it. Tests: `test_read_only_flag_fails_closed`, `test_public_demo_forces_read_only_and_disables_the_scheduler`. |
| B2 | Missing deployment and security docs; read-only enforced in one place only | blocker | **Fixed.** This document and `DEPLOYMENT.md` exist. The Next.js proxy now also refuses writes in read-only mode and caps declared body size (proxy tests). Verified in a container smoke test: upload returns 403 at the proxy, detection returns 403 at the backend. |
| M1 | Redaction missed quoted values, JSON key-named fields, compound names (`access_token`, `client_secret`), Authorization headers, URL userinfo, AWS key ids, JWTs and private keys | major | **Fixed.** Pattern-based redaction plus key-name redaction of structured attributes on every ingest path (JSON, JSONL, CSV, OTLP, connectors). Titles and service names are redacted too. 15 secret-shape tests, plus per-path tests. Regex redaction is still best effort. |
| M2 | No authN/authZ, quotas or tenancy | major | **Open.** Blocks any writable public deployment. Planned for M6 (OIDC behind the proxy; viewer, operator and admin roles; per-principal quotas). |
| M3 | Upload body parsed before the size check; deeply nested JSON returned 500 | major | **Fixed.** A pure-ASGI body limit (3 MiB default, `INCIDENTIQ_MAX_BODY_BYTES`) returns 413 before parsing, a second limit applies at the proxy, and nesting errors return 422. Tests: `test_body_limit_rejects_before_parsing`, `test_deeply_nested_json_is_rejected_not_a_500`. |
| M4a | OpenSearch `password_env` could name the model key | major | **Fixed.** It must start with `INCIDENTIQ_OPENSEARCH_`. |
| M4b | `verify_tls` could be turned off through the API | major | **Fixed.** Always on. |
| M4c | Wildcard indices, host-only allowlist (no port or resolved-IP check), no CloudWatch log-group allowlist | major | **Open.** Read-only demos must have no sources configured (checklist). |
| M5 | Expensive GETs (graph, timeseries) with no rate limit; unbounded `query` length | major | **Partly fixed.** `query` is now capped at 200 characters. Rate limiting is required at the ingress (checklist). |
| M6 | Cross-site "simple" POSTs to a local backend; no Host validation | major (local) | **Open.** Mitigations: the backend binds to localhost in development and is never published in compose. Planned: TrustedHost plus a required custom header. |
| M7 | Label-derived text (`expected`, "label expects …") in evaluation listings; held-out labels readable via the evaluation view | major | **Fixed.** Label details are stripped from every view that is not the explicit evaluation report. Held-out ground truth is withheld in read-only mode or with `INCIDENTIQ_HIDE_HELDOUT_LABELS=on`. Tests for both. |
| N1 | Scheduler could run on a read-only instance | minor | **Fixed.** |
| N2 | PATCH, HEAD and OPTIONS were not tested | minor | **Fixed** (tests). |
| N3 | Thin CSP, no HSTS | minor | **Open.** HSTS is set at the TLS terminator; a stricter CSP is planned. |
| N4 | Incident title passed to the model outside the untrusted envelope | minor | **Fixed.** Passed as quoted `untrusted_incident_title` JSON (test). |
| N5 | Container hardening | minor | **Partly fixed.** Non-root, read-only root filesystem, `cap_drop: ALL`, `no-new-privileges` and memory limits are in compose. Base images are still not pinned by digest. |
| N6 | Dependency audit | minor | `npm audit --omit=dev`: 0 vulnerabilities. `pip-audit -r backend/requirements.txt`: none known (2026-11-27). Requirements use ranges without a lock file (open). |
| N7 | `fetch_loghub.py` had no size or hash check | minor | Open. It records SHA-256 but does not compare against a known value. |

## Already in place before this review
- Investigator tools are read-only and scoped to one incident. Unknown tools and extra arguments are rejected. Tool output is wrapped as untrusted data. Citations must have been retrieved in the same run.
- Ground truth is evaluator-only. A canary test and import-boundary tests enforce this, and a PreToolUse hook blocks label access in investigator code.
- Credentials are read only from the backend environment or a git-ignored `.env`, and are never returned or logged. The source config stores no secrets.
- The proxy forwards GET and POST only, for `/api/*` and `/health` only. It strips cookies and authorization headers, follows no redirects, rejects path traversal and uses a 60 s timeout.
- The OpenSearch host allowlist is empty by default, which denies all hosts. HTTPS is required except for localhost.

## Public read-only demo checklist
1. Set `INCIDENTIQ_PUBLIC_DEMO=on` for **both** services. The backend `/health` must report `"read_only": true`.
2. Seed a fresh database with controlled synthetic cases only, plus any public datasets you choose to show. It must contain no uploads, no live sources and no live incidents.
3. Mount an **empty** secrets file: no model key and no cloud credentials. No IAM role should be attached to the host.
4. Put a reverse proxy in front with TLS, HSTS, GET/HEAD-only for `/api/*`, a 1 MiB body limit and per-IP rate limiting. See `DEPLOYMENT.md`.
5. Leave `INCIDENTIQ_OPENSEARCH_ALLOWED_HOSTS` empty.
6. Run `npm audit --omit=dev` and `pip-audit` again on the build day.
