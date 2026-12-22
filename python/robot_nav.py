#!/usr/bin/env python3
"""Whisplay robot navigation worker.

The worker uses newline-delimited JSON on stdin/stdout. Logs go to stderr so the
Node host can safely parse stdout. Physical motors are disabled unless
ROBOT_MOTOR_ENABLED=true. Simulation is enabled independently and is the safe
default for developing the map UI without a battery.
"""

from __future__ import annotations

import heapq
import fcntl
import json
import math
import os
import shutil
import socket
import sys
import threading
import time
from datetime import datetime, timezone
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Optional

try:
    from motion_sequence import MotionSequence, validate_steps
except ImportError:
    from .motion_sequence import MotionSequence, validate_steps

try:
    from vision_obstacle import VisionObstacleDetector
except ImportError:
    from .vision_obstacle import VisionObstacleDetector


def env_bool(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def clamp(value: float, minimum: float, maximum: float) -> float:
    return max(minimum, min(maximum, value))


def normalize_angle(angle: float) -> float:
    while angle > 180.0:
        angle -= 360.0
    while angle <= -180.0:
        angle += 360.0
    return angle


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def log(*values: Any) -> None:
    print("[RobotNav]", *values, file=sys.stderr, flush=True)


@contextmanager
def shared_i2c_lock():
    """Serialize multi-message I2C operations across helper processes."""
    bus_number = os.getenv("ROBOT_I2C_BUS", "1")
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


class MotorController:
    def __init__(self) -> None:
        self.enabled = env_bool("ROBOT_MOTOR_ENABLED", False)
        self.port = os.getenv("ROBOT_SERIAL_PORT", "/dev/serial0")
        self.baud = int(os.getenv("ROBOT_SERIAL_BAUD", "9600"))
        self.reconnect_attempts = max(
            1, int(os.getenv("ROBOT_SERIAL_RECONNECT_ATTEMPTS", "3"))
        )
        self.reconnect_delay = max(
            0.05, float(os.getenv("ROBOT_SERIAL_RECONNECT_DELAY_SEC", "0.4"))
        )
        self.serial = None
        self.last_command = "S"
        self.last_sent_at = 0.0
        self.error = ""

    @property
    def connected(self) -> bool:
        return self.serial is not None and self.serial.is_open

    @property
    def transport(self) -> str:
        return "uart" if self.connected else "none"

    def _close_transport(self) -> None:
        if self.serial is not None:
            try:
                self.serial.close()
            except Exception:
                pass
        self.serial = None

    def _write_raw(self, command: str) -> None:
        if not self.connected or self.serial is None:
            raise RuntimeError("Arduino UART is not open")
        if self.serial.write(command.encode("ascii")) != 1:
            raise OSError("Arduino UART did not accept the command byte")

    def connect(self) -> bool:
        if not self.enabled:
            return False
        if self.connected:
            return True
        self._close_transport()
        try:
            tty = Path(self.port).resolve().name
            if tty.startswith("rfcomm"):
                raise RuntimeError("configure a wired Arduino UART, for example /dev/serial0")
            try:
                active_consoles = Path("/sys/class/tty/console/active").read_text().split()
            except FileNotFoundError:
                active_consoles = []
            if tty in active_consoles:
                raise RuntimeError(
                    f"{tty} is a Linux serial console. Disable the serial login shell "
                    "in raspi-config, keep the UART hardware enabled, and reboot."
                )
            import serial  # type: ignore

            self.serial = serial.Serial(
                self.port,
                self.baud,
                timeout=0.05,
                write_timeout=0.25,
                exclusive=True,
            )
            # Initialize the receiver with a stop byte before sending motion.
            self._write_raw("S")
            time.sleep(0.08)
            self.error = ""
            log(f"motor UART opened: {self.port}@{self.baud}")
            return True
        except Exception as exc:
            self.error = f"{self.port}: {exc}"
            self._close_transport()
            log(f"motor UART unavailable: {self.error}")
            return False

    def command(self, command: str, force: bool = False) -> None:
        command = command.upper()[:1]
        if command not in {"F", "B", "L", "R", "S"}:
            raise ValueError(f"unsupported motor command: {command}")
        now = time.monotonic()
        if not force and command == self.last_command and now - self.last_sent_at < 0.25:
            return
        if not self.enabled:
            self.last_command = command
            self.last_sent_at = now
            return
        last_error = ""
        for attempt in range(1, self.reconnect_attempts + 1):
            if not self.connect():
                last_error = self.error
            else:
                try:
                    self._write_raw(command)
                    self.last_command = command
                    self.last_sent_at = time.monotonic()
                    self.error = ""
                    return
                except Exception as exc:
                    last_error = str(exc)
                    self.error = last_error
                    log(
                        f"motor write failed on {self.transport} "
                        f"(attempt {attempt}/{self.reconnect_attempts}): {exc}"
                    )
                    self._close_transport()
            if attempt < self.reconnect_attempts:
                time.sleep(self.reconnect_delay)
        raise RuntimeError(
            f"motor command {command} failed after "
            f"{self.reconnect_attempts} attempts: {last_error}"
        )

    def stop(self, reconnect: bool = True) -> None:
        try:
            if reconnect:
                self.command("S", force=True)
            elif self.connected:
                self._write_raw("S")
        except Exception as exc:
            log(f"failed to send stop: {exc}")
            self._close_transport()

    def close(self) -> None:
        self.stop(reconnect=False)
        self._close_transport()


try:
    from distance_sensor import Vl53l0x, valid_distance_mm
except ImportError:
    from .distance_sensor import Vl53l0x, valid_distance_mm


class RobotNavigation:
    def __init__(self) -> None:
        project_root = Path(__file__).resolve().parent.parent
        self.robot_dir = project_root / "data" / "robot"
        self.keyframes_dir = self.robot_dir / "keyframes"
        self.map_path = self.robot_dir / "map.json"
        self.live_frame_path = project_root / "data" / "camera_feed" / "web_live.jpg"
        self.robot_dir.mkdir(parents=True, exist_ok=True)
        self.keyframes_dir.mkdir(parents=True, exist_ok=True)

        self.lock = threading.RLock()
        self.running = True
        self.mode = "idle"
        self.motion_plan = None
        self.motion_plan_ready_until = 0.0
        self.simulation = env_bool("ROBOT_SIMULATION", True)
        self.autonomous = False
        self.last_error = ""
        self.target_id: Optional[str] = None
        self.route: list[str] = []
        self.route_index = 0
        self.current_node_id: Optional[str] = None
        self.pose = {"x": 0.0, "y": 0.0, "z": 0.0, "yaw": 0.0}
        self.distance_mm: Optional[int] = None
        self.motion_command = "S"
        self.motion_since = time.monotonic()
        self.last_node_pose = dict(self.pose)
        self.last_node_at = 0.0
        self.turn_until = 0.0
        self.turn_direction = "R"
        self.sim_leg_distance = 0.0
        self.camera_stream_active = False
        self.avoidance_phase = ""
        self.avoidance_until = 0.0
        self.avoidance_frame_after = 0.0
        self.avoidance_measure_deadline = 0.0
        self.avoidance_ranges: list[int] = []
        self.avoidance_direction = "R"
        self.avoidance_reason = ""
        self.avoidance_retries = 0

        self.speed_mps = float(os.getenv("ROBOT_ESTIMATED_SPEED_MPS", "0.18"))
        self.turn_rate_dps = float(os.getenv("ROBOT_ESTIMATED_TURN_RATE_DPS", "90"))
        self.node_spacing_m = float(os.getenv("ROBOT_MAP_NODE_SPACING_M", "0.35"))
        self.node_interval_s = float(os.getenv("ROBOT_MAP_NODE_INTERVAL_S", "1.5"))
        self.obstacle_stop_mm = int(os.getenv("ROBOT_OBSTACLE_STOP_MM", "280"))
        self.motion_distance_stop_enabled = env_bool("ROBOT_MOTION_DISTANCE_STOP_ENABLED", True)
        self.motion_require_distance = env_bool("ROBOT_MOTION_REQUIRE_DISTANCE_SENSOR", True)
        self.arrival_tolerance_m = float(os.getenv("ROBOT_ARRIVAL_TOLERANCE_M", "0.20"))
        self.heading_tolerance_deg = float(os.getenv("ROBOT_HEADING_TOLERANCE_DEG", "12"))
        self.sim_leg_m = float(os.getenv("ROBOT_SIMULATION_LEG_M", "1.8"))
        self.require_distance = env_bool("ROBOT_REQUIRE_DISTANCE_SENSOR", True)
        self.avoidance_turn_sec = clamp(float(os.getenv("ROBOT_AVOIDANCE_TURN_SEC", "0.35")), 0.1, 1.0)
        self.avoidance_forward_sec = clamp(float(os.getenv("ROBOT_AVOIDANCE_FORWARD_SEC", "0.5")), 0.1, 1.0)
        self.avoidance_max_retries = int(clamp(int(os.getenv("ROBOT_AVOIDANCE_MAX_RETRIES", "10")), 1, 24))

        self.motor = MotorController()
        self.tof = Vl53l0x()
        self.vision = VisionObstacleDetector(self.live_frame_path)
        self.vision.start()
        if self.vision.available:
            log(f"camera obstacle AI ready: {self.vision.model_path.name}")
        elif self.vision.enabled:
            log(f"camera obstacle AI unavailable: {self.vision.error}")
        self.map_data = self._load_map()
        if self.map_data["nodes"]:
            last = self.map_data["nodes"][-1]
            self.pose = {key: float(last.get(key, 0.0)) for key in ("x", "y", "z", "yaw")}
            self.current_node_id = str(last["id"])
            self.last_node_pose = dict(self.pose)

        self.worker = threading.Thread(target=self._loop, daemon=True)
        self.worker.start()

    def _new_map(self) -> dict[str, Any]:
        return {
            "version": 1,
            "created_at": utc_now(),
            "updated_at": utc_now(),
            "nodes": [],
            "edges": [],
        }

    def _load_map(self) -> dict[str, Any]:
        if not self.map_path.exists():
            return self._new_map()
        try:
            value = json.loads(self.map_path.read_text(encoding="utf-8"))
            if isinstance(value.get("nodes"), list) and isinstance(value.get("edges"), list):
                return value
        except Exception as exc:
            log(f"cannot load map: {exc}")
        return self._new_map()

    def _save_map(self) -> None:
        self.map_data["updated_at"] = utc_now()
        temp_path = self.map_path.with_suffix(".json.tmp")
        temp_path.write_text(
            json.dumps(self.map_data, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        os.replace(temp_path, self.map_path)

    def _camera_command(self, command: str) -> None:
        port = int(os.getenv("WHISPLAY_CAMERA_DAEMON_PORT", "18765"))
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.5) as sock:
                sock.sendall((json.dumps({"cmd": command}) + "\n").encode("utf-8"))
                sock.settimeout(0.5)
                sock.recv(4096)
        except Exception as exc:
            log(f"camera command {command} failed: {exc}")

    def _set_camera_active(self, active: bool) -> None:
        if active == self.camera_stream_active:
            self.vision.set_active(active)
            return
        self._camera_command("start_stream" if active else "stop_stream")
        self.camera_stream_active = active
        self.vision.set_active(active)

    def _capture_keyframe(self, node_id: str) -> str:
        if not self.live_frame_path.exists():
            return ""
        destination = self.keyframes_dir / f"{node_id}.jpg"
        try:
            shutil.copy2(self.live_frame_path, destination)
            return destination.name
        except Exception as exc:
            log(f"keyframe copy failed: {exc}")
            return ""

    def _add_node(self, name: str = "", force: bool = False) -> dict[str, Any]:
        now = time.monotonic()
        dx = self.pose["x"] - self.last_node_pose["x"]
        dy = self.pose["y"] - self.last_node_pose["y"]
        moved = math.hypot(dx, dy)
        turned = abs(normalize_angle(self.pose["yaw"] - self.last_node_pose["yaw"]))
        if not force and moved < self.node_spacing_m and turned < 35.0:
            return {}
        if not force and now - self.last_node_at < self.node_interval_s:
            return {}

        node_id = f"n{int(time.time() * 1000)}"
        node = {
            "id": node_id,
            "name": name.strip(),
            "x": round(self.pose["x"], 4),
            "y": round(self.pose["y"], 4),
            "z": 0.0,
            "yaw": round(normalize_angle(self.pose["yaw"]), 2),
            "distance_mm": self.distance_mm,
            "created_at": utc_now(),
            "keyframe": "",
            "simulated": self.simulation,
        }
        node["keyframe"] = self._capture_keyframe(node_id)
        previous_id = self.current_node_id
        self.map_data["nodes"].append(node)
        if previous_id and previous_id != node_id:
            previous = self._node_by_id(previous_id)
            if previous:
                distance = math.hypot(node["x"] - previous["x"], node["y"] - previous["y"])
                self.map_data["edges"].append(
                    {
                        "id": f"e{int(time.time() * 1000)}",
                        "from": previous_id,
                        "to": node_id,
                        "distance": round(distance, 4),
                        "created_at": utc_now(),
                    }
                )
        self.current_node_id = node_id
        self.last_node_pose = dict(self.pose)
        self.last_node_at = now
        self._save_map()
        return node

    def _node_by_id(self, node_id: str) -> Optional[dict[str, Any]]:
        return next((node for node in self.map_data["nodes"] if str(node["id"]) == node_id), None)

    def _resolve_destination(self, value: str) -> Optional[dict[str, Any]]:
        needle = value.strip().lower()
        if not needle:
            return None
        exact = next(
            (
                node
                for node in self.map_data["nodes"]
                if str(node["id"]).lower() == needle
                or str(node.get("name", "")).lower() == needle
            ),
            None,
        )
        if exact:
            return exact
        return next(
            (node for node in self.map_data["nodes"] if needle in str(node.get("name", "")).lower()),
            None,
        )

    def _shortest_route(self, start: str, goal: str) -> list[str]:
        if start == goal:
            return [start]
        adjacency: dict[str, list[tuple[float, str]]] = {}
        for edge in self.map_data["edges"]:
            a, b = str(edge["from"]), str(edge["to"])
            weight = float(edge.get("distance", 1.0))
            adjacency.setdefault(a, []).append((weight, b))
            adjacency.setdefault(b, []).append((weight, a))
        queue: list[tuple[float, str, list[str]]] = [(0.0, start, [start])]
        visited: set[str] = set()
        while queue:
            cost, node_id, route = heapq.heappop(queue)
            if node_id in visited:
                continue
            visited.add(node_id)
            if node_id == goal:
                return route
            for weight, neighbor in adjacency.get(node_id, []):
                if neighbor not in visited:
                    heapq.heappush(queue, (cost + weight, neighbor, route + [neighbor]))
        return []

    def _set_motion(self, command: str) -> None:
        if command != self.motion_command:
            self.motion_since = time.monotonic()
        self.motion_command = command
        self.motor.command(command)

    def _integrate_pose(self, dt: float) -> None:
        if self.motion_command == "L":
            self.pose["yaw"] = normalize_angle(self.pose["yaw"] + self.turn_rate_dps * dt)
        elif self.motion_command == "R":
            self.pose["yaw"] = normalize_angle(self.pose["yaw"] - self.turn_rate_dps * dt)

        linear = 0.0
        if self.motion_command == "F":
            linear = self.speed_mps * dt
        elif self.motion_command == "B":
            linear = -self.speed_mps * dt
        if linear:
            radians = math.radians(self.pose["yaw"])
            self.pose["x"] += math.cos(radians) * linear
            self.pose["y"] += math.sin(radians) * linear
            self.sim_leg_distance += abs(linear)

    def _begin_turn(self, direction: str = "R") -> None:
        self.turn_direction = direction
        self.turn_until = time.monotonic() + 90.0 / max(1.0, self.turn_rate_dps)
        self._set_motion(direction)

    def _fresh_vision(self) -> dict[str, Any]:
        vision = self.vision.snapshot()
        frame_at = float(vision.get("frame_at") or 0.0)
        if time.time() - frame_at > max(2.0, self.vision.interval * 4):
            vision["center_blocked"] = False
            vision["suggested_direction"] = ""
            vision["frame_at"] = 0.0
        return vision

    def _obstacle_reason(self) -> tuple[str, dict[str, Any]]:
        vision = self._fresh_vision()
        check_distance = self.mode != 'motion_sequence' or (
            getattr(self, 'motion_require_distance', True)
            and getattr(self, 'motion_distance_stop_enabled', True)
        )
        if check_distance and self.distance_mm is not None and self.distance_mm <= self.obstacle_stop_mm:
            return f"distance sensor: {self.distance_mm} mm", vision
        if vision.get("center_blocked"):
            labels = sorted(
                {
                    str(item.get("label", "object"))
                    for item in vision.get("detections", [])
                }
            )
            return f"camera AI: {', '.join(labels) or 'obstacle'}", vision
        return "", vision

    def _begin_avoidance_measurement(self, phase: str) -> None:
        self._set_motion("S")
        self.avoidance_phase = phase
        self.avoidance_until = time.monotonic() + 0.25
        self.avoidance_frame_after = time.time() + 0.25
        self.avoidance_measure_deadline = self.avoidance_until + max(2.0, self.vision.interval * 3)
        self.avoidance_ranges.clear()

    def _start_avoidance(self, reason: str) -> None:
        self.avoidance_reason = reason
        self.avoidance_retries = 0
        self._begin_avoidance_measurement("measure_initial")
        log(f"avoiding {reason}: stopped to measure")

    def _block_avoidance(self, reason: str) -> bool:
        self._set_motion("S")
        self.mode = "blocked"
        self.avoidance_phase = ""
        self.last_error = reason
        log(reason)
        return True

    def _avoidance_step(self) -> bool:
        phase = self.avoidance_phase
        if not phase:
            return False
        now = time.monotonic()
        vision = self._fresh_vision()
        if phase == "turn":
            if now >= self.avoidance_until or (self.motor.enabled and self.distance_mm is None):
                self._begin_avoidance_measurement("measure_turn")
            else:
                self._set_motion(self.avoidance_direction)
            return True
        if phase == "advance":
            range_unknown = self.motor.enabled and self.distance_mm is None
            reason, _ = self._obstacle_reason()
            vision_lost = self.vision.enabled and (not vision["frame_at"] or vision.get("error"))
            if range_unknown or vision_lost or reason or now >= self.avoidance_until:
                self._begin_avoidance_measurement("measure_forward")
            else:
                self._set_motion("F")
            return True

        if now < self.avoidance_until:
            return True

        # Use only samples taken after the stop and settling time.
        if self.distance_mm is not None:
            self.avoidance_ranges.append(self.distance_mm)
            self.avoidance_ranges = self.avoidance_ranges[-3:]
        else:
            self.avoidance_ranges.clear()
        range_ready = not self.motor.enabled or len(self.avoidance_ranges) >= 3
        vision_ready = not self.vision.enabled or (
            vision.get("available") and not vision.get("error")
            and vision.get("frame_at", 0.0) >= self.avoidance_frame_after
        )
        if not range_ready or not vision_ready:
            if now < self.avoidance_measure_deadline:
                return True
            missing = "VL53L0X distance samples" if not range_ready else "a fresh camera AI result"
            return self._block_avoidance(f"Cannot verify clearance: missing {missing}")

        close = bool(self.avoidance_ranges) and (
            min(self.avoidance_ranges) <= self.obstacle_stop_mm
        )
        if close or vision.get("center_blocked"):
            if self.avoidance_retries >= self.avoidance_max_retries:
                return self._block_avoidance(
                    f"No clear direction after {self.avoidance_retries} turn steps"
                )
            if self.avoidance_retries == 0:
                direction = vision.get("suggested_direction")
                self.avoidance_direction = direction if direction in {"L", "R"} else (
                    "L" if self.turn_direction == "R" else "R"
                )
                self.turn_direction = self.avoidance_direction
            # Keep sweeping in the chosen direction until a clear opening is found.
            self.avoidance_retries += 1
            self.avoidance_phase = "turn"
            self.avoidance_until = now + self.avoidance_turn_sec
            self._set_motion(self.avoidance_direction)
        elif phase == "measure_turn":
            self.avoidance_phase = "advance"
            self.avoidance_until = now + self.avoidance_forward_sec
            self._set_motion("F")
        else:
            self.avoidance_phase = ""
            self.avoidance_reason = ""
            self.avoidance_retries = 0
            log("clearance confirmed; resuming route")
        return True

    def _stop_if_distance_unavailable(self) -> bool:
        if not (self.motor.enabled and self.require_distance):
            return False
        if self.tof.available and valid_distance_mm(self.distance_mm):
            return False
        self._set_motion("S")
        self.mode = "blocked"
        self.avoidance_phase = ""
        self.last_error = (
            "VL53L0X has no valid distance reading; stopped autonomous motion"
            if self.tof.available
            else "VL53L0X is unavailable; stopped autonomous motion"
        )
        log(self.last_error)
        return True

    def _mapping_step(self) -> None:
        if not self.autonomous:
            self._set_motion("S")
            self._add_node()
            return
        if self._avoidance_step():
            self._add_node()
            return
        if self._stop_if_distance_unavailable():
            return
        now = time.monotonic()
        if now < self.turn_until:
            self._set_motion(self.turn_direction)
        elif self.turn_until > 0:
            self.turn_until = 0.0
            self.sim_leg_distance = 0.0
            self._set_motion("S")
        else:
            reason, _ = self._obstacle_reason()
            if reason:
                self._start_avoidance(reason)
                self._add_node()
                return
        if self.simulation and self.sim_leg_distance >= self.sim_leg_m:
            self._set_motion("S")
            self._begin_turn("R")
        elif now >= self.turn_until:
            self._set_motion("F")
        self._add_node()

    def _navigation_step(self) -> None:
        if self._avoidance_step():
            return
        if self._stop_if_distance_unavailable():
            return
        if not self.route or self.route_index >= len(self.route):
            self._set_motion("S")
            self.mode = "idle"
            self.target_id = None
            self._set_camera_active(False)
            return
        next_id = self.route[self.route_index]
        target = self._node_by_id(next_id)
        if not target:
            self.last_error = f"route node not found: {next_id}"
            self.mode = "error"
            self._set_motion("S")
            return
        dx = float(target["x"]) - self.pose["x"]
        dy = float(target["y"]) - self.pose["y"]
        remaining = math.hypot(dx, dy)
        if remaining <= self.arrival_tolerance_m:
            self.current_node_id = next_id
            self.route_index += 1
            self._set_motion("S")
            if self.route_index >= len(self.route):
                self.mode = "idle"
                self.target_id = None
                self._set_camera_active(False)
            return
        reason, _ = self._obstacle_reason()
        if reason:
            self._start_avoidance(reason)
            return
        desired = math.degrees(math.atan2(dy, dx))
        error = normalize_angle(desired - self.pose["yaw"])
        if abs(error) > self.heading_tolerance_deg:
            self._set_motion("L" if error > 0 else "R")
        else:
            self._set_motion("F")

    def start_motion_sequence(self, steps, repeat=1):
        normalized = validate_steps(steps, repeat, self.turn_rate_dps, self.speed_mps)
        with self.lock:
            if self.mode not in {'idle', 'blocked', 'error'}:
                raise RuntimeError('Stop the current robot activity before starting another plan')
            if self.simulation and self.motor.enabled:
                raise RuntimeError('Disable physical motors before simulation')
            if self.motor.enabled:
                if any(s['action'] == 'backward' for s in normalized):
                    raise RuntimeError('Physical reverse needs rear obstacle sensing; currently simulation-only')
                if getattr(self, 'motion_require_distance', True) and not self.tof.available:
                    raise RuntimeError('A working VL53L0X is required for physical motion plans')
                if not self.motor.connect():
                    raise RuntimeError(f'Arduino UART unavailable: {self.motor.error}')
            self._set_motion('S')
            self.motion_plan = MotionSequence(normalized)
            self.motion_plan_ready_until = time.monotonic() + 3
            self.current_node_id = None  # Manual motion invalidates a saved-node anchor.
            self.mode = 'motion_sequence'
            self.autonomous = False
            self.avoidance_phase = ''
            self.last_error = ''
            self._set_camera_active(True)
            return {'accepted': True, 'plan': self.motion_plan.snapshot(), 'status': self.status()}

    def _motion_sequence_step(self):
        plan = self.motion_plan
        if not plan or plan.state != 'running':
            self._set_motion('S')
            self.mode = 'idle'
            return
        now = time.monotonic()
        step = plan.steps[plan.index] if plan.index < len(plan.steps) else None
        reason = ''
        if step and step['action'] != 'wait':
            if self.motor.enabled and getattr(self, 'motion_require_distance', True) and (
                not self.tof.available or not valid_distance_mm(self.distance_mm)
            ):
                reason = 'No valid VL53L0X reading'
            obstacle, vision = self._obstacle_reason()
            if obstacle:
                reason = obstacle
            if self.motor.enabled and self.vision.available and not vision.get('frame_at'):
                reason = reason or 'No fresh camera obstacle frame'
        if reason:
            # Initial sensor/camera readiness may settle while stationary. After
            # movement starts, any missing/blocked reading cancels the whole plan.
            if plan.last_tick is None and now < self.motion_plan_ready_until and reason in ('No valid VL53L0X reading', 'No fresh camera obstacle frame'):
                self._set_motion('S')
                return
            if reason == 'No valid VL53L0X reading' and getattr(self.tof, 'error', ''):
                reason += ': ' + self.tof.error
            plan.cancel(reason, 'blocked')
            self._set_motion('S')
            self.mode = 'blocked'
            self.last_error = reason
            self._set_camera_active(False)
            return
        command = plan.tick(now)
        self._set_motion(command)
        if plan.state != 'running':
            self.mode = 'idle' if plan.state == 'completed' else 'error'
            self.last_error = plan.reason
            self._set_camera_active(False)

    def _loop(self) -> None:
        previous = time.monotonic()
        while self.running:
            now = time.monotonic()
            dt = clamp(now - previous, 0.0, 0.25)
            previous = now
            self.distance_mm = self.tof.read_mm()
            try:
                with self.lock:
                    self._integrate_pose(dt)
                    if self.mode == "mapping":
                        self._mapping_step()
                    elif self.mode == "motion_sequence":
                        self._motion_sequence_step()
                    elif self.mode == "navigating":
                        self._navigation_step()
                    elif self.motion_command != "S":
                        self._set_motion("S")
            except Exception as exc:
                with self.lock:
                    self.last_error = str(exc)
                    if self.motion_plan and self.motion_plan.state == "running": self.motion_plan.cancel(str(exc), "error")
                    self.mode = "error"
                    # Do not spend another full reconnect cycle while handling
                    # an already-failed motor command. Arduino's watchdog stops
                    # the motors when keepalive commands disappear.
                    self.motor.stop(reconnect=False)
                    self.motion_command = "S"
                log(f"navigation loop error: {exc}")
            time.sleep(0.08)

    def status(self) -> dict[str, Any]:
        with self.lock:
            return {
                "mode": self.mode,
                "simulation": self.simulation,
                "autonomous": self.autonomous,
                "pose": {key: round(value, 4) for key, value in self.pose.items()},
                "motion": self.motion_command,
                "motion_plan": self.motion_plan.snapshot() if self.motion_plan else None,
                "distance_mm": self.distance_mm,
                "motion_distance_stop_enabled": self.motion_distance_stop_enabled,
                "motion_require_distance_sensor": self.motion_require_distance,
                "obstacle_stop_mm": self.obstacle_stop_mm,
                "heading_source": "estimated",
                "current_node_id": self.current_node_id,
                "target_id": self.target_id,
                "route": list(self.route),
                "route_index": self.route_index,
                "last_error": self.last_error,
                "avoidance": {
                    "phase": self.avoidance_phase,
                    "direction": self.avoidance_direction,
                    "reason": self.avoidance_reason,
                    "retries": self.avoidance_retries,
                },
                "vision": self.vision.snapshot(),
                "hardware": {
                    "motor_enabled": self.motor.enabled,
                    "motor_connected": self.motor.connected,
                    "motor_transport": self.motor.transport,
                    "serial_port": self.motor.port,
                    "vl53l0x": self.tof.available,
                    "vl53l0x_error": self.tof.error,
                    "vl53l0x_valid": valid_distance_mm(self.distance_mm),
                    "vl53l0x_raw_mm": getattr(self.tof, 'raw_mm', None),
                },
                "map": {
                    "nodes": len(self.map_data["nodes"]),
                    "edges": len(self.map_data["edges"]),
                    "updated_at": self.map_data.get("updated_at"),
                },
            }

    def start_mapping(self, reset: bool, autonomous: bool) -> dict[str, Any]:
        with self.lock:
            if self.mode == "motion_sequence": raise RuntimeError("Stop the motion plan before mapping")
            if self.motor.enabled:
                if autonomous and self.require_distance and not self.tof.available:
                    raise RuntimeError("VL53L0X is required before physical autonomous mapping")
                if not self.motor.connect():
                    raise RuntimeError(f"Arduino UART unavailable: {self.motor.error}")
            if reset:
                self.map_data = self._new_map()
                self.pose = {"x": 0.0, "y": 0.0, "z": 0.0, "yaw": 0.0}
                self.current_node_id = None
                self._save_map()
            self.last_error = ""
            self.mode = "mapping"
            self.autonomous = autonomous
            self.sim_leg_distance = 0.0
            self.avoidance_phase = ""
            self.avoidance_retries = 0
            self._set_camera_active(True)
            node = self._add_node("Điểm bắt đầu" if not self.map_data["nodes"] else "", force=True)
            return {"status": self.status(), "node": node}

    def stop(self) -> dict[str, Any]:
        with self.lock:
            if self.motion_plan and self.motion_plan.state == "running": self.motion_plan.cancel("Stopped by user")
            self.mode = "idle"
            self.autonomous = False
            self.target_id = None
            self.route = []
            self.route_index = 0
            self.avoidance_phase = ""
            self.avoidance_retries = 0
            self._set_motion("S")
            self._set_camera_active(False)
            self._save_map()
            return self.status()

    def save_location(self, name: str) -> dict[str, Any]:
        name = name.strip()
        if not name:
            raise ValueError("location name is required")
        with self.lock:
            nearest = self._node_by_id(self.current_node_id or "")
            if nearest:
                distance = math.hypot(float(nearest["x"]) - self.pose["x"], float(nearest["y"]) - self.pose["y"])
            else:
                distance = 999.0
            if nearest and distance <= self.arrival_tolerance_m:
                nearest["name"] = name
                nearest["keyframe"] = nearest.get("keyframe") or self._capture_keyframe(str(nearest["id"]))
                node = nearest
                self._save_map()
            else:
                node = self._add_node(name, force=True)
            return node

    def go_to(self, destination: str) -> dict[str, Any]:
        with self.lock:
            if self.mode == "motion_sequence": raise RuntimeError("Stop the motion plan before navigation")
            if self.mode in {"mapping", "navigating"}:
                self._set_motion("S")
            target = self._resolve_destination(destination)
            if not target:
                raise ValueError(f"destination not found: {destination}")
            if not self.current_node_id:
                raise RuntimeError("current map node is unknown")
            route = self._shortest_route(self.current_node_id, str(target["id"]))
            if not route:
                raise RuntimeError("no connected route to destination")
            if self.motor.enabled and self.require_distance and not self.tof.available:
                raise RuntimeError("VL53L0X is required before physical navigation")
            if self.motor.enabled and not self.motor.connect():
                raise RuntimeError(f"Arduino UART unavailable: {self.motor.error}")
            self.route = route[1:]
            self.route_index = 0
            self.target_id = str(target["id"])
            self.mode = "navigating" if self.route else "idle"
            self.autonomous = True
            self.last_error = ""
            self.avoidance_phase = ""
            self.avoidance_retries = 0
            self._set_camera_active(bool(self.route))
            return {"destination": target, "route": route, "status": self.status()}

    def clear_map(self) -> dict[str, Any]:
        with self.lock:
            if self.mode in {"mapping", "navigating", "motion_sequence"}:
                raise RuntimeError("stop the robot before clearing the map")
            for node in self.map_data.get("nodes", []):
                filename = str(node.get("keyframe", ""))
                if filename and Path(filename).name == filename:
                    try:
                        (self.keyframes_dir / filename).unlink(missing_ok=True)
                    except Exception as exc:
                        log(f"cannot delete keyframe {filename}: {exc}")
            self.map_data = self._new_map()
            self.pose = {"x": 0.0, "y": 0.0, "z": 0.0, "yaw": 0.0}
            self.current_node_id = None
            self.last_node_pose = dict(self.pose)
            self._save_map()
            return self.map_data

    def handle(self, command: str, payload: dict[str, Any]) -> Any:
        if command == "motion_sequence":
            return self.start_motion_sequence(payload.get("steps"), payload.get("repeat", 1))
        if command == "status":
            return self.status()
        if command == "map":
            with self.lock:
                return self.map_data
        if command == "start_mapping":
            return self.start_mapping(bool(payload.get("reset", False)), bool(payload.get("autonomous", True)))
        if command == "stop":
            return self.stop()
        if command == "save_location":
            return self.save_location(str(payload.get("name", "")))
        if command == "go_to":
            return self.go_to(str(payload.get("destination", "")))
        if command == "clear_map":
            return self.clear_map()
        raise ValueError(f"unknown command: {command}")

    def close(self) -> None:
        self.running = False
        with self.lock:
            self.mode = "idle"
            if self.motion_plan and self.motion_plan.state == "running": self.motion_plan.cancel("Worker closed")
            self.motor.close()
            self.motion_command = "S"
        self._set_camera_active(False)
        self.vision.close()
        self.worker.join(timeout=1.0)
        self.tof.close()


def main() -> int:
    navigation = RobotNavigation()
    print(json.dumps({"event": "ready"}), flush=True)
    try:
        for raw_line in sys.stdin:
            raw_line = raw_line.strip()
            if not raw_line:
                continue
            request_id: Any = None
            try:
                request = json.loads(raw_line)
                request_id = request.get("id")
                result = navigation.handle(str(request.get("command", "")), request.get("payload") or {})
                response = {"id": request_id, "ok": True, "result": result}
            except Exception as exc:
                response = {"id": request_id, "ok": False, "error": str(exc)}
            print(json.dumps(response, ensure_ascii=False), flush=True)
    finally:
        navigation.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
