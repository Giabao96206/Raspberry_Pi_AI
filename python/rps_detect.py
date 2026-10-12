"""
rps_detect.py – Nhận diện Kéo/Búa/Bao bằng OpenCV + Mediapipe.
Hỗ trợ:
  1. picamera2 (CSI camera chính thức của Pi)
  2. rpicam-vid pipe (Dự phòng siêu ổn định cho CSI ov5647 trên Bookworm, không lo lỗi numpy)
  3. cv2.VideoCapture (Dành cho USB Webcam)
Ghi live stream vào data/camera_feed/web_live.jpg để Web Display poll.
"""
import sys
import time
import argparse
import os
import subprocess
import urllib.request
import numpy as np
import cv2
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CONFIRM_SECONDS = 3.0   # Giữ tư thế đúng trong 3 giây thì chốt kết quả
FONT = cv2.FONT_HERSHEY_SIMPLEX
STREAM_HOST = "0.0.0.0"
STREAM_PORT = 8000

latest_jpeg = None
frame_lock = threading.Lock()



# ── MediaPipe import ────────────────────────────────────────────────────────
import mediapipe as mp


def detect_gesture(landmarks):
    """Nhận diện cử chỉ từ landmarks bàn tay."""
    tips = [8, 12, 16, 20]   # Đầu ngón: trỏ, giữa, áp út, út
    pips = [6, 10, 14, 18]   # Khớp PIP tương ứng
    fingers_open = sum(1 for tip, pip in zip(tips, pips) if landmarks[tip].y < landmarks[pip].y)

    if fingers_open == 0:
        return 'búa'
    elif fingers_open == 2 and landmarks[8].y < landmarks[6].y and landmarks[12].y < landmarks[10].y:
        return 'kéo'
    elif fingers_open >= 4:
        return 'bao'
    return None


# ── MediaPipe wrapper (hỗ trợ cả Solutions cũ và Tasks API mới) ───────────
class HandDetector:
    def __init__(self):
        if hasattr(mp, "solutions") and hasattr(mp.solutions, "hands"):
            self._mode = "solutions"
            self._hands = mp.solutions.hands.Hands(
                static_image_mode=False,
                max_num_hands=1,
                min_detection_confidence=0.6,
                min_tracking_confidence=0.6,
            )
            self._draw = mp.solutions.drawing_utils
            self._conns = mp.solutions.hands.HAND_CONNECTIONS
            print("[RPS] Dùng MediaPipe Solutions API", flush=True)
        else:
            self._mode = "tasks"
            print("[RPS] Dùng MediaPipe Tasks API", flush=True)
            from mediapipe.tasks import python as mp_py
            from mediapipe.tasks.python import vision
            script_dir = os.path.dirname(os.path.abspath(__file__))
            model_path = os.path.abspath(os.path.join(script_dir, "..", "data", "hand_landmarker.task"))
            os.makedirs(os.path.dirname(model_path), exist_ok=True)
            if not os.path.exists(model_path):
                print("[RPS] Đang tải model hand_landmarker.task (~25MB)...", flush=True)
                urllib.request.urlretrieve(
                    "https://storage.googleapis.com/mediapipe-models/"
                    "hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
                    model_path,
                )
                print(f"[RPS] Đã tải xong model: {model_path}", flush=True)
            opts = vision.HandLandmarkerOptions(
                base_options=mp_py.BaseOptions(model_asset_path=model_path),
                num_hands=1,
                min_hand_detection_confidence=0.6,
                min_tracking_confidence=0.6,
            )
            self._detector = vision.HandLandmarker.create_from_options(opts)

    def process(self, bgr_frame):
        """Trả về (landmarks, frame_với_skeleton) hoặc (None, frame gốc)."""
        rgb = cv2.cvtColor(bgr_frame, cv2.COLOR_BGR2RGB)
        if self._mode == "solutions":
            result = self._hands.process(rgb)
            if result.multi_hand_landmarks:
                lm = result.multi_hand_landmarks[0]
                self._draw.draw_landmarks(bgr_frame, lm, self._conns)
                return lm.landmark, bgr_frame
        else:
            mp_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
            result = self._detector.detect(mp_img)
            if result.hand_landmarks:
                return result.hand_landmarks[0], bgr_frame
        return None, bgr_frame


# ── Camera Capture Engine (3 lớp bảo vệ tự động chuyển đổi) ─────────────────
class CameraCapture:
    def __init__(self, width=640, height=480):
        self.width = width
        self.height = height
        self.backend = None
        self._picam = None
        self._proc = None
        self._cap = None
        self.frame_size = self.width * self.height * 3 // 2

        # 1. Thử Picamera2
        try:
            from picamera2 import Picamera2
            self._picam = Picamera2()
            cfg = self._picam.create_preview_configuration(main={"size": (self.width, self.height)})
            self._picam.configure(cfg)
            self._picam.start()
            time.sleep(0.5)
            self.backend = "picamera2"
            print("[RPS Camera] Sử dụng backend: picamera2 (CSI)", flush=True)
            return
        except Exception as e:
            print(f"[RPS Camera] picamera2 bỏ qua ({e})", flush=True)
            self._picam = None

        # 2. Thử rpicam-vid pipe (Chuẩn Raspberry Pi Bookworm cho camera ov5647)
        try:
            cmd = [
                "rpicam-vid",
                "-t", "0",
                "--width", str(self.width),
                "--height", str(self.height),
                "--framerate", "20",
                "--codec", "yuv420",
                "--nopreview",
                "-o", "-"
            ]
            self._proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                bufsize=self.frame_size * 2
            )
            # Thử đọc 1 frame để kiểm tra
            raw = self._proc.stdout.read(self.frame_size)
            if len(raw) == self.frame_size:
                self.backend = "rpicam-vid"
                print("[RPS Camera] Sử dụng backend: rpicam-vid pipe (CSI ov5647)", flush=True)
                return
            else:
                self._proc.kill()
                self._proc = None
        except Exception as e:
            print(f"[RPS Camera] rpicam-vid bỏ qua ({e})", flush=True)
            if self._proc:
                self._proc.kill()
                self._proc = None

        # 3. Thử OpenCV VideoCapture (dành cho USB webcam)
        try:
            self._cap = cv2.VideoCapture(0)
            if self._cap.isOpened():
                ret, _ = self._cap.read()
                if ret:
                    self.backend = "cv2"
                    print("[RPS Camera] Sử dụng backend: cv2.VideoCapture(0)", flush=True)
                    return
            if self._cap:
                self._cap.release()
                self._cap = None
        except Exception as e:
            print(f"[RPS Camera] cv2.VideoCapture bỏ qua ({e})", flush=True)

        print("[RPS ERROR] Không thể mở bất kỳ camera nào!", flush=True)
        print("ERROR", flush=True)
        sys.exit(1)

    def read(self):
        """Trả về (True, bgr_frame) hoặc (False, None)."""
        if self.backend == "picamera2":
            try:
                frame = self._picam.capture_array()
                bgr = cv2.cvtColor(frame, cv2.COLOR_RGB2BGR)
                return True, bgr
            except Exception:
                return False, None

        elif self.backend == "rpicam-vid":
            try:
                raw = self._proc.stdout.read(self.frame_size)
                if len(raw) != self.frame_size:
                    return False, None
                yuv = np.frombuffer(raw, dtype=np.uint8).reshape((self.height * 3 // 2, self.width))
                bgr = cv2.cvtColor(yuv, cv2.COLOR_YUV2BGR_I420)
                return True, bgr
            except Exception:
                return False, None

        elif self.backend == "cv2":
            return self._cap.read()

        return False, None

    def release(self):
        if self._picam:
            try:
                self._picam.stop()
            except Exception:
                pass
        if self._proc:
            try:
                self._proc.terminate()
                self._proc.wait(timeout=1)
            except Exception:
                self._proc.kill()
        if self._cap:
            try:
                self._cap.release()
            except Exception:
                pass


# ── Utility ─────────────────────────────────────────────────────────────────
def write_frame_atomic(path: str, frame):
    """Encode JPEG rồi ghi atomically."""
    global latest_jpeg

    if frame is None or getattr(frame, "size", 0) == 0:
        return

    ok, encoded = cv2.imencode(
        ".jpg",
        frame,
        [int(cv2.IMWRITE_JPEG_QUALITY), 80]
    )

    if not ok:
        print("[RPS] Không thể encode JPEG", flush=True)
        return

    jpeg_bytes = encoded.tobytes()

    # Cập nhật frame cho live stream
    with frame_lock:
        latest_jpeg = jpeg_bytes

    # Đồng thời vẫn ghi web_live.jpg cho Web Display cũ
    os.makedirs(os.path.dirname(path), exist_ok=True)

    tmp = path + ".tmp"

    with open(tmp, "wb") as f:
        f.write(jpeg_bytes)

    os.replace(tmp, path)


def draw_progress_bar(frame, progress: float, gesture_name: str):
    h, w = frame.shape[:2]
    bar_h = 20
    bar_y = h - bar_h - 10
    x1, x2 = 20, w - 20
    # Nền xám
    cv2.rectangle(frame, (x1, bar_y), (x2, bar_y + bar_h), (50, 50, 50), -1)
    # Thanh xanh lá cây chạy dần
    filled = int((x2 - x1) * min(progress, 1.0))
    if filled > 0:
        cv2.rectangle(frame, (x1, bar_y), (x1 + filled, bar_y + bar_h), (50, 205, 50), -1)
    cv2.rectangle(frame, (x1, bar_y), (x2, bar_y + bar_h), (220, 220, 220), 2)
    secs_left = max(0.0, CONFIRM_SECONDS * (1.0 - progress))
    cv2.putText(frame,
                f"Giu yen {gesture_name.upper()} trong {secs_left:.1f}s...",
                (x1 + 8, bar_y + 15), FONT, 0.45, (255, 255, 255), 1)


class StreamHandler(BaseHTTPRequestHandler):

    def do_GET(self):
        global latest_jpeg

        if self.path == "/" or self.path == "/index.html":
            html = """
            <!DOCTYPE html>
            <html>
            <head>
                <meta charset="UTF-8">
                <title>RPS Camera Live</title>
                <style>
                    body {
                        background: #111;
                        color: white;
                        font-family: Arial, sans-serif;
                        text-align: center;
                        margin: 0;
                        padding: 20px;
                    }
                    img {
                        width: 640px;
                        max-width: 95vw;
                        border: 2px solid #555;
                        border-radius: 10px;
                    }
                </style>
            </head>
            <body>
                <h2>RPS Camera Live</h2>
                <img src="/stream">
            </body>
            </html>
            """

            body = html.encode("utf-8")

            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(body)
            return

        if self.path == "/stream":
            self.send_response(200)
            self.send_header(
                "Content-Type",
                "multipart/x-mixed-replace; boundary=frame"
            )
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Pragma", "no-cache")
            self.send_header("Connection", "close")
            self.end_headers()

            try:
                while True:
                    with frame_lock:
                        jpeg = latest_jpeg

                    if jpeg is not None:
                        self.wfile.write(b"--frame\r\n")
                        self.wfile.write(b"Content-Type: image/jpeg\r\n")
                        self.wfile.write(
                            f"Content-Length: {len(jpeg)}\r\n\r\n".encode()
                        )
                        self.wfile.write(jpeg)
                        self.wfile.write(b"\r\n")
                        self.wfile.flush()

                    time.sleep(0.03)

            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception as e:
                print(f"[Stream] Client disconnected: {e}")

            return

        self.send_response(404)
        self.end_headers()

    def log_message(self, format, *args):
        # Không spam terminal
        return


def start_stream_server():
    server = ThreadingHTTPServer(
        (STREAM_HOST, STREAM_PORT),
        StreamHandler
    )

    thread = threading.Thread(
        target=server.serve_forever,
        daemon=True
    )

    thread.start()

    print(
        f"[RPS Web] Live stream: http://<PI_IP>:{STREAM_PORT}/",
        flush=True
    )

    return server

# ── Main ────────────────────────────────────────────────────────────────────
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--live_out",     default=None)
    parser.add_argument("--snapshot_out", default="/tmp/rps_snapshot.jpg")
    parser.add_argument("--timeout", type=int, default=0)
    args = parser.parse_args()

    if args.live_out is None:
        script_dir = os.path.dirname(os.path.abspath(__file__))
        args.live_out = os.path.abspath(
            os.path.join(script_dir, "..", "data", "camera_feed", "web_live.jpg")
        )

    print("[RPS] Khởi tạo Camera Engine...", flush=True)
    camera   = CameraCapture(640, 480)
    detector = HandDetector()
    stream_server = start_stream_server()

    start_time         = time.time()
    consistent_gesture = None
    gesture_start_time = None
    last_valid_frame   = None

    print("[RPS] Sẵn sàng! Hãy giơ tay (Kéo ✌, Búa ✊, Bao 🖐) trước camera...", flush=True)

    while True:
        if args.timeout > 0 and time.time() - start_time > args.timeout:
            print("[RPS] Hết thời gian chờ (30s)!", flush=True)
            if last_valid_frame is not None:
                write_frame_atomic(args.live_out, last_valid_frame)
            print("TIMEOUT", flush=True)
            break

        ok, frame = camera.read()
        if not ok or frame is None:
            time.sleep(0.03)
            continue

        # Lật gương để người dùng điều khiển tự nhiên
        frame = cv2.flip(frame, 1)

        landmarks, frame = detector.process(frame)
        gesture = detect_gesture(landmarks) if landmarks else None

        now = time.time()
        if gesture:
            if gesture != consistent_gesture:
                consistent_gesture = gesture
                gesture_start_time = now

            held = now - gesture_start_time
            progress = held / CONFIRM_SECONDS

            color = (0, 255, 50) if progress >= 1.0 else (0, 220, 255) if progress > 0.4 else (255, 255, 255)
            labels = {'búa': 'BUA  ✊', 'kéo': 'KEO  ✌', 'bao': 'BAO  🖐'}
            cv2.putText(frame, labels.get(gesture, gesture.upper()), (25, 60), FONT, 1.8, color, 3)
            draw_progress_bar(frame, progress, gesture)

            if progress >= 1.0:
                cv2.putText(frame, "DA CHOT!", (frame.shape[1]//2 - 100, frame.shape[0]//2), FONT, 2.0, (0, 255, 50), 4)
                write_frame_atomic(args.live_out, frame)
                os.makedirs(os.path.dirname(args.snapshot_out) or ".", exist_ok=True)
                cv2.imwrite(args.snapshot_out, frame)
                print(f"[RPS] Chốt cử chỉ: {gesture.upper()}", flush=True)
                print(gesture, flush=True)       # In kết quả cho Node.js
                break
        else:
            consistent_gesture = None
            gesture_start_time = None
            cv2.putText(frame, "Gio tay vao khung hinh...", (25, 50), FONT, 0.9, (180, 180, 180), 2)

        last_valid_frame = frame
        write_frame_atomic(args.live_out, frame)

    camera.release()
    print("[RPS] Hoàn tất.", flush=True)
    sys.exit(0)


if __name__ == "__main__":
    main()
