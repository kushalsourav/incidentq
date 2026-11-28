"""In-process fakes of the public OpenRouter catalog and key endpoints (shapes taken from the live API on 2026-11-28).
They are test doubles only: no result produced with them is a model or benchmark result."""
import httpx

FREE_MODEL = "vendor/model-a:free"
BASE = "https://openrouter.ai/api/v1"


def _resp(status, body):
    return httpx.Response(status, json=body, request=httpx.Request("GET", BASE))


def catalog_get(models=None, endpoints=None, key=None, calls=None):
    models = models if models is not None else [{"id": FREE_MODEL, "pricing": {"prompt": "0", "completion": "0"}, "supported_parameters": ["tools", "tool_choice"],
                                                  "context_length": 1000}]
    endpoints = endpoints if endpoints is not None else [{"name": "Vendor | vendor/model-a-20261015:free", "provider_name": "Vendor",
                                                          "pricing": {"prompt": "0", "completion": "0", "discount": 0}, "supported_parameters": ["tools"]}]
    key = key if key is not None else {"data": {"free_model_daily_requests": {"used": 10, "limit": 1000, "remaining": 990}, "usage_daily": 0, "is_free_tier": True,
                                                "label": "sk-or-v1-abc...xyz"}}

    def get(url, headers=None, timeout=None):
        if calls is not None:
            calls.append({"url": url, "auth": (headers or {}).get("Authorization")})
        if url == f"{BASE}/models":
            return _resp(200, {"data": models})
        if url.startswith(f"{BASE}/models/") and url.endswith("/endpoints"):
            mid = url[len(f"{BASE}/models/"):-len("/endpoints")]
            return _resp(200, {"data": {"id": mid, "endpoints": endpoints}}) if any(m["id"] == mid for m in models) else _resp(404, {"error": {"code": 404}})
        if url == f"{BASE}/key":
            return _resp(200, key)
        return _resp(404, {})
    return get
