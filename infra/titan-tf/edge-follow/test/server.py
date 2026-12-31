"""Stand-in for the Alchemy API, web and docs: slow start, clean stop, trusts X-Forwarded-For only from loopback."""
import http.server
import os
import signal
import sys
import time

signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
time.sleep(5 if sys.argv[1] == "3000" else 1)
ROLE = "standby" if os.environ.get("API_STANDBY") else "main"


class Site(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        peer = self.client_address[0]
        client = self.headers.get("X-Forwarded-For", peer) if peer.startswith("127.") else peer
        body = f"{os.environ['TAG']} {client} {ROLE}\n".encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 128


Server(("0.0.0.0", int(sys.argv[1])), Site).serve_forever()
