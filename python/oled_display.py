#!/usr/bin/env python3
"""Small I2C OLED renderer driven by newline-delimited JSON on stdin.

The process intentionally owns only the OLED address. The MPU and VL53L0X can
remain on the same I2C bus because each transfer is addressed independently.
"""

from __future__ import annotations

import json
import fcntl
import math
import os
import random
import select
import subprocess
import sys
import time
import unicodedata
from pathlib import Path
from contextlib import contextmanager
from typing import Any

from PIL import Image, ImageDraw, ImageFont
from smbus2 import SMBus
try:
    from oled_control import OledControl
except ImportError:
    from .oled_control import OledControl


def env_bool(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def log(message: str) -> None:
    print(f"[OLED] {message}", file=sys.stderr, flush=True)


@contextmanager
def shared_i2c_lock():
    bus_number = os.getenv("OLED_I2C_BUS", "1")
    lock_path = os.getenv(
        "WHISPLAY_I2C_LOCK_PATH", f"/tmp/whisplay-i2c-{bus_number}.lock"
    )
    descriptor = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o666)
    try:
        fcntl.flock(descriptor, fcntl.LOCK_EX)
        yield
    finally:
        fcntl.flock(descriptor, fcntl.LOCK_UN)
        os.close(descriptor)


class I2cOled:
    def __init__(self) -> None:
        self.width = int(os.getenv("OLED_WIDTH", "128"))
        self.height = int(os.getenv("OLED_HEIGHT", "64"))
        if self.width != 128 or self.height not in {32, 64}:
            raise ValueError("OLED_WIDTH/HEIGHT must be 128x32 or 128x64")

        self.driver = os.getenv("OLED_DRIVER", "ssd1306").strip().lower()
        if self.driver not in {"ssd1306", "sh1106"}:
            raise ValueError("OLED_DRIVER must be ssd1306 or sh1106")

        self.address = int(os.getenv("OLED_I2C_ADDRESS", "0x3c"), 0)
        self.bus_number = int(os.getenv("OLED_I2C_BUS", "1"))
        self.bus = SMBus(self.bus_number)
        self.pages = self.height // 8
        self._initialize()
        log(
            f"ready: {self.driver} {self.width}x{self.height}, "
            f"bus={self.bus_number}, address=0x{self.address:02x}"
        )

    def _write(self, control: int, values: list[int]) -> None:
        # Linux SMBus block writes carry at most 32 bytes including the command.
        for start in range(0, len(values), 31):
            self.bus.write_i2c_block_data(
                self.address, control, values[start : start + 31]
            )

    def command(self, *values: int) -> None:
        self._write(0x00, list(values))

    def data(self, values: list[int]) -> None:
        self._write(0x40, values)

    def _initialize(self) -> None:
        with shared_i2c_lock():
            self._initialize_commands()
        self.clear()

    def _initialize_commands(self) -> None:
        multiplex = self.height - 1
        com_pins = 0x12 if self.height == 64 else 0x02
        if self.driver == "ssd1306":
            self.command(
                0xAE,
                0xD5,
                0x80,
                0xA8,
                multiplex,
                0xD3,
                0x00,
                0x40,
                0x8D,
                0x14,
                0x20,
                0x00,
                0xA1,
                0xC8,
                0xDA,
                com_pins,
                0x81,
                int(os.getenv("OLED_CONTRAST", "180")),
                0xD9,
                0xF1,
                0xDB,
                0x40,
                0xA4,
                0xA6,
                0xAF,
            )
        else:
            self.command(
                0xAE,
                0xD5,
                0x80,
                0xA8,
                multiplex,
                0xD3,
                0x00,
                0x40,
                0xAD,
                0x8B,
                0xA1,
                0xC8,
                0xDA,
                com_pins,
                0x81,
                int(os.getenv("OLED_CONTRAST", "180")),
                0xD9,
                0x22,
                0xDB,
                0x35,
                0xA4,
                0xA6,
                0xAF,
            )
    def show(self, image: Image.Image) -> None:
        mono = image.convert("1")
        packed: list[int] = []
        for page in range(self.pages):
            for x in range(self.width):
                value = 0
                for bit in range(8):
                    if mono.getpixel((x, page * 8 + bit)):
                        value |= 1 << bit
                packed.append(value)

        with shared_i2c_lock():
            if self.driver == "ssd1306":
                self.command(0x21, 0, self.width - 1, 0x22, 0, self.pages - 1)
                self.data(packed)
                return

            # SH1106 has 132 RAM columns; common 128-pixel modules start at column 2.
            for page in range(self.pages):
                self.command(0xB0 + page, 0x02, 0x10)
                start = page * self.width
                self.data(packed[start : start + self.width])

    def clear(self) -> None:
        self.show(Image.new("1", (self.width, self.height), 0))

    def set_power(self, enabled: bool) -> None:
        with shared_i2c_lock():
            self.command(0xAF if enabled else 0xAE)

    def set_contrast(self, value: int) -> None:
        with shared_i2c_lock():
            self.command(0x81, value)

    def close(self) -> None:
        if env_bool("OLED_CLEAR_ON_EXIT", False):
            try:
                self.clear()
            except Exception:
                pass
        self.bus.close()


def load_font(size: int, bold: bool = False) -> ImageFont.ImageFont:
    names = [
        "DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
        if bold
        else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    for name in names:
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def trim_text(value: Any, limit: int) -> str:
    text = " ".join(str(value or "").replace("\n", " ").split())
    if len(text) <= limit:
        return text
    return text[: max(1, limit - 1)] + "…"


def wrap_text(value: Any, width: int, lines: int) -> list[str]:
    words = " ".join(str(value or "").replace("\n", " ").split()).split(" ")
    result: list[str] = []
    current = ""
    for word in words:
        candidate = word if not current else f"{current} {word}"
        if len(candidate) <= width:
            current = candidate
            continue
        if current:
            result.append(current)
        current = word[:width]
        if len(result) >= lines:
            break
    if current and len(result) < lines:
        result.append(current)
    if len(result) == lines and words and len(" ".join(result)) < len(" ".join(words)):
        result[-1] = trim_text(result[-1], width)
    return result


def local_ip() -> str:
    try:
        output = subprocess.check_output(
            ["hostname", "-I"], text=True, stderr=subprocess.DEVNULL, timeout=1
        )
        values = [value for value in output.split() if ":" not in value]
        return values[0] if values else "no network"
    except Exception:
        return "no network"


class OledRenderer:
    def __init__(self, oled: I2cOled) -> None:
        self.oled = oled
        self.font = load_font(10)
        self.small_font = load_font(9)
        self.bold_font = load_font(10, bold=True)
        self.display_state: dict[str, Any] = {
            "status": "starting",
            "emoji": "😊",
            "text": "Đang khởi động...",
        }
        self.robot_state: dict[str, Any] = {}
        self.control = OledControl()
        self.mode = os.getenv("OLED_MODE", "eyes").strip().lower()
        if self.mode not in {"eyes", "status"}:
            self.mode = "eyes"
        self.animation_fps = max(
            1.0, min(8.0, float(os.getenv("OLED_ANIMATION_FPS", "3")))
        )
        self.idle_expressions_enabled = env_bool(
            "OLED_IDLE_EXPRESSIONS_ENABLED", True
        )
        self.idle_expression_min_sec = max(
            1.0, float(os.getenv("OLED_IDLE_EXPRESSION_MIN_SEC", "3"))
        )
        self.idle_expression_max_sec = max(
            self.idle_expression_min_sec,
            float(os.getenv("OLED_IDLE_EXPRESSION_MAX_SEC", "7")),
        )
        allowed_idle_expressions = {
            "sleepy",
            "neutral",
            "happy",
            "wink",
            "embarrassed",
            "confused",
            "excited",
            "cool",
            "love",
        }
        configured_idle_expressions = os.getenv(
            "OLED_IDLE_EXPRESSIONS",
            "sleepy,neutral,happy,wink,embarrassed,confused,excited,cool,love",
        )
        self.idle_expressions = tuple(
            expression.strip().lower()
            for expression in configured_idle_expressions.split(",")
            if expression.strip().lower() in allowed_idle_expressions
        ) or ("sleepy", "neutral", "happy", "wink")
        self.idle_expression = self.idle_expressions[0]
        self.next_idle_expression_at = time.monotonic() + min(
            2.0, self.idle_expression_min_sec
        )
        self.next_blink_at = time.monotonic() + random.uniform(2.0, 4.0)
        self.blink_started_at: float | None = None
        self.web_port = os.getenv("WHISPLAY_WEB_PORT", "17880")
        self.ip = local_ip()
        self.last_ip_refresh = time.monotonic()

    def update(self, payload: dict[str, Any]) -> dict[str, Any] | None:
        if isinstance(payload.get("control"), dict):
            return self.control.apply(payload["control"], self.oled)
        if isinstance(payload.get("display"), dict):
            self.display_state.update(payload["display"])
        if isinstance(payload.get("robot"), dict):
            self.robot_state = payload["robot"]

    def render(self, now: float | None = None) -> None:
        now = time.monotonic() if now is None else now
        self.control.sync_power(self.oled, now)
        override = self.control.current(now)
        mode = override.get("mode", self.mode)
        if mode == "off":
            return
        if mode == "text":
            self.control.draw_text(self.oled, load_font, now)
            return
        if mode in {"eyes", "expression"}:
            image = Image.new("1", (128, 64), 0)
            self._draw_eyes(ImageDraw.Draw(image), now)
            if (self.oled.width, self.oled.height) != (128, 64):
                image = image.resize(
                    (self.oled.width, self.oled.height), Image.Resampling.NEAREST
                )
            self.oled.show(image)
            return

        if time.monotonic() - self.last_ip_refresh >= 10:
            self.ip = local_ip()
            self.last_ip_refresh = time.monotonic()

        image = Image.new("1", (self.oled.width, self.oled.height), 0)
        draw = ImageDraw.Draw(image)
        robot_mode = str(self.robot_state.get("mode", "idle"))
        if robot_mode in {"mapping", "navigating", "motion_sequence", "blocked", "error"}:
            self._draw_robot(draw, robot_mode)
        else:
            self._draw_chat(draw)
        self.oled.show(image)

    @staticmethod
    def _plain_text(value: Any) -> str:
        normalized = unicodedata.normalize("NFD", str(value or "").lower())
        return "".join(char for char in normalized if unicodedata.category(char) != "Mn")

    def _next_idle_emotion(self, now: float) -> str:
        if not self.idle_expressions_enabled:
            return "sleepy"
        if now >= self.next_idle_expression_at:
            alternatives = tuple(
                expression
                for expression in self.idle_expressions
                if expression != self.idle_expression
            )
            if alternatives:
                self.idle_expression = random.choice(alternatives)
            self.next_idle_expression_at = now + random.uniform(
                self.idle_expression_min_sec,
                self.idle_expression_max_sec,
            )
        return self.idle_expression

    def _emotion(self, now: float | None = None) -> str:
        now = time.monotonic() if now is None else now
        override = self.control.current(now)
        if override.get("mode") == "expression":
            return override["expression"]
        status = str(self.display_state.get("status", "")).lower()
        emoji = str(self.display_state.get("emoji", ""))
        text = self._plain_text(self.display_state.get("text", ""))
        robot_mode = str(self.robot_state.get("mode", "idle")).lower()
        music_progress = self.display_state.get("music_progress")

        has_numeric_music_state = isinstance(music_progress, (int, float))
        legacy_music_text = (
            not has_numeric_music_state
            and text.startswith(("playing:", "now playing:", "dang phat:"))
        )
        if (
            status == "music"
            or (has_numeric_music_state and music_progress >= 0)
            or legacy_music_text
        ):
            return "singing"

        if robot_mode in {"blocked", "error"}:
            return "worried"
        if robot_mode in {"mapping", "navigating", "motion_sequence"}:
            distance = self.robot_state.get("distance_mm")
            if isinstance(distance, (int, float)) and 0 < distance <= 280:
                return "surprised"
            return "focused"

        if any(value in status for value in ("sleep", "idle")):
            return self._next_idle_emotion(now)

        emoji_groups = {
            "love": ("😍", "🥰", "😘", "❤️", "❤", "💕", "💖"),
            "angry": ("😠", "😡", "🤬", "💢"),
            "sad": ("😢", "😭", "😞", "😔", "☹", "🙁"),
            "surprised": ("😮", "😲", "🤯", "😯", "😱"),
            "worried": ("😟", "😰", "😨", "⚠", "⛔"),
            "sleepy": ("😴", "🥱", "💤"),
            "laughing": ("😂", "🤣", "😹"),
            "wink": ("😉", "😜", "😝", "🤪"),
            "excited": ("🤩", "🥳", "🎉", "✨"),
            "cool": ("😎", "🤓"),
            "confused": ("😕", "🙃", "🤨", "❓", "😵‍💫"),
            "sick": ("😵", "🤢", "🤒", "🥴"),
            "embarrassed": ("😊", "☺", "😳", "🫣"),
            "happy": ("😄", "😁", "😃", "🙂", "😀", "✅"),
            "thinking": ("🤔", "🧐", "🔧"),
        }
        for emotion, values in emoji_groups.items():
            if any(value in emoji for value in values):
                return emotion

        keyword_groups = {
            "love": ("yeu", "thuong", "dang yeu", "tuyet voi", "love"),
            "angry": ("gian", "tuc", "buc minh", "angry"),
            "sad": ("buon", "tiec", "that vong", "xin loi", "sad"),
            "surprised": ("bat ngo", "khong ngo", "wow", "surpris"),
            "worried": ("lo lang", "nguy hiem", "canh bao", "loi", "error"),
            "happy": ("vui", "hay qua", "tot lam", "thanh cong", "happy"),
            "laughing": ("buon cuoi", "hai huoc", "cuoi", "haha", "hehe"),
            "confused": ("khong hieu", "boi roi", "la sao", "confus"),
            "excited": ("hao hung", "phan khich", "qua da", "excited"),
            "embarrassed": ("ngai", "xau ho", "embarrass"),
        }
        if "answer" in status or "speak" in status:
            for emotion, values in keyword_groups.items():
                if any(value in text for value in values):
                    return emotion
            return "happy"

        if any(value in status for value in ("listen", "detect", "wake")):
            return "listening"
        if any(value in status for value in ("think", "recogniz", "tool")):
            return "thinking"
        if any(value in status for value in ("error", "denied", "blocked")):
            return "worried"
        if "camera" in status:
            return "surprised"
        if "music" in status:
            return "singing"
        return "neutral"

    def _blink_amount(self, now: float, emotion: str) -> float:
        if emotion in {
            "happy", "sleepy", "love", "singing", "laughing", "wink",
            "excited", "cool", "embarrassed",
        }:
            return 0.0
        if self.blink_started_at is None and now >= self.next_blink_at:
            self.blink_started_at = now
        if self.blink_started_at is None:
            return 0.0
        phase = (now - self.blink_started_at) / 0.42
        if phase >= 1.0:
            self.blink_started_at = None
            self.next_blink_at = now + random.uniform(2.2, 5.0)
            return 0.0
        return math.sin(math.pi * max(0.0, phase))

    def _gaze(self, now: float, emotion: str) -> tuple[int, int]:
        if emotion == "listening":
            return (round(5 * math.sin(now * 1.5)), round(2 * math.sin(now * 0.9)))
        if emotion == "thinking":
            return (5, -4)
        if emotion == "focused":
            motion = str(self.robot_state.get("motion", "S"))
            if motion == "L":
                return (-6, 0)
            if motion == "R":
                return (6, 0)
            return (0, -1)
        if emotion in {"sad", "worried"}:
            return (0, 4)
        if emotion == "confused":
            return (-4, -2)
        return (round(2 * math.sin(now * 0.7)), 0)

    @staticmethod
    def _heart(draw: ImageDraw.ImageDraw, center_x: int, center_y: int) -> None:
        draw.ellipse((center_x - 14, center_y - 12, center_x, center_y + 2), fill=1)
        draw.ellipse((center_x, center_y - 12, center_x + 14, center_y + 2), fill=1)
        draw.polygon(
            (
                (center_x - 14, center_y - 3),
                (center_x + 14, center_y - 3),
                (center_x, center_y + 18),
            ),
            fill=1,
        )

    @staticmethod
    def _draw_music_notes(draw: ImageDraw.ImageDraw, now: float) -> None:
        bounce = round(2 * math.sin(now * 4.0))
        draw.ellipse((5, 16 + bounce, 10, 21 + bounce), fill=1)
        draw.line((10, 5 + bounce, 10, 18 + bounce), fill=1, width=2)
        draw.line((10, 5 + bounce, 17, 7 + bounce), fill=1, width=2)
        draw.ellipse((117, 10 - bounce, 122, 15 - bounce), fill=1)
        draw.line((122, 1 - bounce, 122, 12 - bounce), fill=1, width=2)

    def _draw_singing_face(self, draw: ImageDraw.ImageDraw, now: float) -> None:
        sway = round(2 * math.sin(now * 2.5))
        draw.arc((20 + sway, 9, 54 + sway, 35), 185, 355, fill=1, width=5)
        draw.arc((74 + sway, 9, 108 + sway, 35), 185, 355, fill=1, width=5)
        mouth_phase = int(now * 5.0) % 3
        if mouth_phase == 0:
            draw.ellipse((53 + sway, 40, 75 + sway, 60), outline=1, width=3)
        elif mouth_phase == 1:
            draw.rounded_rectangle(
                (48 + sway, 43, 80 + sway, 58), radius=7, outline=1, width=3
            )
            draw.line((55 + sway, 52, 73 + sway, 52), fill=1, width=2)
        else:
            draw.ellipse((58 + sway, 43, 70 + sway, 59), outline=1, width=3)
        self._draw_music_notes(draw, now)

    @staticmethod
    def _draw_special_face(
        draw: ImageDraw.ImageDraw, now: float, emotion: str
    ) -> bool:
        if emotion == "laughing":
            draw.arc((16, 9, 56, 39), 185, 355, fill=1, width=5)
            draw.arc((72, 9, 112, 39), 185, 355, fill=1, width=5)
            draw.pieslice((42, 34, 86, 66), 0, 180, fill=1)
            draw.arc((49, 44, 79, 61), 180, 360, fill=0, width=3)
            return True
        if emotion == "wink":
            draw.arc((16, 17, 54, 39), 185, 355, fill=1, width=5)
            draw.rounded_rectangle((76, 13, 108, 43), radius=13, fill=1)
            draw.ellipse((86, 22, 98, 34), fill=0)
            draw.arc((47, 37, 82, 59), 0, 180, fill=1, width=3)
            return True
        if emotion == "excited":
            for center_x in (36, 92):
                points = []
                for index in range(10):
                    angle = -math.pi / 2 + index * math.pi / 5
                    radius = 18 if index % 2 == 0 else 7
                    points.append(
                        (center_x + radius * math.cos(angle), 25 + radius * math.sin(angle))
                    )
                draw.polygon(points, fill=1)
            draw.arc((46, 39, 82, 61), 0, 180, fill=1, width=3)
            return True
        if emotion == "cool":
            draw.rounded_rectangle((13, 15, 58, 40), radius=6, outline=1, width=4)
            draw.rounded_rectangle((70, 15, 115, 40), radius=6, outline=1, width=4)
            draw.line((58, 23, 70, 23), fill=1, width=4)
            draw.line((6, 13, 14, 21), fill=1, width=3)
            draw.line((114, 21, 122, 13), fill=1, width=3)
            draw.arc((48, 39, 82, 58), 0, 180, fill=1, width=3)
            return True
        if emotion == "sick":
            for center_x in (36, 92):
                draw.line((center_x - 11, 15, center_x + 11, 37), fill=1, width=4)
                draw.line((center_x + 11, 15, center_x - 11, 37), fill=1, width=4)
            draw.line((48, 55, 56, 49, 64, 55, 72, 49, 80, 55), fill=1, width=2)
            return True
        return False

    def _draw_eyes(self, draw: ImageDraw.ImageDraw, now: float) -> None:
        emotion = self._emotion(now)
        blink = self._blink_amount(now, emotion)
        gaze_x, gaze_y = self._gaze(now, emotion)

        if emotion == "love":
            self._heart(draw, 36, 30)
            self._heart(draw, 92, 30)
            return
        if emotion == "singing":
            self._draw_singing_face(draw, now)
            return
        if self._draw_special_face(draw, now, emotion):
            return
        if emotion == "happy":
            draw.arc((15, 18, 57, 54), 180, 360, fill=1, width=7)
            draw.arc((71, 18, 113, 54), 180, 360, fill=1, width=7)
            return
        if emotion == "sleepy":
            lift = round(2 * math.sin(now * 0.8))
            draw.arc((16, 23 + lift, 56, 47 + lift), 185, 355, fill=1, width=5)
            draw.arc((72, 23 - lift, 112, 47 - lift), 185, 355, fill=1, width=5)
            return
        if emotion == "embarrassed":
            draw.arc((15, 17, 57, 47), 185, 355, fill=1, width=5)
            draw.arc((71, 17, 113, 47), 185, 355, fill=1, width=5)
            for x in (9, 14, 114, 119):
                draw.line((x, 45, x + 3, 48), fill=1, width=2)
            draw.arc((52, 43, 76, 59), 0, 180, fill=1, width=2)
            return

        eye_height = 38 if emotion == "surprised" else 32
        if emotion == "focused":
            eye_height = 27
        visible_height = max(3, round(eye_height * (1.0 - blink)))
        center_y = 32
        boxes = []
        for center_x in (36, 92):
            half_width = 19 if emotion != "surprised" else 18
            box = (
                center_x - half_width,
                center_y - visible_height // 2,
                center_x + half_width,
                center_y + visible_height // 2,
            )
            boxes.append((center_x, box))
            if visible_height <= 5:
                draw.rounded_rectangle(box, radius=2, fill=1)
                continue
            draw.rounded_rectangle(
                box,
                radius=min(13, visible_height // 2),
                fill=1,
            )
            pupil_radius = 4 if emotion == "surprised" else 7
            pupil_x = center_x + gaze_x
            pupil_y = center_y + gaze_y
            draw.ellipse(
                (
                    pupil_x - pupil_radius,
                    pupil_y - pupil_radius,
                    pupil_x + pupil_radius,
                    pupil_y + pupil_radius,
                ),
                fill=0,
            )
            if pupil_radius >= 6:
                draw.ellipse((pupil_x - 3, pupil_y - 4, pupil_x, pupil_y - 1), fill=1)

        if blink > 0.65:
            return
        if emotion == "angry":
            draw.polygon(((15, 12), (58, 23), (58, 12)), fill=0)
            draw.polygon(((70, 23), (113, 12), (70, 12)), fill=0)
            draw.line((17, 13, 55, 23), fill=1, width=3)
            draw.line((73, 23, 111, 13), fill=1, width=3)
        elif emotion == "sad":
            draw.line((17, 21, 55, 12), fill=1, width=3)
            draw.line((73, 12, 111, 21), fill=1, width=3)
        elif emotion == "worried":
            draw.line((17, 18, 55, 11), fill=1, width=3)
            draw.line((73, 11, 111, 18), fill=1, width=3)
        elif emotion == "thinking":
            draw.line((17, 14, 55, 17), fill=1, width=2)
            draw.line((73, 17, 111, 12), fill=1, width=2)
        elif emotion == "focused":
            draw.line((17, 15, 55, 19), fill=1, width=3)
            draw.line((73, 19, 111, 15), fill=1, width=3)
        elif emotion == "listening":
            pulse = 1 if int(now * 2) % 2 else 0
            draw.line((8 - pulse, 25, 12 - pulse, 25), fill=1, width=2)
            draw.line((116 + pulse, 25, 120 + pulse, 25), fill=1, width=2)
        elif emotion == "confused":
            draw.line((17, 12, 55, 20), fill=1, width=3)
            draw.line((73, 18, 111, 10), fill=1, width=3)

        if emotion == "angry":
            draw.line((49, 57, 79, 57), fill=1, width=3)
        elif emotion == "sad":
            draw.arc((48, 52, 80, 68), 180, 360, fill=1, width=3)
        elif emotion == "worried":
            draw.ellipse((57, 52, 71, 62), outline=1, width=2)
        elif emotion == "surprised":
            draw.ellipse((57, 50, 71, 63), outline=1, width=3)
        elif emotion == "thinking":
            draw.line((51, 57, 76, 54), fill=1, width=2)
        elif emotion == "confused":
            draw.line((50, 56, 58, 52, 66, 57, 78, 53), fill=1, width=2)

    def _draw_header(self, draw: ImageDraw.ImageDraw, title: str) -> None:
        now = time.strftime("%H:%M")
        draw.text((0, 0), trim_text(title, 14), font=self.bold_font, fill=1)
        clock_width = int(draw.textlength(now, font=self.small_font))
        draw.text(
            (self.oled.width - clock_width, 0), now, font=self.small_font, fill=1
        )
        draw.line((0, 11, self.oled.width - 1, 11), fill=1)

    def _draw_chat(self, draw: ImageDraw.ImageDraw) -> None:
        state = str(self.display_state.get("status", "idle")).upper()
        self._draw_header(draw, "WHISPLAY")
        draw.text((0, 13), trim_text(state, 20), font=self.bold_font, fill=1)
        text = self.display_state.get("text") or "Sẵn sàng"
        max_lines = 2 if self.oled.height == 64 else 1
        for index, line in enumerate(wrap_text(text, 22, max_lines)):
            draw.text((0, 24 + index * 10), line, font=self.small_font, fill=1)
        if self.oled.height == 64:
            battery = self.display_state.get("battery_level")
            battery_text = "" if battery is None else f"  BAT {int(battery)}%"
            draw.text((0, 45), trim_text(f"IP {self.ip}{battery_text}", 23), font=self.small_font, fill=1)
            draw.text((0, 55), f"WEB :{self.web_port}", font=self.small_font, fill=1)
        else:
            draw.text((0, 23), trim_text(f"{self.ip}:{self.web_port}", 23), font=self.small_font, fill=1)

    def _draw_robot(self, draw: ImageDraw.ImageDraw, mode: str) -> None:
        simulation = bool(self.robot_state.get("simulation"))
        title = f"{mode.upper()}{' SIM' if simulation else ''}"
        self._draw_header(draw, title)
        pose = self.robot_state.get("pose") or {}
        x = float(pose.get("x", 0.0))
        y = float(pose.get("y", 0.0))
        yaw = float(pose.get("yaw", 0.0))
        distance = self.robot_state.get("distance_mm")
        distance_text = "---" if distance is None else str(int(distance))
        motion = str(self.robot_state.get("motion", "S"))
        map_state = self.robot_state.get("map") or {}
        nodes = int(map_state.get("nodes", 0))
        draw.text((0, 13), f"X{x:+.2f} Y{y:+.2f}", font=self.small_font, fill=1)
        draw.text((0, 23), f"YAW {yaw:>5.0f}  D {distance_text}mm", font=self.small_font, fill=1)
        if self.oled.height == 64:
            draw.text((0, 33), f"MOVE {motion}  NODES {nodes}", font=self.small_font, fill=1)
            target = self.robot_state.get("target_id") or "-"
            draw.text((0, 43), trim_text(f"TARGET {target}", 23), font=self.small_font, fill=1)
            error = self.robot_state.get("last_error")
            footer = trim_text(error, 23) if error else f"{self.ip}:{self.web_port}"
            draw.text((0, 54), footer, font=self.small_font, fill=1)


def main() -> int:
    oled: I2cOled | None = None
    try:
        oled = I2cOled()
        renderer = OledRenderer(oled)
        renderer.render()
        print(json.dumps({"event": "ready"}), flush=True)
        dirty = False
        last_render = time.monotonic()
        frame_interval = 1.0 / renderer.animation_fps
        while True:
            timeout = frame_interval
            ready, _, _ = select.select([sys.stdin], [], [], timeout)
            if ready:
                line = sys.stdin.readline()
                if not line:
                    break
                try:
                    payload = json.loads(line)
                    if isinstance(payload, dict):
                        try:
                            result = renderer.update(payload)
                            if "control" in payload:
                                renderer.render()
                                print(json.dumps({"event": "control_ack", "id": payload.get("id"), "ok": True, "result": result}), flush=True)
                        except (ValueError, TypeError) as exc:
                            print(json.dumps({"event": "control_ack", "id": payload.get("id"), "ok": False, "error": str(exc)}), flush=True)
                        dirty = True
                except json.JSONDecodeError as exc:
                    log(f"ignored invalid JSON: {exc}")
            now = time.monotonic()
            should_animate = now - last_render >= frame_interval
            if dirty or should_animate or now - last_render >= 5:
                renderer.render(now)
                dirty = False
                last_render = now
        return 0
    except Exception as exc:
        log(f"disabled after error: {exc}")
        return 1
    finally:
        if oled is not None:
            oled.close()


if __name__ == "__main__":
    raise SystemExit(main())
