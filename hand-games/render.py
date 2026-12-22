"""240x280 native LCD layout; the browser mirrors exactly this image."""

import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageOps

from engine import GAMES, HEIGHT, WIDTH, PAINT_COLORS, PAPER


BG = "#0b1223"
PANEL = "#17243b"
MUTED = "#9aafcc"
WHITE = "#f2f7ff"
CYAN = "#64f0cf"
COLORS = ("#64f0cf", "#ffc76b", "#ff7d99", "#8eacff", "#f2f7ff")
NAMES = {"rock": "BÚA", "paper": "BAO", "scissors": "KÉO"}


class Renderer:
    def __init__(self):
        regular = Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")
        bold = regular.with_name("DejaVuSans-Bold.ttf")
        self.fonts = {}
        for size in (9, 10, 11, 12, 13, 14, 15, 16, 18, 24, 28):
            for heavy in (False, True):
                path = bold if heavy else regular
                self.fonts[size, heavy] = (
                    ImageFont.truetype(str(path), size) if path.is_file()
                    else ImageFont.load_default()
                )

    def text(self, draw, xy, value, size=12, fill=WHITE, bold=False):
        draw.text(xy, str(value), font=self.fonts[size, bold], fill=fill)

    def center(self, draw, y, value, size=12, fill=WHITE, bold=False):
        box = draw.textbbox((0, 0), str(value), font=self.fonts[size, bold])
        self.text(draw, ((WIDTH - box[2]) / 2, y), value, size, fill, bold)

    def wrapped(self, draw, value, y, width=204, size=12, fill=WHITE):
        lines, line = [], ""
        for word in value.split():
            candidate = (line + " " + word).strip()
            if draw.textlength(candidate, font=self.fonts[size, False]) > width and line:
                lines.append(line)
                line = word
            else:
                line = candidate
        lines.append(line)
        for i, line in enumerate(lines[:4]):
            self.center(draw, y + i * (size + 5), line, size, fill)

    @staticmethod
    def tracking_preview(rgb, hand):
        image = Image.new("RGB", (480, 360), BG)
        if rgb is None:
            draw = ImageDraw.Draw(image)
            draw.text((160, 172), "Cho camera...", fill=MUTED)
            return image
        Renderer.camera(image, rgb, (0, 0, 480, 360),
                        hand.landmarks if hand.visible else ())
        if hand.visible:
            draw = ImageDraw.Draw(image)
            width, height = rgb.shape[1], rgb.shape[0]
            scale = min(480 / width, 360 / height)
            ox, oy = (480 - width * scale) / 2, (360 - height * scale) / 2
            points = [(ox + x * width * scale, oy + y * height * scale)
                      for x, y in hand.landmarks]
            for i, (x, y) in enumerate(points):
                radius = 6 if i in (4, 8) else 3
                draw.ellipse((x-radius, y-radius, x+radius, y+radius),
                             fill="#ffc76b" if i in (4, 8) else CYAN)
            if len(points) == 21:
                draw.line((points[4], points[8]), fill="#ffc76b" if hand.pinch else WHITE, width=3)
        return image

    @staticmethod
    def camera(image, rgb, box, landmarks=()):
        if rgb is None:
            return
        preview = Image.fromarray(rgb).convert("RGB")
        # Contain preserves the same normalized coordinates as hand detection.
        preview.thumbnail((box[2] - box[0], box[3] - box[1]))
        x = box[0] + (box[2] - box[0] - preview.width) // 2
        y = box[1] + (box[3] - box[1] - preview.height) // 2
        image.paste(preview, (x, y))
        draw = ImageDraw.Draw(image)
        if landmarks:
            for finger in ((0, 1, 2, 3, 4), (0, 5, 6, 7, 8),
                           (5, 9, 10, 11, 12), (9, 13, 14, 15, 16),
                           (13, 17, 18, 19, 20), (0, 17)):
                draw.line([(x + landmarks[i][0] * preview.width,
                            y + landmarks[i][1] * preview.height)
                           for i in finger], fill=CYAN, width=1)

    def draw(self, game, hand, preview=None, status="", demo=False):
        image = Image.new("RGB", (WIDTH, HEIGHT), BG)
        draw = ImageDraw.Draw(image)
        if game.mode == "menu":
            self.text(draw, (12, 9), "VIRA / HAND ARCADE", 10, CYAN, True)
            self.text(draw, (12, 27), "Chơi bằng", 16, bold=True)
            self.text(draw, (12, 47), "đôi tay", 16, bold=True)
            self.camera(image, preview, (168, 25, 230, 68), hand.landmarks)
            self.text(draw, (12, 66), "6 TRÒ CHƠI · OFFLINE", 9, MUTED)
            for i, (_, title, _) in enumerate(GAMES):
                y = 78 + i * 28
                chosen = i == game.selected
                draw.rounded_rectangle((10, y, 230, y + 24), radius=7,
                                       fill="#234138" if chosen else PANEL,
                                       outline=CYAN if chosen else PANEL)
                self.text(draw, (20, y + 3), f"0{i + 1}", 11, COLORS[i % 5], True)
                self.text(draw, (49, y + 2), title, 13, bold=chosen)
                if chosen:
                    self.text(draw, (210, y + 3), "›", 13, CYAN, True)
            self.center(draw, 252, "Trỏ chọn · Chụm ngón để chơi", 11, MUTED)
            self.center(draw, 267, "DEMO / CHUỘT" if demo else
                        ("Đã thấy tay" if hand.visible else "Đưa tay vào camera"), 9, CYAN)
        else:
            draw.rounded_rectangle((5, 5, 36, 32), radius=7, fill=PANEL)
            draw.line((12, 19, 21, 11, 30, 19), fill=CYAN, width=2)
            draw.rectangle((15, 19, 27, 27), outline=CYAN, width=2)
            self.text(draw, (45, 8), game.title, 15, bold=True)
            self.text(draw, (12, 34), f"ĐIỂM {game.score:04d}", 10, CYAN, True)
            self.text(draw, (139, 34), f"LƯỢT {'●' * max(0, game.lives)}", 10, "#ff7d99")
            draw.line((10, 49, 230, 49), fill=PANEL)
            self._scene(image, draw, game, preview, hand)
            draw.rectangle((0, 250, WIDTH, HEIGHT), fill=BG)
            best = int(game.scores.best(game.game))
            self.text(draw, (10, 253), f"Kỷ lục {best}", 10, MUTED)
            self.text(draw, (133, 253), "Giữ ⌂ để về", 10, MUTED)
            self.center(draw, 267, "Nút: dừng · Giữ nút: menu", 9, MUTED)
            if game.home_hold:
                draw.rectangle((5, 33, 5 + 31 * min(1, game.home_hold / 1.25), 36), fill=CYAN)
            if game.mode == "over":
                self._card(draw, "HẾT LƯỢT", f"Bạn đạt {game.score} điểm", "Chụm ngón để chơi lại")
            elif game.paused:
                self._card(draw, "TẠM DỪNG", "Nghỉ tay một chút", "Bấm nút để tiếp tục")
            elif not hand.visible and game.game != "paint":
                self._card(draw, "ĐƯA TAY VÀO", "Game đang chờ bạn", "Camera không thấy bàn tay")
        if hand.visible:
            x, y = game.cursor
            color = "#ffc76b" if hand.pinch else CYAN
            radius = 5
            if game.game == "paint" and game.mode != "menu":
                radius = max(3, game.brush_size * 2 if game.paint_tool == "eraser" else game.brush_size / 2)
                color = "#e5484d" if game.paint_tool == "eraser" else PAINT_COLORS[game.palette]
            draw.ellipse((x - radius, y - radius, x + radius, y + radius), outline=color, width=2)
            draw.ellipse((x - 1, y - 1, x + 1, y + 1), fill=color)
        if status and ("Lỗi" in status or "nạp" in status):
            draw.rounded_rectangle((8, 103, 232, 190), radius=10, fill=PANEL, outline="#ffc76b")
            self.wrapped(draw, status, 114, size=11)
        return image

    def _card(self, draw, title, line, hint):
        draw.rounded_rectangle((14, 104, 226, 185), radius=12, fill=PANEL, outline="#35506e")
        self.center(draw, 115, title, 16, CYAN, True)
        self.center(draw, 143, line, 12)
        self.center(draw, 165, hint, 10, MUTED)

    def _scene(self, image, draw, game, preview, hand):
        if game.game in ("catch", "dodge"):
            for i in range(24):
                x = (i * 67 + 13) % 240
                y = 54 + (i * 29 + game.elapsed * (4 + i % 3)) % 187
                draw.point((x, y), fill="#365173")
            for obj in game.objects:
                x, y = obj[:2]
                if game.game == "catch":
                    vertices = [(x + math.sin(i * math.pi / 5) * (9 if i % 2 == 0 else 4),
                                 y - math.cos(i * math.pi / 5) * (9 if i % 2 == 0 else 4))
                                for i in range(10)]
                    draw.polygon(vertices, fill="#ffc76b")
                else:
                    draw.ellipse((x - 9, y - 9, x + 9, y + 9), fill="#ff7d99")
                    draw.ellipse((x - 4, y - 5, x + 1, y), fill="#a94465")
            x = game.paddle
            if game.game == "catch":
                draw.rounded_rectangle((x - 25, 226, x + 25, 238), radius=5, fill=CYAN)
                draw.line((x - 22, 224, x + 22, 224), fill=WHITE, width=2)
            else:
                draw.polygon(((x, 214), (x - 13, 237), (x, 232), (x + 13, 237)), fill=CYAN)
                draw.line((x, 237, x, 244), fill="#ffc76b", width=3)
        elif game.game == "bricks":
            for x, y, row in game.bricks:
                draw.rounded_rectangle((x, y, x + 38, y + 13), radius=3, fill=COLORS[row])
            x, y = game.ball[:2]
            draw.ellipse((x - 5, y - 5, x + 5, y + 5), fill=WHITE)
            draw.rounded_rectangle((game.paddle - 25, 226, game.paddle + 25, 233),
                                   radius=3, fill=CYAN)
        elif game.game == "bubbles":
            self.center(draw, 57, "TRỎ + CHỤM NGÓN", 10, MUTED)
            for x, y, life, color in game.objects:
                radius = min(21, 9 + life * 3)
                draw.ellipse((x - radius, y - radius, x + radius, y + radius),
                             outline=COLORS[color], width=3)
                draw.ellipse((x - 7, y - 9, x - 2, y - 4), fill=WHITE)
        elif game.game == "paint":
            for i, label in enumerate(("BÚT", "TẨY", "NHẤC" if game.pen_mode == "down" else "HẠ BÚT", "XÓA")):
                draw.rounded_rectangle((i * 60 + 2, 51, i * 60 + 58, 69), radius=4, fill=PANEL)
                self.text(draw, (i * 60 + 7, 53), label, 9, CYAN)
            paper = Image.new("RGB", (PAPER[2]-PAPER[0]+1, PAPER[3]-PAPER[1]+1), "white")
            ink = ImageDraw.Draw(paper)
            for color, points, size, tool in game.strokes:
                local = [(x-PAPER[0], y-PAPER[1]) for x, y in points]
                shade = "white" if tool == "eraser" else PAINT_COLORS[color]
                width = size * 4 if tool == "eraser" else size
                if len(local) > 1:
                    ink.line(local, fill=shade, width=width, joint="curve")
                for x, y in local:
                    radius = max(.5, width / 2)
                    ink.ellipse((x-radius, y-radius, x+radius, y+radius), fill=shade)
            image.paste(paper, PAPER[:2])
            mode = "ĐANG VẼ" if game.pen_down else "ĐÃ NHẤC BÚT"
            self.center(draw, 206, f"{'TẨY' if game.paint_tool == 'eraser' else 'BÚT'} · {mode}", 9, CYAN)
            for i, color in enumerate(PAINT_COLORS):
                x = i * 32 + 16
                draw.ellipse((x - 10, 227, x + 10, 247), fill=color, outline=WHITE)
                if game.palette == i:
                    draw.ellipse((x - 13, 224, x + 13, 250), outline=CYAN, width=2)
            self.text(draw, (199, 229), f"{game.brush_size}px", 10, WHITE, True)
        else:
            self.camera(image, preview, (35, 57, 205, 150), hand.landmarks)
            if game.rps_round:
                yours, other = game.rps_round
                self.center(draw, 155, f"Bạn: {NAMES[yours]}  /  Máy: {NAMES[other]}", 12, bold=True)
            else:
                self.center(draw, 155, "BÚA  /  KÉO  /  BAO", 15, bold=True)
            self.wrapped(draw, game.rps_result, 182, size=12, fill=CYAN)
            draw.rounded_rectangle((24, 223, 216, 231), radius=4, fill=PANEL)
            if game.rps_hold:
                draw.rounded_rectangle((24, 223, 24 + 192 * min(1, game.rps_hold), 231),
                                       radius=4, fill=CYAN)
            self.center(draw, 234, NAMES.get(game.rps_gesture, "Giữ cử chỉ để chốt"), 10, MUTED)
