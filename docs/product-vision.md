# **Kiro IncidentIQ — Complete Product Vision & End-to-End Requirements**

Product blueprint | Kiroween 2026 | Recommended category: Frankenstein

I went back through your original project idea, the uploaded Kiroween rules, AWS DevOps Agent, AWS's Universal Agent Evaluation Framework (UAEF), and Kiro's official documentation.

I agree with your priority: **we should build a complete, genuinely working application—not just a beautiful dashboard, a collection of sample logs, or a prototype that only works in a recorded video.**

So here's the full product I recommend building, including what every section should do, how the features connect, what makes it innovative, and how Kiro becomes central to the project.

This is a **product and functional-requirements blueprint**, not a coding specification. The requirements below are our proposed product decisions; I will distinguish them from the hackathon's actual requirements.

## **1. The core idea**

## **Kiro IncidentIQ**

AI-Powered Incident Investigation & Reliability Intelligence

"Find the failure. Prove the cause. Improve the investigator."

IncidentIQ connects infrastructure observability, AI-powered root-cause investigation, independent AI evaluation, and Kiro-native improvement workflows into one application.

### **The problem we are solving**

When a production system fails, engineers face several connected problems:

1. **Too much information:** A failure may produce thousands of logs, metrics and alerts across multiple services.
2. **Unclear root cause:** The first reported error may be a symptom of a failure somewhere else.
3. **Slow investigations:** Engineers manually reconstruct timelines, search logs and compare deployments.
4. **Untrustworthy AI diagnoses:** AI tools can produce convincing explanations without sufficient evidence.
5. **Repeated mistakes:** Even when engineers identify a bad AI investigation, that failure may never become a regression test or lasting improvement.
6. **Fragmented workflows:** Monitoring, incident analysis, agent evaluation and development improvements often happen in separate tools.

### **Our solution**

IncidentIQ should do six things exceptionally well:

- **Observe:** Collect real infrastructure logs, metrics, alerts and deployment events.
- **Detect:** Identify suspicious behavior and possible incidents.
- **Investigate:** Use AI to determine likely root causes.
- **Verify:** Evaluate the diagnosis against evidence and known incident ground truth.
- **Improve:** Generate actionable changes to the investigation agent through a Kiro workflow.
- **Learn:** Preserve previous investigations as regression cases so the same mistakes are less likely to recur.

The most distinctive capability is the final three steps.

AWS DevOps Agent is relevant to investigation and incident response, while UAEF provides a model for systematic agent evaluation. We are combining those concepts into a Kiro-centered product—not claiming to have invented incident investigation or agent evaluation separately.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://aws.amazon.com\&sz=32)

AWS DevOps & Developer Productivity Blog+1



## **2. What does "fully working" mean?**

A successful IncidentIQ release must demonstrate the complete workflow below, using actual application functionality.

**1. Real system evidence**

Upload logs, choose a benchmark incident, or connect an observability source

**2. Incident detection**

Discover failures and correlate events across services

**3. AI investigation**

Search evidence, test hypotheses and identify the probable cause

**4. Independent evaluation**

Check diagnosis accuracy, tool behavior and evidence quality

**5. Kiro improvement loop**

Propose a fix, review and apply it, rerun the investigation

**6. Verified result**

Compare results, record improvements and protect against regressions

**Our definition of working:** A user must be able to complete this journey, see actual saved results, revisit them later, and reproduce the evaluation. It cannot depend on hardcoded scores or a prerecorded simulated diagnosis.

A benchmark replay can be offered for convenient exploration, but it must be clearly distinguished from a new AI investigation.

## **3. Target users and main use cases**

We should design the product for three audiences.

| User                         | Their problem                                               | What IncidentIQ provides                                                 |
| ---------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------ |
| DevOps / SRE engineer        | Production services are failing                             | Incident detection, evidence timelines, root-cause reports               |
| Backend / platform developer | Need to understand an application failure                   | Log exploration, probable causes and remediation recommendations         |
| AI-agent developer           | Needs to know whether an investigation agent is trustworthy | Evaluation metrics, trace inspection, regression tests and Kiro feedback |

### **Four core use cases**

**A. Investigate a live service failure**

An application experiences HTTP 500 errors. IncidentIQ searches its observability data, reconstructs the failure, examines related services and recommends corrective action.

**B. Analyze a historical incident**

An engineer uploads previously collected logs and supporting metrics, selects the incident period, and asks the investigator to determine what happened.

**C. Evaluate an AI investigator**

A developer imports a labeled incident with a known root cause, runs the investigation agent, and checks whether the diagnosis matches the verified answer.

**D. Improve the investigator**

An investigation fails because of poor tool selection, insufficient evidence or an incorrect conclusion. IncidentIQ proposes an improvement, Kiro helps implement it, and a new run measures whether it actually works.

This last use case carries forward the strongest part of your original EvalKit idea.

## **4. Module One — Data sources and onboarding**

This is where users begin. It must feel simple even though the underlying system handles different types of infrastructure evidence.

### **4.1 Three ways to start**

**Mode A — Explore with demo incidents**

Users select a preloaded incident and immediately explore the application. No account, AWS credentials or external API keys should be required.

Judge-friendly

**Mode B — Upload your evidence**

Users import their own log files, metric records and incident information for investigation.

Self-service

**Mode C — Connect a running system**

Users authorize a read-only connection to a supported observability platform so IncidentIQ can retrieve operational evidence.

Live integration

### **4.2 Supported evidence types**

- **System logs:** Linux service failures, authentication problems, process crashes, memory exhaustion and disk errors.
- **Application logs:** Exceptions, request failures, database connection problems, failed background jobs and dependency timeouts.
- **Infrastructure metrics:** CPU, memory, latency, throughput, error rate and connection usage.
- **Distributed traces:** Request paths between services, spans and parent-child relationships.
- **Deployment events:** Code releases, configuration updates, rollbacks and infrastructure changes.
- **Alerts:** Monitoring events that describe the affected service, threshold and incident time.

Logs, metrics and distributed traces are different forms of evidence. The product should preserve those distinctions rather than treat everything as text.

### **4.3 Functional requirements**

1. Let users upload JSON, JSONL, TXT, CSV and supported archives.
2. Detect recognizable log formats and explain parsing failures.
3. Normalize timestamps and preserve their original time zones.
4. Identify services, hosts, environments and request identifiers when present.
5. Keep references to original evidence.
6. Detect duplicate records and prevent accidental duplicate ingestion.
7. Support multiple evidence files in one investigation.
8. Let users specify or adjust the investigation time window.
9. Show the number of successfully imported, skipped and rejected records.
10. Redact obvious secrets and sensitive fields before AI processing.
11. Allow users to delete imported evidence and associated investigations.

### **4.4 Live integrations**

For our full working product, I recommend:

| Integration                 | Requirement                        |
| --------------------------- | ---------------------------------- |
| File upload                 | Fully functional                   |
| Built-in benchmark datasets | Fully functional                   |
| AWS CloudWatch Logs         | Working read-only connector        |
| OpenSearch                  | Working read-only search connector |
| OpenTelemetry               | Import exported trace data         |
| GitHub deployment history   | Optional enrichment                |

The AWS DevOps Agent + OpenSearch reference supports the case for using interoperable observability tools rather than building proprietary log infrastructure.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://aws.amazon.com\&sz=32)

AWS DevOps & Developer Productivity Blog



**Definition of working:** A user imports or retrieves evidence, sees the original records in IncidentIQ, and can investigate them immediately. A connector that merely displays "Connected" without retrieving usable records does not count.

## **5. Module Two — Incident detection and management**

Once evidence is available, IncidentIQ must understand whether there is a problem.

### **5.1 Automatic incident detection**

The system should recognize patterns such as:

- Sudden increases in failed requests.
- Abnormal latency or timeouts.
- Repeated application crashes.
- Memory or CPU exhaustion.
- Service unavailability.
- Database connection failures.
- Changes in behavior after deployment.
- Repeated errors across dependent services.

We should support both configurable thresholds and comparison against historical baselines when sufficient historical data exists.

### **5.2 Incident creation**

Users should be able to:

1. Create an incident manually.
2. Open an incident from an imported alert.
3. Review suggested incidents discovered from evidence.
4. Merge duplicate alerts into one incident.
5. Assign severity and affected services.
6. Add observations, notes and external references.
7. Start, stop and restart investigations.
8. Change incident status as work progresses.
9. Reopen a resolved incident when new evidence arrives.
10. Review the complete incident history.

### **5.3 Incident lifecycle**

Detected

Investigating

Diagnosed

Reviewed

Resolved

"Diagnosed" must not automatically mean "resolved." An AI may identify a likely cause while the real system is still failing.

### **5.4 Correlation requirements**

This part is especially important.

Imagine the following sequence:

- 10:02 — A database connection limit is reached.
- 10:03 — The payment service starts timing out.
- 10:04 — Checkout requests begin failing.
- 10:05 — The monitoring system reports a checkout outage.

The first visible alert concerns checkout, but the earliest underlying failure may be elsewhere.

IncidentIQ should identify related events using service dependencies, timestamps, trace identifiers and error patterns.

It should distinguish:

- **Observed event:** The checkout service returned an error.
- **Correlation:** The payment timeouts began shortly before checkout errors.
- **Hypothesis:** Database connection exhaustion caused payment timeouts.
- **Verified root cause:** Established through sufficient evidence or ground truth.

**Definition of working:** Incidents have persistent identities, searchable evidence, usable timelines and clear state transitions.

## **6. Module Three — AI Incident Investigator**

This is one of our two main engines.

It should behave more like a careful SRE investigating a failure than a chatbot answering from a pasted log file.

### **6.1 Investigation stages**

1. **Understand the incident**

   Identify what broke, when symptoms began, which services were affected and what data is available.
2. **Develop an investigation plan**

   Decide which services, logs, metrics and dependencies to examine. Prioritize signals that can distinguish competing explanations.
3. **Collect relevant evidence**

   Search logs, inspect error rates, compare time windows and examine deployment changes. Record every tool call.
4. **Generate possible root causes**

   Consider multiple explanations instead of immediately accepting the first error message.
5. **Test hypotheses**

   Search for evidence supporting and contradicting each explanation. Mark unsupported theories appropriately.
6. **Produce a diagnosis**

   Identify the best-supported explanation, cite evidence, explain uncertainty and recommend next actions.
7. **Record the investigation**

   Save the investigation steps, evidence, result, model version, duration and tool activity for evaluation.

### **6.2 Investigator capabilities**

- Natural-language incident questions.
- Log and metric retrieval.
- Service dependency analysis.
- Failure timeline reconstruction.
- Correlation between application and infrastructure symptoms.
- Identification of suspicious deployments or configuration changes.
- Multiple competing root-cause hypotheses.
- Evidence citations attached to individual claims.
- Explanation of why alternatives were rejected.
- Recommendations for further diagnostic checks when evidence is insufficient.

### **6.3 Agent behavior requirements**

The investigator must:

1. Never invent a log record, timestamp, metric or tool result.
2. Cite supporting evidence for every significant diagnosis.
3. Distinguish facts from hypotheses.
4. Avoid repeatedly making identical ineffective tool calls.
5. Stop when it reaches its configured resource or investigation limits.
6. Report unavailable data sources rather than pretending they were inspected.
7. Never execute a production remediation without explicit authorization.
8. Allow users to pause and resume an investigation.
9. Preserve partial findings if an investigation fails.
10. Accept new evidence and revise its diagnosis.

### **6.4 Human interaction**

Users should be able to ask:

> "Why did the checkout service fail?"

> "What evidence suggests the database caused this?"

> "Could the latest deployment have triggered the incident?"

> "What information is missing before we can confirm the cause?"

The agent should answer using the stored incident evidence, not unsupported assumptions.

### **6.5 What the user receives**

An investigation should produce a report containing:

- Incident summary and impact.
- Affected services.
- Failure timeline.
- Primary probable root cause.
- Alternative hypotheses.
- Supporting and conflicting evidence.
- Model-estimated confidence.
- Unanswered questions.
- Suggested remediation and validation steps.
- Investigation trace.

**Definition of working:** The agent genuinely reads the selected incident's evidence and produces a fresh, structured investigation. Repeated runs are independently recorded, and the result changes when relevant evidence changes.

## **7. Module Four — Evidence Graph and Root-Cause Explorer**

This is the feature that will make the product more useful and visually distinctive than an ordinary AI log summarizer.

The idea is to let engineers see **how a diagnosis was reached**.

### **7.1 Evidence graph**

The application should visualize relationships between:

- Services
- Hosts or components
- Log events
- Errors
- Metrics
- Deployments
- Hypotheses
- Root-cause conclusions

### **7.2 User requirements**

- Click an event node to open its original log or metric.
- View relationships between affected services.
- Highlight the proposed failure propagation path.
- Distinguish observed dependencies from AI-inferred relationships.
- Filter by severity, time and service.
- Compare the graph before and after an incident.
- Show which evidence supports each proposed root cause.
- Make contradictions visible rather than hide them.

The graph shouldn't claim that temporal correlation proves causation.

**Definition of working:** Nodes and relationships come from real stored incident information. Clicking a node opens the supporting data, not decorative placeholder content.

## **8. Module Five — Independent AI Evaluation Engine**

This is the **most important differentiator** of the project.

The investigator finds probable causes. The evaluation engine independently assesses the quality of that investigation.

A diagnosis may look convincing while being wrong. Our product must expose that difference.

### **8.1 Evaluation dimensions**

I recommend nine evaluation metrics.

| Metric                 | What it checks                                                     |
| ---------------------- | ------------------------------------------------------------------ |
| Root-cause accuracy    | Does the diagnosis match a known, verified root cause?             |
| Evidence support       | Are important conclusions supported by the cited evidence?         |
| Investigation coverage | Did the agent inspect the necessary services and signals?          |
| Tool-use correctness   | Did it select appropriate permitted tools with suitable inputs?    |
| Hypothesis quality     | Did it examine plausible explanations and relevant contradictions? |
| Step efficiency        | Did it avoid unnecessary investigation steps?                      |
| Loop detection         | Did it repeat ineffective actions?                                 |
| Unsupported-claim rate | Did it assert details not established by available evidence?       |
| Execution efficiency   | How much time and computational effort did it use?                 |

These are our proposed metrics, inspired by UAEF's systematic evaluation approach—not a claim that we have reimplemented its complete framework. UAEF supports structured experiments, metric-based comparisons and agent evaluation across frameworks.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://aws.amazon.com\&sz=32)

Artificial Intelligence



### **8.2 Two evaluation modes**

This distinction is fundamental.

**Mode A: Ground-truth evaluation**

We know the verified root cause of an incident.

For example, a benchmark labels a specific component's injected memory leak as the underlying failure.

The evaluator compares the agent's diagnosis against that label, while checking its investigation trace and supporting evidence.

This allows us to measure actual diagnostic correctness.

**Mode B: Evidence-based evaluation**

The user supplies logs from an incident whose true cause has not been verified.

The evaluator can examine evidence quality, procedure, contradictions, tool usage and unsupported claims.

However, it must not invent an accuracy score claiming the diagnosis is definitively right or wrong.

The interface should clearly display:

- **Verified:** Ground truth or accepted human verification is available.
- **Partially verified:** Some conclusions have been checked.
- **Unverified:** The actual root cause remains unknown.

### **8.3 Scoring requirements**

- Scores must be calculated from defined criteria.
- Every score must have an explanation.
- Applicable critical failures must be visible.
- Users must be able to inspect the evidence behind a failure.
- Weights and thresholds must be documented.
- Non-applicable metrics must be marked as such.
- Missing data must not silently become a passing score.
- The same deterministic inputs and scoring configuration must produce the same deterministic results.
- Evaluator versions must be recorded for reproducibility.
- Optional LLM-based judgments must be identified and separated from deterministic metrics.

We can provide a 0–100 overall score, but that score must not disguise a critical failure.

For example, a diagnosis that is demonstrably wrong should not be described as highly reliable merely because it used fewer tokens or finished quickly.

### **8.4 Failure classifications**

We should detect:

- `WRONG_ROOT_CAUSE`
- `UNSUPPORTED_DIAGNOSIS`
- `MISSED_CRITICAL_EVIDENCE`
- `UNNECESSARY_TOOL_CALLS`
- `TOOL_CALL_LOOP`
- `CONTRADICTORY_REASONING`
- `INCOMPLETE_INVESTIGATION`
- `EXCESSIVE_COST_OR_LATENCY`
- `INSUFFICIENT_EVIDENCE`

An investigation can have more than one failure type. We should not reduce everything to a single category.

### **8.5 Evaluation report**

Each evaluated run should have:

1. Overall score and verification status.
2. Individual metric scores.
3. Identified failures and severity.
4. Exact agent steps involved.
5. Original evidence supporting each finding.
6. Explanation of the evaluation criteria.
7. Recommendations for improving the investigator.
8. Comparison with previous investigator versions.

**Definition of working:** A poor investigation fails for understandable, reproducible reasons. A corrected investigation receives a different score because of actual changes in its behavior or diagnosis—not because the interface uses a hardcoded improvement.

## **9. Module Six — The Kiro-Native Improvement Loop**

This is the product's signature feature.

Most systems can produce a report saying that an AI agent made mistakes. We want those mistakes to become **measurable development improvements**.

### **9.1 Improvement workflow**

1. **Detect an evaluation failure**

   Example: the agent repeatedly concluded that the database itself was down without examining connection-pool metrics.
2. **Create an improvement proposal**

   Explain the observed weakness, provide evidence, identify the affected agent behavior and recommend a change.
3. **Send the proposal into the Kiro workflow**

   Make the evaluation result accessible through project files, a structured improvement request or MCP.
4. **Review and implement the improvement**

   Kiro helps update the investigation agent's behavior, configuration, tests or code. Changes are visible and reviewable.
5. **Rerun benchmark investigations**

   Evaluate the updated agent against the failed case and additional regression cases.
6. **Compare and decide**

   Accept an improvement if it genuinely helps without causing unacceptable regressions. Otherwise retain the previous version.

### **9.2 Fix proposal requirements**

Each proposed fix should identify:

- What the investigator did incorrectly.
- Why the evaluator flagged the behavior.
- Evidence and trace steps supporting the finding.
- The suspected reason for the failure, clearly labeled as a hypothesis when uncertain.
- The proposed agent behavior change.
- Which source files, prompts or configurations might need modification.
- Which regression tests must be run.
- Whether the proposal is pending, applied, rejected or rolled back.

### **9.3 Important distinction: Kiro steering versus runtime agent behavior**

This needs to be designed correctly.

Kiro steering guides **Kiro's development agent**.

Our deployed incident investigator is a separate application component. Changing a steering file does not magically modify an already-running investigator.

Therefore our closed loop needs an explicit connection:

**Evaluation finding → Kiro-assisted code or configuration change → updated investigator version → rerun → measured result.**

We should version runtime agent prompts, investigation rules and tool policies separately from Kiro's own development instructions.

### **9.4 Improvement history**

The dashboard should show:

| Version         | Result         | Meaning                                |
| --------------- | -------------- | -------------------------------------- |
| Investigator v1 | Evaluated      | Baseline investigation                 |
| Proposed fix A  | Pending review | Suggested change                       |
| Investigator v2 | Evaluated      | Revised investigation                  |
| Comparison      | Pass or fail   | Actual effect on benchmark performance |

We should preserve failed improvements too. A rollback or rejected fix is valuable evidence that the system evaluates changes instead of automatically declaring success.

**Definition of working:** We can demonstrate one real investigation weakness being identified, one actual change being applied, and an independently recalculated before-and-after result.

## **10. Module Seven — Benchmark Lab and Real Incident Datasets**

This module is essential to prove that IncidentIQ is more than an AI-generated explanation tool.

### **10.1 Dataset sources**

[**Amazon PetShop RCA Dataset**](https://github.com/amazon-science/petshop-root-cause-analysis?utm_source=chatgpt.com)

Includes telemetry associated with 68 injected performance issues, such as request overload, memory leaks, CPU-intensive workloads and misconfigurations.

Useful for testing root-cause identification against known failure scenarios. Its core content is metrics, not a general-purpose collection of raw system logs.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://github.com\&sz=32)

GitHub+1



[**Loghub**](https://github.com/logpai/loghub?utm_source=chatgpt.com)

Contains logs from systems including Linux, Apache, Hadoop and OpenStack, collected from published production sources and laboratory environments.

Useful for real-log ingestion, parsing, anomaly detection and investigation. Not every dataset contains verified incident-level root causes.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://github.com\&sz=32)

GitHub



### **10.2 Benchmark requirements**

Each test case should include:

- Incident title and description.
- Source dataset and provenance.
- Observation period.
- Actual evidence files.
- Affected services or components.
- Ground-truth root cause, when available.
- Known relevant evidence.
- Expected investigation behavior.
- Relevant severity and failure category.
- Evaluation eligibility and limitations.

We should never combine unrelated source logs into an incident while representing them as one authentic production event. If we construct a controlled scenario, we should label it as such.

### **10.3 Benchmark categories**

Build a benchmark library covering:

1. Resource exhaustion.
2. Dependency failure.
3. Configuration problems.
4. Network timeouts.
5. Failed or problematic deployments.
6. Repeated service crashes.
7. Cascading failures.
8. Misleading symptoms.
9. Insufficient evidence.
10. Healthy systems or false alarms.

The last two are particularly important.

An investigator shouldn't invent an outage whenever it receives a log file, and it shouldn't invent a confident root cause when there isn't enough information.

### **10.4 Benchmark testing functions**

Users should be able to:

- Select individual incidents.
- Run all supported benchmark cases.
- Test a chosen investigator version.
- Compare model or prompt configurations.
- Inspect failures and outliers.
- Export results.
- Reuse failed incidents as regression tests.
- Identify cases that improved and cases that regressed.

**Definition of working:** We have a documented, repeatable benchmark suite, and running it produces results that can be independently inspected.

## **11. Module Eight — Live Monitoring and Incident Response**

This is how IncidentIQ becomes a usable tool rather than only a benchmark application.

### **11.1 Monitoring experience**

For a connected environment, the user should see:

- Connected services and sources.
- Latest successful data retrieval.
- Current known incidents.
- Recent alerts.
- Error-rate trends.
- Service status derived from available telemetry.
- Investigation history.

Avoid showing "healthy" merely because no data arrived. A disconnected monitoring source should display **unknown or unavailable**, not healthy.

### **11.2 Automated investigation**

When a qualifying new incident appears:

1. Create or update its incident record.
2. Gather a bounded amount of relevant evidence.
3. Start the AI investigation if enabled.
4. Save the root-cause hypotheses and findings.
5. Evaluate the investigation where applicable.
6. Update the incident dashboard.
7. Generate an optional notification for engineer review.

### **11.3 Remediation recommendations**

We should support recommendations such as:

- Investigate a connection-pool leak.
- Review the latest deployment.
- Inspect application configuration.
- Check resource limits.
- Validate dependency health.
- Consider reverting a specific change after review.

Each recommendation should include a reason and supporting evidence.

**I would not include unrestricted autonomous production remediation in the hackathon release.** We can make the investigation and recommendation workflow fully functional without granting an experimental AI permission to restart production services or alter cloud infrastructure.

### **11.4 Notifications**

Supported notification events could include:

- Critical incident detected.
- Investigation completed.
- Root cause requires review.
- Evaluation failed.
- New evidence changed the diagnosis.
- An investigator regression was detected.

Notifications should link to the actual incident and preserve the investigation's verification status.

**Definition of working:** A configured live source can trigger an actual incident investigation and produce a persistent report. The system clearly communicates data freshness and failures.

## **12. Module Nine — Complete User Interface**

The UI must communicate both incident urgency and evaluation trustworthiness.

I recommend a professional, dark observability interface with a subtle Kiroween-inspired visual identity rather than excessive Halloween decoration.

### **Screens we should build**

**1. Overview / Command Center**

Operational summary, recent incidents, critical alerts, connection health, evaluation trends and access to the latest investigations.

**2. Data Sources**

Upload evidence, load benchmark scenarios, configure supported connections, test permissions and view ingestion history.

**3. Incident Workspace**

Searchable incident list, severity, affected services, status, timeline, annotations and investigation controls.

**4. Evidence Explorer**

Log search, metric charts, correlated events, dependency graph and original-source citations.

**5. AI Investigation Studio**

Live investigation progress, tool activity, hypotheses, findings, user questions and final RCA reports.

**6. Evaluation Lab**

Reliability scores, verified and unverified findings, failure details, agent versions and benchmark comparisons.

**7. Improvement Tracker**

Suggested agent changes, Kiro improvement artifacts, review status, new versions, regression outcomes and rollbacks.

**8. Workspace and Settings**

Account preferences, access control, model configuration, evaluation settings, data retention and audit history.

### **UI requirements across all screens**

- Responsive desktop and mobile layouts.
- Clear loading, empty, success and failure states.
- Search, sorting and filtering where appropriate.
- Accessible keyboard navigation and readable contrast.
- Persistent navigation and direct links to incidents.
- Explicit distinctions between real-time, imported and replayed data.
- Shareable reports and export functionality.
- Consistent status terminology.
- Useful explanations rather than unexplained numeric scores.

The interface should remain functional when AI inference is unavailable. Users should still be able to browse saved incidents, evidence and evaluations.

## **13. Module Ten — Deep Kiro Integration**

This is where we need to be particularly deliberate.

Our project must not merely be *built with some Kiro assistance*. We should demonstrate why Kiro's development workflows materially improve IncidentIQ.

The official Kiro documentation supports specifications, steering, hooks, MCP and specialized agent workflows. Crew also provides an app SDK and event-based automation capabilities.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://kiro.dev\&sz=32)

Kiro+1



### **13.1 Kiro Specs — Build the product systematically**

We should use genuine spec-driven development.

Create separate Kiro specs for:

1. Product foundation and workspace.
2. Data ingestion and observability integrations.
3. Incident detection and correlation.
4. AI root-cause investigation.
5. Evidence graph and trace recording.
6. Evaluation and benchmark engine.
7. Kiro improvement feedback loop.
8. Dashboard and user experience.
9. Security, deployment and testing.

Each spec should progress from product requirements to design, implementation tasks and acceptance checks.

**What we must demonstrate:** Actual features implemented through Kiro spec tasks, with the resulting artifacts retained in the repository.

### **13.2 Kiro Steering — Define consistent project behavior**

Steering should enforce our product's principles during development.

Examples:

- Diagnoses must cite source evidence.
- Never fabricate telemetry or benchmark results.
- Keep scoring calculations reproducible.
- Do not automatically modify production infrastructure.
- Maintain explicit interfaces between investigation and evaluation.
- Add regression tests for newly identified failure cases.
- Preserve data provenance.
- Keep AI configuration versioned.

We should also use scoped steering for the investigation and evaluation modules rather than placing every rule in one enormous global document.

### **13.3 Kiro Hooks — Automate development quality**

Practical Kiro hooks should:

- Run applicable tests after Kiro completes relevant implementation tasks.
- Validate benchmark files created or modified by the Kiro agent.
- Check evaluation logic after scoring-related code changes.
- Run linting and formatting for changed components.
- Flag modifications that violate important project conventions.
- Produce concise test-result summaries.

Kiro documents agent-created file events, tool-use hooks and spec task events. Those are suitable triggers for development automation. They are not a substitute for a deployed backend that monitors external CloudWatch data.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://kiro.dev\&sz=32)

Kiro



### **13.4 MCP — Make IncidentIQ accessible from Kiro**

This could be our most demonstrable integration.

Build an **IncidentIQ MCP server** with a focused set of read-only investigation and evaluation capabilities.

| MCP capability       | What Kiro can do                              |
| -------------------- | --------------------------------------------- |
| List incidents       | Discover available incident records           |
| Get incident details | Read status, scope and relevant metadata      |
| Search evidence      | Retrieve bounded, cited log and metric data   |
| Get investigation    | Inspect a saved AI investigation              |
| Get evaluation       | Read scorecards and evaluation findings       |
| Compare runs         | Understand differences between agent versions |
| Retrieve failures    | Find regression cases that need improvement   |

For example, inside Kiro, a developer could ask:

> "Show me why IncidentIQ Investigator v2 failed the checkout incident, retrieve the supporting evidence, and propose an improvement with regression tests."

Kiro would retrieve the real stored evaluation, not rely on a pasted explanation.

Sensitive operations should have clear tool permissions. The MCP server should not expose unrestricted host commands or production modification tools.

### **13.5 Custom Kiro agents**

I recommend specialized development agents for:

**Investigator Engineer**

- Works on evidence retrieval and RCA behavior.
- Uses benchmark failures to guide changes.
- Focuses on diagnosis quality and evidence handling.

**Evaluation Engineer**

- Works on metric definitions and scoring correctness.
- Runs tests and checks scoring invariants.
- Investigates evaluator regressions.

**Reliability Reviewer**

- Reviews proposed agent changes.
- Checks whether benchmark results support promotion.
- Looks for security and correctness regressions.

These are development roles, not necessarily three independent production LLMs. A modular runtime investigator is simpler to understand, evaluate and maintain.

### **13.6 Kiro Crew — Reliability Improvement Companion**

I would also build a companion Crew app named **IncidentIQ Reliability Watch**.

Its purpose would be to monitor our own investigator's reliability over time.

It could:

1. Check for new completed evaluations.
2. Detect critical failures and regressions.
3. Group recurring failure patterns.
4. Prepare improvement recommendations.
5. Create reviewable tasks for Kiro-assisted development.
6. Record what changed and whether a later test passed.
7. Provide a small reliability activity dashboard.

A Crew app is a distinct development artifact from the IncidentIQ web application. It should communicate with IncidentIQ through defined interfaces, not secretly modify data or scores.

Kiro Crew's app SDK supports custom interfaces and agent-based workflows.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://kiro.dev\&sz=32)

Kiro



### **13.7 Proving Kiro's contribution**

During development we should retain:

- Kiro spec history and completed tasks.
- Steering files and the problems they addressed.
- Working hook configurations.
- MCP integration and example usage.
- Custom agents and their roles.
- Test reports demonstrating Kiro-driven changes.
- Before-and-after examples of actual development improvements.
- A concise account of where other coding tools were used.

The product must work for ordinary web users without requiring Kiro, while its **development improvement workflow** can require a Kiro environment.

That balance makes the product useful outside the hackathon and meaningfully Kiro-native.

## **14. Module Eleven — Security, Privacy and Trust**

Infrastructure evidence can contain sensitive information, and incident-response systems often have access to important operational resources.

Security cannot be an afterthought.

### **14.1 Data protection**

- Remove or mask secrets and sensitive identifiers before model processing.
- Limit access to uploaded evidence.
- Protect stored credentials using an appropriate secret-management mechanism.
- Encrypt data in transit.
- Apply retention and deletion policies.
- Do not include private customer logs in a public demo.
- Respect the provenance and permitted uses of third-party datasets.

### **14.2 Permissions**

Our proposed access roles are:

| Role          | Access                                             |
| ------------- | -------------------------------------------------- |
| Demo visitor  | Public sample incidents and replayable examples    |
| Engineer      | Manage own incidents and run investigations        |
| Reviewer      | Verify diagnoses and approve improvement proposals |
| Administrator | Manage workspace, sources, settings and access     |

### **14.3 AI safety**

- Treat every imported log message as untrusted input.
- Do not allow log content to override system instructions.
- Restrict agent tools to explicit approved capabilities.
- Apply tool-call and runtime limits.
- Maintain audit records of investigation actions.
- Require approval for consequential changes.
- Separate recommendations from execution.
- Clearly show uncertainty and missing evidence.

### **14.4 Responsible evaluation**

A highly polished scorecard can create misplaced confidence. We must make the limitations visible.

Users should always be able to determine:

- Whether the root cause was verified.
- Whether evidence is missing.
- Which evaluator generated the score.
- Whether AI judgment contributed to a metric.
- Whether a score is comparable across model versions.
- Whether a recommended fix has actually been validated.

## **15. Module Twelve — Reliability, Performance and Operational Requirements**

For a complete product, we need to specify how it behaves when things go wrong.

### **Reliability requirements**

- Failed uploads must show clear errors without corrupting existing incidents.
- Interrupted investigations must retain their completed steps.
- Ingestion must not silently lose accepted records.
- Reprocessing should not create unintended duplicate incidents.
- Failed live connectors must show their last successful synchronization.
- The evaluator must not produce fabricated scores when required evidence is missing.
- Saved reports must remain available across application restarts.
- Investigation jobs should have cancellation and retry support.
- Expensive operations must have resource limits and visible usage information.

### **Initial performance targets**

These are proposed engineering targets, not measured capabilities.

| Area                 | Initial target                                      |
| -------------------- | --------------------------------------------------- |
| Public demo          | Open without external credentials                   |
| Basic interface      | Responsive under normal test load                   |
| Sample log ingestion | Handle a documented batch size reliably             |
| Search               | Interactive results on the supported sample dataset |
| Investigation        | Visible progress, cancellation and bounded runtime  |
| Evaluation           | Reproducible results for stored runs                |
| Benchmark            | Repeatable batch execution with stored outcomes     |
| Deployment           | Persistent backend and accessible public demo       |

Instead of promising arbitrary throughput numbers now, we should select representative datasets, measure performance, and publish the tested limits.

### **Observability of IncidentIQ itself**

IncidentIQ should record:

- Import and parser failures.
- Investigation duration and errors.
- Tool-call counts.
- Model usage and associated costs.
- Evaluation failures.
- Connector synchronization status.
- Unexpected backend errors.

An incident-investigation product that cannot explain its own failures would weaken our credibility.

## **16. Testing — What must actually be proven?**

We should treat testing as a product feature, not merely a final development task.

### **Functional testing**

| Test                         | Expected behavior                                 |
| ---------------------------- | ------------------------------------------------- |
| Upload valid log files       | Events appear correctly                           |
| Upload malformed files       | Useful validation errors appear                   |
| Load a benchmark incident    | Original evidence and labels are available        |
| Detect a known failure       | An incident is created or suggested               |
| Run an investigation         | A new trace and report are saved                  |
| Open an evidence citation    | The referenced source record is shown             |
| Evaluate a labeled case      | Correctness is measured against ground truth      |
| Evaluate an unlabeled case   | Unverified accuracy remains clearly marked        |
| Apply an investigator change | A new version is created                          |
| Rerun benchmarks             | Actual new results are calculated                 |
| Introduce a regression       | Comparison identifies the regression              |
| Restart the application      | Previously saved data remains accessible          |
| Disconnect a source          | The UI reports unavailable data                   |
| Open judge demo              | Complete sample journey works without credentials |

### **Adversarial and edge-case testing**

We should also test:

- Conflicting evidence.
- Missing timestamps.
- Incorrectly ordered events.
- Time-zone inconsistencies.
- Very noisy logs.
- Duplicate records.
- Logs containing malicious instructions.
- Tool failures and timeouts.
- Cases with no root-cause label.
- Cases where multiple root causes contribute to failure.
- Healthy systems with alarming-looking but harmless messages.
- Failed improvements that should be rolled back.

### **Evaluation validity**

This is especially important for our product's credibility.

We should reserve benchmark incidents that were not used while developing investigator rules. Otherwise, the agent could appear excellent simply because we tuned it to the handful of visible demo cases.

We should measure both overall results and individual critical failures, not just display an attractive average.

## **17. One complete example of how IncidentIQ should work**

This example is an **illustrative acceptance scenario**, not a claim about existing benchmark data.

### **Scenario: An e-commerce payment outage**

**INC-1042 — Checkout failures**

Controlled incident scenario

Critical

Evidence ingestion

The user loads checkout errors, payment-service timeouts, database connection metrics and a deployment event.

Initial investigation

The agent examines payment errors but prematurely concludes that the database server crashed.

Independent evaluation

The known scenario labels application connection-pool exhaustion as the root cause. Evaluation flags an incorrect diagnosis and overlooked evidence.

Kiro improvement

Kiro receives the evaluation evidence and helps implement a rule requiring inspection of connection-pool metrics before declaring database unavailability.

Verification

A new investigator version analyzes the same incident and additional cases. The system records actual results, including any regressions.

The strongest demo outcome would be a genuinely improved root-cause diagnosis with a clear evidence trail.

But even if an attempted fix fails, IncidentIQ must report that failure correctly. **Trustworthy evaluation is more important than manufacturing a positive result.**

## **18. How all the components fit together**

The application should have distinct responsibilities so we can test and evolve it without mixing unrelated logic.

| System            | Input                                                   | Output                                           |
| ----------------- | ------------------------------------------------------- | ------------------------------------------------ |
| Ingestion         | Uploaded or connected telemetry                         | Normalized, searchable evidence                  |
| Detection         | Evidence, signals and thresholds                        | Incidents and alerts                             |
| Correlation       | Incident evidence and relationships                     | Timelines and dependency context                 |
| Investigator      | Incident, tools and evidence                            | Hypotheses, diagnosis and agent trace            |
| Evaluation        | Investigation trace, evidence and optional ground truth | Scores, failure findings and verification status |
| Improvement       | Evaluation findings and agent configuration             | Reviewable improvement proposal                  |
| Kiro workflow     | Improvement proposal                                    | Implemented, tested changes to investigator      |
| Regression engine | Revised investigator and benchmark cases                | Comparative results                              |
| Dashboard         | Data from all stages                                    | Understandable operational and reliability views |

### **Product boundaries**

We should be explicit about what we're building.

IncidentIQ **is**:

- An incident-evidence investigation environment.
- An AI root-cause analysis tool.
- An AI investigation evaluator.
- A benchmark and regression-testing system.
- A Kiro-integrated development improvement workflow.

IncidentIQ **is not**:

- A complete replacement for CloudWatch or OpenSearch.
- A guarantee that AI can identify every production root cause.
- An unrestricted production-remediation agent.
- A claim of full UAEF compatibility.
- A system that can independently determine the truth of every unlabeled incident.

These boundaries make the application more credible, not less complete.

## **19. Hackathon alignment — The official requirements**

Now the competition-specific part.

Your uploaded rules require a newly created, functioning application built using Kiro. They warn that insufficient Kiro usage can lead to disqualification.

### **19.1 Recommended category: Frankenstein**

The category calls for stitching together different technologies into one unexpectedly powerful application.

Our application joins four distinct areas:

**Observability**

Logs, metrics, alerts, tracing

**AI Investigation**

Reasoning and root-cause analysis

**Agent Evaluation**

Verification and benchmarks

**Kiro Feedback**

Specs, fixes and regression tests

The combination only qualifies as an innovative product if these modules interact meaningfully.

Simply integrating AWS tools is not sufficient. Our distinctive contribution must be the verified evaluation-and-improvement process.

### **19.2 How we address the judging criteria**

| Criterion                          | Evidence we should provide                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------ |
| Potential Impact — 20%             | Demonstrate a real infrastructure investigation problem and a usable engineering workflow  |
| Technological Implementation — 20% | Show meaningful Kiro specs, steering, hooks, MCP, custom agents and tested implementations |
| Design — 20%                       | Deliver a cohesive, polished experience from incident discovery through evaluation         |
| Innovation — 20%                   | Demonstrate evidence-backed verification and a closed development feedback loop            |
| Presentation — 20%                 | Show the product operating end-to-end with a compelling and understandable outcome         |

These are the five equally weighted criteria stated in Section 6 of your rules.

### **19.3 Submission requirements**

**Submission readiness**

0/12 checked

Complete the hackathon registration and submission form

Submit a newly created project built substantially with Kiro

Choose the Frankenstein category

Provide a working application or accessible test build

Publish the complete source repository on GitHub

Include an open-source license

Keep the .kiro directory at the repository root

Include setup instructions and any required judge test credentials

Provide a public YouTube demonstration video under 3 minutes

Explain exactly how Kiro contributed to development

Disclose incorporated pre-existing code and respect dataset/integration licensing

Keep the project freely accessible for testing through the judging period

The rules require an accessible application, public GitHub repository, open-source license, root `.kiro/` directory, and a public YouTube demonstration under three minutes. The judging period extends through January 29, 2027, so our deployed test environment should remain available through then.

If we submit a Crew app for the separate Best Kiro Crew App bonus, we must also provide the required GitHub repository and app description. The bonus has its own eligibility and evaluation requirements.

### **19.4 Kiro credits and costs**

You have 4,000 Kiro development credits. The product should not assume those credits pay for everything else.

We need to account separately for:

- Hosted AI inference.
- Application hosting.
- Persistent storage.
- AWS or third-party observability services.
- Domain or supporting services, if used.

A good design has a publicly accessible demonstration mode and a bounded-cost live investigation mode.

For the submission, we should never expose private inference credentials in the frontend or repository.

## **20. Deployment and judge experience**

I recommend a deployed, persistent web application plus a reproducible local setup.

### **Public demo experience**

A judge opens the application and sees:

1. A clear explanation of IncidentIQ.
2. A sample incident ready to explore.
3. The original evidence.
4. An option to run or replay an investigation.
5. The resulting diagnosis.
6. The evaluation findings.
7. The improvement proposal.
8. A comparison of two real investigator versions.

This should be possible without creating an AWS account.

### **Developer experience**

A developer clones the repository and can:

- Install the project from documented instructions.
- Start the frontend and backend.
- Load included test incidents.
- Run the investigation engine with an appropriately configured inference provider.
- Recalculate saved evaluations and benchmarks.
- Inspect Kiro specs and steering.
- Connect the IncidentIQ MCP server to Kiro.
- Reproduce the improvement workflow.

Any replay-only mode should be transparently labeled, and the README must explain the extra configuration needed for fresh AI inference.

### **Deployment requirements**

- Frontend hosted at a stable public URL.
- Persistent backend API.
- Persistent incident and evaluation storage.
- Background processing for long-running investigations.
- Secure model credentials.
- Working data ingestion.
- Health and error reporting.
- Guest/demo mode.
- Clear setup and recovery procedures.

The full implementation must run consistently as described in the submission video.

## **21. Definition of Done — Final acceptance requirements**

This is our product completion contract.

I would not call IncidentIQ finished until the following are true.

| Requirement              | What proves completion                                                       |
| ------------------------ | ---------------------------------------------------------------------------- |
| Real data support        | Successfully ingest and explore genuine infrastructure telemetry             |
| Incident detection       | Identify and manage a reproducible incident                                  |
| Root-cause investigation | Generate a new diagnosis from selected evidence                              |
| Evidence traceability    | Every important diagnosis can be inspected against source records            |
| AI evaluation            | Evaluate an investigation with explainable metric results                    |
| Ground-truth testing     | Correctly compare a labeled case to its verified root cause                  |
| Unknown-cause handling   | Avoid inventing ground-truth accuracy for unlabeled incidents                |
| Kiro feedback            | Turn a concrete evaluation failure into a reviewable development improvement |
| Regression testing       | Rerun the modified agent and identify improvements or regressions            |
| History                  | Preserve investigations, evaluations, versions and changes                   |
| User experience          | All primary screens function without placeholder behavior                    |
| Public deployment        | Judge can access and explore the working product                             |
| Reproducible repository  | Local setup, tests and `.kiro/` usage are documented                         |
| Security                 | No exposed credentials or unrestricted production modification paths         |
| Submission               | All required Devpost links, demonstration and descriptions are complete      |

I would also establish three separate quality measurements during development:

- **Investigation quality:** How often does the agent find the known root cause?
- **Evaluation quality:** How accurately does the evaluator distinguish good and bad investigations?
- **Improvement quality:** Do proposed changes improve performance across multiple incidents without introducing unacceptable regressions?

Those measurements are more meaningful than a single impressive-looking score.

## **22. The product we should ultimately demonstrate**

Imagine this final demonstration:

A judge opens IncidentIQ and selects a real benchmark incident involving an application failure.

The application loads the evidence and shows which services were affected. Its AI investigator searches the data, identifies a probable cause and provides citations. The independent evaluator discovers that the agent missed important evidence and reached the wrong conclusion.

The judge opens the failure report, sees exactly which evidence the investigator overlooked, and inspects the proposed Kiro improvement. We demonstrate how Kiro helped update the investigator. Then we rerun the benchmark and display the actual results of the revised version.

Finally, we show that the change is recorded, tested against other incidents, and available for future regression testing.

That's a memorable demonstration because it proves something uncommon:

**We don't just ask AI to solve production incidents. We test whether the AI deserves to be trusted, and we use its mistakes to improve the next version.**

## **Final project definition**

## **Kiro IncidentIQ**

**AI Incident Investigation, Verification & Continuous Improvement**

IncidentIQ is an evidence-driven incident-response application that collects infrastructure telemetry, detects and investigates failures, produces explainable root-cause reports, evaluates AI investigations against evidence and benchmark ground truth, and integrates with Kiro to turn detected agent weaknesses into tested improvements.

**Our four product pillars:**

1. Real infrastructure evidence and incident investigation.
2. Verifiable AI root-cause analysis.
3. Independent agent evaluation and regression testing.
4. Kiro-native, evidence-driven development improvement.

This is the product vision I recommend committing to. It retains the original EvalKit closed-loop concept, incorporates the AWS incident-response direction you identified, and gives Kiro a substantial, demonstrable role in the finished application.

The next planning artifact should be a **feature-by-feature build backlog with explicit acceptance tests and Kiro ownership**, derived from this product definition. We should use that to drive implementation rather than continually expanding the idea once development begins.