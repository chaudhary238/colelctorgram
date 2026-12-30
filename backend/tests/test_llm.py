"""services/llm.py against the real SDKs, with only the network replaced: what we send each
provider, how each answer (or non-answer) is read, and moving on to the backup model."""
import json

import httpx
import httpx2
import pytest

from app.config import settings
from app.services import llm
from app.services.scan import _schema

DATA = {"identified": True}
JSON = json.dumps(DATA)


def claude_reply(stop="end_turn"):
    return {"id": "m", "type": "message", "role": "assistant", "model": "claude-x", "stop_reason": stop, "stop_sequence": None,
            "content": [{"type": "text", "text": JSON}], "usage": {"input_tokens": 5, "cache_read_input_tokens": 2, "output_tokens": 3}}


def openai_reply(status="completed", part=None):
    return {"id": "r", "object": "response", "created_at": 1, "model": "gpt-x", "status": status, "parallel_tool_calls": True, "tool_choice": "auto", "tools": [],
            "output": [{"type": "message", "id": "o", "role": "assistant", "status": "completed",
                        "content": [part or {"type": "output_text", "text": JSON, "annotations": []}]}],
            "usage": {"input_tokens": 7, "input_tokens_details": {"cached_tokens": 0, "cache_write_tokens": 0}, "output_tokens": 3,
                      "output_tokens_details": {"reasoning_tokens": 1}, "total_tokens": 10}}


def gemini_reply(finish="STOP"):
    return {"candidates": [{"content": {"role": "model", "parts": [{"text": JSON}]}, "finishReason": finish}], "modelVersion": "gemini-x",
            "usageMetadata": {"promptTokenCount": 7, "candidatesTokenCount": 2, "thoughtsTokenCount": 1}}


@pytest.fixture
def net(monkeypatch):
    """Fake network under both HTTP libraries. `net.replies[host]` = (status, body)."""
    for k in ("anthropic_api_key", "openai_api_key", "gemini_api_key"):
        monkeypatch.setattr(settings, k, "k")

    class Net:
        replies: dict = {}
        sent: list = []

    n = Net()
    n.sent = []
    n.replies = {"anthropic": (200, claude_reply()), "openai": (200, openai_reply()), "googleapis": (200, gemini_reply())}
    for lib in (httpx, httpx2):
        async def handle(self, request, lib=lib):
            body = json.loads(await request.aread())
            host = next(h for h in n.replies if h in request.url.host)
            n.sent.append((host, str(request.url), body))
            status, reply = n.replies[host]
            return lib.Response(status, json=reply, request=request)
        monkeypatch.setattr(lib.AsyncHTTPTransport, "handle_async_request", handle)
    return n


async def ask(*models):
    return await llm.ask(list(models), system="SYS", prompt="P", schema=_schema(), image=b"\xff\xd8jpg")


@pytest.mark.parametrize("model,host", [("claude-opus-5-6", "anthropic"), ("gpt-6-luna", "openai"), ("gemini-3.8-flash", "googleapis")])
async def test_each_provider_gets_photo_and_schema_and_is_read_the_same(net, model, host):
    a = await ask(model)
    assert (a.data, a.input_tokens, a.output_tokens) == (DATA, 7, 3)
    (sent_to, url, body), = net.sent
    raw = json.dumps(body)
    assert sent_to == host and model in url + raw
    assert "SYS" in raw and "/9hqcGc" in raw.replace("_", "/")   # the photo, base64
    assert '"franchise"' in raw and '"additionalProperties": false' in raw
    if host == "openai":
        assert body["store"] is False and body["text"]["format"]["strict"] is True


@pytest.mark.parametrize("bad", [
    {"anthropic": (529, {"type": "error", "error": {"type": "overloaded_error", "message": "x"}})},
    {"anthropic": (200, claude_reply("refusal"))},
    {"anthropic": (200, claude_reply("max_tokens"))},
])
async def test_backup_takes_over_without_waiting_on_retries(net, bad):
    net.replies |= bad
    a = await ask("claude-haiku-5-5", "gpt-6-luna", "gemini-3.8-flash")
    assert a.model == "gpt-x"
    assert [s[0] for s in net.sent] == ["anthropic", "openai"]


async def test_every_non_answer_counts_as_failure(net):
    net.replies = {"anthropic": (401, {"type": "error", "error": {"type": "authentication_error", "message": "x"}}),
                   "openai": (200, openai_reply(part={"type": "refusal", "refusal": "no"})), "googleapis": (200, gemini_reply("SAFETY"))}
    with pytest.raises(llm.LLMError):
        await ask("claude-haiku-5-5", "gpt-6-luna", "gemini-3.8-flash")
    assert {s[0] for s in net.sent} == {"anthropic", "openai", "googleapis"}


def test_scanning_needs_a_key_for_a_chosen_model(monkeypatch):
    for k in ("anthropic_api_key", "openai_api_key", "gemini_api_key"):
        monkeypatch.setattr(settings, k, "")
    monkeypatch.setattr(settings, "scan_demo", False)
    monkeypatch.setattr(settings, "scan_model", "claude-haiku-5-5")
    monkeypatch.setattr(settings, "scan_backup_models", "")
    monkeypatch.setattr(settings, "openai_api_key", "k")
    assert not settings.scan_enabled                       # key for a provider that isn't chosen
    monkeypatch.setattr(settings, "scan_backup_models", " gpt-6-luna , gemini-3.8-flash")
    assert llm.usable(settings.scan_models) == ["gpt-6-luna"] and settings.scan_enabled


def test_schema_fits_all_three_providers():
    def walk(s):
        if s.get("type") == "object":
            assert s["additionalProperties"] is False and set(s["required"]) == set(s["properties"])
            for v in s["properties"].values():
                walk(v)
        assert "" not in s.get("enum", [])
    walk(_schema())


# ── Usage limits (free plans) ────────────────────────────────────────────────
@pytest.fixture(autouse=True)
def rested():
    llm._resting.clear()
    yield
    llm._resting.clear()


def gemini_limit(quota="GenerateRequestsPerMinutePerProjectPerModel-FreeTier", delay="31s"):
    return (429, {"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": "quota", "details": [
        {"@type": "type.googleapis.com/google.rpc.QuotaFailure", "violations": [{"quotaId": quota}]},
        {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": delay}]}})


async def test_a_model_over_its_limit_is_skipped_until_it_is_back(net):
    net.replies["googleapis"] = gemini_limit()
    a = await ask("gemini-3.5-flash-lite", "claude-haiku-5-5")
    assert a.model == "claude-x" and [s[0] for s in net.sent] == ["googleapis", "anthropic"]  # one try, no retry
    await ask("gemini-3.5-flash-lite", "claude-haiku-5-5")
    assert [s[0] for s in net.sent][2:] == ["anthropic"]
    assert 25 < llm.resting_for(["gemini-3.5-flash-lite"]) <= 32
    assert llm.resting_for(["gemini-3.5-flash-lite", "claude-haiku-5-5"]) == 0


async def test_daily_limit_rests_until_googles_midnight(net):
    net.replies["googleapis"] = gemini_limit("GenerateRequestsPerDayPerProjectPerModel-FreeTier", "20s")
    with pytest.raises(llm.LLMError):
        await ask("gemini-3.5-flash-lite")
    assert 20 < llm.resting_for(["gemini-3.5-flash-lite"]) <= 25 * 3600
    assert llm._rest_seconds(ValueError("429"), "gemini") is None


async def test_a_short_limit_is_waited_out(net, monkeypatch):
    slept = []

    async def sleep(s):
        slept.append(s)
        llm._resting.clear()
    monkeypatch.setattr(llm.asyncio, "sleep", sleep)
    llm._resting["gemini-3.5-flash-lite"] = llm.time.time() + 5
    assert (await ask("gemini-3.5-flash-lite")).model == "gemini-x"
    assert len(slept) == 1 and 4 < slept[0] <= 5


async def test_three_models_in_order_and_never_longer_than_the_total(net, monkeypatch):
    tried = []

    async def hang(key, model, *_):
        tried.append(model)
        await llm.asyncio.sleep(60)

    async def broken(key, model, *_):
        tried.append(model)
        raise RuntimeError("down")
    monkeypatch.setitem(llm._CALL, "claude", broken)
    monkeypatch.setitem(llm._CALL, "openai", broken)
    assert (await ask("claude-haiku-5-5", "gpt-6-luna", "gemini-3.8-flash", "claude-opus-5-6")).model == "gemini-x"
    assert tried == ["claude-haiku-5-5", "gpt-6-luna"]

    tried.clear()
    monkeypatch.setitem(llm._CALL, "gemini", hang)
    monkeypatch.setattr(llm, "TOTAL", 3.2)
    start = llm.time.monotonic()
    with pytest.raises(llm.LLMError):
        await ask("gemini-3.8-flash", "claude-haiku-5-5")
    assert llm.time.monotonic() - start < 5 and tried == ["gemini-3.8-flash"]


async def test_google_search_only_when_asked_and_only_for_gemini(net):
    await ask("gemini-helium")
    assert "tools" not in net.sent[-1][2]
    for model, tools in (("gemini-helium", [{"googleSearch": {}}]), ("claude-haiku-5-5", None)):
        await llm.ask([model], system="S", prompt="P", schema=_schema(), search=True)
        assert net.sent[-1][2].get("tools") == tools
