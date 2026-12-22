"""Deterministic game rules, independent of camera, LCD and HTTP."""

import math
import random


WIDTH, HEIGHT = 240, 280
TOP, BOTTOM = 49, 249
PAINT_COLORS = ("#182638", "#e5484d", "#2878e3", "#159957", "#a34fcd", "#ef9817")
PAPER = (8, 72, 232, 202)
GAMES = (
    ("catch", "Hứng sao", "Rê tay trái / phải để hứng"),
    ("bricks", "Phá gạch", "Rê tay để đỡ quả bóng"),
    ("dodge", "Né thiên thạch", "Rê tay để lái phi thuyền"),
    ("bubbles", "Chạm bong bóng", "Trỏ vào bóng rồi chụm ngón"),
    ("paint", "Vẽ trên không", "Chụm ngón để vẽ, thả để nhấc"),
    ("rps", "Oẳn tù tì", "Giữ búa / kéo / bao để đấu"),
)


class Arcade:
    def __init__(self, scores, seed=None):
        self.scores = scores
        self.rng = random.Random(seed)
        self.selected = 0
        self.mode = "menu"
        self.game = "catch"
        self.score = 0
        self.lives = 3
        self.paused = False
        self.last_pinch = True
        self.home_hold = 0
        self.elapsed = 0
        self.lost_hand = True
        self.cursor = (120, 140)
        self.previous_cursor = self.cursor
        self.objects = []
        self.bricks = []
        self.strokes = []
        self.palette = 0
        self.pen_down = False
        self.pen_mode, self.paint_tool, self.brush_size = "gesture", "pen", 3
        self.spawn = 0
        self.ball = [120.0, 200.0, 65.0, -85.0]
        self.paddle = 120
        self.rps_gesture = ""
        self.rps_hold = 0
        self.rps_cooldown = 0
        self.rps_result = "Giữ một cử chỉ trong 1 giây"
        self.rps_round = ()

    @property
    def title(self):
        return next(title for key, title, _ in GAMES if key == self.game)

    def start(self, index=None):
        if index is not None:
            self.selected = max(0, min(len(GAMES) - 1, index))
        self.game = GAMES[self.selected][0]
        self.mode = "playing"
        self.score, self.lives, self.elapsed, self.spawn = 0, 3, 0, 0
        self.paused, self.home_hold, self.last_pinch = False, 0, True
        self.objects, self.strokes = [], []
        self.pen_down = False
        self.pen_mode, self.paint_tool, self.brush_size, self.palette = "gesture", "pen", 3, 0
        self.paddle = 120
        self.ball = [120.0, 200.0, 65.0, -85.0]
        self.bricks = [[12 + col * 44, 65 + row * 19, row]
                       for row in range(4) for col in range(5)]
        self.rps_gesture, self.rps_hold, self.rps_cooldown = "", 0, 0
        self.rps_result, self.rps_round = "Giữ một cử chỉ trong 1 giây", ()

    def menu(self):
        if self.mode != "menu":
            self.scores.record(self.game, self.score)
        self.mode = "menu"
        self.last_pinch, self.home_hold, self.pen_down = True, 0, False

    def action(self, name, value=None):
        if name == "home":
            self.menu()
        elif name == "pause" and self.mode == "playing":
            self.paused = not self.paused
        elif name == "next" and self.mode == "menu":
            self.selected = (self.selected + 1) % len(GAMES)
        elif name == "start":
            if self.mode in ("menu", "over"):
                self.start(value)
        elif name == "clear" and self.game == "paint":
            self.strokes = []
            self.pen_down = False
            self.pen_mode = "up"
        elif self.game == "paint" and name in ("paint_mode", "paint_tool", "paint_color", "paint_size", "undo"):
            self.pen_down = False
            if name == "paint_mode" and value in ("gesture", "up", "down"):
                self.pen_mode = value
            elif name == "paint_tool" and value in ("pen", "eraser"):
                self.paint_tool = value
            elif name == "paint_color" and type(value) is int and 0 <= value < len(PAINT_COLORS):
                self.palette, self.paint_tool = value, "pen"
            elif name == "paint_size" and value in (1, 3, 6, 10):
                self.brush_size = value
            elif name == "undo" and self.strokes:
                self.strokes.pop()
                self.pen_mode = "up"

    def step(self, dt, hand):
        dt = max(0, min(dt, 0.05))  # No physics jumps after a stalled frame.
        self.lost_hand = not hand.visible
        pressed = hand.visible and hand.pinch and not self.last_pinch
        self.last_pinch = hand.pinch if hand.visible else True
        self.previous_cursor = self.cursor
        if hand.visible:
            self.cursor = (hand.x * WIDTH, hand.y * HEIGHT)
        if self.mode == "menu":
            if hand.visible and 76 <= self.cursor[1] < 244:
                self.selected = min(5, int((self.cursor[1] - 76) / 28))
                if pressed:
                    self.start()
            return
        if hand.visible and self.cursor[0] < 35 and self.cursor[1] < 43:
            self.home_hold += dt
            if self.home_hold >= 1.25:
                self.menu()
                return
        else:
            self.home_hold = 0
        if self.mode == "over":
            if pressed:
                self.start()
            return
        if self.paused or not hand.visible:
            self.pen_down = False
            self.rps_gesture, self.rps_hold = "", 0
            return
        self.elapsed += dt
        self.paddle = max(26, min(214, self.cursor[0]))
        if self.game == "catch":
            self._falling(dt, False)
        elif self.game == "dodge":
            self._falling(dt, True)
        elif self.game == "bricks":
            self._bricks(dt)
        elif self.game == "bubbles":
            self._bubbles(dt, pressed)
        elif self.game == "paint":
            self._paint(hand.pinch, pressed)
        elif self.game == "rps":
            self._rps(dt, hand.gesture)
        if self.lives <= 0:
            self.mode = "over"
            self.scores.record(self.game, self.score)

    def _falling(self, dt, dodge):
        self.spawn -= dt
        if self.spawn <= 0:
            self.spawn = max(0.30, 0.95 - self.elapsed * 0.008)
            self.objects.append([self.rng.uniform(15, 225), TOP + 7,
                                 48 + min(self.elapsed * 1.5, 100)])
        remaining = []
        for obj in self.objects:
            old_y = obj[1]
            obj[1] += obj[2] * dt
            # Swept crossing avoids tunneling even at lower camera/LCD FPS.
            crossed = old_y <= 226 <= obj[1] + 8
            if crossed and abs(obj[0] - self.paddle) < (18 if dodge else 31):
                if dodge:
                    self.lives -= 1
                else:
                    self.score += 10
                continue
            if obj[1] > BOTTOM:
                if dodge:
                    self.score += 5
                else:
                    self.lives -= 1
                continue
            remaining.append(obj)
        self.objects = remaining

    def _bricks(self, dt):
        # Small substeps make wall/brick/paddle contacts stable on a Pi.
        for _ in range(3):
            sub = dt / 3
            x, y, vx, vy = self.ball
            old_y = y
            x, y = x + vx * sub, y + vy * sub
            if x < 6 or x > WIDTH - 6:
                vx *= -1
                x = max(6, min(WIDTH - 6, x))
            if y < TOP + 6:
                y, vy = TOP + 6, abs(vy)
            if vy > 0 and old_y <= 226 <= y + 5 and abs(x - self.paddle) < 30:
                y = 220
                vx = (x - self.paddle) * 4
                vy = -math.sqrt(max(2500, 125**2 - vx**2))
            for brick in self.bricks:
                if brick[0] - 5 <= x <= brick[0] + 43 and brick[1] - 5 <= y <= brick[1] + 19:
                    self.bricks.remove(brick)
                    self.score += 10
                    # Separate the ball from the contacted face before the
                    # next substep, including horizontal/side collisions.
                    overlaps = (x - brick[0] + 5, brick[0] + 43 - x,
                                y - brick[1] + 5, brick[1] + 19 - y)
                    side = overlaps.index(min(overlaps))
                    if side == 0:
                        x, vx = brick[0] - 5.1, -abs(vx)
                    elif side == 1:
                        x, vx = brick[0] + 43.1, abs(vx)
                    elif side == 2:
                        y, vy = brick[1] - 5.1, -abs(vy)
                    else:
                        y, vy = brick[1] + 19.1, abs(vy)
                    break
            if y > BOTTOM:
                self.lives -= 1
                self.ball = [120.0, 200.0, 65.0, -85.0]
                return
            self.ball = [x, y, vx, vy]
        if not self.bricks:
            self.score += 100
            self.bricks = [[12 + col * 44, 65 + row * 19, row]
                           for row in range(4) for col in range(5)]

    def _bubbles(self, dt, pressed):
        self.spawn -= dt
        if self.spawn <= 0 and len(self.objects) < 5:
            self.spawn = max(0.6, 1.6 - self.elapsed * 0.005)
            self.objects.append([self.rng.uniform(26, 214),
                                 self.rng.uniform(82, 214), 4.5, self.rng.randrange(4)])
        remaining = []
        popped = False
        for obj in self.objects:
            obj[2] -= dt
            if pressed and not popped and math.dist(obj[:2], self.cursor) < 24:
                self.score += 10
                popped = True
            elif obj[2] <= 0:
                self.lives -= 1
            else:
                remaining.append(obj)
        self.objects = remaining

    def _paint(self, pinch, pressed):
        x, y = self.cursor
        if 50 <= y < 70:
            self.pen_down = False
            if pressed:
                if x < 60:
                    self.paint_tool = "pen"
                elif x < 120:
                    self.paint_tool = "eraser"
                elif x < 180:
                    self.pen_mode = "up" if self.pen_mode == "down" else "down"
                else:
                    self.action("clear")
            return
        if y >= 223:
            self.pen_down = False
            if pressed:
                if x < 192:
                    self.palette, self.paint_tool = min(5, int(x / 32)), "pen"
                else:
                    sizes = (1, 3, 6, 10)
                    self.brush_size = sizes[(sizes.index(self.brush_size) + 1) % 4]
            return
        active = self.pen_mode == "down" or (self.pen_mode == "gesture" and pinch)
        if not (PAPER[0] <= x <= PAPER[2] and PAPER[1] <= y <= PAPER[3]) or not active:
            self.pen_down = False
            return
        if not self.pen_down:
            self.strokes.append([self.palette, [self.cursor], self.brush_size, self.paint_tool])
        elif math.dist(self.strokes[-1][1][-1], self.cursor) > 1:
            self.strokes[-1][1].append(self.cursor)
        self.pen_down = True
        # Bounded memory, even if someone draws for hours.
        if len(self.strokes[-1][1]) > 500:
            self.pen_down = False
        if sum(len(stroke[1]) for stroke in self.strokes) > 6000:
            self.strokes.pop(0)

    def _rps(self, dt, gesture):
        if self.rps_cooldown > 0:
            self.rps_cooldown = max(0, self.rps_cooldown - dt)
            self.rps_hold = 0
            self.rps_gesture = ""
            return
        if not gesture:
            self.rps_gesture, self.rps_hold = "", 0
            return
        if gesture != self.rps_gesture:
            self.rps_gesture, self.rps_hold = gesture, 0
            # Select before the player's gesture is locked.
            self.rps_computer = self.rng.choice(("rock", "paper", "scissors"))
        self.rps_hold += dt
        if self.rps_hold < 1.0:
            return
        other = self.rps_computer
        self.rps_round = (gesture, other)
        if gesture == other:
            self.rps_result = "Hòa! Thử lại nhé"
        elif (gesture, other) in (("rock", "scissors"), ("paper", "rock"), ("scissors", "paper")):
            self.rps_result = "Bạn thắng! +10 điểm"
            self.score += 10
        else:
            self.rps_result = "Máy thắng vòng này"
            self.lives -= 1
        self.rps_cooldown = 2.2
