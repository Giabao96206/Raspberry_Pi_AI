"""Keep models and scores on a mounted USB when the system disk is low."""

import json
import os
from pathlib import Path
import shutil


APP_DIR = Path(__file__).resolve().parent
SETTINGS = APP_DIR / "settings.local.json"
MIN_FREE = 512 * 1024 * 1024


def usb_mounts():
    mounts = []
    for line in Path("/proc/mounts").read_text().splitlines():
        fields = line.split()
        if len(fields) < 3:
            continue
        mount = Path(fields[1].replace("\\040", " ").replace("\\134", "\\"))
        if fields[0].startswith("/dev/") and str(mount).startswith(
            ("/media/", "/mnt/", "/run/media/")
        ):
            mounts.append(mount)
    return mounts


def choose_storage(repo, requested=None):
    """Return (directory, mount) without writing to an unmounted USB path."""
    if requested:
        target = Path(requested).expanduser().resolve()
        for mount in usb_mounts():
            if target == mount or mount in target.parents:
                return target, mount
        if str(target).startswith(("/media/", "/mnt/", "/run/media/")):
            raise RuntimeError("USB chưa mount; không ghi thay vào ổ hệ thống.")
        parent = target
        while not parent.exists():
            parent = parent.parent
        if shutil.disk_usage(parent).free < MIN_FREE:
            raise RuntimeError("Ổ đã chọn còn dưới 512 MB. Hãy chọn USB.")
        return target, None
    if shutil.disk_usage(repo).free >= MIN_FREE:
        return repo / "data" / "hand-games", None
    candidates = [m for m in usb_mounts() if shutil.disk_usage(m).free >= MIN_FREE]
    if not candidates:
        raise RuntimeError("Ổ gốc thiếu dung lượng và chưa có USB đủ trống.")
    mount = max(candidates, key=lambda p: shutil.disk_usage(p).free)
    return mount / "whisplay-hand-games", mount


def load_settings():
    path = Path(os.getenv("HAND_GAMES_SETTINGS", str(SETTINGS)))
    if not path.is_file():
        raise RuntimeError("Chưa thiết lập. Chạy: python3 hand-games/setup.py")
    config = json.loads(path.read_text())
    mount = config.get("mount")
    if mount and not Path(mount).is_mount():
        raise RuntimeError(f"USB {mount} chưa mount. Cắm lại USB rồi chạy game.")
    data = Path(config["data_dir"])
    if not data.is_dir():
        raise RuntimeError(f"Không tìm thấy thư mục dữ liệu {data}; chạy lại setup.py.")
    return config


class Scores:
    def __init__(self, directory):
        self.path = Path(directory) / "scores.json"
        self.values = {}
        self.error = ""
        try:
            self.values = json.loads(self.path.read_text())
            if not isinstance(self.values, dict):
                self.values = {}
        except (OSError, ValueError):
            pass

    def best(self, game):
        value = self.values.get(game, 0)
        return value if isinstance(value, (int, float)) else 0

    def record(self, game, value):
        if value <= self.best(game):
            return
        self.values[game] = value
        temp = self.path.with_suffix(".tmp")
        try:
            temp.write_text(json.dumps(self.values, ensure_ascii=False, indent=2))
            temp.replace(self.path)
        except OSError as exc:
            # Unplugging USB must not crash a game already loaded in memory.
            self.error = f"Không lưu được kỷ lục: {exc}"
            print(f"[HandGames] {self.error}", flush=True)
