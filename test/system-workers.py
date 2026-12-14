"""Hardware/network worker boundaries. All network changes and probes are mocked."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).resolve().parents[1] / "python" / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


hardware = load("system_inspection")
network = load("system_network")
TARGET = "12345678-1234-1234-1234-123456789abc"
OLD = "87654321-4321-4321-4321-cba987654321"


class HardwareTests(unittest.TestCase):
    def test_camera_distinguishes_csi_from_codec_nodes_and_failure(self):
        with patch.object(hardware.shutil, "which", return_value="/usr/bin/rpicam-hello"):
            for response, expected in [
                ({"exitCode": 0, "output": "0 : ov5647 [2592x1944 10-bit GBRG] (/base/csi/ov5647@36)\n"}, "detected"),
                ({"exitCode": 0, "output": "No cameras available!\n"}, "none_reported"),
                ({"exitCode": 1, "error": "Permission denied"}, "unavailable"),
            ]:
                with patch.object(hardware, "command", side_effect=[response, {"output": "bcm2835-codec (/dev/video10)"}]) as command:
                    result = hardware.camera()
                    self.assertEqual(result["status"], expected)
                    self.assertEqual(command.call_args_list[0].args[1], ["--list-cameras"])
                    if expected == "detected": self.assertEqual(result["sensors"][0]["model"], "ov5647")

    def test_i2c_scan_respects_lock_bus_policy_and_driver_claims(self):
        row = ["--"] * 16
        row[9] = "29"
        row[12] = "UU"
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {"WHISPLAY_I2C_LOCK_PATH": directory + "/lock", "SYSTEM_I2C_SCAN_BUSES": "1"}), \
             patch.object(hardware, "inventory", return_value={"kernelI2cDevices": []}), \
             patch.object(hardware.Path, "exists", return_value=True), \
             patch.object(hardware, "command", return_value={"exitCode": 0, "output": "20: " + " ".join(row) + "\n"}) as command:
            result = hardware.i2c_scan("1")
            self.assertEqual(result["addresses"], [{"address": "0x29", "state": "responded"}, {"address": "0x2c", "state": "driver_claimed"}])
            self.assertEqual(command.call_args.args, ("i2cdetect", ["-y", "1"]))
            for invalid in ["10", "0", "1;reboot", "--help"]:
                with self.assertRaises(ValueError): hardware.i2c_scan(invalid)
            self.assertEqual(command.call_count, 1)

    def test_i2c_busy_or_permission_denied_is_not_reported_as_no_devices(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {"WHISPLAY_I2C_LOCK_PATH": directory + "/lock"}), \
             patch.object(hardware, "inventory", return_value={"kernelI2cDevices": []}), \
             patch.object(hardware.Path, "exists", return_value=True), \
             patch.object(hardware, "command", return_value={"exitCode": 1, "error": "Permission denied"}):
            self.assertEqual(hardware.i2c_scan("1")["status"], "unavailable")
            with patch.object(hardware.fcntl, "flock", side_effect=BlockingIOError), \
                 patch.object(hardware.time, "monotonic", side_effect=[0, 2]):
                self.assertEqual(hardware.i2c_scan("1")["status"], "busy")

    def test_lan_scan_only_uses_direct_private_small_subnet(self):
        calls = []
        prefix = 30
        def command(program, args, *unused):
            calls.append((program, args))
            if args[:3] == ["-j", "address", "show"]:
                return {"output": json.dumps([{"ifname": "wlan0", "addr_info": [{"family": "inet", "local": "192.168.25.1", "prefixlen": prefix}]}])}
            if args[:3] == ["-j", "route", "show"]:
                return {"output": json.dumps([{"dst": "default", "dev": "wlan0"}])}
            return {"output": "[]", "exitCode": 0}
        with patch.object(hardware, "command", side_effect=command):
            result = hardware.lan(True)
            self.assertEqual(result["pingResponders"], ["192.168.25.2"])
            self.assertEqual([args[-1] for program, args in calls if program == "ping"], ["192.168.25.2"])
            prefix = 16
            count = len(calls)
            with self.assertRaises(ValueError): hardware.lan(True)
            self.assertFalse(any(program == "ping" for program, _ in calls[count:]))


class WifiTests(unittest.TestCase):
    def setUp(self):
        self.active = OLD
        self.events = []
        self.internet = True
        self.kind = "802-11-wireless"
        self.create_fails = False

    def command(self, args, **kwargs):
        self.events.append(("command", args))
        if "connection.type" in args: return self.kind
        if "802-11-wireless.ssid" in args: return "My Wi-Fi"
        if "DEVICE,TYPE,STATE" in args: return "wlan0:wifi:connected"
        if "GENERAL.CON-UUID" in args: return self.active
        if "GENERAL.STATE" in args: return "100 (connected)"
        if "up" in args:
            self.active = TARGET
            return "connected"
        raise AssertionError(args)

    def dbus(self, method, signature, args, **kwargs):
        self.events.append((method, args))
        if method == "GetDeviceByIpIface": return ["/device/3"]
        if method == "CheckpointCreate":
            if self.create_fails: raise RuntimeError("No checkpoint permission")
            self.assertEqual(args, ["1", "/device/3", "75", "0"])
            return ["/checkpoint/1"]
        if method == "CheckpointRollback": self.active = OLD
        return []

    def run_switch(self):
        with patch.object(network, "run", side_effect=self.command), \
             patch.object(network, "dbus", side_effect=self.dbus), \
             patch.object(network, "reachable", return_value=self.internet):
            return network.switch(TARGET, "My Wi-Fi")

    def test_checkpoint_precedes_switch_and_is_committed_after_verification(self):
        with patch.dict(os.environ, {}, clear=True): result = self.run_switch()
        self.assertEqual(result["status"], "connected")
        checkpoint = next(i for i, event in enumerate(self.events) if event[0] == "CheckpointCreate")
        up = next(i for i, event in enumerate(self.events) if event[0] == "command" and "up" in event[1])
        self.assertLess(checkpoint, up)
        self.assertEqual(self.events[-1][0], "CheckpointDestroy")

    def test_internet_failure_rolls_back_and_verifies_previous_profile(self):
        self.internet = False
        result = self.run_switch()
        self.assertEqual(result["status"], "rolled_back")
        self.assertTrue(result["previousProfileVerified"])
        self.assertEqual(self.active, OLD)

    def test_unverified_rollback_keeps_the_os_checkpoint(self):
        self.internet = False
        original = self.dbus
        def failed_restore(method, signature, args, **kwargs):
            if method == "CheckpointRollback":
                self.events.append((method, args))
                return []  # Target remains active: restoration did not finish.
            return original(method, signature, args, **kwargs)
        with patch.object(network, "run", side_effect=self.command), \
             patch.object(network, "dbus", side_effect=failed_restore), \
             patch.object(network, "reachable", return_value=False):
            result = network.switch(TARGET, "My Wi-Fi")
        self.assertEqual(result["status"], "rollback_pending")
        self.assertFalse(any(event[0] == "CheckpointDestroy" for event in self.events))

    def test_no_checkpoint_or_invalid_target_prevents_switch(self):
        self.create_fails = True
        with self.assertRaises(RuntimeError): self.run_switch()
        self.assertFalse(any(event[0] == "command" and "up" in event[1] for event in self.events))
        for invalid in ["--help", "name; reboot", "not-a-uuid"]:
            with self.assertRaises(ValueError): network.switch(invalid)
        self.kind = "802-3-ethernet"
        with self.assertRaises(ValueError): self.run_switch()

    def test_changed_profile_never_activates_a_different_ssid(self):
        with patch.object(network, "run", side_effect=self.command), patch.object(network, "dbus") as dbus:
            with self.assertRaises(ValueError): network.switch(TARGET, "Different SSID")
            dbus.assert_not_called()

    def test_tts_reachability_is_required_before_commit(self):
        with patch.dict(os.environ, {"SYSTEM_NETWORK_TTS_HEALTH_URL": "http://192.168.25.103:8000/health"}), \
             patch.object(network, "run", side_effect=self.command), \
             patch.object(network, "dbus", side_effect=self.dbus), \
             patch.object(network, "reachable", side_effect=[True, False]):
            result = network.switch(TARGET, "My Wi-Fi")
        self.assertEqual(result["status"], "rolled_back")


if __name__ == "__main__": unittest.main()
