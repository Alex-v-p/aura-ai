"""Loopback TCP relay used by local-http.sh where systemd-run and socat do not exist.

    py -3 ollama-relay.py --listen-port 11435 --target 192.168.1.20:11434

Listens on 127.0.0.1 only and forwards each connection to the target.
"""

import argparse
import os
import socket
import socketserver
import threading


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
        host, _, port = self.server.target.partition(":")  # type: ignore[attr-defined]
        try:
            upstream = socket.create_connection((host, int(port)), timeout=10)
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
    parser.add_argument("--target", required=True, help="IPv4:port of the Ollama endpoint")
    parser.add_argument("--pid-file", help="write this process id here (own Windows pid)")
    args = parser.parse_args()
    if args.pid_file:
        with open(args.pid_file, "w", encoding="utf-8") as handle:
            handle.write(str(os.getpid()))
    server = Server(("127.0.0.1", args.listen_port), Handler)
    server.target = args.target  # type: ignore[attr-defined]
    server.serve_forever()


if __name__ == "__main__":
    main()
