"""Task 20.2: bounded, paginated, optionally time-ordered evidence read (Requirements 10.4, 12.1, 12.2, 14.1, 14.3)."""
import json
import pytest
from app.ingestion import insert_incident, parse_evidence
from tests.conftest import dump_tables


def _jsonl(rows: list[dict]) -> bytes:
    return ("\n".join(json.dumps(r) for r in rows) + "\n").encode()


def _make(rows_by_file: dict[str, list[dict]], title="paging") -> str:
    records = []
    for name, rows in rows_by_file.items():
        records += parse_evidence(_jsonl(rows), name)
    return insert_incident(title, "user-upload", records)["id"]


def _dense(n=230) -> str:
    """n events in one file: out-of-order timestamps with many duplicates, every 7th event untimed."""
    rows = []
    for i in range(n):
        row = {"service": f"svc{i % 3}", "level": "INFO", "message": f"event {i}"}
        if i % 7 != 0:
            row["timestamp"] = f"2026-11-20T10:{(i * 13) % 5:02d}:{(i * 7) % 4:02d}Z"
        rows.append(row)
    return _make({"a.jsonl": rows})


def _get(client, iid, **params):
    r = client.get(f"/api/incidents/{iid}/evidence", params=params)
    return r


def _all(client, iid, order, limit=60):
    out, offset = [], 0
    while True:
        body = _get(client, iid, order=order, limit=limit, offset=offset).json()
        out += body["items"]
        if not body["truncated"]:
            return out, body
        offset += limit


def test_defaults_unchanged_200_rows_in_source_line_order_with_items_key(client):
    iid = _dense(230)
    body = _get(client, iid).json()
    assert len(body["items"]) == 200
    lines = [r["source_line"] for r in body["items"]]
    assert lines == sorted(lines) and lines[0] == 1
    assert body["total"] == 230 and body["limit"] == 200 and body["offset"] == 0 and body["truncated"] is True


def test_not_truncated_when_everything_fits(client):
    iid = _make({"a.jsonl": [{"service": "s", "level": "INFO", "message": "m", "timestamp": "2026-11-20T10:00:00Z"}]})
    body = _get(client, iid).json()
    assert (len(body["items"]), body["total"], body["truncated"]) == (1, 1, False)


@pytest.mark.parametrize("order", ["line", "time"])
def test_pagination_covers_every_row_exactly_once(client, order):
    iid = _dense(230)
    rows, last = _all(client, iid, order)
    ids = [r["id"] for r in rows]
    assert len(ids) == 230 == last["total"] and len(set(ids)) == 230
    assert set(ids) == {r["id"] for r in _all(client, iid, "line", limit=500)[0]}


def test_time_order_is_deterministic_with_ties_untimed_last_and_fractions(client):
    iid = _make({
        "b.jsonl": [
            {"service": "s", "level": "INFO", "message": "b1 tie", "timestamp": "2026-11-20T10:00:05Z"},
            {"service": "s", "level": "INFO", "message": "b2 untimed"},
            {"service": "s", "level": "INFO", "message": "b3 early", "timestamp": "2026-11-20T10:00:01Z"},
        ],
        "a.jsonl": [
            {"service": "s", "level": "INFO", "message": "a1 tie", "timestamp": "2026-11-20T10:00:05Z"},
            {"service": "s", "level": "INFO", "message": "a2 fraction", "timestamp": "2026-11-20T10:00:05.500Z"},
            {"service": "s", "level": "INFO", "message": "a3 offset", "timestamp": "2026-11-20T13:00:03+03:00"},
            {"service": "s", "level": "INFO", "message": "a4 untimed"},
        ],
    })
    first = _get(client, iid, order="time").json()["items"]
    again = _get(client, iid, order="time").json()["items"]
    assert first == again
    assert [r["message"] for r in first] == ["b3 early", "a3 offset", "a1 tie", "b1 tie", "a2 fraction", "a4 untimed", "b2 untimed"]
    # ties on ts_utc break by source_file, then source_line; untimed rows keep the same tie-break and come last
    timed = [r for r in first if r["ts_utc"]]
    assert all(r["ts_utc"] for r in first[: len(timed)]) and not any(r["ts_utc"] for r in first[len(timed):])


def test_time_order_is_independent_of_insert_order(client):
    rows = [{"service": "s", "level": "INFO", "message": f"m{i}", "timestamp": f"2026-11-20T10:00:{i % 10:02d}Z"} for i in range(30)]
    a = _make({"a.jsonl": rows}, "x")
    b = _make({"a.jsonl": list(reversed(rows))}, "y")
    key = lambda iid: [(r["ts_utc"], r["source_file"]) for r in _get(client, iid, order="time", limit=500).json()["items"]]
    assert key(a) == key(b)


def test_query_filter_counts_in_total(client):
    iid = _dense(60)
    body = _get(client, iid, query="event 1", limit=5).json()
    assert body["total"] == 11 and len(body["items"]) == 5 and body["truncated"] is True


def test_offset_past_the_end_is_empty_not_error(client):
    iid = _dense(10)
    body = _get(client, iid, offset=50).json()
    assert body["items"] == [] and body["total"] == 10 and body["truncated"] is False


@pytest.mark.parametrize("params", [{"limit": 0}, {"limit": 501}, {"limit": -1}, {"offset": -1}, {"order": "bogus"}, {"limit": "x"}])
def test_bounds_are_validated_with_422(client, params):
    iid = _dense(5)
    assert _get(client, iid, **params).status_code == 422


def test_limit_bounds_are_accepted_at_the_edges(client):
    iid = _dense(5)
    assert len(_get(client, iid, limit=1).json()["items"]) == 1
    assert _get(client, iid, limit=500).status_code == 200


def test_unknown_incident_is_404(client):
    assert _get(client, "inc_nope").status_code == 404


def test_get_works_in_public_demo_mode(client, monkeypatch):
    iid = _dense(5)
    monkeypatch.delenv("INCIDENTIQ_READ_ONLY", raising=False)
    monkeypatch.setenv("INCIDENTIQ_PUBLIC_DEMO", "on")
    r = _get(client, iid, order="time", limit=3)
    assert r.status_code == 200 and len(r.json()["items"]) == 3


def test_payload_has_no_label_or_ground_truth_fields_and_reads_write_nothing(client):
    iid = _dense(20)
    before = dump_tables(("evidence", "incidents", "investigation_runs", "evaluations", "incident_events"))
    r = _get(client, iid, order="time", limit=10)
    text = r.text.lower()
    for forbidden in ("ground_truth", "expected_outcome", "label", "root_cause", "mechanism"):
        assert forbidden not in text
    assert set(r.json()) == {"items", "total", "limit", "offset", "truncated"}
    assert dump_tables(("evidence", "incidents", "investigation_runs", "evaluations", "incident_events")) == before
