"""Read-only OpenSearch connector: `POST /<index>/_search` with a time range, sort and `search_after`.

Only the `_search` endpoint is called. The host must be listed in INCIDENTIQ_OPENSEARCH_ALLOWED_HOSTS (comma
separated) so the unauthenticated local API cannot be used to reach arbitrary hosts. HTTPS is required except for
localhost. A basic-auth password is read from the environment variable named in `password_env`; it is never stored.
"""
from __future__ import annotations
import os
import re
from datetime import datetime, timezone
from urllib.parse import quote, urlparse
import httpx
from ..ingestion import make_record
from .base import FetchResult, SourceError, structured_fields

INDEX_RE = re.compile(r"^[a-z0-9][a-z0-9._*,-]{0,254}$")
FIELD_RE = re.compile(r"^[A-Za-z0-9_@.\-]{1,100}$")
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
PAGE = 500


def allowed_hosts() -> set[str]:
    return {h.strip().lower() for h in os.environ.get("INCIDENTIQ_OPENSEARCH_ALLOWED_HOSTS", "").split(",") if h.strip()}


def validate_config(cfg: dict) -> dict:
    url = str(cfg.get("url", "")).rstrip("/")
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme not in ("http", "https") or not host:
        raise SourceError("invalid_config", "url must be an http(s) URL")
    if parsed.username or parsed.password:
        raise SourceError("invalid_config", "Do not put credentials in the URL; use username and password_env")
    if parsed.scheme == "http" and host not in LOCAL_HOSTS:
        raise SourceError("invalid_config", "Plain HTTP is only allowed for localhost; use https")
    if host not in allowed_hosts():
        raise SourceError("invalid_config", f"Host {host} is not in INCIDENTIQ_OPENSEARCH_ALLOWED_HOSTS")
    if parsed.path not in ("", "/") or parsed.query:
        raise SourceError("invalid_config", "url must be the cluster base URL without a path")
    index = str(cfg.get("index", ""))
    if not INDEX_RE.match(index):
        raise SourceError("invalid_config", "index must be a lowercase OpenSearch index name or pattern")
    out = {"url": url, "index": index, "time_field": str(cfg.get("time_field", "@timestamp")), "tiebreaker_field": cfg.get("tiebreaker_field") or None,
           "message_field": str(cfg.get("message_field", "message")), "service_field": cfg.get("service_field") or None, "level_field": cfg.get("level_field") or None,
           "query": str(cfg.get("query", ""))[:1000], "username": cfg.get("username") or None, "password_env": cfg.get("password_env") or None,
           "verify_tls": True}  # not configurable through the API: certificate verification is always on
    for key in ("time_field", "message_field", "service_field", "level_field", "tiebreaker_field"):
        if out[key] is not None and not FIELD_RE.match(out[key]):
            raise SourceError("invalid_config", f"{key} is not a valid field name")
    if out["password_env"] is not None and not re.match(r"^INCIDENTIQ_OPENSEARCH_[A-Z0-9_]{1,50}$", out["password_env"]):
        # a dedicated prefix: a source can never be pointed at the model key or any other backend secret
        raise SourceError("invalid_config", "password_env must name an INCIDENTIQ_OPENSEARCH_* environment variable")
    return out


def _get_path(doc: dict, dotted: str | None):
    if not dotted:
        return None
    if dotted in doc:
        return doc[dotted]
    cur = doc
    for part in dotted.split("."):
        if not isinstance(cur, dict) or part not in cur:
            return None
        cur = cur[part]
    return cur


def _to_ms(value) -> int | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return int(value)  # numbers are epoch milliseconds (OpenSearch's default date format: ...||epoch_millis); no guessing
    if isinstance(value, str):
        try:
            dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return int(dt.timestamp() * 1000)
    return None


class OpenSearchConnector:
    kind = "opensearch"

    def __init__(self, config: dict, transport: httpx.BaseTransport | None = None, timeout: float = 20.0):
        self.cfg = validate_config(config)
        self._transport = transport
        self._timeout = timeout

    def describe(self) -> dict:
        return {"url": self.cfg["url"], "index": self.cfg["index"], "password_env_set": bool(self.cfg["password_env"] and os.environ.get(self.cfg["password_env"]))}

    def _client(self) -> httpx.Client:
        auth = None
        if self.cfg["username"]:
            password = os.environ.get(self.cfg["password_env"] or "", "")
            if not password:
                raise SourceError("no_credentials", f"username is set but {self.cfg['password_env'] or 'password_env'} is not set in the backend environment")
            auth = (self.cfg["username"], password)
        return httpx.Client(base_url=self.cfg["url"], auth=auth, timeout=self._timeout, verify=self.cfg["verify_tls"], transport=self._transport, follow_redirects=False)

    def fetch(self, start_ms: int, end_ms: int, max_events: int) -> FetchResult:
        c = self.cfg
        sort = [{c["time_field"]: {"order": "asc"}}] + ([{c["tiebreaker_field"]: {"order": "asc"}}] if c["tiebreaker_field"] else [])
        must: list[dict] = [{"range": {c["time_field"]: {"gte": start_ms, "lte": end_ms, "format": "epoch_millis"}}}]
        if c["query"]:
            must.append({"query_string": {"query": c["query"]}})
        body: dict = {"size": min(PAGE, max_events), "query": {"bool": {"filter": must}}, "sort": sort, "track_total_hits": False}
        records, fetched, newest, truncated = [], 0, None, False
        notes = [] if c["tiebreaker_field"] else ["No tiebreaker_field configured: documents with identical timestamps may be skipped or repeated across pages."]
        path = f"/{quote(c['index'], safe='*,')}/_search"
        try:
            with self._client() as client:
                while True:
                    resp = client.post(path, json=body)
                    if resp.status_code in (401, 403):
                        raise SourceError("access_denied", f"OpenSearch returned HTTP {resp.status_code}")
                    if resp.status_code == 404:
                        raise SourceError("not_found", f"Index {c['index']} not found")
                    if resp.status_code == 429:
                        raise SourceError("throttled", "OpenSearch returned HTTP 429")
                    if resp.status_code >= 400:
                        raise SourceError("bad_response", f"OpenSearch returned HTTP {resp.status_code}")
                    try:
                        hits = resp.json()["hits"]["hits"]
                    except (ValueError, KeyError, TypeError) as exc:
                        raise SourceError("bad_response", "Response has no hits.hits") from exc
                    for h in hits:
                        src = h.get("_source") or {}
                        ms = _to_ms(_get_path(src, c["time_field"]))
                        raw_msg = _get_path(src, c["message_field"])
                        text = raw_msg if isinstance(raw_msg, str) else str(raw_msg if raw_msg is not None else src)[:4000]
                        attrs, level, service, body_text = structured_fields(text)
                        level = str(_get_path(src, c["level_field"]) or level or "INFO").upper()
                        service = str(_get_path(src, c["service_field"]) or service or c["index"])
                        ext = f"{h.get('_index', c['index'])}/{h.get('_id', '')}"
                        records.append(make_record(message=body_text, service=service, level="WARN" if level == "WARNING" else level,
                                                   timestamp=None if ms is None else datetime.fromtimestamp(ms / 1000, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z",
                                                   attributes={**attrs, "opensearch_index": h.get("_index"), "opensearch_id": h.get("_id")},
                                                   source_file=f"opensearch:{c['index']}", external_id=ext))
                        fetched += 1
                        if ms is not None:
                            newest = ms if newest is None else max(newest, ms)
                        if fetched >= max_events:
                            break
                    if fetched >= max_events:
                        truncated = len(hits) > 0
                        break
                    if len(hits) < body["size"] or not hits or "sort" not in hits[-1]:
                        break
                    body["search_after"] = hits[-1]["sort"]
        except httpx.TimeoutException as exc:
            raise SourceError("timeout", "OpenSearch request timed out") from exc
        except httpx.HTTPError as exc:
            raise SourceError("unreachable", f"OpenSearch request failed: {type(exc).__name__}") from exc
        return FetchResult(records=records, fetched=fetched, cursor_ms=newest, truncated=truncated, notes=notes)
