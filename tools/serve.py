#!/usr/bin/env python3
"""Static dev server with caching disabled, so edited ES modules always reload."""
import http.server
import sys


class NoCache(http.server.SimpleHTTPRequestHandler):
    # keep-alive, so a burst of ES module requests reuses connections
    protocol_version = "HTTP/1.1"
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".webmanifest": "application/manifest+json"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        # lets the page use the JS Self-Profiling API (new Profiler()) for perf work
        self.send_header("Document-Policy", "js-profiling")
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080

    class Server(http.server.ThreadingHTTPServer):
        # the default listen backlog of 5 overflows when the browser fetches
        # ~20 modules at once, which stalled page loads on TCP retries
        request_queue_size = 128
        daemon_threads = True

    Server(("", port), NoCache).serve_forever()
