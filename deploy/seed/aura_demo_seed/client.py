"""Standard-library HTTP client that signs in to the local Aura stack as the owner.

The sign-in walks the real OIDC code flow against the local Authentik using its
flow-executor API, so the session cookie and CSRF token are the ones a browser
would receive. Passwords are read from owner-only files and never logged.
"""

from __future__ import annotations

import http.cookiejar
import json
import socket
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any


class SeedHttpError(RuntimeError):
    def __init__(self, method: str, url: str, status: int, body: str) -> None:
        super().__init__(f"{method} {url} -> {status}: {body[:1200]}")
        self.status = status
        self.body = body


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:  # noqa: ARG002
        return None


@dataclass
class Response:
    status: int
    headers: dict[str, str]
    body: bytes

    def json(self) -> Any:
        return json.loads(self.body.decode("utf-8")) if self.body else None

    @property
    def location(self) -> str | None:
        return self.headers.get("location")


_ORIGINAL_GETADDRINFO = socket.getaddrinfo


def _prefer_ipv4_for_localhost(host: Any, *args: Any, **kwargs: Any) -> Any:
    """Local stack ports are published on 127.0.0.1; skip slow IPv6 attempts."""

    if isinstance(host, str) and host.endswith(".localhost"):
        host = "127.0.0.1"
    return _ORIGINAL_GETADDRINFO(host, *args, **kwargs)


class Browserlike:
    """A cookie-keeping client that never follows redirects on its own."""

    def __init__(self) -> None:
        socket.getaddrinfo = _prefer_ipv4_for_localhost  # type: ignore[assignment]
        self.jar = http.cookiejar.CookieJar()
        self._opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(self.jar), _NoRedirect
        )

    def request(
        self,
        method: str,
        url: str,
        *,
        json_body: Any = None,
        raw_body: bytes | None = None,
        headers: dict[str, str] | None = None,
        timeout: float = 60,
    ) -> Response:
        data = raw_body
        out_headers = dict(headers or {})
        if json_body is not None:
            data = json.dumps(json_body).encode("utf-8")
            out_headers.setdefault("Content-Type", "application/json")
        request = urllib.request.Request(url, data=data, headers=out_headers, method=method)
        try:
            raw = self._opener.open(request, timeout=timeout)
        except urllib.error.HTTPError as error:
            raw = error
        return Response(
            raw.getcode(),
            {key.lower(): value for key, value in raw.headers.items()},
            raw.read(),
        )

    def follow_to(self, url: str, stop_prefix: str, limit: int = 12) -> Response:
        """GET through redirects until the next hop starts with stop_prefix."""

        for _ in range(limit):
            response = self.request("GET", url)
            location = response.location
            if response.status in (301, 302, 303, 307, 308) and location:
                url = urllib.parse.urljoin(url, location)
                if url.startswith(stop_prefix):
                    response.headers["location"] = url
                    return response
                continue
            return response
        raise RuntimeError("too many redirects during local sign-in")


def read_secret(path: str) -> str:
    with open(path, encoding="utf-8") as handle:
        value = handle.read().strip()
    if not value:
        raise SystemExit("a password file is empty")
    return value


def authentik_login(
    browser: Browserlike,
    *,
    authorize_url: str,
    authentik_origin: str,
    username: str,
    password: str,
    callback_prefix: str,
) -> str:
    """Run the Authentik flows and return the callback URL carrying the code."""

    url = authorize_url
    for _ in range(6):
        response = browser.request("GET", url)
        location = response.location
        if not location:
            raise RuntimeError(f"Authentik authorize returned HTTP {response.status}")
        location = urllib.parse.urljoin(authentik_origin + "/", location)
        if location.startswith(callback_prefix):
            return location
        if "/if/flow/" not in location:
            url = location
            continue
        landed = _solve_flow(browser, authentik_origin, location, username, password)
        if landed.startswith(callback_prefix):
            return landed
        # The flow may end on the user portal; the session is now signed in, so
        # ask the provider to authorize again (consent flows may follow).
        url = landed if "/application/o/authorize" in landed else authorize_url
    raise RuntimeError("Authentik sign-in did not return to the application")


def _solve_flow(
    browser: Browserlike, authentik_origin: str, flow_url: str, username: str, password: str
) -> str:
    """Drive one flow through the executor API; return where it redirects next."""

    parsed = urllib.parse.urlsplit(flow_url)
    slug = parsed.path.rstrip("/").split("/")[-1]
    executor = f"{authentik_origin}/api/v3/flows/executor/{slug}/"
    query = "?" + urllib.parse.urlencode({"query": parsed.query})
    accept = {"Accept": "application/json"}
    step = browser.request("GET", executor + query, headers=accept)
    for _ in range(10):
        if step.status in (301, 302, 303) and step.location:
            target = urllib.parse.urljoin(authentik_origin + "/", step.location)
            if "/flows/executor/" in target:
                step = browser.request("GET", target, headers=accept)
                continue
            return target
        challenge = step.json()
        if challenge is None:
            raise RuntimeError(
                f"Authentik flow {slug} returned HTTP {step.status} without a challenge"
            )
        component = challenge.get("component", "")
        if component == "ak-stage-identification":
            body = {"uid_field": username}
        elif component == "ak-stage-password":
            body = {"password": password}
        elif component == "ak-stage-consent":
            body = {"token": challenge.get("token", "")}
        elif component in {"xak-flow-redirect", "ak-stage-autosubmit"}:
            target = challenge.get("to") or ""
            if not target:
                raise RuntimeError("Authentik redirect challenge had no target")
            return urllib.parse.urljoin(authentik_origin + "/", target)
        else:
            raise RuntimeError(f"unsupported Authentik stage: {component or 'unknown'}")
        if challenge.get("response_errors"):
            raise RuntimeError("Authentik rejected the sign-in step")
        body["component"] = component
        step = browser.request("POST", executor + query, json_body=body, headers=accept)
    raise RuntimeError(f"Authentik flow {slug} did not finish")


class AuraApi:
    """Authenticated JSON client for the Aura BFF (session cookie + CSRF)."""

    def __init__(self, origin: str, browser: Browserlike, csrf: str) -> None:
        self.origin = origin.rstrip("/")
        self.browser = browser
        self.csrf = csrf

    def call(
        self,
        method: str,
        path: str,
        body: Any = None,
        *,
        raw: bytes | None = None,
        headers: dict[str, str] | None = None,
        expect: tuple[int, ...] = (200, 201, 202, 204),
    ) -> Any:
        out = {"Origin": self.origin, "X-CSRF-Token": self.csrf, "Accept": "application/json"}
        out.update(headers or {})
        response = self.browser.request(
            method, f"{self.origin}{path}", json_body=body, raw_body=raw, headers=out
        )
        if response.status not in expect:
            raise SeedHttpError(
                method, path, response.status, response.body.decode("utf-8", "replace")
            )
        if response.status == 204 or not response.body:
            return None
        try:
            return response.json()
        except ValueError:
            return response.body

    def get(self, path: str, **kwargs: Any) -> Any:
        return self.call("GET", path, **kwargs)

    def post(self, path: str, body: Any = None, **kwargs: Any) -> Any:
        return self.call("POST", path, body, **kwargs)


def sign_in(
    origin: str,
    authentik_origin: str,
    username: str,
    password: str,
    *,
    session_path: str = "/api/v1/auth/session",
) -> AuraApi:
    browser = Browserlike()
    start = browser.request("GET", f"{origin}/api/v1/auth/login")
    if start.status not in (302, 303, 307) or not start.location:
        raise SeedHttpError("GET", "/api/v1/auth/login", start.status, start.body.decode())
    callback_prefix = f"{origin}/api/v1/auth/callback"
    callback = authentik_login(
        browser,
        authorize_url=start.location,
        authentik_origin=authentik_origin,
        username=username,
        password=password,
        callback_prefix=callback_prefix,
    )
    done = browser.request("GET", callback)
    if done.status not in (302, 303, 307):
        raise SeedHttpError("GET", "/api/v1/auth/callback", done.status, done.body.decode())
    probe = AuraApi(origin, browser, "")
    session = probe.get(session_path)
    return AuraApi(origin, browser, session["csrfToken"])
