import dataclasses
import json
import math
from pathlib import Path
import queue
import sys
import tempfile
import time
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import urllib.error
import urllib.request

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app import DemoScores
from engine import Arcade, GAMES
from render import Renderer
from storage import Scores, choose_storage, load_settings
from tracking import Control, ControlFilter, TrackingWorker, classify
from web import WebMirror


HAND = Control(True, 0.5, 0.7)


class GameTests(unittest.TestCase):
    def setUp(self):
        self.game = Arcade(DemoScores(), seed=7)

    def test_menu_requires_pinch_edge_and_rearms_after_lost_hand(self):
        hand = Control(True, .5, .35, True)
        self.game.step(.05, hand)
        self.assertEqual(self.game.mode, "menu")
        self.game.step(.05, dataclasses.replace(hand, pinch=False))
        self.game.step(.05, hand)
        self.assertEqual(self.game.mode, "playing")
        self.game.menu()
        self.game.step(.05, Control())
        self.game.step(.05, hand)
        self.assertEqual(self.game.mode, "menu")

    def test_all_games_freeze_when_hand_lost_or_manually_paused(self):
        for i, (key, _, _) in enumerate(GAMES):
            with self.subTest(game=key):
                self.game.start(i)
                for _ in range(25):
                    self.game.step(.05, Control())
                self.assertEqual(self.game.elapsed, 0)
                self.game.paused = True
                self.game.step(.05, HAND)
                self.assertEqual(self.game.elapsed, 0)

    def test_catch_and_miss_cost_exactly_one_life(self):
        self.game.start(0)
        self.game.spawn = 100
        self.game.objects = [[120, 218, 200], [15, 248, 200]]
        self.game.step(.05, HAND)
        self.assertEqual(self.game.score, 10)
        self.assertEqual(self.game.lives, 2)
        self.assertEqual(self.game.objects, [])

    def test_dodge_collision_removed_and_survivor_scored(self):
        self.game.start(2)
        self.game.spawn = 100
        self.game.objects = [[120, 218, 200], [15, 248, 200]]
        self.game.step(.05, HAND)
        self.assertEqual(self.game.score, 5)
        self.assertEqual(self.game.lives, 2)
        self.game.step(.05, HAND)
        self.assertEqual(self.game.lives, 2)

    def test_paddle_reflects_descending_ball_and_bricks_disappear(self):
        self.game.start(1)
        self.game.ball = [120, 220, 0, 120]
        self.game.step(.05, HAND)
        self.assertLess(self.game.ball[3], 0)
        self.game.ball = [30, 141, 0, -80]
        count = len(self.game.bricks)
        self.game.step(.05, HAND)
        self.assertEqual(len(self.game.bricks), count - 1)
        self.assertEqual(self.game.score, 10)

    def test_one_pinch_only_pops_one_overlapping_bubble(self):
        self.game.start(3)
        self.game.spawn = 100
        self.game.objects = [[120, 140, 4, 0], [120, 140, 4, 1]]
        self.game.step(.05, Control(True, .5, .5, False))
        self.game.step(.05, Control(True, .5, .5, True))
        self.game.step(.05, Control(True, .5, .5, True))
        self.assertEqual(self.game.score, 10)
        self.assertEqual(len(self.game.objects), 1)

    def test_paint_lift_and_loss_do_not_join_separate_strokes(self):
        self.game.start(4)
        self.game.step(.05, Control(True, .3, .5, True))
        self.game.step(.05, Control(True, .4, .5, True))
        self.game.step(.05, Control())
        self.game.step(.05, Control(True, .7, .5, True))
        self.assertEqual(len(self.game.strokes), 2)
        self.assertEqual(len(self.game.strokes[0][1]), 2)
        self.game.action("clear")
        self.assertFalse(self.game.strokes)

    def test_paint_paper_ink_eraser_and_undo(self):
        self.game.start(4)
        renderer = Renderer()
        self.assertEqual(renderer.draw(self.game, HAND).getpixel((100, 140)), (255, 255, 255))
        self.game.action("paint_color", 1)
        self.game.action("paint_mode", "down")
        self.game.step(.05, Control(True, 100/240, .5))
        self.game.step(.05, Control(True, 140/240, .5))
        self.assertEqual(renderer.draw(self.game, HAND).getpixel((120, 140)), (229, 72, 77))
        self.assertEqual(renderer.draw(self.game, Control()).getpixel((120, 140)), (229, 72, 77))
        self.game.action("paint_tool", "eraser")
        self.game.step(.05, Control(True, .5, 130/280))
        self.game.step(.05, Control(True, .5, 150/280))
        self.assertEqual(renderer.draw(self.game, HAND).getpixel((120, 140)), (255, 255, 255))
        self.assertEqual(renderer.draw(self.game, HAND).getpixel((100, 140)), (229, 72, 77))
        self.game.action("undo")
        self.assertEqual(renderer.draw(self.game, HAND).getpixel((120, 140)), (229, 72, 77))
        self.assertEqual(self.game.pen_mode, "up")
        self.game.action("clear")
        self.game.step(.05, Control(True, .5, .5, True))
        self.assertFalse(self.game.strokes)

    def test_explicit_lift_overrides_pinch_and_controls_never_mark_paper(self):
        self.game.start(4)
        self.game.action("paint_mode", "up")
        self.game.step(.05, Control(True, .4, .5, True))
        self.assertFalse(self.game.strokes)
        self.game.action("paint_mode", "down")
        self.game.step(.05, Control(True, .4, .5, False))
        self.game.step(.05, Control(True, .5, .5, False))
        self.game.action("paint_color", 2)
        self.game.step(.05, Control(True, .6, .5, False))
        self.assertEqual(len(self.game.strokes), 2)
        self.assertEqual(len(self.game.strokes[1][1]), 1)
        self.game.step(.05, Control(True, .6, 230/280, False))
        self.assertFalse(self.game.pen_down)

    def test_rps_requires_continuous_gesture_and_cooldown(self):
        self.game.start(5)
        rock = Control(True, .5, .5, False, "rock")
        for _ in range(15):
            self.game.step(.05, rock)
        self.game.step(.05, Control())
        for _ in range(15):
            self.game.step(.05, rock)
        self.assertFalse(self.game.rps_round)
        for _ in range(10):
            self.game.step(.05, rock)
        result = (self.game.score, self.game.lives)
        self.assertTrue(self.game.rps_round)
        for _ in range(10):
            self.game.step(.05, rock)
        self.assertEqual(result, (self.game.score, self.game.lives))

    def test_home_dwell_and_game_over_save_best(self):
        self.game.start(0)
        self.game.score = 30
        for _ in range(26):
            self.game.step(.05, Control(True, .05, .05))
        self.assertEqual(self.game.mode, "menu")
        self.assertEqual(self.game.scores.best("catch"), 30)
        self.game.start(0)
        self.game.lives = 0
        self.game.step(.05, HAND)
        self.assertEqual(self.game.mode, "over")
        self.assertEqual(self.game.scores.best("catch"), 30)

    def test_long_running_games_stay_in_bounds_and_render(self):
        renderer = Renderer()
        for index, (key, _, _) in enumerate(GAMES):
            with self.subTest(game=key):
                self.game.start(index)
                for step in range(2000):
                    if self.game.mode == "over":
                        self.game.start(index)
                    self.game.step(.05, Control(True, .5 + .4 * math.sin(step / 15),
                                               .5, step % 15 < 7, "paper"))
                image = renderer.draw(self.game, HAND)
                self.assertEqual(image.size, (240, 280))
                self.assertLess(len(self.game.objects), 100)


class TrackingTests(unittest.TestCase):
    def test_jpeg_preview_does_not_decode_or_wait_for_inference(self):
        import numpy as np
        from tracking import CameraWorker

        class Source:
            mirror = True
            decoded = 0

            def read_jpeg(self):
                return b'jpeg-preview', time.monotonic()

            def decode(self, raw):
                self.decoded += 1
                return np.zeros((32, 32, 3), dtype=np.uint8)

        source = Source()
        frames = CameraWorker(source)
        mirror = WebMirror('127.0.0.1', 0, queue.Queue())
        tracker = SimpleNamespace(snapshot=lambda now: Control(timestamp=now))
        try:
            frames.start()
            mirror.start_camera(frames, tracker)
            deadline = time.monotonic() + 2
            while mirror.versions['camera_jpeg'] < 3 and time.monotonic() < deadline:
                time.sleep(.01)
            self.assertGreaterEqual(mirror.versions['camera_jpeg'], 3)
            self.assertEqual(mirror.camera_jpeg, b'jpeg-preview')
            self.assertTrue(mirror.raw_camera)
            self.assertTrue(mirror.camera_mirror)
            self.assertEqual(source.decoded, 0, 'Preview must pass JPEG through untouched')
            self.assertIsNotNone(frames.read())
            self.assertEqual(source.decoded, 1)
            self.assertIsNotNone(frames.preview())
            self.assertEqual(source.decoded, 1, 'LCD preview reuses decoded RGB')
        finally:
            mirror.close()
            frames.close()

    def test_slow_inference_does_not_block_camera_or_browser_preview(self):
        import numpy as np
        from tracking import CameraWorker
        entered, release = threading.Event(), threading.Event()

        class Source:
            def read(self):
                return np.zeros((120, 160, 3), dtype=np.uint8), time.monotonic()

        class SlowTracker:
            def __init__(self, model):
                pass

            def detect(self, rgb, captured):
                entered.set()
                release.wait(3)
                return Control(timestamp=captured)

            def close(self):
                pass

        frames = CameraWorker(Source())
        worker = TrackingWorker(frames, '/unused')
        mirror = WebMirror('127.0.0.1', 0, queue.Queue())
        with patch('tracking.HandTracker', SlowTracker):
            try:
                frames.start()
                worker.start()
                self.assertTrue(entered.wait(1))
                mirror.start_camera(frames, worker)
                initial = frames.latest[1]
                deadline = time.monotonic() + 2
                while mirror.versions['camera_jpeg'] < 5 and time.monotonic() < deadline:
                    time.sleep(.01)
                self.assertGreaterEqual(mirror.versions['camera_jpeg'], 5)
                self.assertGreater(frames.latest[1], initial)
                self.assertEqual(worker.control.timestamp, 0, 'Inference is still blocked')
            finally:
                release.set()
                mirror.close()
                worker.close()
                frames.close()

    def test_camera_overlay_marks_fingertips_and_placeholder_has_fixed_size(self):
        import numpy as np
        renderer = Renderer()
        points = [(.2, .2)] * 21
        points[4], points[8] = (.4, .4), (.8, .4)
        hand = Control(True, pinch=True, landmarks=tuple(points))
        preview = renderer.tracking_preview(np.zeros((360, 480, 3), dtype=np.uint8), hand)
        self.assertEqual(preview.size, (480, 360))
        self.assertEqual(preview.getpixel((384, 148)), (255, 199, 107))
        self.assertEqual(renderer.tracking_preview(None, Control()).size, (480, 360))

    def hand(self, pinch):
        points = [SimpleNamespace(x=.5, y=.8) for _ in range(21)]
        points[9] = SimpleNamespace(x=.5, y=.5)
        points[8] = SimpleNamespace(x=.5, y=.2)
        points[4] = SimpleNamespace(x=.5 + pinch * .3, y=.2)
        return points

    def test_pinch_hysteresis_and_reset(self):
        controls = ControlFilter()
        self.assertTrue(controls.update(self.hand(.25), 1).pinch)
        self.assertTrue(controls.update(self.hand(.40), 1.1).pinch)
        self.assertFalse(controls.update(self.hand(.6), 1.2).pinch)
        self.assertFalse(controls.update(self.hand(.4), 1.3).pinch)
        self.assertFalse(controls.update(None, 1.4).visible)

    def test_stale_control_is_neutral(self):
        worker = TrackingWorker(None, "/unused")
        worker.control = Control(True, .2, .3, True, timestamp=10)
        self.assertTrue(worker.snapshot(10.5).visible)
        self.assertFalse(worker.snapshot(10.8).visible)
        self.assertFalse(worker.snapshot(10.8).pinch)

    def test_paper_detection_survives_rotation(self):
        points = [(0, 1)] * 21
        for base, pip, tip, x in ((5, 6, 8, -.3), (9, 10, 12, -.1),
                                  (13, 14, 16, .1), (17, 18, 20, .3)):
            points[base], points[pip], points[tip] = (x, .6), (x, .4), (x, .1)
        self.assertEqual(classify(points), "paper")
        self.assertEqual(classify([(-y, x) for x, y in points]), "paper")


class StorageCameraTests(unittest.TestCase):
    def test_live_chatbot_supervisor_blocks_lcd_even_without_ui_port(self):
        import os
        from adapters import chatbot_owns_lcd
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / ".vira-supervisor.lock").write_text(str(os.getpid()))
            with patch("adapters.socket.create_connection") as connect:
                self.assertTrue(chatbot_owns_lcd(folder))
                connect.assert_not_called()

    def test_existing_camera_stream_is_borrowed_and_released_once(self):
        from adapters import SharedCamera
        camera = SharedCamera("/repo", "/data")
        with patch.object(camera, "request", return_value={"ok": True, "ready": True}) as request:
            with patch("adapters.subprocess.Popen") as spawn:
                camera.start()
                camera.close()
                camera.close()
                self.assertFalse(spawn.called)
                self.assertEqual([call.args[0] for call in request.call_args_list],
                                 ["status", "start_stream", "stop_stream"])

    def test_scores_roundtrip_and_corrupt_data(self):
        with tempfile.TemporaryDirectory() as folder:
            scores = Scores(folder)
            scores.record("catch", 30)
            scores.record("catch", 10)
            self.assertEqual(Scores(folder).best("catch"), 30)
            scores.path.write_text("broken")
            self.assertEqual(Scores(folder).best("catch"), 0)

    def test_usb_selected_on_full_root_and_unplugged_mount_rejected(self):
        with patch("storage.shutil.disk_usage") as usage, patch("storage.usb_mounts") as mounts:
            usage.side_effect = lambda p: SimpleNamespace(free=100 if str(p) == "/repo" else 10**10)
            mounts.return_value = [Path("/media/test")]
            path, mount = choose_storage(Path("/repo"))
            self.assertEqual(path, Path("/media/test/whisplay-hand-games"))
            self.assertEqual(mount, Path("/media/test"))
            mounts.return_value = []
            with self.assertRaises(RuntimeError):
                choose_storage(Path("/repo"))
            with self.assertRaises(RuntimeError):
                choose_storage(Path("/repo"), "/media/not-mounted/game")

    def test_old_jpeg_is_not_treated_as_live_camera(self):
        from adapters import SharedCamera
        from PIL import Image
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "camera.jpg"
            Image.new("RGB", (32, 32), "blue").save(path)
            camera = SharedCamera(folder, folder, frame_path=path)
            camera.start()
            self.assertIsNone(camera.read())
            time.sleep(.02)
            Image.new("RGB", (32, 32), "red").save(path)
            self.assertIsNotNone(camera.read())
            self.assertIsNone(camera.read())

    def test_usb_missing_does_not_fall_back_to_root(self):
        with tempfile.TemporaryDirectory() as folder:
            settings = Path(folder) / "settings.json"
            settings.write_text(json.dumps({"mount": "/media/absent-hand-games", "data_dir": folder}))
            with patch.dict("os.environ", {"HAND_GAMES_SETTINGS": str(settings)}):
                with self.assertRaisesRegex(RuntimeError, "chưa mount"):
                    load_settings()


class WebTests(unittest.TestCase):
    def setUp(self):
        self.actions = queue.Queue(maxsize=8)
        self.web = WebMirror("127.0.0.1", 0, self.actions)
        self.url = f"http://127.0.0.1:{self.web.server.server_address[1]}"

    def tearDown(self):
        self.web.close()

    def post(self, body, origin=None):
        headers = {"Content-Type": "application/json"}
        if origin:
            headers["Origin"] = origin
        req = urllib.request.Request(self.url + "/action", json.dumps(body).encode(), headers)
        return urllib.request.urlopen(req, timeout=3)

    def test_browser_receives_frame_and_only_valid_actions(self):
        from PIL import Image
        self.web.publish(Image.new("RGB", (240, 280)), {"hand": False})
        self.assertIn(b"Ch", urllib.request.urlopen(self.url).read())
        self.assertTrue(urllib.request.urlopen(self.url + "/frame.jpg").read().startswith(b"\xff\xd8"))
        self.assertTrue(urllib.request.urlopen(self.url + "/camera.jpg").read().startswith(b"\xff\xd8"))
        with self.post({"action": "start", "value": 4}):
            self.assertEqual(self.actions.get_nowait(), ("start", 4))
        for payload in ({"action": "start", "value": -1}, {"action": "pointer"},
                        {"action": "shell"}, {"action": "start", "value": "1"}):
            with self.assertRaises(urllib.error.HTTPError):
                self.post(payload)
        with self.assertRaises(urllib.error.HTTPError):
            self.post({"action": "home"}, "http://different-site.invalid")
        self.assertTrue(self.actions.empty())

    def test_mjpeg_stream_delivers_new_frames_and_leaves_status_responsive(self):
        from PIL import Image
        self.web.publish(Image.new('RGB', (32, 32), 'red'), {'hand': False})
        with urllib.request.urlopen(self.url + '/camera.mjpg', timeout=3) as stream:
            self.assertIn('multipart/x-mixed-replace', stream.headers['Content-Type'])

            def read_frame():
                self.assertEqual(stream.readline(), b'--vira-frame\r\n')
                self.assertEqual(stream.readline(), b'Content-Type: image/jpeg\r\n')
                size = int(stream.readline().split(b':')[1])
                self.assertEqual(stream.readline(), b'\r\n')
                body = stream.read(size)
                self.assertEqual(stream.read(2), b'\r\n')
                return body

            self.assertTrue(read_frame().startswith(b'\xff\xd8'))
            self.web.publish_camera(None, Control(True, pinch=True))
            self.assertEqual(read_frame(), self.web.camera_jpeg)
            with urllib.request.urlopen(self.url + '/status') as response:
                self.assertFalse(json.loads(response.read())['hand'])

    def test_demo_controls_validate_coordinates(self):
        self.web.demo = True
        value = {"x": .2, "y": .3, "pinch": True, "visible": True}
        with self.post({"action": "pointer", "value": value}):
            self.assertEqual(self.actions.get_nowait()[0], "pointer")
        for x in (float("nan"), 1.5, "oops"):
            with self.assertRaises(urllib.error.HTTPError):
                self.post({"action": "pointer", "value": {**value, "x": x}})

    def test_paint_controls_reject_invalid_modes_colors_and_sizes(self):
        with self.post({"action": "paint_mode", "value": "up"}):
            self.assertEqual(self.actions.get_nowait(), ("paint_mode", "up"))
        for action, value in (("paint_mode", "bad"), ("paint_size", 999),
                              ("paint_color", -1), ("paint_color", True), ("paint_tool", "shell")):
            with self.assertRaises(urllib.error.HTTPError):
                self.post({"action": action, "value": value})


if __name__ == "__main__":
    unittest.main()
