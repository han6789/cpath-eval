"""Loopback-only SSH forwarding. Password stays in memory, host keys must be known."""

import argparse
import getpass
import select
import socketserver
import time
from pathlib import Path

import paramiko


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="101.200.50.115")
    parser.add_argument("--user", default="root")
    parser.add_argument("--local-port", type=int, default=12358)
    args = parser.parse_args()
    client = paramiko.SSHClient()
    known_hosts = Path.home() / ".ssh" / "known_hosts"
    if not known_hosts.exists():
        raise SystemExit(
            "Connect with ssh first and verify the server fingerprint; known_hosts is required."
        )
    client.load_host_keys(str(known_hosts))
    client.set_missing_host_key_policy(paramiko.RejectPolicy())
    try:
        client.connect(
            args.host,
            username=args.user,
            password=getpass.getpass("SSH password (not saved): "),
            allow_agent=False,
            look_for_keys=False,
            timeout=20,
        )
        transport = client.get_transport()
        transport.set_keepalive(15)

        class Forward(socketserver.BaseRequestHandler):
            def handle(self):
                channel = None
                try:
                    channel = transport.open_channel(
                        "direct-tcpip",
                        ("127.0.0.1", 2358),
                        self.request.getpeername(),
                        timeout=20,
                    )
                    while transport.is_active():
                        ready, _, _ = select.select([self.request, channel], [], [], 10)
                        for source in ready:
                            data = source.recv(65536)
                            if not data:
                                return
                            (
                                channel if source is self.request else self.request
                            ).sendall(data)
                except (OSError, EOFError, paramiko.SSHException) as exc:
                    print(
                        f"Judge0 tunnel request failed ({type(exc).__name__})",
                        flush=True,
                    )
                finally:
                    if channel is not None:
                        channel.close()

        class Server(socketserver.ThreadingTCPServer):
            allow_reuse_address = True
            daemon_threads = True

        with Server(("127.0.0.1", args.local_port), Forward) as server:
            import threading

            threading.Thread(target=server.serve_forever, daemon=True).start()
            print(
                f"Judge0 SSH tunnel ready: http://127.0.0.1:{args.local_port}; keep this terminal open.",
                flush=True,
            )
            try:
                while transport.is_active():
                    time.sleep(1)
                raise SystemExit(
                    "SSH connection lost; restart this tunnel before using Judge0."
                )
            finally:
                server.shutdown()
    finally:
        client.close()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
