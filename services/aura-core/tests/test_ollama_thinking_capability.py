"""Ollama sends ``think`` only to models that advertise thinking support."""

import json
from collections.abc import Callable, Coroutine
from typing import Any, cast

import httpx
import pytest
from aura_core.platform.telemetry import MetadataMetrics
from aura_core.providers.models.ollama.adapter import OllamaAdapter, OllamaUnavailable
from aura_core.runtime.models.ports import (
    ChatMessage,
    ModelStreamCompleted,
    ModelTextDelta,
    ModelThinkingDelta,
)

Handler = Callable[[httpx.Request], Coroutine[Any, Any, httpx.Response]]

_STREAM = (
    json.dumps({"message": {"thinking": "hmm", "content": "hi"}})
    + "\n"
    + json.dumps({"done": True})
    + "\n"
).encode()
_UNSUPPORTED = {"error": '"llama3.1:8b" does not support thinking'}


class _transport:
    """Route every ``httpx.AsyncClient`` through a mock transport while active."""

    def __init__(self, handler: Handler) -> None:
        self._handler = handler
        self._original = httpx.AsyncClient

    def __enter__(self) -> None:
        transport = httpx.MockTransport(self._handler)
        original = self._original
        httpx.AsyncClient = lambda *args, **kwargs: original(  # type: ignore[method-assign]
            *args, transport=transport, **kwargs
        )

    def __exit__(self, *exc_info: object) -> None:
        httpx.AsyncClient = self._original  # type: ignore[method-assign]


class _Provider:
    """Fake Ollama recording /api/show lookups and /api/chat bodies."""

    def __init__(
        self,
        capabilities: list[str] | None,
        *,
        reject_think: bool = False,
        reject_body: object = _UNSUPPORTED,
    ) -> None:
        self.capabilities = capabilities
        self.reject_think = reject_think
        self.reject_body = reject_body
        self.show_calls: list[str] = []
        self.chat_bodies: list[dict[str, object]] = []

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        body = cast(dict[str, object], json.loads(request.content))
        if request.url.path == "/api/show":
            self.show_calls.append(cast(str, body["name"]))
            if self.capabilities is None:
                return httpx.Response(503)
            return httpx.Response(200, json={"capabilities": self.capabilities})
        assert request.url.path == "/api/chat"
        self.chat_bodies.append(body)
        if self.reject_think and "think" in body:
            return httpx.Response(400, json=self.reject_body)
        return httpx.Response(200, content=_STREAM)


async def _plain(adapter: OllamaAdapter, model_id: str) -> list[object]:
    return [
        event
        async for event in adapter.stream_chat_events(model_id, [ChatMessage("user", "hello")])
    ]


async def _tools(adapter: OllamaAdapter, model_id: str) -> list[object]:
    return [
        event
        async for event in adapter.stream_chat_with_tools(
            model_id, [ChatMessage("user", "hello")], [{"type": "function"}]
        )
    ]


@pytest.mark.asyncio
async def test_non_thinking_model_requests_omit_think_and_metadata_is_cached() -> None:
    provider = _Provider(["completion", "tools"])
    adapter = OllamaAdapter("https://ollama.test")
    with _transport(provider):
        plain = await _plain(adapter, "llama3.1:8b")
        await _tools(adapter, "llama3.1:8b")
    assert len(provider.chat_bodies) == 2
    assert all("think" not in body for body in provider.chat_bodies)
    assert provider.show_calls == ["llama3.1:8b"]
    assert isinstance(plain[-1], ModelStreamCompleted)


@pytest.mark.asyncio
async def test_thinking_model_requests_send_think_true() -> None:
    provider = _Provider(["completion", "thinking"])
    adapter = OllamaAdapter("https://ollama.test")
    with _transport(provider):
        plain = await _plain(adapter, "qwen3:8b")
        await _tools(adapter, "qwen3:8b")
    assert [body.get("think") for body in provider.chat_bodies] == [True, True]
    assert provider.show_calls == ["qwen3:8b"]
    assert [type(item) for item in plain] == [
        ModelThinkingDelta,
        ModelTextDelta,
        ModelStreamCompleted,
    ]


@pytest.mark.asyncio
async def test_inventory_capabilities_answer_without_extra_show_request() -> None:
    show_calls: list[str] = []
    chat_bodies: list[dict[str, object]] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tags":
            return httpx.Response(
                200,
                json={
                    "models": [
                        {
                            "name": "plain",
                            "digest": "a" * 64,
                            "modified_at": "plain-rev",
                            "capabilities": ["completion"],
                        },
                        {
                            "name": "reasoner",
                            "digest": "b" * 64,
                            "modified_at": "reasoner-rev",
                            "capabilities": ["completion", "thinking"],
                        },
                    ]
                },
            )
        body = cast(dict[str, object], json.loads(request.content))
        if request.url.path == "/api/show":
            show_calls.append(cast(str, body["name"]))
            return httpx.Response(503)
        chat_bodies.append(body)
        return httpx.Response(200, content=_STREAM)

    adapter = OllamaAdapter("https://ollama.test")
    with _transport(handler):
        await adapter.list_models()
        await _plain(adapter, "plain")
        await _plain(adapter, "reasoner")
    assert show_calls == []
    assert "think" not in chat_bodies[0]
    assert chat_bodies[1]["think"] is True


@pytest.mark.asyncio
async def test_unsupported_thinking_rejection_retries_once_and_caches_non_thinking() -> None:
    # Metadata claims thinking (stale or wrong); the provider still rejects it.
    provider = _Provider(["completion", "thinking"], reject_think=True)
    metrics = MetadataMetrics()
    adapter = OllamaAdapter("https://ollama.test", telemetry=metrics)
    with _transport(provider):
        first = await _plain(adapter, "llama3.1:8b")
        second = await _tools(adapter, "llama3.1:8b")
    assert [type(item) for item in first] == [
        ModelThinkingDelta,
        ModelTextDelta,
        ModelStreamCompleted,
    ]
    assert any(isinstance(item, ModelTextDelta) for item in second)
    assert ["think" in body for body in provider.chat_bodies] == [True, False, False]
    assert provider.show_calls == ["llama3.1:8b"]
    fallbacks = [
        dict(item.dimensions) for item in metrics.snapshot() if item.metric == "retry_count"
    ]
    assert len(fallbacks) == 1
    assert fallbacks[0]["outcome"] == "fallback"
    assert fallbacks[0]["provider"] == "ollama"
    assert "llama3.1" not in repr(metrics.snapshot())


@pytest.mark.asyncio
async def test_other_400_errors_are_not_retried() -> None:
    provider = _Provider(
        ["completion", "thinking"], reject_think=True, reject_body={"error": "bad request"}
    )
    adapter = OllamaAdapter("https://ollama.test")
    with _transport(provider), pytest.raises(OllamaUnavailable):
        await _plain(adapter, "qwen3:8b")
    assert len(provider.chat_bodies) == 1


@pytest.mark.asyncio
async def test_show_failure_omits_think_and_is_not_cached() -> None:
    provider = _Provider(None)
    adapter = OllamaAdapter("https://ollama.test")
    with _transport(provider):
        await _plain(adapter, "llama3.1:8b")
        provider.capabilities = ["completion", "thinking"]
        await _plain(adapter, "llama3.1:8b")
    assert "think" not in provider.chat_bodies[0]
    assert provider.chat_bodies[1]["think"] is True
    assert provider.show_calls == ["llama3.1:8b", "llama3.1:8b"]


@pytest.mark.asyncio
async def test_forced_refresh_clears_cached_thinking_support() -> None:
    capabilities = ["completion"]
    chat_bodies: list[dict[str, object]] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tags":
            return httpx.Response(
                200,
                json={
                    "models": [
                        {
                            "name": "model",
                            "digest": "a" * 64,
                            "modified_at": "rev",
                            "capabilities": list(capabilities),
                        }
                    ]
                },
            )
        body = cast(dict[str, object], json.loads(request.content))
        if request.url.path == "/api/show":
            return httpx.Response(200, json={"capabilities": list(capabilities)})
        chat_bodies.append(body)
        return httpx.Response(200, content=_STREAM)

    adapter = OllamaAdapter("https://ollama.test")
    with _transport(handler):
        await _plain(adapter, "model")
        capabilities.append("thinking")
        await adapter.refresh_models()
        await _plain(adapter, "model")
    assert "think" not in chat_bodies[0]
    assert chat_bodies[1]["think"] is True
