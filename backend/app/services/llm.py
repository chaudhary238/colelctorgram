"""One door to Claude, OpenAI and Gemini, for every AI feature.

`ask()` sends instructions, a prompt and optionally one JPEG, and returns JSON in the shape of
`schema`. The model's name picks the provider (claude-… / gpt-… / gemini-…). Give several
models to have the next one take over when one is down, declines, or answers unusably.
Schemas must stay inside what all three accept: every property required,
additionalProperties false, no empty string in an enum.
"""
import base64
import json
import logging
from dataclasses import dataclass

from app.config import settings

log = logging.getLogger(__name__)

TIMEOUT = 40.0  # seconds per attempt
MAX_OUTPUT = 6000  # thinking included


class LLMError(Exception):
    """No model gave a usable answer."""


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


async def ask(models: list[str], *, system: str, prompt: str, schema: dict, image: bytes | None = None) -> Answer:
    ready = usable(models)[:3]  # more could outlast the 3 minutes after which a scan is refunded
    for i, model in enumerate(ready):
        provider = provider_of(model)
        # Retry only the last one; before that the next model is the better second try.
        retries = 1 if i == len(ready) - 1 else 0
        try:
            text, *used = await _CALL[provider](_key(provider), model, system, prompt, schema, image, retries)
            data = json.loads(text)
            if not isinstance(data, dict):
                raise ValueError("answer is not an object")
            return Answer(data, *used)
        except Exception as e:  # each SDK has its own errors; any of them means "try the next"
            log.warning("AI model %s failed: %s: %s", model, type(e).__name__, str(e)[:300])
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


async def _gemini(key, model, system, prompt, schema, image, retries):
    from google import genai
    from google.genai import types

    parts = [types.Part.from_text(text=prompt)]
    if image:
        parts.insert(0, types.Part.from_bytes(data=image, mime_type="image/jpeg"))
    options = types.HttpOptions(timeout=int(TIMEOUT * 1000), retry_options=types.HttpRetryOptions(attempts=retries + 1))
    async with genai.Client(api_key=key, http_options=options).aio as client:
        res = await client.models.generate_content(
            model=model, contents=parts,
            config=types.GenerateContentConfig(
                system_instruction=system, max_output_tokens=MAX_OUTPUT,
                response_mime_type="application/json", response_json_schema=schema,
                thinking_config=types.ThinkingConfig(thinking_level=types.ThinkingLevel.LOW),
            ),
        )
    if not res.candidates or res.candidates[0].finish_reason != types.FinishReason.STOP or not res.text:
        why = res.candidates[0].finish_reason if res.candidates else res.prompt_feedback
        raise ValueError(f"stopped: {why}")
    u = res.usage_metadata
    return res.text, res.model_version or model, u.prompt_token_count or 0, (u.candidates_token_count or 0) + (u.thoughts_token_count or 0)


_CALL = {"claude": _claude, "openai": _openai, "gemini": _gemini}
