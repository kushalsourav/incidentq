"""Environment variable naming, .env loading and credential secrecy."""
import logging
import os
import re
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from app.envfile import load_env_file, parse_env_text
from app.investigator.openai_compatible import OpenAICompatibleProvider
from app.main import app

REPO = Path(__file__).resolve().parents[2]
KEY = "sk-env-file-SECRET-abc123"


def test_parse_env_text_accepts_only_incidentiq_names():
    text = "# comment\n\nINCIDENTIQ_MODEL_ID=gpt-x\nexport INCIDENTIQ_MODEL_API_KEY='" + KEY + "'\nINCIDENTIQ_MODEL_BASE_URL=\"http://h/v1\"  \nOPENAI_API_KEY=nope\nPATH=/evil\nINCIDENTQ_MODEL_ID=typo\nINCIDENTIQ_MODEL_PROVIDER=openai_compatible # inline\n"
    assert parse_env_text(text) == {"INCIDENTIQ_MODEL_ID": "gpt-x", "INCIDENTIQ_MODEL_API_KEY": KEY, "INCIDENTIQ_MODEL_BASE_URL": "http://h/v1", "INCIDENTIQ_MODEL_PROVIDER": "openai_compatible"}


def test_real_environment_wins_and_empty_values_are_ignored(tmp_path):
    f = tmp_path / ".env"
    f.write_text("INCIDENTIQ_MODEL_ID=from-file\nINCIDENTIQ_MODEL_API_KEY=\nINCIDENTIQ_MODEL_PROVIDER=openai_compatible\n")
    f.chmod(0o600)
    env = {"INCIDENTIQ_MODEL_ID": "from-shell"}
    loaded = load_env_file(f, env)
    assert env["INCIDENTIQ_MODEL_ID"] == "from-shell" and env["INCIDENTIQ_MODEL_PROVIDER"] == "openai_compatible"
    assert "INCIDENTIQ_MODEL_API_KEY" not in env
    assert loaded == ["INCIDENTIQ_MODEL_PROVIDER"]


def test_missing_file_is_fine_and_permissive_mode_warns_without_values(tmp_path, caplog):
    assert load_env_file(tmp_path / "absent.env", {}) == []
    f = tmp_path / ".env"
    f.write_text(f"INCIDENTIQ_MODEL_API_KEY={KEY}\n")
    f.chmod(0o644)
    with caplog.at_level(logging.WARNING, logger="incidentiq.env"):
        env: dict = {}
        assert load_env_file(f, env) == ["INCIDENTIQ_MODEL_API_KEY"]
    assert "readable by other users" in caplog.text and KEY not in caplog.text


def test_app_startup_loads_env_file_and_health_never_shows_the_key(tmp_path, monkeypatch):
    f = tmp_path / "test.env"
    f.write_text(f"INCIDENTIQ_MODEL_PROVIDER=openai_compatible\nINCIDENTIQ_MODEL_ID=file-model\nINCIDENTIQ_MODEL_API_KEY={KEY}\n"
                 "INCIDENTIQ_MODEL_BASE_URL=http://127.0.0.1:9/v1\n")  # loopback test endpoint (free-only policy)
    f.chmod(0o600)
    monkeypatch.setenv("INCIDENTIQ_ENV_FILE", str(f))
    for name in ("INCIDENTIQ_MODEL_PROVIDER", "INCIDENTIQ_MODEL_ID", "INCIDENTIQ_MODEL_API_KEY", "INCIDENTIQ_MODEL_BASE_URL"):
        monkeypatch.delenv(name, raising=False)
    try:
        with TestClient(app) as client:
            r = client.get("/health")
            assert r.json()["ai_investigator_available"] is True and r.json()["ai_investigator_reason"] is None
            assert KEY not in r.text and KEY not in client.get("/api/incidents").text
    finally:
        for name in ("INCIDENTIQ_MODEL_PROVIDER", "INCIDENTIQ_MODEL_ID", "INCIDENTIQ_MODEL_API_KEY", "INCIDENTIQ_MODEL_BASE_URL"):
            os.environ.pop(name, None)


def _unreadable_env_file(tmp_path, name="secret-model.env"):
    """A real file with credentials-like content that this process cannot read (chmod 000). Skips when it can still be read (root)."""
    f = tmp_path / "locked-dir" / name
    f.parent.mkdir()
    f.write_text(f"INCIDENTIQ_MODEL_PROVIDER=openai_compatible\nINCIDENTIQ_MODEL_ID=file-model\nINCIDENTIQ_MODEL_API_KEY={KEY}\n")
    f.chmod(0o000)
    try:
        f.read_text()
    except PermissionError:
        return f
    f.chmod(0o600)
    pytest.skip("this process can read a chmod 000 file (running as root); the unreadable-secret case cannot be reproduced")


def test_unreadable_env_file_logs_only_file_name_and_error_type(tmp_path, caplog):
    """Requirement 15.3: an unreadable secrets file is reported by name and error type, never by content or directory."""
    f = _unreadable_env_file(tmp_path)
    try:
        env: dict = {}
        with caplog.at_level(logging.DEBUG, logger="incidentiq.env"):
            assert load_env_file(f, env) == []
        assert env == {}  # nothing was loaded
        assert caplog.records, "an unreadable secrets file must be reported, not skipped silently"
        text = caplog.text
        assert f.name in text and "PermissionError" in text
        for forbidden in (KEY, "INCIDENTIQ_MODEL_API_KEY", "file-model", "openai_compatible", str(f.parent), "locked-dir"):
            assert forbidden not in text, f"log output leaked {forbidden!r}"
        assert all(r.exc_info is None for r in caplog.records)  # no traceback (it would carry the full path)
    finally:
        f.chmod(0o600)


def test_backend_starts_without_a_model_when_the_secrets_file_is_unreadable(tmp_path, monkeypatch, caplog):
    f = _unreadable_env_file(tmp_path)
    monkeypatch.setenv("INCIDENTIQ_ENV_FILE", str(f))
    for name in ("INCIDENTIQ_MODEL_PROVIDER", "INCIDENTIQ_MODEL_ID", "INCIDENTIQ_MODEL_API_KEY", "INCIDENTIQ_MODEL_BASE_URL"):
        monkeypatch.delenv(name, raising=False)
    try:
        with caplog.at_level(logging.WARNING, logger="incidentiq.env"):
            with TestClient(app) as client:
                health = client.get("/health")
                assert health.status_code == 200
                body = health.json()
                assert body["ai_investigator_available"] is False and body["ai_investigator_reason"]
                assert client.get("/api/incidents").status_code == 200  # the rest of the app works
                assert client.post("/api/incidents/sample_checkout/investigations").status_code == 503  # no model: clear refusal
                assert KEY not in health.text
        assert "PermissionError" in caplog.text and f.name in caplog.text and KEY not in caplog.text
        assert all(name not in os.environ for name in ("INCIDENTIQ_MODEL_API_KEY", "INCIDENTIQ_MODEL_ID"))
    finally:
        f.chmod(0o600)


def test_provider_repr_does_not_include_the_key():
    p = OpenAICompatibleProvider("m", KEY, "http://x/v1")
    assert KEY not in repr(p) and KEY not in str(p)


def test_env_var_prefix_is_standardized_everywhere():
    """Every INCIDENT?_ style variable in code, docs and examples uses the INCIDENTIQ_ prefix (guards against INCIDENTQ_ typos)."""
    pattern = re.compile(r"\bINCIDENT[A-Z]*_[A-Z0-9_]+")
    skip = {".git", "node_modules", ".venv", ".next", "__pycache__", ".pytest_cache", "test-results", "playwright-report"}
    offenders = []
    for path in REPO.rglob("*"):
        if path.is_dir() or any(part in skip for part in path.parts) or path.suffix not in {".py", ".ts", ".tsx", ".mjs", ".md", ".example", ".json", ".env"}:
            continue
        if path.name == "test_env_config.py" or path.name == "KIRO_BUILD_LOG.md":
            continue
        for name in pattern.findall(path.read_text(encoding="utf-8", errors="ignore")):
            if not name.startswith("INCIDENTIQ_"):
                offenders.append((str(path.relative_to(REPO)), name))
    assert offenders == []


def test_example_files_only_document_variables_the_code_reads():
    backend_code = "".join(p.read_text() for p in (REPO / "backend" / "app").rglob("*.py"))
    for name in re.findall(r"^#?\s*(INCIDENTIQ_[A-Z_]+)=", (REPO / "backend" / ".env.example").read_text(), re.M):
        assert name in backend_code, f"backend/.env.example documents {name} but the backend never reads it"
    frontend_code = "".join(p.read_text() for p in (REPO / "frontend" / "src").rglob("*.ts"))
    for name in re.findall(r"^#?\s*(INCIDENTIQ_[A-Z_]+)=", (REPO / "frontend" / ".env.example").read_text(), re.M):
        assert name in frontend_code, f"frontend/.env.example documents {name} but the frontend never reads it"


def test_env_example_has_no_values_for_secrets():
    for line in (REPO / "backend" / ".env.example").read_text().splitlines():
        if line.startswith("INCIDENTIQ_MODEL_API_KEY="):
            assert line == "INCIDENTIQ_MODEL_API_KEY="
