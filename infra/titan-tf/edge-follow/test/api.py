"""Stand-in for the Alchemy API: slow start, trusts X-Forwarded-For only from loopback, clean stop on SIGTERM."""
import http.server
import os
import signal
import sys
import time

signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
time.sleep(3)


class Api(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        peer = self.client_address[0]
        client = self.headers.get("X-Forwarded-For", peer) if peer.startswith("127.") else peer
        body = f"{os.environ['TAG']} {client}\n".encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


http.server.ThreadingHTTPServer(("0.0.0.0", 3000), Api).serve_forever()
