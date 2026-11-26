"""Loopback TCP relay used by local-http.sh where systemd-run and socat do not exist.

    py -3 ollama-relay.py --listen-port 11435 --target 192.168.1.20:11434
    py -3 ollama-relay.py --listen-port 11435 --target "[::1]:11434"

Listens on 127.0.0.1 only and forwards each connection to the target. Docker Desktop
forwards host.docker.internal to the host's 127.0.0.1, so containers on a non-internal
network reach this listener without exposing it on the LAN. The target may be an IPv4
address or a bracketed IPv6 address (for an Ollama that listens on [::1] because another
program holds 127.0.0.1:11434); local-http.sh restricts it to loopback/private ranges.
"""

import argparse
import ipaddress
import os
import socket
import socketserver
import threading


def parse_target(value: str) -> tuple[str, int]:
    """``"10.0.0.5:11434"`` -> ``("10.0.0.5", 11434)``; ``"[::1]:11434"`` -> ``("::1", 11434)``."""

    if value.startswith("["):
        host, separator, port = value[1:].partition("]:")
        if not separator:
            raise ValueError(f"IPv6 target must look like [address]:port, got {value!r}")
        address = ipaddress.IPv6Address(host)
    else:
        host, separator, port = value.rpartition(":")
        if not separator or ":" in host:
            raise ValueError(f"target must be IPv4:port or [IPv6]:port, got {value!r}")
        address = ipaddress.IPv4Address(host)
    if not port.isdigit() or not 1 <= int(port) <= 65535:
        raise ValueError(f"target port must be 1-65535, got {port!r}")
    return str(address), int(port)


def pump(source: socket.socket, sink: socket.socket) -> None:
    try:
        while chunk := source.recv(65536):
            sink.sendall(chunk)
    except OSError:
        pass
    finally:
        for sock in (source, sink):
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


class Handler(socketserver.BaseRequestHandler):
    def handle(self) -> None:
        host, port = self.server.target  # type: ignore[attr-defined]
        try:
            upstream = socket.create_connection((host, port), timeout=10)
        except OSError:
            return
        upstream.settimeout(None)
        worker = threading.Thread(target=pump, args=(upstream, self.request), daemon=True)
        worker.start()
        pump(self.request, upstream)
        worker.join(timeout=5)


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--listen-port", type=int, required=True)
    parser.add_argument(
        "--target", required=True, help="IPv4:port or [IPv6]:port of the Ollama endpoint"
    )
    parser.add_argument("--pid-file", help="write this process id here (own Windows pid)")
    args = parser.parse_args()
    try:
        target = parse_target(args.target)
    except ValueError as exc:
        parser.error(str(exc))
    server = Server(("127.0.0.1", args.listen_port), Handler)
    server.target = target  # type: ignore[attr-defined]
    if args.pid_file:
        with open(args.pid_file, "w", encoding="utf-8") as handle:
            handle.write(str(os.getpid()))
    server.serve_forever()


if __name__ == "__main__":
    main()
