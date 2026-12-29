"""Exercise sensor ownership and validity without real I2C or motor imports."""
import json
import os
from pathlib import Path
import tempfile
import time
import types
import unittest
from unittest.mock import Mock, patch
from python import distance_sensor


class SharedDistanceTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.env = patch.dict(os.environ, {"ROBOT_VL53L0X_ENABLED": "true", "ROBOT_I2C_BUS": "1", "WHISPLAY_I2C_LOCK_PATH": str(self.root / "i2c.lock")})
        self.env.start(); self.addCleanup(self.env.stop)
        self.driver = Mock()
        self.driver.range = 240
        self.factory = Mock(return_value=self.driver)
        self.modules = patch.dict("sys.modules", {"board": types.SimpleNamespace(SCL=1, SDA=2),
            "busio": types.SimpleNamespace(I2C=Mock(return_value=Mock())),
            "adafruit_vl53l0x": types.SimpleNamespace(VL53L0X=self.factory)})
        self.modules.start(); self.addCleanup(self.modules.stop)

    def sensor(self):
        sensor = distance_sensor.Vl53l0x(lease_path=str(self.root / "owner.lock"), cache_path=self.root / "sample.json")
        self.addCleanup(sensor.close)
        return sensor

    def test_two_consumers_share_one_driver_and_take_over_after_owner_exit(self):
        owner = self.sensor(); self.assertEqual(owner.read_mm(), 240)
        peer = self.sensor(); self.assertEqual(peer.read_mm(), 240)
        self.assertEqual(self.factory.call_count, 1)
        owner.close()
        self.assertEqual(peer.read_mm(), 240)
        self.assertEqual(self.factory.call_count, 2)
        self.assertIsNotNone(peer.lease)

    def test_invalid_and_stale_samples_are_not_objects_or_clearance(self):
        owner = self.sensor(); owner.read_mm(); peer = self.sensor()
        for value in [0, -1, 8190, 8191, 9000]:
            self.driver.range = value
            self.assertIsNone(owner.read_mm()); self.assertIsNone(peer.read_mm())
        (self.root / "sample.json").write_text(json.dumps({"mm": 123, "at": time.time() - 10}))
        self.assertIsNone(peer.read_mm())

    def test_no_return_error_is_published_and_valid_target_recovers_without_reinitializing(self):
        owner = self.sensor()
        self.driver.range = 8190
        self.assertIsNone(owner.read_mm())
        self.assertFalse(owner.available)
        self.assertIn('8190', owner.error)
        sample = json.loads((self.root / 'sample.json').read_text())
        self.assertIsNone(sample['mm']); self.assertEqual(sample['raw_mm'], 8190)
        peer = self.sensor()
        self.assertIsNone(peer.read_mm()); self.assertIn('8190', peer.error)
        self.driver.range = 393
        self.assertEqual(owner.read_mm(), 393); self.assertEqual(peer.read_mm(), 393)
        self.assertEqual(owner.error, ''); self.assertEqual(peer.error, '')
        self.assertEqual(self.factory.call_count, 1)

    def test_driver_errors_and_missing_sensor_return_unknown_and_use_finite_io_timeout(self):
        self.factory.side_effect = OSError("sensor not present")
        sensor = self.sensor(); self.assertIsNone(sensor.read_mm()); self.assertFalse(sensor.available)
        self.assertEqual(self.factory.call_args.kwargs["io_timeout_s"], 0.5)

    def test_transient_range_io_error_retries_without_reinitializing(self):
        import errno
        class Flaky:
            calls = 0
            @property
            def range(self):
                self.calls += 1
                if self.calls == 1:
                    raise OSError(errno.EIO, "transient bus error")
                return 241
        owner = self.sensor()
        driver = Flaky()
        owner.sensor = driver
        self.assertEqual(owner.read_mm(), 241)
        self.assertEqual(driver.calls, 2)
        self.assertIs(owner.sensor, driver)
        self.assertEqual(self.factory.call_count, 1)

    def test_reading_module_never_initializes_navigation_or_motor_classes(self):
        self.sensor().read_mm()
        self.assertFalse(hasattr(distance_sensor, "RobotNavigation"))
        self.assertFalse(hasattr(distance_sensor, "MotorController"))


if __name__ == "__main__": unittest.main()
