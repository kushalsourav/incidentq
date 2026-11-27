"""Read-only AWS CloudWatch Logs connector using FilterLogEvents (boto3).

API: https://docs.aws.amazon.com/AmazonCloudWatchLogs/latest/APIReference/API_FilterLogEvents.html
- startTime/endTime are epoch milliseconds; results are oldest first by default.
- Pagination continues while a nextToken is returned, even across empty pages.
- Required IAM permission: logs:FilterLogEvents on the log group. No write API is ever called.
Credentials come from the standard AWS provider chain (environment, shared config, instance role). They are never
stored or logged.
"""
from __future__ import annotations
import re
from datetime import datetime, timezone
from ..ingestion import make_record
from .base import FetchResult, SourceError, structured_fields

REGION_RE = re.compile(r"^[a-z]{2}(-gov)?-[a-z]+-\d$")
GROUP_RE = re.compile(r"^[\.\-_/#A-Za-z0-9]{1,512}$")
PREFIX_RE = re.compile(r"^[^:*]{1,512}$")
MAX_PAGES = 200
IAM_POLICY = {"Version": "2012-10-17", "Statement": [{"Effect": "Allow", "Action": ["logs:FilterLogEvents"],
                                                      "Resource": "arn:aws:logs:<region>:<account-id>:log-group:<log-group-name>:*"}]}


def validate_config(cfg: dict) -> dict:
    region = str(cfg.get("region", ""))
    group = str(cfg.get("log_group_name", ""))
    if not REGION_RE.match(region):
        raise SourceError("invalid_config", "region must be an AWS region such as eu-west-1")
    if not GROUP_RE.match(group):
        raise SourceError("invalid_config", "log_group_name does not match the CloudWatch Logs name pattern")
    prefix = cfg.get("log_stream_name_prefix") or None
    if prefix is not None and not PREFIX_RE.match(prefix):
        raise SourceError("invalid_config", "log_stream_name_prefix contains ':' or '*'")
    pattern = str(cfg.get("filter_pattern", ""))
    if len(pattern) > 1024:
        raise SourceError("invalid_config", "filter_pattern is longer than 1024 characters")
    return {"region": region, "log_group_name": group, "log_stream_name_prefix": prefix, "filter_pattern": pattern,
            "service_name": str(cfg.get("service_name") or group.strip("/").split("/")[-1] or "cloudwatch")[:100]}


def _classify(exc: Exception) -> SourceError:
    from botocore.exceptions import ClientError, ConnectTimeoutError, EndpointConnectionError, NoCredentialsError, ReadTimeoutError
    if isinstance(exc, NoCredentialsError):
        return SourceError("no_credentials", "No AWS credentials found in the backend's provider chain")
    if isinstance(exc, (ConnectTimeoutError, ReadTimeoutError)):
        return SourceError("timeout", "CloudWatch Logs request timed out")
    if isinstance(exc, EndpointConnectionError):
        return SourceError("unreachable", "Could not reach the CloudWatch Logs endpoint")
    if isinstance(exc, ClientError):
        code = exc.response.get("Error", {}).get("Code", "")
        mapped = {"AccessDeniedException": "access_denied", "UnrecognizedClientException": "access_denied", "ResourceNotFoundException": "not_found",
                  "ThrottlingException": "throttled", "InvalidParameterException": "invalid_config", "ServiceUnavailableException": "unreachable"}.get(code, "unknown")
        return SourceError(mapped, f"CloudWatch Logs error {code or 'unknown'}")
    return SourceError("unknown", f"CloudWatch Logs request failed: {type(exc).__name__}")


class CloudWatchLogsConnector:
    kind = "cloudwatch_logs"

    def __init__(self, config: dict, client=None):
        self.cfg = validate_config(config)
        self._client = client

    def describe(self) -> dict:
        return {"region": self.cfg["region"], "log_group_name": self.cfg["log_group_name"], "iam_policy": IAM_POLICY}

    def client(self):
        if self._client is None:
            import boto3
            from botocore.config import Config
            self._client = boto3.client("logs", region_name=self.cfg["region"], config=Config(connect_timeout=10, read_timeout=20, retries={"max_attempts": 3, "mode": "standard"}))
        return self._client

    def fetch(self, start_ms: int, end_ms: int, max_events: int) -> FetchResult:
        c = self.cfg
        params: dict = {"logGroupName": c["log_group_name"], "startTime": int(start_ms), "endTime": int(end_ms), "limit": min(10_000, max_events)}
        if c["filter_pattern"]:
            params["filterPattern"] = c["filter_pattern"]
        if c["log_stream_name_prefix"]:
            params["logStreamNamePrefix"] = c["log_stream_name_prefix"]
        records, newest, truncated, pages, seen = [], None, False, 0, set()
        try:
            client = self.client()
            while True:
                pages += 1
                resp = client.filter_log_events(**params)
                for ev in resp.get("events", []):
                    eid = ev.get("eventId")
                    if eid in seen:
                        continue
                    seen.add(eid)
                    ts = ev.get("timestamp")
                    attrs, level, service, text = structured_fields(str(ev.get("message", "")))
                    records.append(make_record(message=text, service=service or c["service_name"], level=level or "INFO",
                                               timestamp=None if ts is None else datetime.fromtimestamp(ts / 1000, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z",
                                               attributes={**attrs, "log_stream": ev.get("logStreamName"), "ingestion_time_ms": ev.get("ingestionTime")},
                                               source_file=f"cloudwatch:{c['log_group_name']}", external_id=f"cw:{eid}" if eid else None))
                    if ts is not None:
                        newest = ts if newest is None else max(newest, ts)
                    if len(records) >= max_events:
                        break
                token = resp.get("nextToken")
                if len(records) >= max_events:
                    truncated = bool(token) or len(resp.get("events", [])) > 0
                    break
                if not token or pages >= MAX_PAGES:
                    truncated = bool(token)
                    break
                params["nextToken"] = token  # empty pages do not end pagination (documented API behavior)
        except SourceError:
            raise
        except Exception as exc:  # noqa: BLE001 - classified, never leaks credentials
            raise _classify(exc) from exc
        return FetchResult(records=records, fetched=len(records), cursor_ms=newest, truncated=truncated)
