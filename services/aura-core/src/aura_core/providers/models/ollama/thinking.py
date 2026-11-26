"""Ollama thinking-capability support for the chat adapter.

Ollama rejects ``"think": true`` with HTTP 400 ("<model> does not support
thinking") for models without the ``thinking`` capability.  This module keeps
the per-model answer in a bounded cache, resolves it from inventory metadata
or ``/api/show``, and owns the single safe retry without the flag.  No
provider payload leaves this module.
"""

import json
from collections.abc import AsyncIterator, Mapping, Sequence
from typing import Any, cast
from uuid import uuid4

import httpx

from aura_core.runtime.models.ports import ModelDescriptor, ProviderTelemetryPort

# Bounded like the inventory so arbitrary model ids cannot grow the map.
MAX_THINKING_CACHE_MODELS = 256
THINKING_ERROR_BODY_MAX_BYTES = 4 * 1024
THINKING_SHOW_MAX_BYTES = 2 * 1024 * 1024
THINKING_UNSUPPORTED_MARKER = "does not support thinking"


class ThinkingSupportCache:
    """Per-adapter, bounded, oldest-first-evicting map of model id -> support."""

    def __init__(self, max_models: int = MAX_THINKING_CACHE_MODELS) -> None:
        self._max_models = max(1, max_models)
        self._entries: dict[str, bool] = {}

    def get(self, model_id: str) -> bool | None:
        return self._entries.get(model_id)

    def remember(self, model_id: str, supported: bool) -> None:
        self._entries.pop(model_id, None)
        while len(self._entries) >= self._max_models:
            del self._entries[next(iter(self._entries))]
        self._entries[model_id] = supported

    def clear(self) -> None:
        self._entries.clear()


class OllamaThinkingSupport:
    """Decide per model whether ``think`` may be sent, and recover if not."""

    def __init__(
        self,
        endpoint: str,
        metadata_timeout: httpx.Timeout,
        telemetry: ProviderTelemetryPort | None,
        max_models: int = MAX_THINKING_CACHE_MODELS,
    ) -> None:
        self._endpoint = endpoint
        self._metadata_timeout = metadata_timeout
        self._telemetry = telemetry
        self.cache = ThinkingSupportCache(max_models)

    async def supports(self, model_id: str, inventory: Sequence[ModelDescriptor]) -> bool:
        """Resolve support from cache, cached inventory, then ``/api/show``.

        A metadata failure answers ``False`` and is not cached: Ollama always
        accepts a request without ``think``, while sending it to a
        non-thinking model fails the whole chat.  A wrong ``False`` only loses
        separated reasoning frames for one request; the next one asks again.
        """

        cached = self.cache.get(model_id)
        if cached is not None:
            return cached
        descriptor = next((item for item in inventory if item.id == model_id), None)
        if descriptor is not None and descriptor.capabilities:
            supported = "thinking" in descriptor.capabilities
        else:
            capabilities = await self._show_capabilities(model_id)
            if capabilities is None:
                return False
            supported = "thinking" in capabilities
        self.cache.remember(model_id, supported)
        return supported

    async def _show_capabilities(self, model_id: str) -> set[str] | None:
        raw = bytearray()
        try:
            async with httpx.AsyncClient(
                base_url=self._endpoint, timeout=self._metadata_timeout
            ) as client:
                async with client.stream("POST", "/api/show", json={"name": model_id}) as response:
                    response.raise_for_status()
                    async for chunk in response.aiter_bytes(chunk_size=16 * 1024):
                        if len(raw) + len(chunk) > THINKING_SHOW_MAX_BYTES:
                            return None
                        raw.extend(chunk)
            payload: object = json.loads(bytes(raw))
        except httpx.HTTPError, ValueError, TypeError:
            return None
        if not isinstance(payload, dict):
            return None
        values = cast(dict[str, Any], payload).get("capabilities")
        if not isinstance(values, list):
            return None
        items = cast(list[object], values)[:32]
        return {item.strip().casefold() for item in items if isinstance(item, str)}

    async def stream_chat_lines(
        self,
        client: httpx.AsyncClient,
        model_id: str,
        body: Mapping[str, object],
        inventory: Sequence[ModelDescriptor],
    ) -> AsyncIterator[str]:
        """Stream non-empty /api/chat lines, sending ``think`` only when supported.

        When the provider rejects ``think`` as unsupported, the model is
        cached as non-thinking, a fallback is counted, and the request is
        retried exactly once without the flag.  The retry happens before any
        line is yielded, so callers never observe a partial stream.
        """

        request_body = dict(body)
        if await self.supports(model_id, inventory):
            request_body["think"] = True
        while True:
            async with client.stream("POST", "/api/chat", json=request_body) as response:
                if "think" in request_body and await is_thinking_unsupported(response):
                    self.cache.remember(model_id, False)
                    self._record_fallback()
                    del request_body["think"]
                    continue
                response.raise_for_status()
                async for line in response.aiter_lines():
                    if line:
                        yield line
                return

    def _record_fallback(self) -> None:
        """Count one retry without ``think``; content- and model-free by design."""

        if self._telemetry is None:
            return
        try:
            self._telemetry.increment(
                "aura.runtime.structured_inference",
                "retry_count",
                trace_id=uuid4().hex,
                outcome="fallback",
                provider="ollama",
            )
        except Exception:
            # Telemetry is best-effort and must never alter provider behavior.
            return


async def is_thinking_unsupported(response: httpx.Response) -> bool:
    """Recognize Ollama's exact rejection of ``think`` from a bounded body read."""

    if response.status_code != 400:
        return False
    raw = bytearray()
    try:
        async for chunk in response.aiter_bytes(chunk_size=1024):
            raw.extend(chunk)
            if len(raw) > THINKING_ERROR_BODY_MAX_BYTES:
                return False
    except httpx.HTTPError:
        return False
    text = bytes(raw).decode("utf-8", errors="replace")
    try:
        decoded: object = json.loads(text)
    except json.JSONDecodeError:
        decoded = None
    if isinstance(decoded, dict):
        error = cast(dict[str, Any], decoded).get("error")
        text = error if isinstance(error, str) else ""
    return THINKING_UNSUPPORTED_MARKER in text
