"""The deployment files: the Render blueprint, the example env files and the absence of real keys. Reads files only."""
import re
import subprocess
from pathlib import Path
import yaml
REPO = Path(__file__).resolve().parents[2]
SECRETS = ("INCIDENTIQ_MODEL_API_KEY", "INCIDENTIQ_FALLBACK_API_KEYS", "INCIDENTIQ_JUDGE_CODE")
def service():
    doc = yaml.safe_load((REPO / "render.yaml").read_text())
    assert len(doc["services"]) == 1  # one web service
    return doc["services"][0]
def env(svc):
    return {e["key"]: e for e in svc["envVars"]}
def test_one_free_docker_web_service_checked_through_ping():
    svc = service()
    assert (svc["type"], svc["runtime"], svc["plan"]) == ("web", "docker", "free")
    assert svc["healthCheckPath"] == "/ping"
    assert svc["dockerfilePath"] == "./backend/Dockerfile" and svc["dockerContext"] == "."
def test_judge_mode_is_on_and_secrets_are_not_stored_in_the_file():
    e = env(service())
    assert e["INCIDENTIQ_JUDGE_MODE"]["value"] == "on" and e["INCIDENTIQ_SCHEDULER"]["value"] == "off"
    for name in SECRETS:
        assert e[name] == {"key": name, "sync": False}, name  # asked for at apply time, no value in the repository
    assert "value" not in e["INCIDENTIQ_GOOGLE_FREE_TIER_ACK"] and "value" not in e["INCIDENTIQ_ALLOWED_ORIGINS"]
def test_every_variable_in_the_blueprint_is_read_by_the_backend():
    code = "".join(p.read_text() for p in (REPO / "backend" / "app").rglob("*.py"))
    for key in env(service()):
        assert key == "PORT" or key in code, key
def test_defaults_in_the_blueprint_match_the_code_defaults():
    from app import judge
    from app.investigator import failover
    e = env(service())
    assert int(e["INCIDENTIQ_MODEL_RPM"]["value"]) == failover.primary_limits()[0] and int(e["INCIDENTIQ_MODEL_RPD"]["value"]) == failover.primary_limits()[1]
    assert int(e["INCIDENTIQ_FALLBACK_RPM"]["value"]) == failover.fallback_limits()[0] and int(e["INCIDENTIQ_FALLBACK_RPD"]["value"]) == failover.fallback_limits()[1]
    assert int(e["INCIDENTIQ_JUDGE_LOOPS_PER_DAY"]["value"]) == judge.limit("loop") and int(e["INCIDENTIQ_JUDGE_INVESTIGATIONS_PER_DAY"]["value"]) == judge.limit("investigation")
    assert e["INCIDENTIQ_FALLBACK_MODEL_ID"]["value"] == "gemini-3.5-flash-lite"
def test_the_blueprint_gives_the_backend_no_localhost_keepalive_address():
    assert "INCIDENTIQ_KEEPALIVE_URL" not in env(service())  # Render's own RENDER_EXTERNAL_URL is used
def test_example_files_list_every_new_variable_without_a_value_for_secrets():
    text = (REPO / "backend" / ".env.example").read_text()
    for name in ("INCIDENTIQ_MODEL_RPM", "INCIDENTIQ_MODEL_RPD", "INCIDENTIQ_FALLBACK_API_KEYS", "INCIDENTIQ_GOOGLE_FREE_TIER_ACK", "INCIDENTIQ_FALLBACK_MODEL_ID",
                 "INCIDENTIQ_FALLBACK_REASONING_EFFORT", "INCIDENTIQ_FALLBACK_RPM", "INCIDENTIQ_FALLBACK_RPD", "INCIDENTIQ_KEEPALIVE", "INCIDENTIQ_KEEPALIVE_URL",
                 "INCIDENTIQ_KEEPALIVE_INTERVAL_SECONDS", "INCIDENTIQ_JUDGE_MODE", "INCIDENTIQ_JUDGE_CODE", "INCIDENTIQ_JUDGE_LOOPS_PER_DAY",
                 "INCIDENTIQ_JUDGE_INVESTIGATIONS_PER_DAY", "INCIDENTIQ_DEMO_SNAPSHOT_FILE", "INCIDENTIQ_ALLOWED_ORIGINS"):
        assert re.search(rf"^#?\s*{name}=", text, re.M), f"{name} is not in backend/.env.example"
    for name in SECRETS + ("INCIDENTIQ_GOOGLE_FREE_TIER_ACK",):
        line = next(l for l in text.splitlines() if re.match(rf"^#?\s*{name}=", l))
        assert re.match(rf"^#?\s*{name}=\s*(#.*)?$", line), f"{name} must have no value in the example file"
    assert "INCIDENTIQ_API_URL" in (REPO / "frontend" / ".env.example").read_text()
def test_no_real_keys_in_the_repository():
    files = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], cwd=REPO, capture_output=True, text=True, check=True).stdout.split("\0")
    patterns = [re.compile(r"sk-or-v1-[A-Za-z0-9]{24,}"), re.compile(r"AIza[0-9A-Za-z_\-]{35}"), re.compile(r"(?:sk|rk)-[A-Za-z0-9]{32,}")]
    offenders = []
    for name in filter(None, files):
        path = REPO / name
        if not path.is_file() or path.stat().st_size > 2_000_000 or path.suffix in {".sqlite", ".png", ".webm", ".woff2", ".jpg", ".gif", ".ico"}:
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        offenders += [name for p in patterns if p.search(text)]
    assert offenders == []
