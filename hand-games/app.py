#!/usr/bin/env python3
"""Local camera-controlled arcade for the Whisplay LCD and web mirror."""

import argparse
from contextlib import ExitStack
from dataclasses import replace
import os
from pathlib import Path
import queue
import signal
import sys
import threading
import time

from engine import Arcade, GAMES
from render import Renderer
from storage import Scores, load_settings
from tracking import CameraWorker, Control, TrackingWorker


class DemoScores:
    def __init__(self):
        self.values = {}

    def best(self, game):
        return self.values.get(game, 0)

    def record(self, game, score):
        self.values[game] = max(self.best(game), score)


def main():
    parser = argparse.ArgumentParser(description="VIRA Hand Arcade — game camera trên LCD")
    parser.add_argument("--web-only", action="store_true", help="Không chiếm LCD, dùng camera Pi + web")
    parser.add_argument("--demo", action="store_true", help="Chơi bằng chuột, không mở camera/LCD")
    parser.add_argument("--host", default="127.0.0.1", help="0.0.0.0 để mở trong mạng LAN tin cậy")
    parser.add_argument("--port", type=int, default=17890)
    parser.add_argument("--no-web", action="store_true")
    parser.add_argument("--no-mirror", action="store_true", help="Tắt lật gương trái/phải")
    parser.add_argument("--fps", type=int, default=30, help="Tần số vẽ LCD (5–30)")
    parser.add_argument("--game", choices=[key for key, _, _ in GAMES])
    parser.add_argument("--frames", type=int, default=0, help="Thoát sau N khung, dùng kiểm tra")
    parser.add_argument("--snapshot", type=Path, help="Lưu ảnh màn hình cuối, chỉ khi yêu cầu")
    parser.add_argument("--check", action="store_true", help="Kiểm tra model bằng ảnh trống, không mở camera")
    args = parser.parse_args()
    if not 5 <= args.fps <= 30 or not 0 <= args.port <= 65535 or args.frames < 0:
        parser.error("fps 5–30, port 0–65535, frames >= 0")
    config = None if args.demo else load_settings()
    if config:
        cache = Path(config["data_dir"]) / "cache"
        cache.mkdir(exist_ok=True)
        os.environ.setdefault("MPLCONFIGDIR", str(cache / "matplotlib"))
        os.environ.setdefault("XDG_CACHE_HOME", str(cache))
        from adapters import load_camera_env
        load_camera_env(Path(config["repo"]))
    if args.check:
        if config is None:
            parser.error("--check không dùng chung với --demo")
        import numpy as np
        from tracking import HandTracker
        detector = HandTracker(config["model"])
        try:
            control = detector.detect(np.zeros((240, 320, 3), dtype=np.uint8), time.monotonic())
            assert not control.visible, "Ảnh trống không được nhận thành bàn tay"
            print("[HandGames] MediaPipe + model OK (ảnh trống, không dùng camera).")
        finally:
            detector.close()
        return 0
    actions = queue.Queue(maxsize=128)
    stop = threading.Event()
    for name in (signal.SIGINT, signal.SIGTERM):
        signal.signal(name, lambda signum, frame: stop.set())
    scores = DemoScores() if args.demo else Scores(config["data_dir"])
    game = Arcade(scores)
    if args.game:
        game.start(next(i for i, entry in enumerate(GAMES) if entry[0] == args.game))
    renderer = Renderer()
    demo_hand = Control()
    demo_updated = 0
    last = time.monotonic()
    image = renderer.draw(game, demo_hand, demo=args.demo)
    with ExitStack() as resources:
        from adapters import InstanceLock, LCD, SharedCamera
        lock = InstanceLock()
        resources.callback(lock.close)
        lcd = None
        if not args.web_only and not args.demo:
            def button(duration):
                try:
                    actions.put_nowait(("button", duration))
                except queue.Full:
                    pass
            lcd = LCD(config["repo"], button, stop.set)
            resources.callback(lcd.close)
            lcd.draw(image)
        web = None
        if not args.no_web:
            from web import WebMirror
            web = WebMirror(args.host, args.port, actions, args.demo)
            resources.callback(web.close)
            port = web.server.server_address[1]
            print(f"[HandGames] Web: http://{args.host}:{port}", flush=True)
        worker = None
        frames = None
        if not args.demo:
            camera = SharedCamera(config["repo"], config["data_dir"], not args.no_mirror)
            resources.callback(camera.close)
            camera.start()
            frames = CameraWorker(camera, float(os.getenv("WHISPLAY_CAMERA_FPS", "30")))
            resources.callback(frames.close)
            frames.start()
            worker = TrackingWorker(frames, config["model"])
            resources.callback(worker.close)
            worker.start()
            if web:
                web.start_camera(frames, worker)
        frame_number = 0
        print("[HandGames] Trỏ tay để chọn, chụm ngón để chơi. Ctrl+C để thoát.", flush=True)
        try:
            while not stop.is_set():
                started = time.monotonic()
                dt, last = started - last, started
                for _ in range(128):
                    try:
                        name, value = actions.get_nowait()
                    except queue.Empty:
                        break
                    if name == "pointer":
                        demo_hand = Control(timestamp=started, **value)
                        demo_updated = started
                    elif name == "button":
                        if game.mode == "menu":
                            if value >= 3:
                                stop.set()
                            elif value >= 0.8:
                                game.start()
                            else:
                                game.action("next")
                        elif value >= 0.8:
                            game.menu()
                        elif game.mode == "over":
                            game.start()
                        else:
                            game.action("pause")
                    else:
                        game.action(name, value)
                if args.demo:
                    hand = demo_hand if started - demo_updated < 1.0 else replace(demo_hand, visible=False)
                else:
                    hand = worker.snapshot(started)
                game.step(dt, hand)
                status = worker.error if worker else ""
                preview_frame = frames.preview() if frames else None
                image = renderer.draw(game, hand, preview_frame[0] if preview_frame else None, status, args.demo)
                if lcd:
                    lcd.draw(image)
                if web:
                    web.publish(image, {"mode": game.mode, "game": game.game,
                                        "score": game.score, "hand": hand.visible,
                                        "status": status, "paused": game.paused,
                                        "pinch": hand.pinch, "gesture": hand.gesture,
                                        "paint": {"mode": game.pen_mode, "tool": game.paint_tool,
                                                  "color": game.palette, "size": game.brush_size,
                                                  "down": game.pen_down},
                                        "inference_fps": round(worker.fps, 1) if worker else 0,
                                        "camera_fps": round(frames.fps, 1) if frames else 0},
                                hand=hand, update_camera=worker is None)
                frame_number += 1
                if args.frames and frame_number >= args.frames:
                    break
                stop.wait(max(0, 1 / args.fps - (time.monotonic() - started)))
        finally:
            game.menu()
            if args.snapshot:
                image.save(args.snapshot)
    print("[HandGames] Đã thoát, trả camera và màn hình.", flush=True)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (RuntimeError, OSError, ValueError, ImportError) as error:
        print(f"[HandGames] {error}", file=sys.stderr, flush=True)
        sys.exit(1)
