"""Exercise avoidance with a simulated clock, camera, range and motor output."""

import unittest
from types import SimpleNamespace
from unittest.mock import patch

from python import robot_nav


class AvoidanceTest(unittest.TestCase):
    def test_manual_threshold_can_be_disabled_without_disabling_navigation_or_camera(self):
        self.nav.mode = 'motion_sequence'
        self.nav.motion_distance_stop_enabled = False
        self.assertEqual(self.nav._obstacle_reason()[0], '')
        self.camera_blocked = True
        self.assertIn('camera AI', self.nav._obstacle_reason()[0])
        self.camera_blocked = False
        self.nav.mode = 'mapping'
        self.assertIn('distance sensor', self.nav._obstacle_reason()[0])
        self.nav.mode = 'navigating'
        self.assertIn('distance sensor', self.nav._obstacle_reason()[0])
        self.nav.mode = 'motion_sequence'
        self.nav.motion_distance_stop_enabled = True
        self.assertIn('distance sensor', self.nav._obstacle_reason()[0])

    def setUp(self):
        self.now = 100.0
        self.frame_at = self.now
        self.camera_blocked = False
        self.nav = robot_nav.RobotNavigation.__new__(robot_nav.RobotNavigation)
        self.nav.motor = SimpleNamespace(enabled=True)
        self.nav.vision = SimpleNamespace(enabled=True, interval=0.5, snapshot=self.snapshot)
        self.nav.mode = "mapping"
        self.nav.turn_direction = "R"
        self.nav.distance_mm = 100
        self.nav.obstacle_stop_mm = 180
        self.nav.avoidance_max_retries = 2
        self.nav.avoidance_turn_sec = 0.35
        self.nav.avoidance_forward_sec = 0.5
        self.nav.avoidance_ranges = []
        self.nav._set_motion = lambda command: setattr(self.nav, "motion_command", command)
        clock = patch.object(robot_nav, "time", SimpleNamespace(
            time=lambda: self.now, monotonic=lambda: self.now,
        ))
        clock.start()
        self.addCleanup(clock.stop)
        self.nav._start_avoidance("obstacle")

    def snapshot(self):
        return {
            "frame_at": self.frame_at,
            "available": True,
            "center_blocked": self.camera_blocked,
            "suggested_direction": "L",
        }

    def tick(self, elapsed=0.1, fresh=True):
        self.now += elapsed
        if fresh:
            self.frame_at = self.now
        self.nav._avoidance_step()

    def measure(self, fresh=True):
        self.tick(0.26, fresh)
        self.tick(fresh=fresh)
        self.tick(fresh=fresh)

    def test_stop_turn_stop_probe_stop(self):
        self.assertEqual(self.nav.motion_command, "S")
        self.measure()
        self.assertEqual(self.nav.motion_command, "L")
        self.tick(0.36)
        self.assertEqual(self.nav.avoidance_phase, "measure_turn")
        self.assertEqual(self.nav.motion_command, "S")
        self.nav.distance_mm = 500
        self.tick(0.26)
        self.tick()
        self.assertEqual(self.nav.motion_command, "S")
        self.tick()
        self.assertEqual(self.nav.motion_command, "F")
        self.tick(0.51)
        self.assertEqual(self.nav.avoidance_phase, "measure_forward")
        self.assertEqual(self.nav.motion_command, "S")
        self.measure()
        self.assertEqual(self.nav.avoidance_phase, "")

    def test_camera_blocks_advance_even_when_range_is_clear(self):
        self.nav.distance_mm = 500
        self.camera_blocked = True
        for _ in range(2):
            self.measure()
            self.assertEqual(self.nav.motion_command, "L")
            self.tick(0.36)
        self.measure()
        self.assertEqual((self.nav.mode, self.nav.motion_command), ("blocked", "S"))

    def test_stale_camera_cannot_authorize_motion(self):
        self.nav.distance_mm = 500
        self.measure(fresh=False)
        self.tick(2.1, fresh=False)
        self.assertEqual((self.nav.mode, self.nav.motion_command), ("blocked", "S"))
        self.assertIn("camera AI", self.nav.last_error)

    def test_missing_range_stops_probe_and_blocks_if_it_stays_missing(self):
        self.measure()
        self.tick(0.36)
        self.nav.distance_mm = 500
        self.measure()
        self.assertEqual(self.nav.motion_command, "F")
        self.nav.distance_mm = None
        self.tick(0.08)
        self.assertEqual(self.nav.avoidance_phase, "measure_forward")
        self.assertEqual(self.nav.motion_command, "S")
        self.tick(2.3)
        self.assertEqual(self.nav.mode, "blocked")
        self.assertIn("VL53L0X", self.nav.last_error)
