"""Module-level route declarations replayed onto the app in a fixed order.

FastAPI keeps an included ``APIRouter`` as a single lazy entry in the app's
route table, which changes the route table, the dependency-override provider
and route matching internals compared with routes declared on the app.  A
``RouteTable`` records each declaration (method, path, keyword arguments and
endpoint) at import time and ``register`` replays them through ``app.get`` /
``app.post`` / ``app.delete``, so the app ends up exactly as if the routes were
declared on it directly.

``get_bound`` records an endpoint factory instead: ``register`` calls it with
the app and declares the returned endpoint, for routes that must hold their app
(rather than read ``request.app``) because callers invoke them in-process.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from fastapi import FastAPI

Endpoint = Callable[..., Any]
EndpointFactory = Callable[[FastAPI], Endpoint]


class RouteTable:
    """Ordered list of route declarations for one route group."""

    def __init__(self) -> None:
        self._routes: list[tuple[str, str, dict[str, Any], Endpoint, bool]] = []

    def _declare(
        self, method: str, path: str, kwargs: dict[str, Any], *, bound: bool = False
    ) -> Callable[[Endpoint], Endpoint]:
        def decorator(endpoint: Endpoint) -> Endpoint:
            self._routes.append((method, path, kwargs, endpoint, bound))
            return endpoint

        return decorator

    def get(self, path: str, **kwargs: Any) -> Callable[[Endpoint], Endpoint]:
        return self._declare("get", path, kwargs)

    def post(self, path: str, **kwargs: Any) -> Callable[[Endpoint], Endpoint]:
        return self._declare("post", path, kwargs)

    def delete(self, path: str, **kwargs: Any) -> Callable[[Endpoint], Endpoint]:
        return self._declare("delete", path, kwargs)

    def get_bound(self, path: str, **kwargs: Any) -> Callable[[EndpointFactory], EndpointFactory]:
        return self._declare("get", path, kwargs, bound=True)

    def register(self, app: FastAPI) -> None:
        """Declare every recorded route on ``app`` in declaration order."""

        for method, path, kwargs, endpoint, bound in self._routes:
            getattr(app, method)(path, **kwargs)(endpoint(app) if bound else endpoint)
