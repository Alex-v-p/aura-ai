"""Conservative same-origin checks for browser EventSource requests."""

from __future__ import annotations

from urllib.parse import urlsplit

from fastapi import Request


def _browser_sse_origin_allowed(request: Request, public_origin: str) -> bool:
    """Validate an Origin-less browser EventSource request conservatively."""

    fetch_site = request.headers.getlist("sec-fetch-site")
    if len(fetch_site) != 1 or fetch_site[0] != "same-origin":
        return False
    request_origin = _request_origin_from_trusted_headers(request)
    return request_origin is not None and _origins_match(request_origin, public_origin)


def _request_origin_from_trusted_headers(request: Request) -> str | None:
    """Reconstruct the external origin from one unambiguous proxy/header form."""

    host_values = request.headers.getlist("host")
    if len(host_values) != 1:
        return None
    direct_host = _validate_origin_host(host_values[0])
    if direct_host is None:
        return None

    forwarded_values = request.headers.getlist("forwarded")
    proto_values = request.headers.getlist("x-forwarded-proto")
    forwarded_host_values = request.headers.getlist("x-forwarded-host")
    if len(forwarded_values) > 1 or len(proto_values) > 1 or len(forwarded_host_values) > 1:
        return None
    if forwarded_values and (proto_values or forwarded_host_values):
        return None

    scheme: str | None
    host = direct_host
    if forwarded_values:
        forwarded = forwarded_values[0]
        if not forwarded or "," in forwarded:
            return None
        fields: dict[str, str] = {}
        for item in forwarded.split(";"):
            key, separator, value = item.partition("=")
            key = key.strip().casefold()
            value = value.strip()
            if not separator or not key or not value or key in fields:
                return None
            if any(character in value for character in ('"', "'", "\\")):
                return None
            fields[key] = value
        scheme = _validate_origin_scheme(fields.get("proto"))
        forwarded_host = _validate_origin_host(fields.get("host"))
        if scheme is None or forwarded_host is None:
            return None
        host = forwarded_host
    elif proto_values or forwarded_host_values:
        if len(proto_values) != 1 or len(forwarded_host_values) != 1:
            return None
        scheme = _validate_origin_scheme(proto_values[0])
        forwarded_host = _validate_origin_host(forwarded_host_values[0])
        if scheme is None or forwarded_host is None:
            return None
        host = forwarded_host
    else:
        scheme = _validate_origin_scheme(request.scope.get("scheme"))
        if scheme is None:
            return None
    port = _origin_port(scheme, host)
    if port is None:
        return None
    return f"{scheme}://{host}"


def _validate_origin_scheme(value: object) -> str | None:
    if not isinstance(value, str) or value not in {"http", "https"}:
        return None
    return value


def _validate_origin_host(value: object) -> str | None:
    if not isinstance(value, str) or not value or value != value.strip():
        return None
    if any(character in value for character in (",", "/", "\\", "?", "#", "@")):
        return None
    try:
        parsed = urlsplit("//" + value)
        port = parsed.port
    except ValueError:
        return None
    if (
        parsed.netloc != value
        or parsed.path
        or parsed.query
        or parsed.fragment
        or parsed.username is not None
        or parsed.password is not None
        or parsed.hostname is None
    ):
        return None
    if port is not None and not 1 <= port <= 65535:
        return None
    hostname = parsed.hostname.casefold()
    if ":" in hostname:
        hostname = f"[{hostname}]"
    return hostname if port is None else f"{hostname}:{port}"


def _default_port(scheme: str) -> int:
    return 443 if scheme == "https" else 80


def _origin_port(scheme: str, host: str) -> int | None:
    try:
        parsed = urlsplit("//" + host)
        port = parsed.port
    except ValueError:
        return None
    return port if port is not None else _default_port(scheme)


def _origins_match(actual: str, expected: str) -> bool:
    actual_parts = urlsplit(actual)
    expected_parts = urlsplit(expected)
    if (
        actual_parts.scheme not in {"http", "https"}
        or expected_parts.scheme not in {"http", "https"}
        or expected_parts.path
        or expected_parts.query
        or expected_parts.fragment
        or expected_parts.username is not None
        or expected_parts.password is not None
        or expected_parts.hostname is None
    ):
        return False
    try:
        expected_port = expected_parts.port or _default_port(expected_parts.scheme)
    except ValueError:
        return False
    return (
        actual_parts.scheme == expected_parts.scheme
        and actual_parts.hostname is not None
        and actual_parts.hostname.casefold() == expected_parts.hostname.casefold()
        and _origin_port(actual_parts.scheme, actual_parts.netloc) == expected_port
    )
