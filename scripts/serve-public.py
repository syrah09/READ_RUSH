#!/usr/bin/env python3
"""Loopback-only static smoke server using the production security headers."""
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

root = Path(__file__).resolve().parents[1]
headers = json.loads((root / "vercel.json").read_text())["headers"][0]["headers"]

class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        for header in headers:
            # HTTP loopback is intentionally not an HSTS deployment.
            if header["key"] != "Strict-Transport-Security":
                self.send_header(header["key"], header["value"])
        super().end_headers()

if __name__ == "__main__":
    if not (root / "dist/index.html").is_file():
        raise SystemExit("Run node scripts/build-public.mjs first.")
    ThreadingHTTPServer(("127.0.0.1", 8123), partial(Handler, directory=str(root / "dist"))).serve_forever()
