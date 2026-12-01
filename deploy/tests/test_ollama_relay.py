"""The local-http Ollama relay: IPv4 and bracketed IPv6 targets, loopback-only listener.

Docker Desktop forwards ``host.docker.internal`` to the host's 127.0.0.1 for containers on a
non-internal network, so the relay keeps listening on 127.0.0.1 only. A bracketed IPv6 target
is needed when Ollama listens on [::1] because another program holds 127.0.0.1:11434.
"""

from __future__ import annotations

import importlib.util
import shutil
import socket
import subprocess
import threading
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
LAUNCHER = ROOT / "deploy/compose/local-http.sh"
RELAY_PATH = ROOT / "deploy/compose/ollama-relay.py"

spec = importlib.util.spec_from_file_location("ollama_relay", RELAY_PATH)
assert spec and spec.loader
relay = importlib.util.module_from_spec(spec)
spec.loader.exec_module(relay)


# --- relay target parsing ------------------------------------------------------------------


@pytest.mark.parametrize(
    ("target", "expected"),
    [
        ("127.0.0.1:11434", ("127.0.0.1", 11434)),
        ("192.168.1.20:11434", ("192.168.1.20", 11434)),
        ("[::1]:11434", ("::1", 11434)),
        ("[fd00::5]:8080", ("fd00::5", 8080)),
        ("[0:0:0:0:0:0:0:1]:11434", ("::1", 11434)),
    ],
)
def test_relay_parses_ipv4_and_bracketed_ipv6_targets(
    target: str, expected: tuple[str, int]
) -> None:
    assert relay.parse_target(target) == expected


@pytest.mark.parametrize(
    "target",
    [
        "::1:11434",
        "[::1]",
        "[::1]11434",
        "localhost:11434",
        "1.2.3:4",
        "[::1]:0",
        "[::1]:70000",
        "[zz::1]:1",
    ],
)
def test_relay_rejects_malformed_targets(target: str) -> None:
    with pytest.raises(ValueError):
        relay.parse_target(target)


def test_relay_listens_on_ipv4_loopback_only() -> None:
    source = RELAY_PATH.read_text(encoding="utf-8")
    assert 'Server(("127.0.0.1", args.listen_port), Handler)' in source
    assert "0.0.0.0" not in source
    assert "::" not in source.split("def main", 1)[1].split("Server(", 1)[1].split(")", 1)[0]


# --- live round trip ----------------------------------------------------------------------


def _echo_server(family: int, host: str) -> tuple[socket.socket, int]:
    server = socket.socket(family, socket.SOCK_STREAM)
    server.bind((host, 0))
    server.listen()

    def serve() -> None:
        try:
            while True:
                conn, _ = server.accept()
                with conn:
                    conn.sendall(b"echo:" + conn.recv(1024))
        except OSError:
            pass

    threading.Thread(target=serve, daemon=True).start()
    return server, server.getsockname()[1]


def _ipv6_loopback_available() -> bool:
    if not socket.has_ipv6:
        return False
    try:
        with socket.socket(socket.AF_INET6, socket.SOCK_STREAM) as probe:
            probe.bind(("::1", 0))
        return True
    except OSError:
        return False


@pytest.mark.parametrize(
    ("family", "host", "target_format"),
    [
        (socket.AF_INET, "127.0.0.1", "127.0.0.1:{port}"),
        pytest.param(
            socket.AF_INET6,
            "::1",
            "[::1]:{port}",
            marks=pytest.mark.skipif(
                not _ipv6_loopback_available(), reason="no IPv6 loopback on this host"
            ),
        ),
    ],
)
def test_relay_forwards_to_ipv4_and_ipv6_targets(
    family: int, host: str, target_format: str
) -> None:
    upstream, upstream_port = _echo_server(family, host)
    server = relay.Server(("127.0.0.1", 0), relay.Handler)
    server.target = relay.parse_target(target_format.format(port=upstream_port))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with socket.create_connection(("127.0.0.1", server.server_address[1]), timeout=5) as client:
            client.sendall(b"ping")
            assert client.recv(1024) == b"echo:ping"
    finally:
        server.shutdown()
        server.server_close()
        upstream.close()


# --- launcher validation (bash) -----------------------------------------------------------

BASH = shutil.which("bash")
FUNCTIONS = (
    "validate_relay_port",
    "relay_target_host",
    "relay_target_port",
    "is_ipv6_address",
    "validate_relay_target",
)


def _launcher_functions() -> str:
    text = LAUNCHER.read_text(encoding="utf-8")
    chunks = ['die() { printf "DIE: %s\\n" "$*"; exit 1; }']
    for name in FUNCTIONS:
        start = text.index(f"\n{name}() {{\n") + 1
        end = text.index("\n}\n", start) + 3
        chunks.append(text[start:end])
    return "\n".join(chunks)


def _validate(target: str) -> subprocess.CompletedProcess[str]:
    script = (
        _launcher_functions()
        + '\nvalidate_relay_target "$1" && '
        + 'echo "OK $(relay_target_host "$1") $(relay_target_port "$1")"\n'
    )
    return subprocess.run(
        [BASH, "-c", script, "validate", target], capture_output=True, text=True, timeout=20
    )


@pytest.mark.skipif(BASH is None, reason="bash is not available")
@pytest.mark.parametrize(
    ("target", "host", "port"),
    [
        ("127.0.0.1:11434", "127.0.0.1", "11434"),
        ("192.168.0.4:11434", "192.168.0.4", "11434"),
        ("172.16.0.9:11434", "172.16.0.9", "11434"),
        ("[::1]:11434", "::1", "11434"),
        ("[fd00:1:2:3:4:5:6:7]:11434", "fd00:1:2:3:4:5:6:7", "11434"),
        ("[0:0:0:0:0:0:0:1]:11434", "0:0:0:0:0:0:0:1", "11434"),
    ],
)
def test_launcher_accepts_loopback_and_private_targets(target: str, host: str, port: str) -> None:
    result = _validate(target)
    assert result.returncode == 0, result.stdout + result.stderr
    assert result.stdout.strip() == f"OK {host} {port}"


@pytest.mark.skipif(BASH is None, reason="bash is not available")
@pytest.mark.parametrize(
    ("target", "reason"),
    [
        ("8.8.8.8:11434", "loopback or RFC1918"),
        ("[2001:db8::1]:11434", "unique-local"),
        ("[fe80::1]:11434", "unique-local"),
        ("[fc::1]:11434", "unique-local"),
        ("[fd:1::5]:11434", "unique-local"),
        ("[fe00::1]:11434", "unique-local"),
        ("[::]:11434", "unique-local"),
        ("[::1::2]:11434", "invalid IPv6"),
        ("[1:2:3:4:5:6:7:8:9]:11434", "invalid IPv6"),
        ("[::1%eth0]:11434", "IPv4:port or [IPv6]:port"),
        ("::1:11434", "IPv4:port or [IPv6]:port"),
        ("[::1]:99999", "1-65535"),
    ],
)
def test_launcher_rejects_public_link_local_and_malformed_targets(target: str, reason: str) -> None:
    result = _validate(target)
    assert result.returncode != 0
    assert reason in result.stdout, result.stdout


def test_launcher_uses_tcp6_for_ipv6_socat_upstream_and_loopback_listener() -> None:
    text = LAUNCHER.read_text(encoding="utf-8")
    assert 'relay_upstream="TCP6:[${target_host}]:${target_port}"' in text
    assert '"TCP-LISTEN:${relay_port},bind=127.0.0.1,reuseaddr,fork"' in text
    assert "0.0.0.0" not in text.split("start_ollama_relay() {", 1)[1].split("\n}\n", 1)[0]
