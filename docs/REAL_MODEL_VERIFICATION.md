# Real-model verification runbook (local, development only, $0 inference)

Purpose: run the controlled cases and the v1 vs v2 benchmark with a real model at zero inference cost. Everything below uses endpoints that exist in `backend/app/main.py`, `api_investigations.py`, `api_improvement.py` and `api_model.py`. The API is unauthenticated: run it on localhost only.

Do not paste results into any document unless you ran the command. Stub-provider (`protocol-stub`) results show mechanics only. Recorded real results are in `docs/KIRO_BUILD_LOG.md`.

## Model strategy: OpenRouter free models only

| Role | Model id | Checked on 2026-11-28 |
|---|---|---|
| Primary | `nvidia/nemotron-3.5-super-vl:free` | listed, all prices 0, `tools` supported, 1 endpoint (Nvidia) |
| Comparison (optional) | `nvidia/nemotron-3-ultra-550b-a55b:free` | listed, all prices 0, `tools` supported, 1 endpoint (Nvidia) |
| Comparison (optional) | `baidu/ernie-5.5-flash-preview:free` | listed, all prices 0, `tools` supported, 1 endpoint (Baidu) |

The free-only policy (`backend/app/investigator/model_policy.py`) is enforced at these points:

1. **Configuration** (no network): the base URL must be `https://openrouter.ai/api/v1` (loopback hosts are allowed for local test endpoints). The model id must be a single `vendor/model:free` variant. Paid ids, `openrouter/free`, `openrouter/auto` and any other `openrouter/*` router are rejected, because a router picks a different model per request and cannot give a fixed-model benchmark. An unknown `INCIDENTIQ_MODEL_POLICY` value fails closed.
2. **Catalog verification** (public API, no key sent): before a provider is built, the model must be listed in `GET /models`, every price field of the model and of each serving endpoint in `GET /models/{id}/endpoints` must be 0, and `tools` must be supported. Results are stored append-only in `model_verifications`. A passing record is reused for 24 hours (`INCIDENTIQ_MODEL_VERIFY_TTL_HOURS`), then refreshed. A failed verification means no provider. There is no fallback model.
3. **Request routing**: every request sends `provider.max_price` 0 (prompt, completion, request, image) and `allow_fallbacks: false`, and never a `models` fallback list. OpenRouter then refuses the request instead of routing it to a paid endpoint.
4. **Response checks**: a reported `usage.cost` above 0, or a served `model` other than the pinned one (a dated snapshot of the same id is accepted), raises `PolicyBreach`. The run fails with `policy_violation`, and a benchmark stops at that case.
5. **Data policy**: incidents from user uploads (`user-upload`) and live connectors (`live-cloudwatch`, `live-opensearch`) may hold customer or production data. They are refused with HTTP 403 and are never sent to a remote free endpoint. The runner checks again (`data_policy_blocked`), and monitoring auto-investigation skips them. Allowed sources: `controlled-synthetic` and `public-dataset` (PetShop CC-BY 4.0, Loghub research-use samples). Free endpoints may log prompts, so treat everything sent as public.

### Rate limits

OpenRouter's free variants allow 20 requests per minute. The daily cap is 50 requests on accounts that have bought less than 10 credits, and 1000 otherwise ([OpenRouter limits](https://openrouter.ai/docs/api/reference/limits)). The adapter handles these limits as follows:

- **Pacing:** requests to a `:free` model are spaced 3.2 s apart (`INCIDENTIQ_MODEL_MIN_INTERVAL_S`).
- **429 retries:** a 429 is retried at most 3 times (`INCIDENTIQ_MODEL_MAX_RETRIES`) within a 30 s wait budget per call (`INCIDENTIQ_MODEL_RETRY_MAX_WAIT_S`). The wait is `Retry-After` if present, otherwise `X-RateLimit-Reset`, otherwise exponential backoff with jitter. An exhausted daily limit (`X-RateLimit-Remaining: 0` with a distant reset) is not retried. The run fails with `rate_limited`, and a benchmark stops there.
- **Benchmark capacity:** before a benchmark starts, the backend reads `free_model_daily_requests` from `GET /key`, which does not count against the free-model limit. It refuses with HTTP 429 unless the remaining requests cover the worst case plus a reserve of 10 (`INCIDENTIQ_FREE_REQUEST_RESERVE`). The worst case is cases × the version's `max_steps`. The reserve exists because the counter was observed to lag behind requests just sent. If the counter cannot be read, the benchmark does not start.

## 1. Configure `backend/.env`

```bash
cd backend
cp .env.example .env        # skip if .env already exists
chmod 600 .env
```

Set the key (placeholder shown; put the real value only in this git-ignored file):

```
INCIDENTIQ_MODEL_PROVIDER=openai_compatible
INCIDENTIQ_MODEL_ID=nvidia/nemotron-3.5-super-vl:free
INCIDENTIQ_MODEL_API_KEY=<openrouter-key>
INCIDENTIQ_MODEL_BASE_URL=https://openrouter.ai/api/v1
```

Never commit `.env`, never echo the key, never put it in the frontend or in `NEXT_PUBLIC_*`.

## 2. Probe (2 free requests, no incident data)

```bash
cd backend
.venv/bin/python -m app.model_probe --capacity-only     # verification + daily counter, 0 completion requests
.venv/bin/python -m app.model_probe                     # tool call, tool result round trip, JSON answer parsed by the runner's parser
.venv/bin/python -m app.model_probe --model baidu/ernie-5.5-flash-preview:free   # a comparison model
```

The exit code is 0 only if every check passed. The report shows requested and served model, upstream provider, finish reasons, tokens, cost, retries, latency and the daily counter. It never shows the key, the key label or the base URL.

## 3. Start the backend

```bash
cd backend
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000     # no --reload: a reload during a run would interrupt it
```

```bash
export API=http://127.0.0.1:8000
curl -s $API/health                     # model.policy free_only, model.verified true
curl -s $API/api/model/status           # latest catalog verification and checks
```

## 4. Investigations, one case at a time

Start with one controlled case and check it before running the others:

```bash
python3 scripts/verify/investigate.py sample_checkout          # start, wait, evaluate, print the stored records
python3 scripts/verify/investigate.py ctrl_insufficient
python3 scripts/verify/investigate.py ctrl_misleading
python3 scripts/verify/investigate.py ctrl_healthy
python3 scripts/verify/investigate.py --run <run_id>           # re-print an existing run
```

Each run stores `provider` (`openrouter`), the exact `model_id`, `served_models`, `upstream_providers` and `cost_total`. Each model turn step stores the served model, generation id, finish reason, cost, retries and wait time. Each evaluation stores `provider` and `model_id`.

## 5. Benchmarks (only with enough daily capacity)

```bash
curl -s "$API/api/model/capacity?agent_versions=v1,v2"      # worst case, reserve, remaining, sufficient
```

Start a benchmark only when the capacity check passes for that version. On the 50-requests/day tier, the controlled suite needs v1 = 32 + 10 reserve and v2 = 40 + 10. Both fit only on separate UTC days, each starting with a full counter. On the 1000/day tier, both fit in one day. Use the same model id for both runs. The guard compares the served models and the dated endpoint snapshots, so a model change between the two days blocks promotion instead of passing silently. Run them one at a time:

```bash
curl -s -X POST $API/api/benchmarks -H 'content-type: application/json' -d '{"agent_version":"v1"}'
# wait for "completed" on GET /api/benchmarks/<id>, then
curl -s -X POST $API/api/benchmarks -H 'content-type: application/json' -d '{"agent_version":"v2"}'
curl -s "$API/api/benchmarks/compare?baseline=<v1_id>&candidate=<v2_id>"
```

An optional `"model_id"` pins a comparison model for both runs. It goes through the same policy and verification. Each benchmark records the verification id and the serving endpoint names, which carry the dated snapshot (for example `nvidia/nemotron-3.5-super-vl-20261015:free`).

The promotion guard blocks on any of these:

- `model_mismatch`: different requested ids.
- `router_model`: a router id.
- `served_model_mismatch`: more than one distinct served model across the two benchmarks.
- `model_snapshot_mismatch`: different endpoint snapshots.

It also keeps the existing reasons (`stub_benchmark`, `regressions:N`, `incomparable:N`, `no_improvement_needs_reason` and others).

## 6. Guarded activation attempt (ask the owner first)

```bash
curl -s -X POST $API/api/agent-versions/v2/activate -H 'content-type: application/json' \
  -d '{"baseline_benchmark_id":"<v1_id>","candidate_benchmark_id":"<v2_id>","reason":"<why, based on the comparison>"}'
```

Do not use `"force": true` to get around a regression. `POST $API/api/agent-versions/rollback` undoes an activation.

## 7. Restart and determinism check

Stop the backend, start it again, re-evaluate saved runs (`POST /api/investigations/<run_id>/evaluations`) and compare with the earlier evaluation: metrics, failures, score and `run_content_hash` must be identical. Model outputs are not deterministic across fresh runs, even at temperature 0, so only re-evaluation of saved runs is expected to match.

## 8. What to record in `docs/KIRO_BUILD_LOG.md`

- Date, model id, served model, endpoint snapshot, verification id (never the key).
- Run ids, evaluation ids, benchmark ids, per-case scores and failure categories.
- Requests used versus the daily counter, tokens, durations, retries, cost (expected 0).
- The comparison and the activation attempt response, including guard reasons.
- Failures and errors, not only successes, and what remains unverified.
