"""One door to Claude, OpenAI and Gemini, for every AI feature.

`ask()` sends instructions, a prompt and optionally one JPEG, and returns JSON in the shape of
`schema`. The model's name picks the provider (claude-… / gpt-… / gemini-…). Give several
models to have the next one take over when one is down, declines, or answers unusably.
Schemas must stay inside what all three accept: every property required,
additionalProperties false, no empty string in an enum.
"""
import asyncio
import base64
import json
import logging
import re
import time
from dataclasses import dataclass
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from app.config import settings

log = logging.getLogger(__name__)

TIMEOUT = 20.0  # seconds per attempt. Answers take 3-8s; one that hangs works on the next try
SEARCH_TIMEOUT = 30.0  # looking things up takes longer (7s typical, 18s seen)
TOTAL = 45.0  # seconds for the whole cascade, waiting and retries included: then the user is told
MAX_OUTPUT = 6000  # thinking included


# US$ per million tokens (input, output), list prices checked 2026-12-26. Only for the admin
# report; a model that isn't here shows its cost as unknown.
PRICES = {
    "claude-opus-5-6": (4.0, 20.0),
    "claude-sonnet-5-6": (2.0, 10.0),
    "claude-haiku-5-5": (0.10, 0.50),
    "gemini-3.1-flash-lite": (0.25, 1.50),
    "gemini-3.5-flash-lite": (0.30, 2.50),
    "gemini-helium": (1.50, 7.50),
    "gemini-3.8-flash": (1.50, 7.50),  # from 2027-01-01; half that until then
}
INR_PER_USD = 90


def cost_inr(model: str, input_tokens: int, output_tokens: int) -> float | None:
    """Slightly high when the instructions came from the cache, which is billed for less."""
    price = PRICES.get(model)
    return round((input_tokens * price[0] + output_tokens * price[1]) / 1e6 * INR_PER_USD, 2) if price else None


class LLMError(Exception):
    """No model gave a usable answer."""


# ── Usage limits ─────────────────────────────────────────────────────────────
# A model that says "too many requests" is left alone until it can answer again, so the next
# person goes straight to the backup. Free plans need this: Google counts per project, so all
# our users share one small allowance per minute and per day. In memory: one server process.
SHORT_WAIT = 20.0  # a limit that ends this soon is waited out instead of reported
_resting: dict[str, float] = {}  # model → time.time() when it may be tried again


def _rest_seconds(e: Exception, provider: str | None) -> float | None:
    """How long to leave a model alone after this error. None = not a usage limit."""
    if (getattr(e, "code", None) if provider == "gemini" else getattr(e, "status_code", None)) != 429:
        return None
    said = str(getattr(e, "details", "") or e)
    if provider == "gemini" and re.search(r"per_?day", said, re.I):
        now = datetime.now(ZoneInfo("America/Los_Angeles"))  # Google's daily count restarts at midnight there
        return ((now + timedelta(days=1)).replace(hour=0, minute=1, second=0, microsecond=0) - now).total_seconds()
    headers = getattr(getattr(e, "response", None), "headers", None) or {}
    told = re.search(r"retryDelay\W+(\d+(?:\.\d+)?)s", said) or re.fullmatch(r"(\d+(?:\.\d+)?)", headers.get("retry-after") or "")
    return min(float(told[1]) + 1, 86_400) if told else 60.0


def resting_for(models: list[str]) -> float:
    """Seconds until one of these models can be used; 0 = now."""
    ready = usable(models)
    return max(0.0, min(_resting.get(m, 0) for m in ready) - time.time()) if ready else 0.0


@dataclass
class Answer:
    data: dict
    model: str
    input_tokens: int
    output_tokens: int  # thinking included: it is billed as output


def provider_of(model: str) -> str | None:
    for prefix, name in (("claude-", "claude"), ("gpt-", "openai"), ("gemini-", "gemini")):
        if model.startswith(prefix):
            return name
    return None


def _key(provider: str | None) -> str:
    return {"claude": settings.anthropic_api_key, "openai": settings.openai_api_key,
            "gemini": settings.gemini_api_key}.get(provider or "", "")


def usable(models: list[str]) -> list[str]:
    """The models we know the provider of and hold a key for, in the given order."""
    return [m for m in models if _key(provider_of(m))]


async def ask(models: list[str], *, system: str, prompt: str, schema: dict, image: bytes | None = None,
              search: bool = False, total: float | None = None) -> Answer:
    """`search` lets Gemini look things up on Google (billed per search); other providers ignore it.
    `total`: seconds for the whole cascade, TOTAL unless given."""
    total = total or TOTAL
    end = time.monotonic() + total
    if 0 < (pause := resting_for(models)) <= SHORT_WAIT:
        await asyncio.sleep(pause)
    # At most 3, best first (SCAN_MODEL, then SCAN_BACKUP_MODELS).
    ready = [m for m in usable(models) if _resting.get(m, 0) <= time.time()][:3]
    for i, model in enumerate(ready):
        left = end - time.monotonic()
        if left < 3:  # not enough for an answer
            log.warning("AI gave up after %.0fs without trying %s", total, model)
            break
        provider = provider_of(model)
        extra = {"search": True} if search and provider == "gemini" else {}
        # Retry only the last one; before that the next model is the better second try.
        retries = 1 if i == len(ready) - 1 else 0
        try:
            async with asyncio.timeout(left):
                text, *used = await _CALL[provider](_key(provider), model, system, prompt, schema, image, retries, **extra)
            data = json.loads(text)
            if not isinstance(data, dict):
                raise ValueError("answer is not an object")
            return Answer(data, *used)
        except Exception as e:  # each SDK has its own errors; any of them means "try the next"
            log.warning("AI model %s failed: %s: %s", model, type(e).__name__, str(e)[:300])
            if (rest := _rest_seconds(e, provider)) is not None:
                _resting[model] = time.time() + rest
                log.warning("AI model %s is over its limit; resting it for %.0fs", model, rest)
    raise LLMError("no model answered")


async def _claude(key, model, system, prompt, schema, image, retries):
    import anthropic

    content: list[dict] = [{"type": "text", "text": prompt}]
    if image:
        content.insert(0, {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": base64.b64encode(image).decode()}})
    extra: dict = {}
    if model.startswith(("claude-opus-5", "claude-sonnet-5")):
        # A request wrongly declined by the safety check is retried on another Claude model.
        extra = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
    async with anthropic.AsyncAnthropic(api_key=key, timeout=TIMEOUT, max_retries=retries) as client:
        res = await client.beta.messages.create(
            model=model, max_tokens=MAX_OUTPUT,
            system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": schema}},
            messages=[{"role": "user", "content": content}], **extra,
        )
    if res.stop_reason != "end_turn":
        raise ValueError(f"stopped: {res.stop_reason}")
    u = res.usage
    text = next(b.text for b in reversed(res.content) if b.type == "text")
    return text, res.model, u.input_tokens + (u.cache_read_input_tokens or 0) + (u.cache_creation_input_tokens or 0), u.output_tokens


async def _openai(key, model, system, prompt, schema, image, retries):
    import openai

    content: list[dict] = [{"type": "input_text", "text": prompt}]
    if image:
        content.append({"type": "input_image", "detail": "auto", "image_url": f"data:image/jpeg;base64,{base64.b64encode(image).decode()}"})
    async with openai.AsyncOpenAI(api_key=key, timeout=TIMEOUT, max_retries=retries) as client:
        res = await client.responses.create(
            model=model, max_output_tokens=MAX_OUTPUT, instructions=system,
            input=[{"role": "user", "content": content}], reasoning={"effort": "low"},
            text={"format": {"type": "json_schema", "name": "answer", "schema": schema, "strict": True}},
            store=False,  # otherwise OpenAI keeps users' photos for 30 days
        )
    if res.status != "completed" or not res.output_text:  # empty = the model declined
        raise ValueError(f"stopped: {res.status} {res.incomplete_details or ''}")
    return res.output_text, res.model, res.usage.input_tokens, res.usage.output_tokens


async def _gemini(key, model, system, prompt, schema, image, retries, search=False):
    from google import genai
    from google.genai import types

    parts = [types.Part.from_text(text=prompt)]
    if image:
        parts.insert(0, types.Part.from_bytes(data=image, mime_type="image/jpeg"))
    options = types.HttpOptions(timeout=int((SEARCH_TIMEOUT if search else TIMEOUT) * 1000),
                                # Not 429: retrying a used-up allowance only uses more of it.
                                retry_options=types.HttpRetryOptions(attempts=retries + 1, http_status_codes=[408, 500, 502, 503, 504]))
    async with genai.Client(api_key=key, http_options=options).aio as client:
        res = await client.models.generate_content(
            model=model, contents=parts,
            config=types.GenerateContentConfig(
                system_instruction=system, max_output_tokens=MAX_OUTPUT,
                response_mime_type="application/json", response_json_schema=schema,
                thinking_config=types.ThinkingConfig(thinking_level=types.ThinkingLevel.LOW),
                tools=[types.Tool(google_search=types.GoogleSearch())] if search else None,
            ),
        )
    if not res.candidates or res.candidates[0].finish_reason != types.FinishReason.STOP or not res.text:
        why = res.candidates[0].finish_reason if res.candidates else res.prompt_feedback
        raise ValueError(f"stopped: {why}")
    u = res.usage_metadata
    return res.text, res.model_version or model, u.prompt_token_count or 0, (u.candidates_token_count or 0) + (u.thoughts_token_count or 0)


_CALL = {"claude": _claude, "openai": _openai, "gemini": _gemini}
