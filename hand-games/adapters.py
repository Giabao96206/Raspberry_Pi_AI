"""Cooperate with the existing camera daemon; own only our LCD/session."""

import fcntl
import json
import os
from pathlib import Path
import shlex
import socket
import subprocess
import sys
import time


class InstanceLock:
    def __init__(self):
        # The same lock covers copies launched from the repo and from USB.
        path = Path(f"/tmp/whisplay-hand-games-{os.getuid()}.lock")
        self.file = path.open("a+")
        try:
            fcntl.flock(self.file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            self.file.close()
            raise RuntimeError("Game đã chạy. Hãy mở lại trang game đang có.") from None

    def close(self):
        self.file.close()


def load_camera_env(repo):
    from dotenv import dotenv_values

    # Do not inject chatbot secrets/settings into the arcade environment.
    for key, value in dotenv_values(repo / ".env").items():
        if key.startswith("WHISPLAY_CAMERA_") and value is not None:
            os.environ.setdefault(key, value)


class SharedCamera:
    def __init__(self, repo, data, mirror=True, frame_path=None):
        self.repo = Path(repo)
        self.data = Path(data)
        self.mirror = mirror
        self.path = Path(frame_path) if frame_path else (
            self.repo / "data" / "camera_feed" / "web_live.jpg")
        self.owned = None
        self.subscribed = False
        self.last_version = None
        self.decoder_ready = False
        self.started_wall = 0
        self.log = None
        self.host = os.getenv("WHISPLAY_CAMERA_DAEMON_HOST", "127.0.0.1")
        self.port = int(os.getenv("WHISPLAY_CAMERA_DAEMON_PORT", "18765"))

    def request(self, cmd):
        with socket.create_connection((self.host, self.port), timeout=2) as connection:
            connection.sendall((json.dumps({"cmd": cmd}) + "\n").encode())
            with connection.makefile("rb") as stream:
                line = stream.readline(65536)
            response = json.loads(line)
            if not response.get("ok"):
                raise RuntimeError(response.get("error", "Lỗi camera daemon"))
            return response

    def start(self):
        if self.path != self.repo / "data" / "camera_feed" / "web_live.jpg":
            # An explicit JPEG source is read-only: caller owns the producer.
            self.started_wall = time.time()
            return
        try:
            status = self.request("status")
        except OSError:
            self.log = (self.data / "camera.log").open("a")
            self.owned = subprocess.Popen(
                [sys.executable, str(self.repo / "python" / "camera.py"), "--daemon"],
                cwd=self.repo, stdin=subprocess.DEVNULL,
                stdout=self.log, stderr=self.log,
            )
            deadline = time.monotonic() + 12
            while True:
                if self.owned.poll() is not None:
                    raise RuntimeError(f"Camera không khởi động. Xem {self.data / 'camera.log'}")
                try:
                    status = self.request("status")
                    break
                except OSError:
                    if time.monotonic() > deadline:
                        raise RuntimeError("Camera khởi động quá lâu; kiểm tra camera.log") from None
                    time.sleep(0.15)
        if not status.get("ready"):
            raise RuntimeError("Thiếu Picamera2 trong Python đang dùng; xem README.md")
        self.started_wall = time.time()
        self.request("start_stream")
        self.subscribed = True

    def read_jpeg(self):
        try:
            stat = self.path.stat()
            version = (stat.st_mtime_ns, stat.st_ino)
            if (version == self.last_version or stat.st_mtime < self.started_wall or
                    time.time() - stat.st_mtime > 0.7):
                return None
            raw = self.path.read_bytes()
            self.last_version = version
            captured = time.monotonic() - max(0, time.time() - stat.st_mtime)
            return raw, captured
        except OSError:
            return None

    def decode(self, raw):
        import cv2
        import numpy as np
        if not self.decoder_ready:
            cv2.setNumThreads(1)  # Leave cores for capture, MediaPipe and the bot.
            self.decoder_ready = True
        bgr = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
        if bgr is None:
            return None
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        if rgb.shape[1] > 320:
            rgb = cv2.resize(rgb, (320, round(rgb.shape[0] * 320 / rgb.shape[1])))
        return cv2.flip(rgb, 1) if self.mirror else rgb

    def read(self):
        frame = self.read_jpeg()
        if frame is None:
            return None
        rgb = self.decode(frame[0])
        return (rgb, frame[1]) if rgb is not None else None

    def close(self):
        if self.subscribed:
            try:
                self.request("stop_stream")
            except (OSError, ValueError, RuntimeError):
                pass
            self.subscribed = False
        if self.owned is not None:
            # Leave a daemon we started alive if another client has since joined.
            try:
                idle = self.request("status").get("stream_ref_count") == 0
            except (OSError, ValueError, RuntimeError):
                idle = True
            if idle and self.owned.poll() is None:
                self.owned.terminate()
                try:
                    self.owned.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    self.owned.kill()
                    self.owned.wait(timeout=2)
        if self.log is not None:
            self.log.close()


def chatbot_owns_lcd(repo):
    # A running supervisor may currently have no UI socket (e.g. web-only bot
    # or UI recovery). It still owns the chatbot lifecycle: ask for Ctrl+C.
    try:
        pid = int((Path(repo) / ".vira-supervisor.lock").read_text().strip())
        if pid > 1:
            os.kill(pid, 0)
            return True
    except ProcessLookupError:
        pass
    except PermissionError:
        return True
    except (OSError, ValueError):
        pass
    try:
        with socket.create_connection(("127.0.0.1", 12345), timeout=0.3):
            return True
    except ConnectionRefusedError:
        return False


class LCD:
    def __init__(self, repo, callback, on_exit):
        self.board = None
        self.pressed = None
        daemon_path = Path("/tmp/whisplay-daemon.sock")
        daemon_ready = False
        if daemon_path.exists():
            try:
                with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
                    client.settimeout(0.5)
                    client.connect(str(daemon_path))
                    client.sendall(b'{"version":1,"cmd":"health.ping","payload":{}}\n')
                    with client.makefile("rb") as stream:
                        daemon_ready = json.loads(stream.readline(65536)).get("ok") is True
            except (OSError, ValueError):
                pass
        if not daemon_ready and chatbot_owns_lcd(repo):
            raise RuntimeError(
                "Chatbot đang giữ LCD. Thoát chatbot bằng Ctrl+C ở terminal của bạn, "
                "rồi chạy lại game; hoặc dùng --web-only để thử camera trên web."
            )
        sys.path.insert(0, str(Path(repo) / "python"))
        from whisplay_client import create_whisplay_hardware

        try:
            self.board = create_whisplay_hardware(
                app_id="whisplay-hand-games", display_name="Hand Arcade", icon="GAME",
                launch_command="bash " + shlex.quote(str(Path(__file__).parent / "run.sh")),
                launch_cwd=str(Path(__file__).parent), persist=True,
            )
            self.board.set_backlight(85)
            self.board.set_rgb(50, 180, 140)

            def press():
                self.pressed = time.monotonic()

            def release():
                if self.pressed is not None:
                    callback(time.monotonic() - self.pressed)
                    self.pressed = None

            self.board.on_button_press(press)
            self.board.on_button_release(release)
            if hasattr(self.board, "on_exit_request"):
                self.board.on_exit_request(on_exit)
                self.board.on_focus_revoked(lambda payload: on_exit())
        except Exception:
            self.close()
            raise

    def draw(self, image):
        import numpy as np

        rgb = np.asarray(image, dtype=np.uint16)
        value = ((rgb[:, :, 0] >> 3) << 11) | ((rgb[:, :, 1] >> 2) << 5) | (rgb[:, :, 2] >> 3)
        frame = value.astype(">u2").tobytes()
        self.board.draw_image(0, 0, image.width, image.height, frame)

    def close(self):
        if self.board is not None:
            self.board.cleanup()
            self.board = None
