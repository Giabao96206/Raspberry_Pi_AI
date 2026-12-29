"""A small, optional browser mirror, with controls serialized on the game loop."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
from pathlib import Path
import queue
import socket
import threading
import time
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
        self.raw_camera = False
        self.camera_mirror = False
        self.overlay = ()
        self.last_camera = None
        self.last_landmarks = None
        self.changed = threading.Condition()
        self.versions = {"jpeg": 0, "camera_jpeg": 0}
        self.stopped = threading.Event()
        self.stream_slots = threading.BoundedSemaphore(8)
        self.camera_thread = None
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
                self.connection.settimeout(1)
                self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                self.connection.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 32768)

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

            def stream(self, key):
                if not mirror.stream_slots.acquire(blocking=False):
                    self.reply(503, b"Too many streams", "text/plain")
                    return
                try:
                    self.send_response(200)
                    self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=vira-frame")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.send_header("X-Accel-Buffering", "no")
                    self.send_header("Connection", "close")
                    self.end_headers()
                    self.close_connection = True
                    version = -1
                    while not mirror.stopped.is_set():
                        with mirror.changed:
                            mirror.changed.wait_for(lambda: mirror.stopped.is_set() or
                                                    mirror.versions[key] != version, timeout=1)
                            version = mirror.versions[key]
                            body = getattr(mirror, key)
                        if mirror.stopped.is_set():
                            break
                        if not body:
                            continue
                        # A slow client skips intermediate frames; never queue frames.
                        self.wfile.write(b"--vira-frame\r\nContent-Type: image/jpeg\r\nContent-Length: " +
                                         str(len(body)).encode() + b"\r\n\r\n" + body + b"\r\n")
                        self.wfile.flush()
                except (OSError, TimeoutError):
                    pass
                finally:
                    mirror.stream_slots.release()

            def do_GET(self):
                path = urlsplit(self.path).path
                if path == "/":
                    self.reply(200, Path(__file__).with_name("web.html").read_bytes(), "text/html; charset=utf-8")
                elif path in ("/frame.mjpg", "/camera.mjpg"):
                    self.stream("jpeg" if path == "/frame.mjpg" else "camera_jpeg")
                elif path == "/frame.jpg":
                    self.reply(200, mirror.jpeg, "image/jpeg")
                elif path == "/camera.jpg":
                    self.reply(200, mirror.camera_jpeg, "image/jpeg")
                elif path == "/status":
                    body = json.dumps({**mirror.status, "demo": mirror.demo,
                                       "camera_raw": mirror.raw_camera, "camera_mirror": mirror.camera_mirror,
                                       "landmarks": mirror.overlay},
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

    def _publish_bytes(self, key, body):
        with self.changed:
            setattr(self, key, body)
            self.versions[key] += 1
            self.changed.notify_all()

    def publish_camera(self, camera, hand):
        self.raw_camera = False
        self.overlay = ()
        landmarks = (hand.visible, hand.pinch, hand.landmarks)
        if not self.camera_jpeg or camera is not self.last_camera or landmarks != self.last_landmarks:
            from render import Renderer
            preview = Renderer.tracking_preview(camera, hand)
            output = io.BytesIO()
            preview.save(output, "JPEG", quality=75)
            self._publish_bytes("camera_jpeg", output.getvalue())
            self.last_camera, self.last_landmarks = camera, landmarks

    def start_camera(self, frames, tracker):
        def run():
            while not self.stopped.is_set():
                started = time.monotonic()
                frame = frames.jpeg_snapshot()
                hand = tracker.snapshot(started)
                if frame is not None:
                    self.raw_camera = True
                    self.camera_mirror = frames.camera.mirror
                    self.overlay = hand.landmarks if hand.visible else ()
                    if frame[1] != getattr(self, "last_jpeg_at", None):
                        self._publish_bytes("camera_jpeg", frame[0])
                        self.last_jpeg_at = frame[1]
                else:
                    preview = frames.preview()
                    self.publish_camera(preview[0] if preview else None, hand)
                self.stopped.wait(max(0.001, max(1 / 30, frames.interval) - (time.monotonic() - started)))
        self.camera_thread = threading.Thread(target=run, daemon=True)
        self.camera_thread.start()

    def publish(self, image, status, camera=None, hand=None, update_camera=True):
        output = io.BytesIO()
        image.save(output, "JPEG", quality=85)
        self._publish_bytes("jpeg", output.getvalue())
        self.status = status
        if update_camera:
            from tracking import Control
            self.publish_camera(camera, hand or Control())

    def close(self):
        self.stopped.set()
        with self.changed:
            self.changed.notify_all()
        if self.camera_thread:
            self.camera_thread.join(timeout=2)
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
