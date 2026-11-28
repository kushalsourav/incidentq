# Real-model verification runbook (local, development only)

Purpose: run the four controlled cases and the v1 vs v2 benchmark with a real model, which has not been done yet. Everything below uses endpoints that exist in `backend/app/main.py`, `api_investigations.py` and `api_improvement.py`. The API is unauthenticated: run it on localhost only.

Do not paste results into any document unless you ran the command. Stub-provider (`protocol-stub`) results show mechanics only.

## 1. Configure `backend/.env`

```bash
cd backend
cp .env.example .env        # skip if .env already exists
chmod 600 .env
```

Edit `.env` (placeholders; put the real values only in this git-ignored file):

```
INCIDENTIQ_MODEL_PROVIDER=openai_compatible
INCIDENTIQ_MODEL_ID=<model-id>
INCIDENTIQ_MODEL_API_KEY=<api-key>
INCIDENTIQ_MODEL_BASE_URL=<https://your-openai-compatible-endpoint/v1>   # optional
```

For OpenRouter, use `INCIDENTIQ_MODEL_BASE_URL=https://openrouter.ai/api/v1` and a model id that supports tool calling (OpenRouter lists this per model as "tools" in its supported parameters). Optional attribution headers: `INCIDENTIQ_APP_TITLE` (default `IncidentIQ`, sent as `X-Title`) and `INCIDENTIQ_APP_URL` (sent as `HTTP-Referer`).

Never commit `.env`, never echo the key, never put it in the frontend or in `NEXT_PUBLIC_*`.

### 1a. Tool-calling probe (one cheap request pair, no incident data)

```bash
cd backend
.venv/bin/python -m app.model_probe      # exit 0 only if the model returned a valid tool call and then accepted the tool result
```

The JSON report lists the requested and served model ids, finish reasons, tokens, cost (when the provider reports it) and latency. If it fails, do not start investigations: fix the model choice or configuration first.

### OpenRouter behavior the adapter handles

- Errors raised during generation can arrive with HTTP 200 (top-level `error` or `choices[0].error`). They become failed runs with `provider_error`; only the provider error code is recorded, never the message body.
- The served model (response `model`) can differ from the requested id. Each `model_turn` step records `served_model`, `generation_id`, `finish_reason` and `cost` when the provider reports them. Check `served_model` in the steps before treating two benchmarks as the same model.
- Requests send `parallel_tool_calls: false`. If a model still returns several calls, only the first is executed and the step records `ignored_parallel_tool_calls`.

## 2. Start the backend

```bash
cd backend
source .venv/bin/activate
uvicorn app.main:app --port 8000          # no --reload: a reload during a run would interrupt it
```

In another shell:

```bash
export API=http://localhost:8000
curl -s $API/health                       # expect the model provider reported as configured
curl -s $API/api/agent-versions           # note active_version (expected v1) and that v2 is listed
curl -s $API/api/incidents                # sample_checkout and the ctrl_* incidents should be present
```

If `/health` says the provider is unavailable, or `POST .../investigations` returns 503, fix `.env` before continuing.

## 3. Fresh investigations on the four cases (active version)

Only one active run per incident is allowed (409 otherwise). Start one, poll until the state is terminal, then continue.

```bash
for INC in sample_checkout ctrl_insufficient ctrl_misleading ctrl_healthy; do
  RUN=$(curl -s -X POST $API/api/incidents/$INC/investigations | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])')
  echo "$INC $RUN"
  until curl -s $API/api/investigations/$RUN | python3 -c 'import sys,json;s=json.load(sys.stdin)["status"];print(s);sys.exit(0 if s not in("queued","running") else 1)'; do sleep 3; done
done
```

Inspect each run. Record run ids, model id, agent version/hash, errors and timings:

```bash
curl -s $API/api/investigations/<run_id>          # status, answer, citations, provider, model, version, hashes
curl -s $API/api/investigations/<run_id>/steps    # tool calls, results, timings, errors
curl -s $API/api/incidents/<incident_id>/investigations   # list, with latest_evaluation
```

## 4. Evaluate each run

```bash
curl -s -X POST $API/api/investigations/<run_id>/evaluations      # 201; run must be terminal (409 otherwise)
curl -s $API/api/investigations/<run_id>/evaluations
curl -s $API/api/evaluations/<evaluation_id>                      # includes ground truth (evaluator view only)
```

Record the evaluation ids, scores and failure categories. For the labeled cases, check whether an `insufficient_evidence` answer was produced where evidence is lacking and whether citations are real ids.

## 5. Benchmarks: v1, then v2 (one at a time)

A second start while one is running returns 409. Wait for `completed` before starting the next.

```bash
BM1=$(curl -s -X POST $API/api/benchmarks -H 'content-type: application/json' -d '{"agent_version":"v1"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])')
until curl -s $API/api/benchmarks/$BM1 | python3 -c 'import sys,json;s=json.load(sys.stdin)["status"];print(s);sys.exit(0 if s!="running" else 1)'; do sleep 10; done

BM2=$(curl -s -X POST $API/api/benchmarks -H 'content-type: application/json' -d '{"agent_version":"v2"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])')
until curl -s $API/api/benchmarks/$BM2 | python3 -c 'import sys,json;s=json.load(sys.stdin)["status"];print(s);sys.exit(0 if s!="running" else 1)'; do sleep 10; done

curl -s $API/api/benchmarks                                    # list
curl -s "$API/api/benchmarks/compare?baseline=$BM1&candidate=$BM2"
curl -s $API/api/regressions
```

Check that both benchmarks are `completed`, that no case is `skipped` or failed for infrastructure reasons (otherwise the comparison is partly incomparable), and that the provider is the real model, not `protocol-stub`.

## 6. Guarded activation attempt (ask the owner first)

```bash
curl -s -X POST $API/api/agent-versions/v2/activate -H 'content-type: application/json' \
  -d "{\"baseline_benchmark_id\":\"$BM1\",\"candidate_benchmark_id\":\"$BM2\",\"reason\":\"<why, based on the comparison>\"}"
curl -s $API/api/agent-versions
```

Expected: a 409 with `reasons` when the guard blocks (for example `regressions:N` or `no_improvement_needs_reason`). Do not use `"force": true` to get around a regression. If activation succeeds, `POST $API/api/agent-versions/rollback` is available to undo it.

## 7. Restart and determinism check

Stop the backend, start it again (step 2), then:

```bash
curl -s -X POST $API/api/investigations/<run_id>/evaluations      # re-evaluate the saved run
curl -s "$API/api/benchmarks/compare?baseline=$BM1&candidate=$BM2"
curl -s $API/api/agent-versions
```

The new evaluation of an unchanged saved run should give the same score and findings as before the restart, and the comparison and version history should be unchanged. Note: model outputs are not deterministic across fresh runs; only re-evaluation of saved runs is expected to be identical.

## 8. What to record in `docs/KIRO_BUILD_LOG.md`

Append an entry with the date and:

- The exact commands run and the model provider/id used (never the key or base URL credentials).
- Run ids, evaluation ids, benchmark ids, per-case scores and failure categories for both versions.
- The comparison summary (improved, regressed, unchanged) and any regressions, stated as observed.
- The activation attempt response, including guard reasons.
- Pre/post-restart evaluation equality result.
- Failures and errors (provider errors, timeouts, `uncited_diagnosis`, skipped cases), not only successes.
- What remains unverified.
