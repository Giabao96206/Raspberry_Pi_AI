"""One local MediaPipe hand, normalized controls, smoothing and pinch hysteresis."""

from dataclasses import dataclass
import math
from pathlib import Path
import threading
import time


@dataclass(frozen=True)
class Control:
    visible: bool = False
    x: float = 0.5
    y: float = 0.5
    pinch: bool = False
    gesture: str = ""
    landmarks: tuple = ()
    timestamp: float = 0.0


def distance(a, b):
    return math.dist(a[:2], b[:2])


def classify(points):
    """Joint geometry rather than screen Y: also works with a tilted hand."""
    if len(points) != 21:
        return ""
    extended = []
    for base, joint, tip in ((5, 6, 8), (9, 10, 12), (13, 14, 16), (17, 18, 20)):
        a = (points[base][0] - points[joint][0], points[base][1] - points[joint][1])
        b = (points[tip][0] - points[joint][0], points[tip][1] - points[joint][1])
        denom = math.hypot(*a) * math.hypot(*b)
        cosine = (a[0] * b[0] + a[1] * b[1]) / max(denom, 1e-8)
        extended.append(cosine < -0.65 and
                        distance(points[tip], points[0]) >
                        distance(points[joint], points[0]) * 1.10)
    if not any(extended):
        return "rock"
    if all(extended):
        return "paper"
    if extended == [True, True, False, False]:
        return "scissors"
    return ""


class ControlFilter:
    def __init__(self):
        self.previous = Control()

    def update(self, landmarks, now, aspect=1.0):
        if not landmarks or len(landmarks) != 21:
            self.previous = Control(timestamp=now)
            return self.previous
        points = tuple((p.x, p.y) for p in landmarks)
        metric = tuple((x * aspect, y) for x, y in points)
        scale = max(distance(metric[0], metric[9]), 0.02)
        ratio = distance(metric[4], metric[8]) / scale
        pinch = ratio < (0.48 if self.previous.pinch else 0.32)
        x = max(0.0, min(1.0, (points[8][0] - 0.08) / 0.84))
        y = max(0.0, min(1.0, (points[8][1] - 0.08) / 0.84))
        elapsed = max(0, now - self.previous.timestamp)
        if self.previous.visible and elapsed < 0.6:
            alpha = 1 - math.exp(-elapsed / 0.035)
            x = self.previous.x + alpha * (x - self.previous.x)
            y = self.previous.y + alpha * (y - self.previous.y)
        self.previous = Control(True, x, y, pinch, classify(metric), points, now)
        return self.previous


class HandTracker:
    def __init__(self, model):
        # This import can be slow on a Pi. Keep the menu responsive during warmup.
        import mediapipe as mp
        from mediapipe.tasks.python import vision
        from mediapipe.tasks.python.core.base_options import BaseOptions

        self.mp = mp
        self.detector = vision.HandLandmarker.create_from_options(
            vision.HandLandmarkerOptions(
                base_options=BaseOptions(model_asset_path=str(model)),
                running_mode=vision.RunningMode.VIDEO,
                num_hands=1,
                min_hand_detection_confidence=0.55,
                min_hand_presence_confidence=0.55,
                min_tracking_confidence=0.55,
            )
        )
        self.timestamp = -1
        self.filter = ControlFilter()

    def detect(self, rgb, now):
        import numpy as np

        self.timestamp = max(self.timestamp + 1, int(now * 1000))
        image = self.mp.Image(image_format=self.mp.ImageFormat.SRGB,
                              data=np.ascontiguousarray(rgb))
        result = self.detector.detect_for_video(image, self.timestamp)
        landmarks = result.hand_landmarks[0] if result.hand_landmarks else None
        return self.filter.update(landmarks, now, rgb.shape[1] / rgb.shape[0])

    def close(self):
        self.detector.close()


class CameraWorker:
    """Retain one newest JPEG; decode only when inference requests a frame."""

    def __init__(self, camera, max_fps=30):
        self.camera = camera
        self.interval = 1 / max(1, min(60, max_fps))
        self.latest = None
        self.decoded = None
        self.fps = 0.0
        self.error = ""
        self.stop_event = threading.Event()
        self.thread = threading.Thread(target=self._run, daemon=True)

    def start(self):
        self.thread.start()

    def _run(self):
        frames, since = 0, time.monotonic()
        while not self.stop_event.is_set():
            started = time.monotonic()
            try:
                reader = (getattr(self.camera, "read_jpeg", None) or self.camera.read)
                frame = reader()
                if frame is not None:
                    self.latest = frame  # Atomic tuple replacement; no frame queue.
                    self.error = ""
                    frames += 1
            except Exception as exc:
                self.error = f"Lỗi ảnh camera: {exc}"
            elapsed = time.monotonic() - since
            if elapsed >= 1:
                self.fps = frames / elapsed
                frames, since = 0, time.monotonic()
            self.stop_event.wait(max(0.001, self.interval - (time.monotonic() - started)))

    def _fresh(self, frame):
        return frame if frame is not None and time.monotonic() - frame[1] < 0.7 else None

    def jpeg_snapshot(self):
        frame = self._fresh(self.latest)
        return frame if frame is not None and isinstance(frame[0], bytes) else None

    def read(self):
        frame = self._fresh(self.latest)
        if frame is None:
            return None
        if isinstance(frame[0], bytes):
            if self.decoded is None or self.decoded[1] != frame[1]:
                rgb = self.camera.decode(frame[0])
                if rgb is None:
                    return None
                self.decoded = rgb, frame[1]
        else:
            self.decoded = frame
        return self.decoded

    def preview(self):
        # LCD can reuse decoded RGB; web preview passes JPEG through unchanged.
        frame = self.latest
        if frame is not None and not isinstance(frame[0], bytes):
            return self._fresh(frame)
        return self._fresh(self.decoded)

    def close(self):
        self.stop_event.set()
        self.thread.join(timeout=3)


class TrackingWorker:
    """Inference never blocks LCD/game physics; old frames cannot keep playing."""

    def __init__(self, camera, model, max_fps=20):
        self.camera = camera
        self.model = Path(model)
        self.interval = 1 / max_fps
        self.control = Control()
        self.preview = None
        self.preview_at = 0.0
        self.error = "Đang nạp nhận diện tay…"
        self.fps = 0.0
        self.stop_event = threading.Event()
        self.thread = threading.Thread(target=self._run, daemon=True)

    def start(self):
        self.thread.start()

    def _run(self):
        tracker = None
        try:
            tracker = HandTracker(self.model)
            self.error = "Đưa một bàn tay vào camera"
            last_captured = None
            processed, measured_since = 0, time.monotonic()
            while not self.stop_event.is_set():
                start = time.monotonic()
                frame = self.camera.read()
                if frame is not None and frame[1] != last_captured:
                    rgb, captured = frame
                    last_captured = captured
                    self.control = tracker.detect(rgb, captured)
                    self.preview = rgb
                    self.preview_at = captured
                    self.error = "" if self.control.visible else "Đưa tay vào camera"
                    processed += 1
                elif time.monotonic() - self.control.timestamp > 1.0:
                    self.error = "Chờ ảnh mới từ camera…"
                elapsed = time.monotonic() - measured_since
                if elapsed >= 1:
                    self.fps = processed / elapsed
                    processed, measured_since = 0, time.monotonic()
                self.stop_event.wait(max(0.01, self.interval - (time.monotonic() - start)))
        except Exception as exc:
            self.error = f"Lỗi camera/nhận diện: {exc}"
            print(f"[HandGames] {self.error}", flush=True)
        finally:
            if tracker is not None:
                tracker.close()

    def snapshot(self, now):
        control = self.control
        if now - control.timestamp > 0.7:
            return Control(timestamp=now)
        return control

    def close(self):
        self.stop_event.set()
        self.thread.join(timeout=5)
