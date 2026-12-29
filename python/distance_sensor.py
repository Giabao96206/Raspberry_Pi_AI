"""One VL53L0X owner shared by navigation and passive monitoring, never motors."""
import fcntl
import json
import os
from pathlib import Path
import sys
import tempfile
import time
from contextlib import contextmanager

try:
    from .i2c_retry import retry_i2c
except ImportError:
    from i2c_retry import retry_i2c



def valid_distance_mm(value):
    return type(value) is int and 0 < value < 8190


@contextmanager
def shared_i2c_lock():
    bus = os.getenv("ROBOT_I2C_BUS", "1")
    file = os.getenv("WHISPLAY_I2C_LOCK_PATH", f"/tmp/whisplay-i2c-{bus}.lock")
    with open(file, "a") as lock:
        deadline = time.monotonic() + 0.75
        while True:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise TimeoutError("I2C bus is busy")
                time.sleep(0.01)
        yield


class Vl53l0x:
    def __init__(self, lease_path=None, cache_path=None):
        self.available = False
        self.error = ""
        self.sensor = None
        self.i2c = None
        self.lease = None
        self.enabled = os.getenv("ROBOT_VL53L0X_ENABLED", "true").lower() in ("true", "1", "yes")
        self.last_connect_attempt = 0.0
        self.observed_at = 0.0
        self.raw_mm = None
        bus = os.getenv("ROBOT_I2C_BUS", "1")
        if bus != "1":
            self.enabled = False
            self.error = "VL53L0X adapter supports the board header I2C bus 1 only"
        self.cache = Path(cache_path or f"/dev/shm/whisplay-vl53l0x-{bus}.json")
        self.lease_path = lease_path or f"/tmp/whisplay-vl53l0x-{bus}.lock"
        if self.enabled:
            self._connect()

    def _connect(self):
        self.last_connect_attempt = time.monotonic()
        try:
            if self.lease is None:
                lease = open(self.lease_path, "a")
                try:
                    fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    lease.close()
                    self._read_shared()
                    return
                self.lease = lease
            os.environ.setdefault("BLINKA_SKIP_DEPENDENCY_CHECK", "1")
            import board
            import busio
            import adafruit_vl53l0x
            def initialize():
                with shared_i2c_lock():
                    if self.i2c is not None:
                        try:
                            self.i2c.deinit()
                        except Exception:
                            pass
                    self.i2c = busio.I2C(board.SCL, board.SDA)
                    self.sensor = adafruit_vl53l0x.VL53L0X(self.i2c, io_timeout_s=0.5)
            retry_i2c(initialize)
            self.available = True
            self.error = ""
        except Exception as error:
            self.raw_mm = None
            self.available = False
            self.sensor = None
            self.error = str(error)

    def _read_shared(self):
        try:
            # Do not trust another OS user's sample for autonomous navigation.
            if self.cache.stat().st_uid != os.getuid():
                raise ValueError("Different sensor owner")
            data = json.loads(self.cache.read_text())
            value, timestamp = data.get("mm"), data.get("at", 0)
            if not 0 <= time.time() - timestamp < 1.5:
                raise ValueError("Stale or invalid sensor sample")
            raw = data.get("raw_mm", value)
            self.raw_mm = raw if type(raw) is int else None
            if not valid_distance_mm(value):
                self.available = False
                self.error = f"Invalid VL53L0X measurement ({self.raw_mm} mm); no usable distance" if self.raw_mm is not None else "No valid shared distance measurement"
                return None
            self.observed_at = timestamp
            self.available = True
            self.error = ""
            return value
        except (OSError, ValueError, TypeError):
            self.available = False
            self.error = "No fresh shared distance measurement"
            return None

    def _publish(self, value):
        self.observed_at = time.time()
        try:
            with tempfile.NamedTemporaryFile(mode="w", dir=self.cache.parent, prefix=".vira-distance-", delete=False) as file:
                temporary = file.name
                json.dump({"mm": value, "at": self.observed_at, "raw_mm": self.raw_mm, "error": self.error}, file)
            os.replace(temporary, self.cache)
        except OSError:
            try:
                os.unlink(temporary)
            except (OSError, UnboundLocalError):
                pass

    def read_mm(self):
        if not self.enabled:
            return None
        if self.lease is None:
            # Cheap nonblocking lease attempt on every read. If the previous
            # owner died, initialize and measure before trusting any old cache.
            self._connect()
            if self.lease is None:
                return self._read_shared()
        if self.sensor is None:
            if time.monotonic() - self.last_connect_attempt >= 5:
                self._connect()
            if self.sensor is None:
                self._publish(None)
                return None
        try:
            def measure():
                with shared_i2c_lock():
                    return int(self.sensor.range)
            value = retry_i2c(measure)
            self.raw_mm = value
            # 8190/8191 are failed/no-return measurements, not 8.19 m clearance.
            if not valid_distance_mm(value):
                self.available = False
                self.error = f"Invalid VL53L0X measurement ({value} mm); no usable distance"
                value = None
            else:
                self.available = True
                self.error = ""
            self._publish(value)
            return value
        except Exception as error:
            self.raw_mm = None
            self.available = False
            self.sensor = None
            self.error = str(error)
            self._publish(None)
            return None

    def close(self):
        if self.lease is not None:
            try:
                self.raw_mm = None
                self._publish(None)
                if self.i2c is not None:
                    try:
                        self.i2c.deinit()
                    except Exception:
                        pass
            finally:
                self.lease.close()
                self.lease = None


def main():
    import signal
    import threading
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    def watch_stdin():
        for _ in sys.stdin:
            pass
        stop.set()
    threading.Thread(target=watch_stdin, daemon=True).start()
    sensor = Vl53l0x()
    try:
        while not stop.is_set():
            value = sensor.read_mm()
            print(json.dumps({"mm": value, "at": sensor.observed_at, "available": value is not None}), flush=True)
            stop.wait(0.25)
    finally:
        sensor.close()


if __name__ == "__main__": main()
