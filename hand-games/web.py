"""A small, optional browser mirror, with controls serialized on the game loop."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
from pathlib import Path
import queue
import threading
from urllib.parse import urlsplit


class ArcadeServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 32


class WebMirror:
    def __init__(self, host, port, actions, demo=False):
        self.jpeg = b""
        self.status = {}
        self.camera_jpeg = b""
        self.last_camera = None
        self.last_landmarks = None
        self.actions = actions
        self.demo = demo
        html = Path(__file__).with_name("web.html").read_bytes()
        mirror = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args):
                pass

            def setup(self):
                super().setup()
                self.connection.settimeout(3)

            def reply(self, code, body, content_type):
                self.send_response(code)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Content-Type-Options", "nosniff")
                self.end_headers()
                try:
                    self.wfile.write(body)
                except (BrokenPipeError, ConnectionResetError):
                    pass

            def do_GET(self):
                path = urlsplit(self.path).path
                if path == "/":
                    self.reply(200, Path(__file__).with_name("web.html").read_bytes(), "text/html; charset=utf-8")
                elif path == "/frame.jpg":
                    self.reply(200, mirror.jpeg, "image/jpeg")
                elif path == "/camera.jpg":
                    self.reply(200, mirror.camera_jpeg, "image/jpeg")
                elif path == "/status":
                    body = json.dumps({**mirror.status, "demo": mirror.demo},
                                      ensure_ascii=False).encode()
                    self.reply(200, body, "application/json; charset=utf-8")
                else:
                    self.reply(404, b"Not found", "text/plain")

            def do_POST(self):
                if self.path != "/action":
                    self.reply(404, b"Not found", "text/plain")
                    return
                origin = self.headers.get("Origin")
                if origin and origin != "http://" + self.headers.get("Host", ""):
                    self.reply(403, b"Origin rejected", "text/plain")
                    return
                try:
                    size = int(self.headers.get("Content-Length", "0"))
                    if size <= 0 or size > 1024:
                        raise ValueError("Invalid body")
                    body = json.loads(self.rfile.read(size))
                    name = body["action"]
                    if name not in ("home", "pause", "next", "start", "clear", "pointer",
                                    "paint_mode", "paint_tool", "paint_color", "paint_size", "undo"):
                        raise ValueError("Unknown action")
                    if name == "pointer" and not mirror.demo:
                        raise ValueError("Pointer is only allowed in demo mode")
                    value = body.get("value")
                    choices = {"paint_mode": ("gesture", "up", "down"),
                               "paint_tool": ("pen", "eraser"),
                               "paint_color": tuple(range(6)), "paint_size": (1, 3, 6, 10)}
                    if name in choices:
                        if value not in choices[name] or (name in ("paint_color", "paint_size") and type(value) is not int):
                            raise ValueError("Invalid paint control")
                    if name == "start" and value is not None:
                        if type(value) is not int or not 0 <= value < 6:
                            raise ValueError("Invalid game")
                    if name == "pointer":
                        import math
                        if not isinstance(value, dict):
                            raise ValueError("Invalid pointer")
                        for key in ("x", "y"):
                            v = value.get(key)
                            if type(v) not in (float, int) or not math.isfinite(v) or not 0 <= v <= 1:
                                raise ValueError("Invalid coordinate")
                        value = {"x": float(value["x"]), "y": float(value["y"]),
                                 "pinch": value.get("pinch") is True,
                                 "visible": value.get("visible") is True,
                                 "gesture": value.get("gesture", "")}
                        if value["gesture"] not in ("", "rock", "paper", "scissors"):
                            raise ValueError("Invalid gesture")
                    mirror.actions.put_nowait((name, value))
                except (KeyError, TypeError, ValueError, queue.Full):
                    self.reply(400, b"Invalid action", "text/plain")
                    return
                self.reply(200, b'{"ok":true}', "application/json")

        self.server = ArcadeServer((host, port), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def publish(self, image, status, camera=None, hand=None):
        output = io.BytesIO()
        image.save(output, "JPEG", quality=85)
        self.jpeg = output.getvalue()
        self.status = status
        landmarks = (hand.visible, hand.pinch, hand.landmarks) if hand else None
        if not self.camera_jpeg or camera is not self.last_camera or landmarks != self.last_landmarks:
            from render import Renderer
            from tracking import Control
            preview = Renderer.tracking_preview(camera, hand or Control())
            output = io.BytesIO()
            preview.save(output, "JPEG", quality=82)
            self.camera_jpeg = output.getvalue()
            self.last_camera, self.last_landmarks = camera, landmarks

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
