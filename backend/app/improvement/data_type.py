"""What kind of data an incident has, from its stored evidence: metrics only, logs only, or both. The improver reads this to see whether a failure comes from a missing tool."""
from __future__ import annotations
from ..store import connect
METRIC_TOOLS = ("rank_metric_changes", "compare_windows")
def data_type(incident_id: str) -> str:
    with connect() as conn:
        kinds = {r["kind"] for r in conn.execute("SELECT DISTINCT kind FROM evidence WHERE incident_id=?", (incident_id,))}
    metrics = "metric" in kinds
    logs = bool(kinds - {"metric", "structure", "alert"})
    return "metrics and logs" if metrics and logs else "metrics only" if metrics else "logs only" if logs else "no data"
def lacks_metric_tools(tools: list[str], spec_count: int = 0) -> bool:
    return not any(t in METRIC_TOOLS for t in tools) and spec_count == 0
