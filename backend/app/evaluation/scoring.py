"""Versioned scoring configuration and the overall-score rule."""
from __future__ import annotations
import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

CONFIG_DIR = Path(__file__).resolve().parents[2] / "scoring_config"
EVALUATOR_VERSION = "1.2.0"  # 1.2.0: tool_use_correctness permits the tools of the agent version that produced the run (fallback: default four-tool allowlist)
# 1.1.0: component_only matching policy; evidence_support n/a without labeled supporting evidence


@dataclass(frozen=True)
class ScoringConfig:
    version: str
    config_hash: str
    weights: dict
    critical_failures: tuple[str, ...]
    score_cap_on_critical: float
    evidence_support_min_recall: float


def load_scoring_config(version: str = "v1", config_dir: Path | None = None) -> ScoringConfig:
    raw_bytes = ((config_dir or CONFIG_DIR) / f"scoring.{version}.json").read_bytes()
    raw = json.loads(raw_bytes)
    return ScoringConfig(raw["version"], hashlib.sha256(raw_bytes).hexdigest(), dict(raw["weights"]), tuple(raw["critical_failures"]),
                         float(raw["score_cap_on_critical"]), float(raw["evidence_support_min_recall"]))


def compute_overall(metrics: list[dict], failures: list[dict], has_answer: bool, labeled: bool, cfg: ScoringConfig) -> dict:
    """Weighted mean over scoreable metrics (status pass/fail with a numeric value). Never defaults to 0 or 100."""
    basis = "labeled" if labeled else "process_only"
    if not has_answer:
        return {"overall_score": None, "score_cap_applied": False, "score_basis": basis, "score_note": "Run produced no answer; nothing to score.", "scored_metrics": []}
    scored = [m for m in metrics if m["status"] in ("pass", "fail") and m["value"] is not None and cfg.weights.get(m["id"], 0) > 0]
    if not scored:
        return {"overall_score": None, "score_cap_applied": False, "score_basis": basis, "score_note": "No applicable metric could be computed.", "scored_metrics": []}
    total_weight = sum(cfg.weights[m["id"]] for m in scored)
    score = 100 * sum(cfg.weights[m["id"]] * m["value"] for m in scored) / total_weight
    critical = sorted({f["code"] for f in failures if f["code"] in cfg.critical_failures})
    capped = bool(critical) and score > cfg.score_cap_on_critical
    if capped:
        score = cfg.score_cap_on_critical
    note = "Process and evidence-quality score only; root-cause accuracy is unverified." if not labeled else "Weighted mean of applicable deterministic metrics."
    if capped:
        note += f" Capped at {cfg.score_cap_on_critical:g} because of critical failure(s): {', '.join(critical)}."
    return {"overall_score": round(score, 2), "score_cap_applied": capped, "score_basis": basis, "score_note": note,
            "scored_metrics": [m["id"] for m in scored]}
