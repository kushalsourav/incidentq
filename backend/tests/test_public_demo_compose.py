"""Public-demo compose override and its entrypoint (public-demo prerequisite C).
WRITTEN 2026-11-30 under an owner instruction "write code only": this file has NOT been run. It reads the YAML and runs the shell
entrypoint against temporary files only; it never starts Docker and never touches backend/data.
"""
import shutil
import subprocess
from pathlib import Path
import pytest
yaml = pytest.importorskip("yaml")
REPO = Path(__file__).resolve().parents[2]
OVERRIDE = REPO / "docker-compose.public-demo.yml"
SCRIPT = REPO / "backend" / "demo_entrypoint.sh"


def _load(path):
    class Loader(yaml.SafeLoader):
        pass
    # !reset and !override are Compose merge tags; here they are read as their plain value.
    for tag in ("!reset", "!override"):
        Loader.add_constructor(tag, lambda loader, node: loader.construct_sequence(node, deep=True) if isinstance(node, yaml.SequenceNode)
                               else loader.construct_mapping(node, deep=True) if isinstance(node, yaml.MappingNode) else loader.construct_scalar(node))
    return yaml.load(path.read_text(encoding="utf-8"), Loader)


@pytest.fixture(scope="module")
def override():
    return _load(OVERRIDE)


@pytest.fixture(scope="module")
def base():
    return yaml.safe_load((REPO / "docker-compose.yml").read_text(encoding="utf-8"))


def test_public_demo_and_read_only_are_on_for_both_services_and_the_scheduler_is_off(override):
    for name in ("backend", "frontend"):
        env = override["services"][name]["environment"]
        assert env["INCIDENTIQ_PUBLIC_DEMO"] == "on" and env["INCIDENTIQ_READ_ONLY"] == "on", name
    backend_env = override["services"]["backend"]["environment"]
    assert backend_env["INCIDENTIQ_SCHEDULER"] == "off" and backend_env["INCIDENTIQ_SEED_HELDOUT"] == "off"
    assert override["services"]["frontend"]["environment"]["INCIDENTIQ_API_URL"] == "http://backend:8000"


def test_no_credentials_secret_or_env_file_are_configured(override):
    for service in override["services"].values():
        assert "env_file" not in service
        assert service.get("secrets", []) == []
        for name in service.get("environment", {}):
            assert not any(word in name for word in ("MODEL", "API_KEY", "TOKEN", "SECRET", "PASSWORD")), name
    assert not override.get("secrets")


def test_backend_is_not_published_and_the_frontend_only_on_localhost(override, base):
    assert "ports" not in override["services"]["backend"] and "ports" not in base["services"]["backend"]
    assert all(p.startswith("127.0.0.1:") for p in base["services"]["frontend"]["ports"])
    assert "ports" not in override["services"]["frontend"]  # the override must not add a public binding


def test_identity_and_hardening_are_not_overridden(override, base):
    for service in override["services"].values():
        for key in ("user", "privileged", "cap_add", "read_only", "cap_drop", "security_opt"):
            assert key not in service, key
    assert base["services"]["backend"]["read_only"] is True and base["services"]["backend"]["cap_drop"] == ["ALL"]


def test_snapshot_is_a_read_only_bind_that_cannot_create_a_host_directory_and_data_volume_is_kept(override, base):
    mounts = [v for v in override["services"]["backend"]["volumes"] if isinstance(v, dict)]
    assert len(mounts) == 1
    mount = mounts[0]
    assert mount["read_only"] is True and mount["bind"]["create_host_path"] is False and mount["target"] == "/snapshot/incidentiq.demo.sqlite"
    assert "build/demo/incidentiq.demo.sqlite" in mount["source"]
    assert base["services"]["backend"]["volumes"] == ["incidentiq-data:/data"]  # the base volume is merged in, not replaced


def test_health_checks_restart_policy_and_dependency(override):
    backend, frontend = override["services"]["backend"], override["services"]["frontend"]
    assert "/health" in " ".join(backend["healthcheck"]["test"]) and "/health" in " ".join(frontend["healthcheck"]["test"])
    assert frontend["depends_on"] == {"backend": {"condition": "service_healthy"}}
    assert backend["restart"] == frontend["restart"] == "unless-stopped"
    assert backend["entrypoint"][-1].endswith("demo_entrypoint.sh") and backend["command"][:3] == ["python", "-m", "uvicorn"]


def test_the_default_compose_file_still_has_its_credentialed_local_path(base):
    assert base["services"]["backend"]["secrets"] == ["incidentiq.env"]
    assert base["services"]["frontend"]["depends_on"] == ["backend"]
    assert "entrypoint" not in base["services"]["backend"]


# --- the entrypoint script, run against temporary files ---
def _run(tmp_path, snapshot_bytes=None, existing_db=None):
    data = tmp_path / "data"
    data.mkdir(exist_ok=True)
    snap = tmp_path / "snap.sqlite"
    if snapshot_bytes is not None:
        snap.write_bytes(snapshot_bytes)
    db = data / "incidentiq.sqlite"
    if existing_db is not None:
        db.write_bytes(existing_db)
    env = {"PATH": "/usr/bin:/bin", "INCIDENTIQ_DB_PATH": str(db), "INCIDENTIQ_DEMO_SNAPSHOT_FILE": str(snap)}
    result = subprocess.run(["sh", str(SCRIPT), "echo", "started"], env=env, capture_output=True, text=True, timeout=30)
    return result, db


GOOD = b"SQLite format 3\x00" + b"x" * 100


@pytest.mark.skipif(shutil.which("sh") is None, reason="needs a POSIX shell")
def test_first_start_copies_the_snapshot_then_starts_the_command(tmp_path):
    result, db = _run(tmp_path, snapshot_bytes=GOOD)
    assert result.returncode == 0 and "started" in result.stdout and "first start" in result.stdout
    assert db.read_bytes() == GOOD and (db.stat().st_mode & 0o777) == 0o600
    assert not (db.parent / "incidentiq.sqlite.part").exists()


@pytest.mark.skipif(shutil.which("sh") is None, reason="needs a POSIX shell")
def test_restart_keeps_the_existing_database_and_does_not_recopy(tmp_path):
    result, db = _run(tmp_path, snapshot_bytes=GOOD, existing_db=b"my existing database")
    assert result.returncode == 0 and "started" in result.stdout
    assert db.read_bytes() == b"my existing database"


@pytest.mark.skipif(shutil.which("sh") is None, reason="needs a POSIX shell")
def test_existing_database_needs_no_snapshot_at_all(tmp_path):
    result, db = _run(tmp_path, snapshot_bytes=None, existing_db=b"kept")
    assert result.returncode == 0 and db.read_bytes() == b"kept"


@pytest.mark.skipif(shutil.which("sh") is None, reason="needs a POSIX shell")
@pytest.mark.parametrize("snapshot", [None, b"", b"this is not a database file"])
def test_refuses_to_start_without_a_usable_snapshot_when_there_is_no_database(tmp_path, snapshot):
    result, db = _run(tmp_path, snapshot_bytes=snapshot)
    assert result.returncode != 0 and "started" not in result.stdout and not db.exists()
