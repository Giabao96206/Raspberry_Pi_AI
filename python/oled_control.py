"""User overrides kept separate from automatic OLED chat/navigation updates."""
import math
import time
from PIL import Image, ImageDraw

EXPRESSIONS = ("neutral", "happy", "sad", "angry", "surprised", "worried",
               "sleepy", "laughing", "wink", "excited", "cool", "confused",
               "sick", "embarrassed", "love", "singing", "focused", "thinking", "listening")


class OledControl:
    def __init__(self):
        self.override = None
        self.started = 0
        self.expires = 0
        self.power = True

    def apply(self, payload, oled, now=None):
        now = time.monotonic() if now is None else now
        mode = payload.get("mode")
        if mode is not None and mode not in ("auto", "text", "expression", "eyes", "status", "off"):
            raise ValueError("Unsupported OLED mode")
        text = payload.get("text", "")
        expression = payload.get("expression")
        duration = payload.get("duration_seconds", 0)
        font = payload.get("font_size", 12)
        if mode == "text" and (not isinstance(text, str) or not text.strip() or len(text) > 1200):
            raise ValueError("OLED text must contain 1-1200 characters")
        if mode == "expression" and expression not in EXPRESSIONS:
            raise ValueError("Unsupported expression")
        if isinstance(duration, bool) or not isinstance(duration, (int, float)) or not math.isfinite(duration) or not 0 <= duration <= 86400:
            raise ValueError("Duration must be 0-86400 seconds")
        if type(font) is not int or not 8 <= font <= 32:
            raise ValueError("Font size must be 8-32")
        contrast = payload.get("contrast")
        if contrast is not None and (type(contrast) is not int or not 0 <= contrast <= 255):
            raise ValueError("Contrast must be 0-255")
        # Validate everything before the first hardware command.
        if contrast is not None:
            oled.set_contrast(contrast)
        if mode is not None:
            self.override = None if mode == "auto" else {"mode": mode, "text": text, "expression": expression, "font_size": font}
            self.started = now
            self.expires = now + duration if duration else 0
        self.sync_power(oled, now)
        return {"mode": self.current(now).get("mode", "auto"), "duration_seconds": duration,
                "powered": self.power, "contrast": contrast}

    def current(self, now):
        if self.expires and now >= self.expires:
            self.override = None
            self.expires = 0
        return self.override or {}

    def sync_power(self, oled, now):
        powered = self.current(now).get("mode") != "off"
        if powered != self.power:
            oled.set_power(powered)
            self.power = powered

    def draw_text(self, oled, load_font, now):
        control = self.current(now)
        font = load_font(control.get("font_size", 12))
        image = Image.new("1", (oled.width, oled.height), 0)
        draw = ImageDraw.Draw(image)
        rows = []
        for paragraph in control["text"].split("\n"):
            line = ""
            for character in paragraph:
                trial = line + character
                if line and draw.textbbox((0, 0), trial, font=font)[2] > oled.width - 2:
                    rows.append(line); line = character
                else:
                    line = trial
            rows.append(line)
        box = draw.textbbox((0, 0), "Ág", font=font)
        height = max(10, box[3] - box[1] + 3)
        per_page = max(1, oled.height // height)
        pages = max(1, math.ceil(len(rows) / per_page))
        page = int((now - self.started) / 3) % pages
        for index, row in enumerate(rows[page * per_page:(page + 1) * per_page]):
            draw.text((1, index * height - box[1]), row, font=font, fill=255)
        oled.show(image)
