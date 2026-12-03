"""Local experimental HTTP discovery API. Not a public production server."""
import json
import re
import threading
from decimal import Decimal, InvalidOperation
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse
from engine import match

MAX_BODY = 32768
MAX_SERVICES = 1000

class Registry:
    def __init__(self, services=()):
        self.services = {s["id"]: dict(s) for s in services}
        self.lock = threading.Lock()

    def register(self, s):
        if not isinstance(s, dict):
            raise ValueError("service must be an object")
        for key in ("id", "title", "description", "protocol", "endpoint"):
            if not isinstance(s.get(key), str) or not s[key].strip() or len(s[key]) > 2048:
                raise ValueError("invalid " + key)
        if not re.fullmatch(r"[a-zA-Z0-9._/-]{1,128}", s["id"]):
            raise ValueError("invalid id")
        if s["protocol"] not in ("mcp", "a2a", "https", "apify"):
            raise ValueError("unsupported protocol")
        u = urlparse(s["endpoint"])
        if u.scheme != "https" or not u.hostname or u.username or u.password:
            raise ValueError("HTTPS endpoint required")
        keywords = s.get("keywords", [])
        if not isinstance(keywords, list) or len(keywords) > 50 or any(not isinstance(k, str) or len(k)>128 for k in keywords):
            raise ValueError("invalid keywords")
        entry = {k:s[k] for k in ("id","title","description","protocol","endpoint")}
        entry["keywords"] = keywords
        for key in ("price_per_record_usd","minimum_start_usd"):
            if key in s:
                try:
                    value = Decimal(str(s[key]))
                    if not value.is_finite() or value < 0 or value > 1000000:
                        raise ValueError("invalid price")
                except InvalidOperation:
                    raise ValueError("invalid price")
                entry[key] = str(value)
        with self.lock:
            if entry["id"] in self.services:
                raise ValueError("id already registered")
            if len(self.services) >= MAX_SERVICES:
                raise ValueError("registry full")
            self.services[entry["id"]] = entry
        return {"id":entry["id"],"registered":True,"verified":False}

    def discover(self, need):
        if not isinstance(need,dict) or not isinstance(need.get("query"),str) or len(need["query"])>1024:
            raise ValueError("query required")
        if "protocols" in need and (not isinstance(need["protocols"],list) or any(not isinstance(p,str) for p in need["protocols"])):
            raise ValueError("invalid protocols")
        with self.lock:
            services = list(self.services.values())
        return match(need, services)

def make_server(registry, port=8765):
    class Handler(BaseHTTPRequestHandler):
        def reply(self, status, data):
            body=json.dumps(data, allow_nan=False).encode()
            self.send_response(status)
            self.send_header("Content-Type","application/json")
            self.send_header("Content-Length",str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == "/health":
                self.reply(200,{"status":"ok","version":"0.2","scope":"local-experimental"})
            else:
                self.reply(404,{"error":"unknown route"})

        def do_POST(self):
            if self.path not in ("/register","/discover","/match"):
                return self.reply(404,{"error":"unknown route"})
            try:
                n=int(self.headers.get("Content-Length","0"))
                if not 0<n<=MAX_BODY:
                    raise ValueError("invalid body length")
                payload=json.loads(self.rfile.read(n))
                if self.path == "/register":
                    return self.reply(201,registry.register(payload))
                candidates=registry.discover(payload)
                if self.path == "/discover":
                    return self.reply(200,{"candidates":candidates})
                return self.reply(200,{"match":candidates[0] if candidates else None})
            except (ValueError,TypeError,KeyError,InvalidOperation):
                return self.reply(400,{"error":"invalid request or duplicate id"})

    return ThreadingHTTPServer(("127.0.0.1",port),Handler)

if __name__ == "__main__":
    services=json.loads(Path(__file__).with_name("catalog.json").read_text())
    server=make_server(Registry(services))
    print("AEGI Discovery API: http://127.0.0.1:8765",flush=True)
    server.serve_forever()
