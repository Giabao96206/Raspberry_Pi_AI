"""Nhận diện kéo/búa/bao từ frame do camera daemon dùng chung tạo ra.

Script này không mở Picamera2 hoặc /dev/video* trực tiếp. Camera daemon là tiến
trình duy nhất sở hữu camera; RPS đọc JPEG thô và ghi JPEG có overlay riêng để
LCD và web display cho người dùng biết thuật toán đang quét.
"""

import argparse
import os
import sys
import time
import urllib.request

import cv2
import numpy as np


CONFIRM_SECONDS = 3.0
FONT = cv2.FONT_HERSHEY_SIMPLEX
RESULT_PREFIX = "RPS_RESULT:"
ERROR_PREFIX = "RPS_ERROR:"


def detect_gesture(landmarks):
    """Nhận diện cử chỉ từ landmarks của bốn ngón không tính ngón cái."""
    tips = [8, 12, 16, 20]
    pips = [6, 10, 14, 18]
    fingers_open = sum(
        1
        for tip, pip in zip(tips, pips)
        if landmarks[tip].y < landmarks[pip].y
    )

    if fingers_open == 0:
        return "búa"
    if (
        fingers_open == 2
        and landmarks[8].y < landmarks[6].y
        and landmarks[12].y < landmarks[10].y
    ):
        return "kéo"
    if fingers_open >= 4:
        return "bao"
    return None


class HandDetector:
    """Wrapper tương thích MediaPipe Solutions và Tasks API."""

    def __init__(self):
        import mediapipe as mp

        self._mp = mp
        self._hands = None
        self._detector = None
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
            return

        self._mode = "tasks"
        print("[RPS] Dùng MediaPipe Tasks API", flush=True)
        from mediapipe.tasks import python as mp_py
        from mediapipe.tasks.python import vision

        script_dir = os.path.dirname(os.path.abspath(__file__))
        model_path = os.path.abspath(
            os.path.join(script_dir, "..", "data", "hand_landmarker.task")
        )
        os.makedirs(os.path.dirname(model_path), exist_ok=True)
        if not os.path.exists(model_path):
            print("[RPS] Đang tải model hand_landmarker.task...", flush=True)
            urllib.request.urlretrieve(
                "https://storage.googleapis.com/mediapipe-models/"
                "hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
                model_path,
            )
        options = vision.HandLandmarkerOptions(
            base_options=mp_py.BaseOptions(model_asset_path=model_path),
            num_hands=1,
            min_hand_detection_confidence=0.6,
            min_tracking_confidence=0.6,
        )
        self._detector = vision.HandLandmarker.create_from_options(options)

    def process(self, bgr_frame):
        rgb = cv2.cvtColor(bgr_frame, cv2.COLOR_BGR2RGB)
        if self._mode == "solutions":
            result = self._hands.process(rgb)
            if result.multi_hand_landmarks:
                hand = result.multi_hand_landmarks[0]
                self._draw.draw_landmarks(bgr_frame, hand, self._conns)
                return hand.landmark, bgr_frame
            return None, bgr_frame

        mp_image = self._mp.Image(
            image_format=self._mp.ImageFormat.SRGB,
            data=rgb,
        )
        result = self._detector.detect(mp_image)
        if result.hand_landmarks:
            return result.hand_landmarks[0], bgr_frame
        return None, bgr_frame

    def close(self):
        if self._hands is not None:
            self._hands.close()
        if self._detector is not None:
            self._detector.close()


class SharedFrameCapture:
    """Đọc từng phiên bản JPEG mới do camera daemon ghi atomically."""

    def __init__(self, frame_path):
        self.frame_path = os.path.abspath(frame_path)
        self.last_mtime_ns = -1
        print(f"[RPS Camera] Đọc stream dùng chung: {self.frame_path}", flush=True)

    def read(self):
        try:
            stat = os.stat(self.frame_path)
            if stat.st_mtime_ns == self.last_mtime_ns:
                return False, None
            with open(self.frame_path, "rb") as frame_file:
                encoded = np.frombuffer(frame_file.read(), dtype=np.uint8)
            frame = cv2.imdecode(encoded, cv2.IMREAD_COLOR)
            if frame is None or frame.size == 0:
                return False, None
            self.last_mtime_ns = stat.st_mtime_ns
            return True, frame
        except (FileNotFoundError, OSError):
            return False, None


def write_frame_atomic(path, frame):
    if frame is None or getattr(frame, "size", 0) == 0:
        return False
    ok, encoded = cv2.imencode(
        ".jpg",
        frame,
        [int(cv2.IMWRITE_JPEG_QUALITY), 82],
    )
    if not ok:
        return False
    output_path = os.path.abspath(path)
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    temporary_path = f"{output_path}.tmp"
    with open(temporary_path, "wb") as output_file:
        output_file.write(encoded.tobytes())
    os.replace(temporary_path, output_path)
    return True


def make_starting_frame(width=640, height=480):
    frame = np.zeros((height, width, 3), dtype=np.uint8)
    cv2.putText(frame, "DANG KHOI DONG CAMERA...", (55, 220), FONT, 0.9, (0, 220, 255), 2)
    cv2.putText(frame, "Chuan bi dua ban tay vao khung hinh", (45, 265), FONT, 0.65, (230, 230, 230), 2)
    return frame


def draw_scanning_banner(frame):
    height, width = frame.shape[:2]
    cv2.rectangle(frame, (0, 0), (width, 42), (15, 15, 15), -1)
    cv2.putText(frame, "DANG QUET CU CHI TAY...", (18, 29), FONT, 0.75, (0, 220, 255), 2)
    cv2.rectangle(frame, (0, height - 42), (width, height), (15, 15, 15), -1)


def draw_progress_bar(frame, progress, gesture_name):
    height, width = frame.shape[:2]
    bar_y = height - 30
    x1, x2 = 18, width - 18
    cv2.rectangle(frame, (x1, bar_y), (x2, bar_y + 16), (55, 55, 55), -1)
    filled = int((x2 - x1) * min(progress, 1.0))
    if filled:
        cv2.rectangle(frame, (x1, bar_y), (x1 + filled, bar_y + 16), (45, 205, 60), -1)
    seconds_left = max(0.0, CONFIRM_SECONDS * (1.0 - progress))
    cv2.putText(
        frame,
        f"GIU {gesture_name.upper()} THEM {seconds_left:.1f}s",
        (x1 + 6, bar_y + 13),
        FONT,
        0.43,
        (255, 255, 255),
        1,
    )


def run(args):
    if os.path.abspath(args.frame_in) == os.path.abspath(args.live_out):
        raise ValueError("frame_in và live_out phải là hai file khác nhau")

    write_frame_atomic(args.live_out, make_starting_frame())
    camera = SharedFrameCapture(args.frame_in)
    detector = HandDetector()
    started_at = time.monotonic()
    consistent_gesture = None
    gesture_started_at = None
    last_valid_frame = None
    received_frame = False

    print("[RPS] Sẵn sàng; hãy đưa tay vào giữa khung hình.", flush=True)
    try:
        while True:
            if args.timeout > 0 and time.monotonic() - started_at > args.timeout:
                if last_valid_frame is not None:
                    write_frame_atomic(args.live_out, last_valid_frame)
                if not received_frame:
                    raise RuntimeError("Không nhận được frame mới từ camera daemon")
                print(f"{RESULT_PREFIX}TIMEOUT", flush=True)
                return 0

            ok, frame = camera.read()
            if not ok or frame is None:
                time.sleep(0.03)
                continue

            received_frame = True
            frame = cv2.flip(frame, 1)
            landmarks, annotated = detector.process(frame)
            gesture = detect_gesture(landmarks) if landmarks else None
            now = time.monotonic()

            draw_scanning_banner(annotated)
            if gesture:
                if gesture != consistent_gesture:
                    consistent_gesture = gesture
                    gesture_started_at = now
                held_seconds = now - gesture_started_at
                progress = held_seconds / CONFIRM_SECONDS
                cv2.putText(
                    annotated,
                    f"PHAT HIEN: {gesture.upper()}",
                    (22, 80),
                    FONT,
                    0.9,
                    (70, 255, 90),
                    2,
                )
                draw_progress_bar(annotated, progress, gesture)
                if progress >= 1.0:
                    cv2.putText(
                        annotated,
                        "DA CHOT!",
                        (annotated.shape[1] // 2 - 95, annotated.shape[0] // 2),
                        FONT,
                        1.6,
                        (50, 255, 70),
                        4,
                    )
                    write_frame_atomic(args.live_out, annotated)
                    os.makedirs(os.path.dirname(os.path.abspath(args.snapshot_out)), exist_ok=True)
                    cv2.imwrite(args.snapshot_out, annotated)
                    print(f"[RPS] Chốt cử chỉ: {gesture.upper()}", flush=True)
                    print(f"{RESULT_PREFIX}{gesture}", flush=True)
                    return 0
            else:
                consistent_gesture = None
                gesture_started_at = None
                cv2.putText(
                    annotated,
                    "DUA BAN TAY VAO GIUA KHUNG HINH",
                    (22, annotated.shape[0] - 15),
                    FONT,
                    0.55,
                    (230, 230, 230),
                    1,
                )

            last_valid_frame = annotated
            write_frame_atomic(args.live_out, annotated)
    finally:
        detector.close()


def main():
    script_dir = os.path.dirname(os.path.abspath(__file__))
    feed_dir = os.path.abspath(os.path.join(script_dir, "..", "data", "camera_feed"))
    parser = argparse.ArgumentParser()
    parser.add_argument("--frame_in", default=os.path.join(feed_dir, "web_live.jpg"))
    parser.add_argument("--live_out", default=os.path.join(feed_dir, "rps_live.jpg"))
    parser.add_argument("--snapshot_out", default="/tmp/rps_snapshot.jpg")
    parser.add_argument("--timeout", type=int, default=30)
    args = parser.parse_args()

    try:
        return run(args)
    except Exception as error:
        print(f"{ERROR_PREFIX}{type(error).__name__}: {error}", flush=True)
        return 1


if __name__ == "__main__":
    sys.exit(main())
