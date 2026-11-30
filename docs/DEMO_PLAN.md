# Demo script (at most 2:50): X-Ray progression

**Status: DRAFT — v3 and Kiro-verification parts pending**

Task 15.5. The recording has **not** been made and **no rehearsal has happened**. The timing in section 5 is arithmetic on the script text (words ÷ 150 wpm), not a measurement.

Open placeholders:
- **[PENDING v3 RESULTS]** optional beat V3 (needs the Task 19.2 report).
- **[PENDING 15.1]** MCP is not claimed anywhere in the narration until Task 15.1 is done. Hooks and custom agents are not claimed as verified inside Kiro until Tasks 15.2 and 15.3 are done.
- **[PENDING 15.4]** link to `docs/KIRO_USAGE.md`, once it exists.
- Facts not yet confirmed on screen: the contents of the Detection page (B1 narrates only the incident title and the event count), and the exact environment variable that selects the database file (section 1).

Progression required by the owner: Incident detected → Evidence X-Ray → Select suspicious evidence → Inspect original records → Review AI investigation → Inspect independent evaluation → Show Kiro improvement workflow, then one short closing beat on the reproducible version comparison.

## 1. Pre-recording checklist

Everything runs locally from a **disposable copy** of the database. Nothing is deployed, no model is called, and no live CloudWatch or OpenSearch is used.

1. Record the canonical database hash before and after. It must stay `24ec766860e41bf0ca06cb9aeec0ba009a62696e67f9f53e5b160470f634caaa`.
   ```bash
   sha256sum backend/data/incidentiq.sqlite
   ```
2. Make the copy with the SQLite backup API (reads the canonical file, writes only to `/tmp`):
   ```bash
   mkdir -p /tmp/iq_demo && python3 - <<'PY'
   import sqlite3
   src = sqlite3.connect("file:backend/data/incidentiq.sqlite?mode=ro", uri=True)
   dst = sqlite3.connect("/tmp/iq_demo/incidentiq.sqlite")
   src.backup(dst); dst.close(); src.close()
   PY
   ```
3. Start the backend on the copy. `INCIDENTIQ_ENV_FILE` points to a file that does not exist, so no model key is loaded. **[VERIFY: the variable that selects the database file, and the start module, in `backend/app/`; not checked when this plan was written.]**
   ```bash
   cd backend
   INCIDENTIQ_PUBLIC_DEMO=on INCIDENTIQ_SCHEDULER=off \
   INCIDENTIQ_ENV_FILE=/nonexistent/iq.env \
   <DATABASE_PATH_VARIABLE>=/tmp/iq_demo/incidentiq.sqlite \
   .venv/bin/python -m uvicorn app.main:app --port 8000
   ```
4. Start the frontend against that backend (server-side variable only, never `NEXT_PUBLIC_`):
   ```bash
   cd frontend
   INCIDENTIQ_PUBLIC_DEMO=on INCIDENTIQ_API_URL=http://127.0.0.1:8000 npm run build
   INCIDENTIQ_PUBLIC_DEMO=on INCIDENTIQ_API_URL=http://127.0.0.1:8000 npm run start
   ```
5. Browser window **1440×900**. Hide the address bar (app or kiosk mode) or crop it: the route `/xray/ctrl_healthy` and similar ids hint at outcomes and must not be read aloud or lingered on.
6. Check before recording: `/incidents` lists four incidents (titles: Checkout timeout, Gateway 502 burst, Stale stock on storefront, Latency alert on reports-api); `sample_checkout` shows six events; the run selector for Checkout timeout offers `run_91facba9ace846cc`.
7. After recording, re-run step 1. The hash must be unchanged. Delete `/tmp/iq_demo`.

**Stills to capture as fallback** (one per beat, 1440×900, from the same copy, before recording): `/incidents`; `/detection/sample_checkout`; X-Ray with nothing selected; X-Ray with `ev_3eeda7901fc22c86b584` selected (Event tab); Investigation tab with `run_91facba9ace846cc` selected; Trust tab for the same run; Trust tab for `run_27fd846385af4477`; `/improvements` with `prop_0c7f89ebddb3423b` open and "Kiro task (Markdown)" expanded; `/improvements` version comparison. Store them outside Git unless the owner decides otherwise.

## 2. Beat table

Windows are cumulative. Speech time is words ÷ 150 wpm. Slack is window minus speech, available for clicks and pauses.

| # | Window | Screen / route | Id shown on screen |
|---|---|---|---|
| B1 Incident detected | 0:00–0:14 | `/incidents` → `/detection/sample_checkout` | `sample_checkout`, "Checkout timeout", 6 events |
| B2 Evidence X-Ray | 0:14–0:30 | `/xray/sample_checkout` | lanes payment-api, checkout-api, db |
| B3 Select suspicious evidence | 0:30–0:44 | `/xray/sample_checkout` | `ev_3eeda7901fc22c86b584` (10:02:00) |
| B4 Inspect original records | 0:44–1:04 | X-Ray, Event tab | `ev_3eeda7901fc22c86b584`, file-1 |
| B5 Review AI investigation | 1:04–1:30 | X-Ray, Investigation tab | `run_91facba9ace846cc` |
| B6 Independent evaluation | 1:30–1:56 | X-Ray, Trust tab; then Latency alert incident | `eval_b52a6f535c8d4df1` (90.91); `eval_7cec4e00a85a4092` (40.0) |
| B7 Kiro improvement workflow | 1:56–2:24 | `/improvements` | `prop_0c7f89ebddb3423b` |
| B8 Version comparison (closing) | 2:24–2:40 | `/improvements`, Benchmarks | `bench_064f7d8aeaf34d69`, `bench_274fe7b9b92d4674` |
| V3 (optional) | 2:40–2:50 | `/improvements` | **[PENDING v3 RESULTS]** |

Without V3 the video ends at 2:40. With V3 it ends at 2:50, the owner's cap.

## 3. Beat detail

### B1. Incident detected (0:00–0:14)
- **Click path:** open `/incidents`; click "Checkout timeout"; open `/detection/sample_checkout`; click "X-Ray".
- **Voiceover:** "This is Checkout timeout, one of four incidents in this saved demo. The detection page lists it, with six imported log events. I open Evidence X-Ray."
- **On screen and source:** incident title, six events, four incidents. Source: `docs/KIRO_BUILD_LOG.md`, section "Tasks 21.3 and 21.4 … X-Ray acceptance report" (screenshots of `sample_checkout`) and the orchestrator's read-only check of the demo database copy, 2026-11-30. The Detection page content has not been confirmed for this plan: narrate only what you see.
- **Fallback:** if `/detection/…` fails, stay on `/incidents` and use the still. If the app is down, play the still sequence from section 1.

### B2. Evidence X-Ray (0:14–0:30)
- **Click path:** `/xray/sample_checkout`. Do not open Filters. Point along the three lanes and the UTC axis.
- **Voiceover:** "X-Ray draws one lane per service on a UTC time axis: payment-api, checkout-api and db. Markers show severity. Position shows when evidence was recorded. Proximity is not causation."
- **On screen and source:** three lanes; legend note "Position shows when evidence was recorded; proximity is not causation." Source: `docs/KIRO_BUILD_LOG.md`, section "Task 21.2 X-Ray V1 targeted layout fixes" and "How a developer investigates one incident with X-Ray".
- **Fallback:** still of the X-Ray canvas. If the canvas does not render, say nothing about lanes and cut to B4 using the Evidence Graph route `/graph/sample_checkout?evidence=ev_3eeda7901fc22c86b584`.

### B3. Select suspicious evidence (0:30–0:44)
- **Click path:** click the error circle in the payment-api lane at 10:02:00. Then press Esc, use the arrow keys to reach it, press Enter.
- **Voiceover:** "The payment-api lane has an error at ten-oh-two. I select it. The panel on the right follows my selection. Arrow keys and Enter do the same."
- **On screen and source:** the selected marker, payment-api ERROR 10:02:00 UTC, `ev_3eeda7901fc22c86b584`. The six events (UTC, 2026-11-12) are: 10:00:00 payment-api INFO "Deploy v2.1.3 completed" (`ev_d6f51b1417961a2b5e0d`); 10:01:15 payment-api WARN "Database pool active connections 18/20; idle 0" (`ev_a8b8f99eeeee41423afa`); 10:02:00 payment-api ERROR "Connection pool wait timeout: all 20 connections occupied" (`ev_3eeda7901fc22c86b584`); 10:03:00 checkout-api ERROR "Payment service request timed out after 5000ms" (`ev_9687e34e062a20551447`); 10:04:00 checkout-api ERROR "POST /checkout returned 503: downstream payment unavailable" (`ev_f67cc24207362b011b4a`); 10:05:00 db INFO "Database node healthy, processing queries normally" (`ev_c1fa225988c72764af1e`). Source: orchestrator read-only check of the demo database copy, 2026-11-30.
- **Fallback:** if the click does not select, use the keyboard path. If neither works, use the still.

### B4. Inspect original records (0:44–1:04)
- **Click path:** stay on the Event tab. Move the pointer over the message, then the service, source file and line, and the evidence id (do not click "copy"). Optional, only if time remains: "Open in Evidence Graph", then back.
- **Voiceover:** "The Event tab shows the exact stored message: connection pool wait timeout, all twenty connections occupied. It also shows the service, the source file and line, and the evidence ID. Imported text is data. The app never runs it."
- **On screen and source:** message "Connection pool wait timeout: all 20 connections occupied", source alias `file-1` (lines 1 to 6 for the six events), the evidence id. Source: same database check; the "data, never run" statement comes from `docs/KIRO_BUILD_LOG.md`, "How a developer investigates one incident with X-Ray", step 4.
- **Fallback:** still of the Event tab. Do not read a line number aloud unless it is visible.

### B5. Review AI investigation (1:04–1:30)
- **Click path:** open the Investigation tab. It defaults to the **latest** saved run, `run_a0184af4eb9c428e` (v2, `limit_reached`, max_steps, 2026-11-29 07:32). Show it for about 3 seconds: "Run stopped at a limit… Nothing has been inferred." Then open the run selector and choose `run_91facba9ace846cc`. Point at the root cause and at the three dashed-ring events.
- **Voiceover:** "Now the Investigation tab. The newest saved run stopped at a limit and inferred nothing. I pick an earlier saved run that reached a diagnosis. Its root cause: payment-api exhausted its database connection pool. The three events it cites carry a dashed ring. This run is saved, not live."
- **On screen and source:** `run_91facba9ace846cc` (2026-11-28, investigator v1, model `nvidia/nemotron-3.5-super-vl:free`, succeeded, diagnosed). Root cause: "payment-api exhausted its database connection pool (all 20 connections occupied), causing payment service timeouts that propagated to checkout as 503s and timeouts." Citations: `ev_3eeda7901fc22c86b584`, `ev_9687e34e062a20551447`, `ev_f67cc24207362b011b4a`. The earlier v1 run `run_52fcdf5f27dd49a4` (07:22) is also `limit_reached`. Source: `docs/KIRO_BUILD_LOG.md`, section "Persistence check of the four real v1 runs and eight evaluations (task 2.2)" for the real v1 runs [VERIFY that this run id appears there; the id was confirmed from the database, not from the log], plus the orchestrator database check.
- **Fallback:** if the selector does not list the run, say only "a saved run stopped at a limit" and move on to the still of the diagnosed run. Never claim a diagnosis you cannot see.

### B6. Inspect independent evaluation (1:30–1:56)
- **Click path:** open the Trust tab (same run). Point at "Verified", the score, the failure-code area and the line "Model confidence N% is self-reported by the model, not independently verified". Then go to `/incidents`, open "Latency alert on reports-api", X-Ray, Investigation tab, select `run_27fd846385af4477`, Trust tab. Point at the score, the cap note and the failure code.
- **Voiceover:** "The Trust tab shows the independent evaluation. Verified, score ninety point nine one, no failure codes. The model's ninety-five percent confidence is self-reported, not verified. For the Latency alert incident, the evaluator capped the score at forty, with failure code insufficient evidence."
- **On screen and source:** `eval_b52a6f535c8d4df1`: verified, 90.91, no failure codes, confidence 0.95 self-reported. `eval_7cec4e00a85a4092` for `run_27fd846385af4477` (v1, 2026-11-29): verified, 40.0, score cap applied, `INSUFFICIENT_EVIDENCE`. The public output is outcome-neutral, so say only what the screen shows. Do not read the incident's id aloud and do not describe what the hidden label is. Source: `docs/KIRO_BUILD_LOG.md`, section "Task 6.5 (Real_Model_Proposal from a stored real-model evaluation)" for the capped evaluation; orchestrator database check for the 90.91 evaluation.
- **Fallback:** if the second incident fails to load, show the still and say the same sentence. If the first Trust tab fails, skip to the capped example only and drop the 90.91 sentence.

### B7. Kiro improvement workflow (1:56–2:24)
- **Click path:** open `/improvements`. Scroll to "Improvement proposals", open `prop_0c7f89ebddb3423b` from the list. Expand "Kiro task (Markdown)" and scroll slowly. Optional 3 seconds: show `docs/KIRO_BUILD_LOG.md` in an editor.
- **Voiceover:** "Failures feed back into Kiro. This proposal comes from that Latency alert run. It is pending, and nothing has been applied. Version two came earlier, from a proposal derived from a stub, not from real model inference. The task text and the build log record how specs, steering, a hook and agents were used."
- **On screen and source:** `prop_0c7f89ebddb3423b`: created 2026-11-29 from `run_27fd846385af4477` and `eval_7cec4e00a85a4092`, incident "Latency alert on reports-api", failure code `INSUFFICIENT_EVIDENCE`, status pending, not applied, no agent version created from it. Version 2 was written earlier from a different proposal, `prop_4af6fa5772bd4e1b`, generated from a protocol-stub run in a since-deleted `/tmp` database. Source: `docs/KIRO_BUILD_LOG.md`, section "Task 6.5" and Phase 1 result, subsection "Provenance of v2 (Stub_Run-derived)".
- **What this beat may claim.** Specs, steering, the hook and the custom agents appear as repository files and as entries in `docs/KIRO_BUILD_LOG.md`. The narration says the task text and the build log "record" their use. It does not say they were verified inside Kiro. **MCP: [PENDING 15.1]** (no MCP sentence until Task 15.1). Hook and agent verification: [PENDING 15.2, 15.3]. Link to `docs/KIRO_USAGE.md`: [PENDING 15.4].
- **Fallback:** still of the proposal with the task text. Never say the stub proposal came from the model.

### B8. Closing: reproducible version comparison (2:24–2:40)
- **Click path:** in `/improvements`, scroll to "Benchmarks" and point at the v1 and v2 benchmarks and the comparison counts.
- **Voiceover:** "Version one and version two ran on the same four cases. One improved, two regressed, one unchanged. The guard blocked promotion, so version one stays active. Four cases is a small sample."
- **On screen and source:** `bench_064f7d8aeaf34d69` (v1) vs `bench_274fe7b9b92d4674` (v2), 2026-11-29, same model, evaluator 1.1.0, scoring hash `7b366eee…`: 1 improved, 2 regressed, 1 unchanged, 0 incomparable. Guard reasons `["regressions:2"]`, allowed false. The owner rejected promotion. Source: `docs/KIRO_BUILD_LOG.md`, section "Phase 1 result (Phase1_Report source, task 3.7)", subsections "Benchmarks", "Comparison" and "Promotion_Guard".
- **Caveats to leave on screen or say if asked:** 4 development cases, one run per version, free-model variability (the same v1 configuration gave different results on 11-28 and 11-29), output truncation.
- **Fallback:** still of the comparison.

### V3 (optional, 2:40–2:50)
- **[PENDING v3 RESULTS — fill only from the Task 19.2 report; delete this beat if absent]**
- Maximum 20 words (8.0 s at 150 wpm). Text must come from the report and state the guard verdict as recorded, with no claim that v3 is better unless the guard allows it and the owner has accepted it. Until then the video ends at B8 (2:40).

## 4. Never say

- That v2 or v3 is better or an improvement. The recorded v1 vs v2 result is 1 improved, 2 regressed.
- That IncidentIQ "solves" or "automates" root-cause analysis.
- That it connects to live CloudWatch or OpenSearch, or that any run is live. Every run shown is saved.
- That it is hosted, deployed, or reachable on the internet. It runs locally on a copy.
- That hooks, custom agents or MCP are verified inside Kiro. That waits for Tasks 15.1 to 15.3, and MCP is marked [PENDING 15.1] until then.
- That the model's confidence means anything. It is self-reported and not verified.
- That the benchmark is large or general. It is four development cases, one run per version.
- That `prop_4af6fa5772bd4e1b` or v2 came from real model inference. They came from a stub.
- Any incident id beginning `ctrl_`, or what the hidden label is for any incident.

## 5. Rehearsal timing

**No rehearsal has happened.** The numbers below are computed from the script text above by a small script (word count split on whitespace, divided by 150 wpm). Real timing, including clicks and pauses, is unmeasured.

| Beat | Window | Window (s) | Words | Speech at 150 wpm (s) | Slack (s) |
|---|---|---|---|---|---|
| B1 | 0:00–0:14 | 14 | 26 | 10.4 | 3.6 |
| B2 | 0:14–0:30 | 16 | 28 | 11.2 | 4.8 |
| B3 | 0:30–0:44 | 14 | 26 | 10.4 | 3.6 |
| B4 | 0:44–1:04 | 20 | 39 | 15.6 | 4.4 |
| B5 | 1:04–1:30 | 26 | 49 | 19.6 | 6.4 |
| B6 | 1:30–1:56 | 26 | 42 | 16.8 | 9.2 |
| B7 | 1:56–2:24 | 28 | 54 | 21.6 | 6.4 |
| B8 | 2:24–2:40 | 16 | 32 | 12.8 | 3.2 |
| **Total without V3** | 0:00–2:40 | 160 | **296** | **118.4** | 41.6 |
| V3 (maximum) | 2:40–2:50 | 10 | 20 | 8.0 | 2.0 |
| **Total with V3** | 0:00–2:50 | 170 | 316 | 126.4 | 43.6 |

Slack is thin in B1, B3 and B8 (3.2 to 3.6 s). If a rehearsal shows overruns, cut the optional keyboard sentence in B3 or the 3-second `limit_reached` view in B5 before cutting words. Do not add words to a beat without recomputing this table.
