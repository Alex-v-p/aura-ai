"""Security-header checks for the two browser-facing nginx edges.

nginx discards every inherited ``add_header`` once a block declares its own,
so each server block and each location that adds a header must carry the full
security set. The configs are parsed into blocks rather than grepped so a
header missing from one location fails here.
"""

from __future__ import annotations

import base64
import hashlib
import re
from dataclasses import dataclass, field
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[2]
CONFIGS = {
    "aura-web": ROOT / "deploy/docker/aura-web.nginx.conf",
    "observatory-web": ROOT / "deploy/docker/observatory-web.nginx.conf",
}
REQUIRED_HEADERS = (
    "Content-Security-Policy",
    "X-Content-Type-Options",
    "X-Frame-Options",
    "Referrer-Policy",
    "Permissions-Policy",
    "Cross-Origin-Opener-Policy",
)
FIXED_VALUES = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
}
# Inline script that beasties' "media-script" preload mode appends to the
# production index.html (Angular critical-CSS inlining).
BEASTIES_MEDIA_SCRIPT = (
    "document.querySelectorAll('link[data-beasties-media]').forEach(function(l)"
    "{l.media=l.getAttribute('data-beasties-media');"
    "l.removeAttribute('data-beasties-media')})"
)
BEASTIES_MEDIA_SCRIPT_HASH = (
    "'sha256-"
    + base64.b64encode(hashlib.sha256(BEASTIES_MEDIA_SCRIPT.encode()).digest()).decode()
    + "'"
)


@dataclass
class Block:
    name: str
    args: list[str]
    directives: list[list[str]] = field(default_factory=lambda: [])
    children: list[Block] = field(default_factory=lambda: [])

    def headers(self) -> dict[str, list[str]]:
        found: dict[str, list[str]] = {}
        for directive in self.directives:
            if directive[0] == "add_header":
                assert directive[-1] == "always", f"add_header without always: {directive}"
                found.setdefault(directive[1], []).append(directive[2])
        return found

    def walk(self) -> list[Block]:
        blocks = [self]
        for child in self.children:
            blocks.extend(child.walk())
        return blocks


def _tokens(text: str) -> list[str]:
    tokens: list[str] = []
    pattern = re.compile(
        r'#[^\n]*|"((?:[^"\\]|\\.)*)"|\'((?:[^\'\\]|\\.)*)\'|([{};])|([^\s{};"\']+)'
    )
    for match in pattern.finditer(text):
        if match.group(0).startswith("#"):
            continue
        if match.group(1) is not None:
            tokens.append(match.group(1))
        elif match.group(2) is not None:
            tokens.append(match.group(2))
        else:
            tokens.append(match.group(3) or match.group(4))
    return tokens


def _parse(text: str) -> Block:
    root = Block("root", [])
    stack = [root]
    current: list[str] = []
    for token in _tokens(text):
        if token == "{":
            block = Block(current[0], current[1:])
            stack[-1].children.append(block)
            stack.append(block)
            current = []
        elif token == "}":
            assert not current, f"dangling tokens {current}"
            stack.pop()
        elif token == ";":
            stack[-1].directives.append(current)
            current = []
        else:
            current.append(token)
    assert len(stack) == 1 and not current
    return root


def _servers(name: str) -> list[Block]:
    root = _parse(CONFIGS[name].read_text(encoding="utf-8"))
    servers = [block for block in root.walk() if block.name == "server"]
    assert servers
    return servers


def _location(server: Block, *args: str) -> Block:
    for child in server.children:
        if child.name == "location" and tuple(child.args) == args:
            return child
    raise AssertionError(f"location {args} not found")


def _csp(value: str) -> dict[str, list[str]]:
    directives: dict[str, list[str]] = {}
    for part in value.split(";"):
        words = part.split()
        if words:
            assert words[0] not in directives, f"duplicate CSP directive {words[0]}"
            directives[words[0]] = words[1:]
    return directives


def _header_blocks(server: Block) -> list[Block]:
    return [server] + [block for block in server.walk()[1:] if block.headers()]


@pytest.mark.parametrize("name", sorted(CONFIGS))
def test_every_header_setting_block_carries_the_full_security_set(name: str) -> None:
    for server in _servers(name):
        for block in _header_blocks(server):
            headers = block.headers()
            label = f"{name} {block.name} {' '.join(block.args)}"
            for header in REQUIRED_HEADERS:
                assert len(headers.get(header, [])) == 1, f"{label} lacks one {header}"
            for header, value in FIXED_VALUES.items():
                assert headers[header] == [value], label
            policy = headers["Permissions-Policy"][0]
            for feature in ("camera", "microphone", "geolocation", "payment", "usb"):
                assert f"{feature}=()" in policy, label
            assert "Strict-Transport-Security" not in headers, "HSTS needs TLS at this edge"
            csp = _csp(headers["Content-Security-Policy"][0])
            assert csp["frame-ancestors"] == ["'none'"], label
            assert csp.get("object-src", csp["default-src"]) == ["'none'"], label
            assert "base-uri" in csp and "form-action" in csp, label


@pytest.mark.parametrize("name", sorted(CONFIGS))
def test_document_csp_fits_the_angular_build_without_unsafe_script(name: str) -> None:
    for server in _servers(name):
        document_policies = {
            block.headers()["Content-Security-Policy"][0]
            for block in _header_blocks(server)
            if "'self'" in _csp(block.headers()["Content-Security-Policy"][0])["default-src"]
        }
        # One document policy per edge, repeated verbatim.
        assert len(document_policies) == 1, document_policies
        csp = _csp(document_policies.pop())
        flat = " ".join(" ".join(values) for values in csp.values())
        assert "'unsafe-eval'" not in flat
        assert "*" not in flat.split()
        assert not re.search(r"https?:|wss?:", flat), "no third-party origins"
        assert csp["default-src"] == ["'self'"]
        assert csp["script-src"] == ["'self'", BEASTIES_MEDIA_SCRIPT_HASH]
        assert csp["style-src"] == ["'self'", "'unsafe-inline'"]
        assert csp["img-src"] == ["'self'", "blob:"]
        assert csp["font-src"] == ["'self'"]
        assert csp["connect-src"] == ["'self'"]
        assert csp["object-src"] == ["'none'"]
        assert csp["base-uri"] == ["'self'"]
        assert csp["form-action"] == ["'self'"]
        assert csp["frame-ancestors"] == ["'none'"]
        if name == "aura-web":
            assert csp["worker-src"] == ["'self'"]
            assert csp["manifest-src"] == ["'self'"]


@pytest.mark.parametrize("name", sorted(CONFIGS))
def test_api_responses_get_a_deny_all_csp_and_keep_stream_settings(name: str) -> None:
    for server in _servers(name):
        api = _location(server, "/api/")
        csp = _csp(api.headers()["Content-Security-Policy"][0])
        assert csp["default-src"] == ["'none'"]
        assert api.headers()["Cache-Control"] == ["no-store"]
        directives = {tuple(directive) for directive in api.directives}
        assert ("proxy_buffering", "off") in directives
        assert ("proxy_cache", "off") in directives
        assert ("proxy_read_timeout", "3600s") in directives
        for header in ("X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy"):
            assert ("proxy_hide_header", header) in directives


def test_cache_headers_for_shell_and_hashed_assets_are_preserved() -> None:
    (aura,) = _servers("aura-web")
    no_cache = ["no-cache, no-store, must-revalidate"]
    for path in ("/index.html", "/sw.js", "/manifest.webmanifest"):
        assert _location(aura, "=", path).headers()["Cache-Control"] == no_cache
    immutable = [
        block for block in aura.children if block.name == "location" and block.args[0] == "~*"
    ]
    assert immutable[0].headers()["Cache-Control"] == ["public, max-age=31536000, immutable"]

    (observatory,) = _servers("observatory-web")
    assert _location(observatory, "=", "/index.html").headers()["Cache-Control"] == ["no-store"]


def test_readiness_is_not_reachable_through_the_public_edge() -> None:
    (aura,) = _servers("aura-web")
    ready = _location(aura, "=", "/health/ready")
    access = [directive for directive in ready.directives if directive[0] in {"allow", "deny"}]
    assert access[-1] == ["deny", "all"]
    assert {tuple(rule) for rule in access[:-1]} <= {("allow", "127.0.0.1"), ("allow", "::1")}
    # Container healthchecks keep using the static /healthz endpoint.
    healthz = _location(aura, "=", "/healthz")
    assert ["return", "200", "ok\\n"] in healthz.directives
    compose = (ROOT / "compose.yaml").read_text(encoding="utf-8")
    assert "8080/health/ready" not in compose


def test_script_hash_matches_the_installed_beasties_inline_script() -> None:
    sources = sorted(
        (ROOT / "frontend/node_modules/.pnpm").glob(
            "beasties@*/node_modules/beasties/dist/index.mjs"
        )
    )
    if not sources:
        pytest.skip("frontend dependencies are not installed")
    text = sources[-1].read_text(encoding="utf-8")
    attr = re.search(r'const DEFERRED_MEDIA_ATTR = "([^"]+)";', text)
    script = re.search(r"const DEFERRED_MEDIA_SCRIPT = `([^`]+)`;", text)
    assert attr and script, "beasties changed its deferred-media script; recompute the CSP hash"
    assert script.group(1).replace("${DEFERRED_MEDIA_ATTR}", attr.group(1)) == BEASTIES_MEDIA_SCRIPT
