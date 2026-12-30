import http.server, os, subprocess, signal, time, sys
from fork.tools.local_dev import activate as _fork_local_activate; _fork_local_activate()

# Optional first arg = a subdirectory to serve as the web root (e.g.
# `python3 serve.py docs` serves the local-only docs viewer directly at /).
# No arg → serve the repo root, exactly as before.
_base = os.path.dirname(os.path.abspath(__file__))
_sub = sys.argv[1] if len(sys.argv) > 1 else ''
os.chdir(os.path.join(_base, _sub) if _sub else _base)
def _fork_default_port():
    try:
        _profile = os.environ.get('FL_PROFILE') or 'main'
        with open(os.path.join(_base, 'fork', 'config', 'launch.json'), encoding='utf-8') as _f:
            _data = __import__('json').load(_f)
        return int(_data['profiles'][_profile]['ports']['app'])
    except Exception:
        return 60000
port = int(os.environ.get('PORT') or _fork_default_port())

# Free the port if a previous server instance is still holding it. This is the
# common "[Errno 48] Address already in use" on restart — a stale serve.py from
# an earlier session never exited. SO_REUSEADDR doesn't help against a *live*
# listener, so we proactively terminate whatever is listening on our port.
def _free_port(p):
    try:
        pids = subprocess.run(
            ['lsof', '-ti', f'tcp:{p}', '-sTCP:LISTEN'],
            capture_output=True, text=True,
        ).stdout.split()
    except Exception:
        return
    me = os.getpid()
    for pid in pids:
        try:
            pid = int(pid)
        except ValueError:
            continue
        if pid == me:
            continue
        try:
            os.kill(pid, signal.SIGTERM)
        except Exception:
            pass
    if pids:
        time.sleep(0.5)  # give the OS a moment to release the socket

_free_port(port)

class Handler(http.server.SimpleHTTPRequestHandler):
    # The FormLab Tour is the app's own index.html served at /tour
    # (functions/tour/[[path]].js does this on Cloudflare). Mirror it here so
    # /tour works on the dev server, including the /tour/... -> /tour redirect.
    def _tour_path(self):
        return self.path.split('?', 1)[0].split('#', 1)[0]

    def send_head(self):
        p = self._tour_path()
        if not _sub and p.startswith('/tour/'):
            self.send_response(301)
            q = self.path[len(p):]
            self.send_header('Location', '/tour' + q)
            self.end_headers()
            return None
        return super().send_head()

    def translate_path(self, path):
        p = path.split('?', 1)[0].split('#', 1)[0]
        if not _sub and p == '/tour':
            path = '/index.html'
        # admin/_redirects rewrites /signin to the page on Cloudflare (200, not a
        # redirect); mirror it so reloading the admin's sign-in page works here.
        if _sub == 'admin' and p == '/signin':
            path = '/index.html'
        return super().translate_path(path)

    # Local dev: serve a no-op Service Worker so its Cache API never shadows edited files.
    # Also keep the dev console clean: answer the Cloudflare-only /cdn-cgi/trace locally.
    def do_GET(self):
        p = self._tour_path()
        if p == '/sw.js':
            body = b"self.addEventListener('install', e => e.skipWaiting());self.addEventListener('activate', e => e.clients.claim());"
            self.send_response(200)
            self.send_header('Content-Type', 'application/javascript')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if p == '/cdn-cgi/trace':
            body = b'loc=unknown\n'
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    # Dev server: always revalidate. With no Cache-Control the browser guessed
    # pages were still fresh and kept running an edited file's OLD copy (the
    # admin preview hung on the esm.sh import after the fix had shipped,
    # 2026-10-07). no-cache still allows a cheap 304 via Last-Modified.
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

handler = Handler
# Multi-threaded: one thread per connection. The plain HTTPServer answered one
# request at a time, so several tabs (or the e2e harness booting 4 browsers,
# each pulling 100+ files) queued behind each other until page loads timed out.
# daemon_threads: a hung connection never stops Ctrl-C / a restart.
http.server.ThreadingHTTPServer.allow_reuse_address = True  # reuse TIME_WAIT sockets too
http.server.ThreadingHTTPServer.daemon_threads = True
# The default listen backlog (5) refuses connections when a page opens dozens of
# assets at once (Chrome: ERR_CONNECTION_REFUSED); the accept loop is one thread.
http.server.ThreadingHTTPServer.request_queue_size = 128
httpd = http.server.ThreadingHTTPServer(('', port), handler)
print(f'Serving on http://localhost:{port}')
httpd.serve_forever()
